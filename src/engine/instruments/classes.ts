// Instrument class drivers (Task 22): DMM, oscilloscope, function generator, DC power supply and switch,
// as SCPI command sets over a session. They play the part of the IVI class drivers behind NI's IVI step
// types (NI docs: steps/ivi-*), for any instrument that speaks standard SCPI.

export interface Io {
  write(cmd: string): Promise<void>;
  query(cmd: string): Promise<string>;
}

export const num = (reply: string): number => {
  const n = Number(reply.trim().replace(/^"|"$/g, ''));
  if (!Number.isFinite(n)) throw new Error(`The instrument replied "${reply.trim()}", which is not a number.`);
  return n;
};
const val = (v: number | 'AUTO' | 'MIN' | 'MAX' | 'DEF') => (typeof v === 'number' ? String(v) : v);

// ---- DMM ----------------------------------------------------------------------------------------

export const DMM_FUNCTIONS = {
  DCVolts: 'VOLT:DC', ACVolts: 'VOLT:AC', DCCurrent: 'CURR:DC', ACCurrent: 'CURR:AC',
  '2WireRes': 'RES', '4WireRes': 'FRES', Frequency: 'FREQ', Period: 'PER', Temperature: 'TEMP',
} as const;
export type DmmFunction = keyof typeof DMM_FUNCTIONS;

export class Dmm {
  constructor(readonly io: Io) {}
  /** Range < 0 means auto range. */
  async configure(fn: DmmFunction, range = -1, resolution?: number): Promise<void> {
    const f = DMM_FUNCTIONS[fn];
    if (!f) throw new Error(`Unknown DMM function "${fn}".`);
    const r = range < 0 ? 'AUTO' : val(range);
    await this.io.write(`CONF:${f} ${r}${resolution !== undefined && range >= 0 ? `,${resolution}` : ''}`);
  }
  read(): Promise<number> { return this.io.query('READ?').then(num); }
  initiate(): Promise<void> { return this.io.write('INIT'); }
  fetch(): Promise<number> { return this.io.query('FETC?').then(num); }
  abort(): Promise<void> { return this.io.write('ABOR'); }
  softwareTrigger(): Promise<void> { return this.io.write('*TRG'); }
}

// ---- Oscilloscope -------------------------------------------------------------------------------

export class Scope {
  constructor(readonly io: Io) {}
  async configureChannel(ch: number, voltsPerDiv: number, coupling: 'AC' | 'DC' | 'GND' = 'DC'): Promise<void> {
    await this.io.write(`CHAN${ch}:SCAL ${voltsPerDiv};:CHAN${ch}:COUP ${coupling}`);
  }
  async configureTiming(secondsPerDiv: number): Promise<void> { await this.io.write(`TIM:SCAL ${secondsPerDiv}`); }
  async configureTrigger(source: number, level: number): Promise<void> { await this.io.write(`TRIG:EDGE:SOUR CHAN${source};:TRIG:EDGE:LEV ${level}`); }
  initiate(): Promise<void> { return this.io.write('SING'); }
  abort(): Promise<void> { return this.io.write('STOP'); }
  /** Reads a waveform (ASCII) from a channel: samples and the time between them. */
  async readWaveform(ch: number): Promise<{ y: number[]; dt: number }> {
    await this.io.write(`WAV:SOUR CHAN${ch};:WAV:FORM ASC`);
    const dt = num(await this.io.query('WAV:XINC?'));
    const data = await this.io.query('WAV:DATA?');
    return { y: data.replace(/^#\d+/, '').split(',').filter((s) => s.trim()).map(num), dt };
  }
}

// ---- Function generator -------------------------------------------------------------------------

export const FGEN_SHAPES = { Sine: 'SIN', Square: 'SQU', Triangle: 'TRI', Ramp: 'RAMP', DC: 'DC', Noise: 'NOIS' } as const;
export type FgenShape = keyof typeof FGEN_SHAPES;

export class Fgen {
  constructor(readonly io: Io) {}
  async configure(shape: FgenShape, frequency: number, amplitude: number, offset = 0, channel = 1): Promise<void> {
    const s = FGEN_SHAPES[shape];
    if (!s) throw new Error(`Unknown waveform "${shape}".`);
    const src = channel > 1 ? `SOUR${channel}:` : '';
    await this.io.write(`${src}FUNC ${s};:${src}FREQ ${frequency};:${src}VOLT ${amplitude};:${src}VOLT:OFFS ${offset}`);
  }
  output(on: boolean, channel = 1): Promise<void> { return this.io.write(`OUTP${channel > 1 ? channel : ''} ${on ? 'ON' : 'OFF'}`); }
  softwareTrigger(): Promise<void> { return this.io.write('*TRG'); }
}

// ---- DC power supply ----------------------------------------------------------------------------

export class PowerSupply {
  constructor(readonly io: Io) {}
  async configure(channel: number, volts: number, currentLimit: number, ovp?: number): Promise<void> {
    await this.io.write(`INST:NSEL ${channel}`);
    await this.io.write(`VOLT ${volts};:CURR ${currentLimit}`);
    if (ovp !== undefined && ovp > 0) await this.io.write(`VOLT:PROT ${ovp}`);
  }
  async output(channel: number, on: boolean): Promise<void> {
    await this.io.write(`INST:NSEL ${channel}`);
    await this.io.write(`OUTP ${on ? 'ON' : 'OFF'}`);
  }
  async measure(channel: number, what: 'Voltage' | 'Current'): Promise<number> {
    await this.io.write(`INST:NSEL ${channel}`);
    return num(await this.io.query(what === 'Current' ? 'MEAS:CURR?' : 'MEAS:VOLT?'));
  }
  initiate(): Promise<void> { return this.io.write('INIT'); }
  abort(): Promise<void> { return this.io.write('ABOR'); }
  softwareTrigger(): Promise<void> { return this.io.write('*TRG'); }
  async resetOutputProtection(channel: number): Promise<void> {
    await this.io.write(`INST:NSEL ${channel}`);
    await this.io.write('OUTP:PROT:CLE');
  }
}

// ---- Switch -------------------------------------------------------------------------------------

/** "101, 102" or "101:105" or "(@101,102)" as a SCPI channel list. */
export function channelList(spec: string): string {
  const s = spec.trim();
  if (/^\(@.*\)$/.test(s)) return s;
  return `(@${s.split(/[\s,]+/).filter(Boolean).join(',')})`;
}

export class Switch {
  constructor(readonly io: Io) {}
  connect(channels: string): Promise<void> { return this.io.write(`ROUT:CLOS ${channelList(channels)}`); }
  disconnect(channels: string): Promise<void> { return this.io.write(`ROUT:OPEN ${channelList(channels)}`); }
  disconnectAll(): Promise<void> { return this.io.write('ROUT:OPEN:ALL'); }
  async isConnected(channels: string): Promise<boolean[]> {
    return (await this.io.query(`ROUT:CLOS? ${channelList(channels)}`)).split(',').map((x) => x.trim() === '1');
  }
  configureScan(list: string): Promise<void> { return this.io.write(`ROUT:SCAN ${channelList(list)}`); }
  initiateScan(): Promise<void> { return this.io.write('INIT'); }
  abortScan(): Promise<void> { return this.io.write('ABOR'); }
  softwareTrigger(): Promise<void> { return this.io.write('*TRG'); }
  /** Waits until relays settle (operation complete). */
  async waitForDebounce(): Promise<void> { await this.io.query('*OPC?'); }
}
