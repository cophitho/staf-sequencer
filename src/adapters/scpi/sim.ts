// Copied from LabFlow src/io/sim.ts (our code) for the SCPI adapter's in-process simulated instruments.
// Changes: the Transport pieces it needs are inlined from LabFlow src/io/transport.ts, and IDN strings say TestSequencer.
// Built-in simulated instruments (SIM::DMM, SIM::PSU, SIM::SCOPE). Seeded and deterministic.
// They speak a small SCPI subset through the same Transport interface as real instruments.

export interface Transport {
  write(data: string): Promise<void>;
  read(opts: { timeoutMs: number; termination: string }): Promise<string>;
  clear(): Promise<void>;
  close(): Promise<void>;
}

/** A read that got no complete reply in time. */
export class TimeoutError extends Error {
  override name = 'TimeoutError';
  constructor(message = 'No reply in time.') {
    super(message);
  }
}

/** The transport was closed while an operation was pending. */
export class ClosedError extends Error {
  override name = 'ClosedError';
  constructor(message = 'The connection is closed.') {
    super(message);
  }
}

export const SIM_MODELS = ['DMM', 'PSU', 'SCOPE'] as const;
export type SimModel = (typeof SIM_MODELS)[number];

/** SIM::DMM, SIM::PSU, SIM::SCOPE (any case); null for anything else. */
export function simModelOf(resource: string): SimModel | null {
  const m = /^SIM::(\w+)$/i.exec(resource.trim());
  const model = m?.[1].toUpperCase();
  return model && (SIM_MODELS as readonly string[]).includes(model) ? model as SimModel : null;
}

export const SIM_IDN: Record<SimModel, string> = {
  DMM: 'TestSequencer,SIM-DMM,0,1.0',
  PSU: 'TestSequencer,SIM-PSU,0,1.0',
  SCOPE: 'TestSequencer,SIM-SCOPE,0,1.0',
};
export const SIM_DESCRIPTION: Record<SimModel, string> = {
  DMM: 'Simulated digital multimeter',
  PSU: 'Simulated power supply',
  SCOPE: 'Simulated oscilloscope',
};

