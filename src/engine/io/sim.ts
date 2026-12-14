// Built-in simulated instruments (SIM::DMM, SIM::PSU, SIM::SCOPE, SIM::FGEN, SIM::SWITCH). Seeded and
// deterministic. They speak a small SCPI subset through the same Transport interface as real instruments.
// Copied from LabFlow (our own code); Test Sequencer adds the function generator, the switch matrix, and
// DMM triggering (INIT / FETC? / ABOR / *TRG) and PSU channel and protection commands for the class steps.
import { ClosedError, TimeoutError, type Transport } from './transport';
import type { SimModel } from './resource';

export const SIM_IDN: Record<SimModel, string> = {
  DMM: 'TestSequencer,SIM-DMM,0,1.0',
  PSU: 'TestSequencer,SIM-PSU,0,1.0',
  SCOPE: 'TestSequencer,SIM-SCOPE,0,1.0',
  FGEN: 'TestSequencer,SIM-FGEN,0,1.0',
  SWITCH: 'TestSequencer,SIM-SWITCH,0,1.0',
};

export const SIM_DESCRIPTION: Record<SimModel, string> = {
  DMM: 'Simulated digital multimeter',
  PSU: 'Simulated power supply',
  SCOPE: 'Simulated oscilloscope',
  FGEN: 'Simulated function generator',
  SWITCH: 'Simulated switch matrix',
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
  private channel = 1;
  private protTripped = false;
  // DMM trigger state
  private dmmFunc = 'VOLT:DC';
  private initiated = false;
  // FGEN state
  private fgen = { func: 'SIN', freq: 1000, ampl: 1, offs: 0, out: false };
  // SWITCH state: closed channels ("101" = card 1, row 0, column 1)
  private closedCh = new Set<string>();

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
    const up = cmd.toUpperCase().replace(/^:/, ''); // a leading colon resets the SCPI path to the root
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
    if (header === '*TRG') return; // software trigger: the simulators measure on INIT already
    const handled = this.model === 'DMM' ? this.dmm(header, arg) : this.model === 'PSU' ? this.psu(header, arg)
      : this.model === 'FGEN' ? this.fgenCmd(header, arg) : this.model === 'SWITCH' ? this.switchCmd(header, arg) : this.scope(header);
    if (!handled) {
      this.errors.push('-113,"Undefined header"');
    }
  }

  private reset(): void {
    this.volts = 0;
    this.amps = 0;
    this.output = false;
    this.protTripped = false;
    this.initiated = false;
    this.fgen = { func: 'SIN', freq: 1000, ampl: 1, offs: 0, out: false };
    this.closedCh.clear();
  }

  /** A DMM reading for the configured function: 3.3 V DC, 0.5 V AC, 1 kOhm, 10 mA. */
  private dmmReading(): number {
    const f = this.dmmFunc;
    if (/^VOLT(AGE)?:AC/.test(f)) return gaussian(this.rand, 0.5, 0.001);
    if (/^(RES|FRES)/.test(f)) return gaussian(this.rand, 1000, 0.05);
    if (/^CURR/.test(f)) return gaussian(this.rand, 0.01, 0.00001);
    return gaussian(this.rand, 3.3, 0.002);
  }

  private dmm(h: string, arg: string): boolean {
    const conf = /^CONF(IGURE)?:(.+)$/.exec(h);
    if (conf) { this.dmmFunc = conf[2]; return true; }
    if (/^CONF(IGURE)?$/.test(h)) return true;
    if (/^(SENS(E)?:)?FUNC(TION)?$/.test(h)) { this.dmmFunc = arg.replace(/"/g, ''); return true; }
    if (/^(SENS(E)?:)?.*:(RANG(E)?|NPLC|RES(OLUTION)?)(:AUTO)?$/.test(h) || /^TRIG(GER)?:/.test(h) || /^SAMP(LE)?:/.test(h)) return true;
    if (h === 'INIT' || h === 'INIT:IMM' || h === 'INITIATE') { this.initiated = true; return true; }
    if (h === 'ABOR' || h === 'ABORT') { this.initiated = false; return true; }
    if (/^FETC(H)?\?$/.test(h)) {
      if (!this.initiated) { this.errors.push('-230,"Data corrupt or stale"'); return true; }
      this.initiated = false;
      this.reply(formatSci(this.dmmReading()));
      return true;
    }
    const meas = /^MEAS(URE)?:(.+)\?$/.exec(h);
    if (meas) { this.dmmFunc = meas[2]; this.reply(formatSci(this.dmmReading())); return true; }
    if (h === 'READ?') { this.reply(formatSci(this.dmmReading())); return true; }
    if (/^(SENS(E)?:)?FUNC(TION)?\?$/.test(h)) { this.reply(`"${this.dmmFunc}"`); return true; }
    return false;
  }

  private fgenCmd(h: string, arg: string): boolean {
    const n = Number(arg);
    if (/^(SOUR(CE)?\d?:)?FUNC(TION)?(:SHAP(E)?)?$/.test(h)) { this.fgen.func = arg.slice(0, 3); return true; }
    if (/^(SOUR(CE)?\d?:)?FREQ(UENCY)?$/.test(h) && Number.isFinite(n)) { this.fgen.freq = n; return true; }
    if (/^(SOUR(CE)?\d?:)?VOLT(AGE)?(:AMPL(ITUDE)?)?$/.test(h) && Number.isFinite(n)) { this.fgen.ampl = n; return true; }
    if (/^(SOUR(CE)?\d?:)?VOLT(AGE)?:OFFS(ET)?$/.test(h) && Number.isFinite(n)) { this.fgen.offs = n; return true; }
    if (/^OUTP(UT)?\d?(:STAT(E)?)?$/.test(h)) { this.fgen.out = arg === 'ON' || arg === '1'; return true; }
    if (/^(SOUR(CE)?\d?:)?FUNC(TION)?\?$/.test(h)) return this.reply(this.fgen.func), true;
    if (/^(SOUR(CE)?\d?:)?FREQ(UENCY)?\?$/.test(h)) return this.reply(formatSci(this.fgen.freq)), true;
    if (/^(SOUR(CE)?\d?:)?VOLT(AGE)?\?$/.test(h)) return this.reply(formatSci(this.fgen.ampl)), true;
    if (/^(SOUR(CE)?\d?:)?VOLT(AGE)?:OFFS(ET)?\?$/.test(h)) return this.reply(formatSci(this.fgen.offs)), true;
    if (/^OUTP(UT)?\d?(:STAT(E)?)?\?$/.test(h)) return this.reply(this.fgen.out ? '1' : '0'), true;
    if (/^(INIT|ABOR(T)?|TRIG(GER)?(:SOUR(CE)?)?)$/.test(h)) return true;
    return false;
  }

  /** Channel lists: (@101,102,201:205). */
  private channels(arg: string): string[] {
    const m = /\(@([^)]*)\)/.exec(arg);
    if (!m) { this.errors.push('-224,"Illegal parameter value"'); return []; }
    const out: string[] = [];
    for (const part of m[1].split(',')) {
      const [a, b] = part.trim().split(':');
      if (b === undefined) { if (a) out.push(a); continue; }
      for (let i = Number(a); i <= Number(b); i++) out.push(String(i));
    }
    return out;
  }

  private switchCmd(h: string, arg: string): boolean {
    if (/^ROUT(E)?:CLOS(E)?$/.test(h)) { for (const c of this.channels(arg)) this.closedCh.add(c); return true; }
    if (/^ROUT(E)?:OPEN:ALL$/.test(h)) { this.closedCh.clear(); return true; }
    if (/^ROUT(E)?:OPEN$/.test(h)) { for (const c of this.channels(arg)) this.closedCh.delete(c); return true; }
    if (/^ROUT(E)?:CLOS(E)?\?$/.test(h)) return this.reply(this.channels(arg).map((c) => (this.closedCh.has(c) ? '1' : '0')).join(',')), true;
    if (/^ROUT(E)?:OPEN\?$/.test(h)) return this.reply(this.channels(arg).map((c) => (this.closedCh.has(c) ? '0' : '1')).join(',')), true;
    if (/^ROUT(E)?:CLOS(E)?:STAT(E)?\?$/.test(h)) return this.reply(`(@${[...this.closedCh].sort().join(',')})`), true;
    if (/^ROUT(E)?:SCAN$/.test(h) || /^(INIT|ABOR(T)?|TRIG(GER)?(:.*)?)$/.test(h)) return true;
    return false;
  }

  private psu(h: string, arg: string): boolean {
    if (/^INST(RUMENT)?(:NSEL(ECT)?|:SEL(ECT)?)?$/.test(h)) { this.channel = Number(arg.replace(/\D/g, '')) || 1; return true; }
    if (/^INST(RUMENT)?(:NSEL(ECT)?)?\?$/.test(h)) return this.reply(String(this.channel)), true;
    if (/^OUTP(UT)?:PROT(ECTION)?:CLE(AR)?$/.test(h)) { this.protTripped = false; return true; }
    if (/^OUTP(UT)?:PROT(ECTION)?:TRIP(PED)?\?$/.test(h)) return this.reply(this.protTripped ? '1' : '0'), true;
    if (/^(SOUR(CE)?:)?(VOLT(AGE)?|CURR(ENT)?):PROT(ECTION)?(:LEV(EL)?|:STAT(E)?)?$/.test(h)) return true;
    if (/^(INIT|ABOR(T)?|TRIG(GER)?(:SOUR(CE)?)?|(SOUR(CE)?:)?(VOLT|CURR)(AGE|ENT)?:TRIG(GERED)?)$/.test(h)) return true;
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
    if (/^(SING(LE)?|STOP|RUN|DIG(ITIZE)?)$/.test(h)) return true;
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