/** printf `%+.6E`: sign, one digit, six decimals, a signed two-digit exponent. */
export function formatSci(v: number): string {
  const [mant, exp] = Math.abs(v).toExponential(6).toUpperCase().split('E');
  const e = Number(exp);
  const sign = v < 0 ? '-' : '+';
  return `${sign}${mant}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}

/** mulberry32: a small, fast, seeded uniform generator in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normal sample N(mean, sd) from a uniform generator (Box-Muller). */
function gaussian(rand: () => number, mean: number, sd: number): number {
  const u1 = Math.max(rand(), Number.EPSILON);
  const u2 = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

const SCOPE_SAMPLES = 1000;
const SCOPE_FREQ_HZ = 1000;
const SCOPE_RATE_SPS = 100_000;

export class SimInstrument implements Transport {
  private replies: string[] = [];
  private errors: string[] = [];
  private waiter: { resolve(s: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;
  private closed = false;
  private rand: () => number;
  // PSU state
  private volts = 0;
  private amps = 0;
  private output = false;

  constructor(readonly model: SimModel, seed = 1) {
    this.rand = mulberry32(seed);
  }

  get idn(): string {
    return SIM_IDN[this.model];
  }

  async write(data: string): Promise<void> {
    if (this.closed) throw new ClosedError();
    // Each line is one program message; semicolons separate commands within it.
    for (const line of data.split(/\r?\n/)) {
      for (const cmd of line.split(';')) {
        const c = cmd.trim();
        if (c) this.execute(c);
      }
    }
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    if (this.closed) return Promise.reject(new ClosedError());
    const next = this.replies.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (this.waiter) return Promise.reject(new Error('Another read is already waiting on this connection.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new TimeoutError());
      }, Math.max(0, opts.timeoutMs));
      this.waiter = { resolve, reject, timer };
    });
  }

  async clear(): Promise<void> {
    this.replies = [];
  }

  async close(): Promise<void> {
    this.closed = true;
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(new ClosedError());
    }
  }

  private reply(text: string): void {
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(text);
    } else {
      this.replies.push(text);
    }
  }

  private execute(cmd: string): void {
    const up = cmd.toUpperCase();
    const [header, ...args] = up.split(/\s+/);
    const arg = args.join(' ');
    if (header === '*IDN?') return this.reply(this.idn);
    if (header === '*OPC?') return this.reply('1');
    if (header === '*RST') return this.reset();
    if (header === '*CLS') {
      this.errors = [];
      return;
    }
    if (/^SYST(EM)?:ERR(OR)?(:NEXT)?\?$/.test(header)) return this.reply(this.errors.shift() ?? '+0,"No error"');
    if (header === '*OPC' || header === '*WAI') return;
    const handled = this.model === 'DMM' ? this.dmm(header) : this.model === 'PSU' ? this.psu(header, arg) : this.scope(header);
    if (!handled) {
      this.errors.push('-113,"Undefined header"');
    }
  }

  private reset(): void {
    this.volts = 0;
    this.amps = 0;
    this.output = false;
  }

  private dmm(h: string): boolean {
    if (/^CONF(IGURE)?(:|$)/.test(h)) return true;
    if (/^(MEAS(URE)?:VOLT(AGE)?(:DC)?\?|READ\?)$/.test(h)) {
      this.reply(formatSci(gaussian(this.rand, 3.3, 0.002)));
      return true;
    }
    return false;
  }

  private psu(h: string, arg: string): boolean {
    const num = (s: string) => {
      const n = Number(s);
      if (!Number.isFinite(n)) {
        this.errors.push('-104,"Data type error"');
        return null;
      }
      return n;
    };
    if (/^(SOUR(CE)?:)?VOLT(AGE)?$/.test(h)) {
      const n = num(arg);
      if (n !== null) this.volts = n;
      return true;
    }
    if (/^(SOUR(CE)?:)?CURR(ENT)?$/.test(h)) {
      const n = num(arg);
      if (n !== null) this.amps = n;
      return true;
    }
    if (/^OUTP(UT)?(:STAT(E)?)?$/.test(h)) {
      if (arg === 'ON' || arg === '1') this.output = true;
      else if (arg === 'OFF' || arg === '0') this.output = false;
      else this.errors.push('-224,"Illegal parameter value"');
      return true;
    }
    if (/^(SOUR(CE)?:)?VOLT(AGE)?\?$/.test(h)) return this.reply(formatSci(this.volts)), true;
    if (/^(SOUR(CE)?:)?CURR(ENT)?\?$/.test(h)) return this.reply(formatSci(this.amps)), true;
    if (/^OUTP(UT)?(:STAT(E)?)?\?$/.test(h)) return this.reply(this.output ? '1' : '0'), true;
    if (/^MEAS(URE)?:VOLT(AGE)?(:DC)?\?$/.test(h)) return this.reply(formatSci(this.output ? this.volts : 0)), true;
    // No load is attached, so the measured current is zero.
    if (/^MEAS(URE)?:CURR(ENT)?(:DC)?\?$/.test(h)) return this.reply(formatSci(0)), true;
    return false;
  }

  private scope(h: string): boolean {
    // Set-up commands are accepted and have no effect: the waveform is always the same sine.
    if (/^:?(CHAN(NEL)?\d+:(SCAL(E)?|COUP(LING)?|DISP(LAY)?)|TIM(EBASE)?(:MAIN)?:SCAL(E)?|TRIG(GER)?(:EDGE?)?:(LEV(EL)?|SOUR(CE)?)|WAV(EFORM)?:(SOUR(CE)?|FORM(AT)?|MODE))$/.test(h)) return true;
    if (/^:?WAV(EFORM)?:XINC(REMENT)?\?$/.test(h)) return this.reply(formatSci(1 / SCOPE_RATE_SPS)), true;
    if (/^WAV(EFORM)?:DATA\?$/.test(h)) {
      const out: string[] = [];
      for (let n = 0; n < SCOPE_SAMPLES; n++) {
        out.push(formatSci(Math.sin((2 * Math.PI * SCOPE_FREQ_HZ * n) / SCOPE_RATE_SPS)));
      }
      this.reply(out.join(','));
      return true;
    }
    return false;
  }
}
