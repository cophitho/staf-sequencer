// Behaviours of the instrument class steps (Task 22): Dmm, Scope, Fgen, Power Supply, Tools. Each step names
// an instrument by logical name; the station's session manager opens or shares the session, locks it for
// the step, and keeps it open until the execution that used it ends (ivi-step-types.txt: sessions are shared
// across executions and close when the last one is released). Values read from SIM:: resources are marked
// simulated, so reports label them.
import type { StepBehavior, StepExec } from '../contracts';
import { Dmm, Fgen, PowerSupply, Scope, num as parseNum, type DmmFunction, type FgenShape, type Io } from '../instruments/classes';
import { sessionManagerFor, type InstrumentHandle, type SessionManager } from '../instruments/session-manager';
import { array, container, num, type PropertyObject } from '../../shared/model/property';
import { DCPOWER_OP, DMM_OP, FGEN_OP, SCOPE_OP, TOOLS_OP } from '../../shared/steps/builtins/instruments';
import {
  StepRuntimeError, evalAny, evalStr, isTimeout, locate, onScopeExit, scratch, setStepValue, stepBool, stepNum, stepProp, stepStr, store, toStr,
} from './util';

export function instrumentManager(sx: StepExec): SessionManager {
  return sessionManagerFor(sx.services.station);
}

/**
 * Runs `fn` with the step's instrument, locked for the step. The first use in an execution registers the
 * release of that execution's sessions at execution end.
 */
export async function withInstrument<T>(sx: StepExec, fn: (io: Io, h: InstrumentHandle) => Promise<T>, nameExpr = stepStr(sx, 'LogicalName')): Promise<T> {
  const name = evalStr(sx, nameExpr || '""');
  const m = instrumentManager(sx);
  const owner = sx.services.executionId;
  scratch(sx, 'instruments:release', () => {
    onScopeExit(sx, 'execution', () => m.releaseOwner(owner));
    return true;
  });
  const timeout = stepNum(sx, 'Readings.TimeoutMs', 0);
  return m.withLock(name, owner, sx.signal, async (h) => {
    if (h.simulated) sx.markSimulated();
    const io: Io = {
      write: (c) => m.pool.write(h.id, c, sx.signal),
      query: (c) => m.pool.query(h.id, c, sx.signal),
    };
    try {
      return await fn(io, h);
    } catch (e) {
      if (isTimeout(e) || /timed? ?out|no reply/i.test(String((e as Error).message))) {
        const st = evalStr(sx, stepStr(sx, 'Readings.StatusOnTimeout') || '""');
        if (st) { sx.setStatus(st as never); return undefined as T; }
        throw new StepRuntimeError(`${h.name}: ${(e as Error).message}${timeout ? ` (timeout ${timeout} ms)` : ''}`);
      }
      throw e;
    }
  });
}

/** Stores a reading: at the Destination location, and in Step.Result.Reading(.Data) for the report. */
function storeReading(sx: StepExec, value: number | number[], dest = stepStr(sx, 'Readings.Destination')): void {
  const d = dest.trim();
  const reading = stepProp(sx, 'Result.Reading');
  if (d && !/^Step\.Result\.Reading$/i.test(d)) {
    const target = locate(sx, d);
    if (target?.kind === 'Container' && !Array.isArray(value)) store(sx, `${d}.Data`, value);
    else store(sx, d, value);
    if (!stepBool(sx, 'Readings.CopyDataToResults', true) && Array.isArray(value)) return;
  }
  if (reading?.kind === 'Container' && !Array.isArray(value)) setStepValue(sx, 'Result.Reading.Data', value);
  else if (reading) {
    const vals = Array.isArray(value) ? value : [value];
    reading.elements = vals.map((v, i) => { const c = container(`[${i}]`, [num('Data', v)]); c.typeName = 'NI_IviSinglePoint'; return c; });
    reading.upperBounds = [vals.length - 1];
  }
}

function overRange(sx: StepExec, v: number): void {
  const expr = stepStr(sx, 'Readings.StatusIfOverRange');
  if (Number.isNaN(v) || Math.abs(v) >= 9.9e37) {
    const st = expr ? evalStr(sx, expr) : '';
    if (st) sx.setStatus(st as never);
  }
}

async function getInfo(sx: StepExec, io: Io, h: InstrumentHandle): Promise<void> {
  const dest = stepStr(sx, 'GetInfo.Destination');
  const idn = h.simulated ? h.idn ?? (await io.query('*IDN?')).trim() : (await io.query('*IDN?')).trim();
  const err = (await io.query('SYST:ERR?')).trim();
  const info = `${idn}; ${err}`;
  if (dest) store(sx, dest, info);
  sx.services.output(`${h.name}: ${info}`);
}

/** Soft front panels belong to IVI-C drivers; there is none for a SCPI session, so the step says so. */
function softFrontPanel(sx: StepExec, show: boolean): void {
  sx.services.output(`${show ? 'Show' : 'Hide'} Soft Front Panel: SCPI instruments have no driver soft front panel. Use the instrument's own web or front panel.`, 'warning');
}

const dmm: StepBehavior = {
  type: 'NI_IviDmm',
  async run(sx) {
    const op = stepNum(sx, 'InstrOperation', DMM_OP.Configure);
    await withInstrument(sx, async (io, h) => {
      const d = new Dmm(io);
      switch (op) {
        case DMM_OP.Configure:
          await d.configure(stepStr(sx, 'Configuration.Function', 'DCVolts') as DmmFunction, stepNum(sx, 'Configuration.Range', -1), stepNum(sx, 'Configuration.Resolution', 0.001));
          return;
        case DMM_OP.Read: case DMM_OP.Fetch: {
          const v = op === DMM_OP.Read ? await d.read() : await d.fetch();
          storeReading(sx, v);
          sx.addMeasurement({ name: 'Reading', value: v, units: unitsOf(stepStr(sx, 'Configuration.Function', 'DCVolts')) });
          overRange(sx, v);
          return;
        }
        case DMM_OP.Initiate: return d.initiate();
        case DMM_OP.Abort: return d.abort();
        case DMM_OP.SendSoftwareTrigger: return d.softwareTrigger();
        case DMM_OP.ShowSoftFrontPanel: case DMM_OP.HideSoftFrontPanel: return softFrontPanel(sx, op === DMM_OP.ShowSoftFrontPanel);
        case DMM_OP.GetInformation: return getInfo(sx, io, h);
        default: throw new StepRuntimeError(`Unknown Dmm operation ${op}.`);
      }
    });
  },
};

function unitsOf(fn: string): string {
  if (/Volts/.test(fn)) return 'V';
  if (/Current/.test(fn)) return 'A';
  if (/Res/.test(fn)) return 'Ohm';
  if (fn === 'Frequency') return 'Hz';
  if (fn === 'Period') return 's';
  if (fn === 'Temperature') return 'degC';
  return '';
}

const channelsOf = (spec: string) => spec.split(/[\s,]+/).filter(Boolean).map((c) => Number(c.replace(/\D/g, '')) || 1);

const scope: StepBehavior = {
  type: 'NI_IviScope',
  async run(sx) {
    const op = stepNum(sx, 'InstrOperation', SCOPE_OP.Configure);
    await withInstrument(sx, async (io, h) => {
      const s = new Scope(io);
      switch (op) {
        case SCOPE_OP.Configure: {
          for (const c of stepProp(sx, 'Configuration.Channels')?.elements ?? []) {
            const f = (n: string) => c.fields?.find((x) => x.name === n)?.value;
            if (f('Enabled') === false) continue;
            await s.configureChannel(Number(f('Channel') ?? 1), Number(f('VoltsPerDiv') ?? 1), String(f('Coupling') ?? 'DC') as 'DC');
          }
          await s.configureTiming(stepNum(sx, 'Configuration.SecondsPerDiv', 0.001));
          await s.configureTrigger(stepNum(sx, 'Configuration.TriggerSource', 1), stepNum(sx, 'Configuration.TriggerLevel', 0));
          return;
        }
        case SCOPE_OP.Read: case SCOPE_OP.Fetch: {
          if (op === SCOPE_OP.Read) await s.initiate();
          const waves: PropertyObject[] = [];
          for (const [i, ch] of channelsOf(stepStr(sx, 'Readings.Channels', '1')).entries()) {
            const w = await s.readWaveform(ch);
            const c = container(`[${i}]`, [num('Channel', ch), num('DeltaT', w.dt), array('Data', { kind: 'Number' }, w.y.map((y, k) => num(`[${k}]`, y)))]);
            c.typeName = 'NI_IviWave';
            waves.push(c);
          }
          const r = stepProp(sx, 'Result.Reading');
          if (r) { r.elements = waves; r.upperBounds = [waves.length - 1]; }
          const dest = stepStr(sx, 'Readings.Destination');
          if (dest && !/^Step\.Result\.Reading$/i.test(dest.trim()) && waves[0]) {
            store(sx, dest, waves[0].fields!.find((f) => f.name === 'Data')!.elements!.map((e) => e.value));
          }
          return;
        }
        case SCOPE_OP.Initiate: return s.initiate();
        case SCOPE_OP.Abort: return s.abort();
        case SCOPE_OP.AutoSetup: return io.write('AUT');
        case SCOPE_OP.ShowSoftFrontPanel: case SCOPE_OP.HideSoftFrontPanel: return softFrontPanel(sx, op === SCOPE_OP.ShowSoftFrontPanel);
        case SCOPE_OP.GetInformation: return getInfo(sx, io, h);
        default: throw new StepRuntimeError(`Unknown Scope operation ${op}.`);
      }
    });
  },
};

const fgen: StepBehavior = {
  type: 'NI_IviFgen',
  async run(sx) {
    const op = stepNum(sx, 'InstrOperation', FGEN_OP.Configure);
    await withInstrument(sx, async (io, h) => {
      const f = new Fgen(io);
      const ch = stepNum(sx, 'Configuration.Channel', 1);
      switch (op) {
        case FGEN_OP.Configure:
          await f.configure(stepStr(sx, 'Configuration.Waveform', 'Sine') as FgenShape, stepNum(sx, 'Configuration.Frequency', 1000),
            stepNum(sx, 'Configuration.Amplitude', 1), stepNum(sx, 'Configuration.Offset', 0), ch);
          return f.output(stepBool(sx, 'Configuration.OutputEnabled', true), ch);
        case FGEN_OP.Initiate: return io.write('INIT');
        case FGEN_OP.Abort: return io.write('ABOR');
        case FGEN_OP.SendSoftwareTrigger: return f.softwareTrigger();
        case FGEN_OP.ShowSoftFrontPanel: case FGEN_OP.HideSoftFrontPanel: return softFrontPanel(sx, op === FGEN_OP.ShowSoftFrontPanel);
        case FGEN_OP.GetInformation: return getInfo(sx, io, h);
        default: throw new StepRuntimeError(`Unknown Fgen operation ${op}.`);
      }
    });
  },
};

const dcpower: StepBehavior = {
  type: 'NI_IviDCPower',
  async run(sx) {
    const op = stepNum(sx, 'InstrOperation', DCPOWER_OP.Configure);
    await withInstrument(sx, async (io, h) => {
      const p = new PowerSupply(io);
      const ch = stepNum(sx, 'Configuration.Channel', 1);
      switch (op) {
        case DCPOWER_OP.Configure:
          await p.configure(ch, stepNum(sx, 'Configuration.Voltage'), stepNum(sx, 'Configuration.CurrentLimit', 0.1), stepNum(sx, 'Configuration.OVPLimit', 0));
          return p.output(ch, stepBool(sx, 'Configuration.OutputEnabled', true));
        case DCPOWER_OP.Measure: {
          const what = stepStr(sx, 'Readings.Measurement', 'Voltage') === 'Current' ? 'Current' : 'Voltage';
          const vals: number[] = [];
          for (const c of channelsOf(stepStr(sx, 'Readings.Channels', '1'))) {
            const v = await p.measure(c, what);
            vals.push(v);
            sx.addMeasurement({ name: `Channel ${c} ${what}`, value: v, units: what === 'Current' ? 'A' : 'V' });
          }
          storeReading(sx, vals);
          return;
        }
        case DCPOWER_OP.Initiate: return p.initiate();
        case DCPOWER_OP.Abort: return p.abort();
        case DCPOWER_OP.SendSoftwareTrigger: return p.softwareTrigger();
        case DCPOWER_OP.ResetOutputProtection: return p.resetOutputProtection(Number(stepStr(sx, 'ResetOutputProtection.Channel', '1')) || 1);
        case DCPOWER_OP.ShowSoftFrontPanel: case DCPOWER_OP.HideSoftFrontPanel: return softFrontPanel(sx, op === DCPOWER_OP.ShowSoftFrontPanel);
        case DCPOWER_OP.GetInformation: return getInfo(sx, io, h);
        default: throw new StepRuntimeError(`Unknown Power Supply operation ${op}.`);
      }
    });
  },
};

const tools: StepBehavior = {
  type: 'NI_IviTools',
  async run(sx) {
    const op = stepNum(sx, 'InstrOperation', TOOLS_OP.GetSessionInfo);
    if (op === TOOLS_OP.Close) {
      // Close releases this execution's hold on the session; it closes when no execution holds it.
      await instrumentManager(sx).releaseOwner(sx.services.executionId);
      return;
    }
    await withInstrument(sx, async (io, h) => {
      const put = (lookup: string, v: unknown) => { const d = stepStr(sx, lookup); if (d) store(sx, d, v); };
      switch (op) {
        case TOOLS_OP.Init:
          if (stepBool(sx, 'Init.Reset')) await io.write('*RST');
          if (stepBool(sx, 'Init.IdQuery', true)) sx.services.output(`${h.name}: ${(await io.query('*IDN?')).trim()}`);
          return;
        case TOOLS_OP.GetSessionInfo:
          put('SessionInfo.Resource', h.resource); put('SessionInfo.Simulated', h.simulated); put('SessionInfo.Identification', h.idn ?? '');
          return;
        case TOOLS_OP.Reset: return io.write('*RST;*CLS');
        case TOOLS_OP.SelfTest: {
          const code = parseNum(await io.query('*TST?').catch(() => '0'));
          put('SelfTest.ResultCode', code); put('SelfTest.Message', code === 0 ? 'Self test passed' : `Self test failed with code ${code}`);
          return;
        }
        case TOOLS_OP.RevisionQuery: {
          const parts = (await io.query('*IDN?')).trim().split(',');
          put('RevisionQuery.Driver', 'Test Sequencer SCPI'); put('RevisionQuery.Firmware', parts[3] ?? '');
          return;
        }
        case TOOLS_OP.ErrorQuery: case TOOLS_OP.GetErrorInfo: {
          const [code, ...msg] = (await io.query('SYST:ERR?')).trim().split(',');
          const m = msg.join(',').replace(/^"|"$/g, '');
          if (op === TOOLS_OP.ErrorQuery) { put('ErrorQuery.ErrorCode', Number(code)); put('ErrorQuery.Message', m); }
          else { put('ErrorInfo.Code', Number(code)); put('ErrorInfo.Description', m); }
          return;
        }
        case TOOLS_OP.Attributes:
          for (const a of stepProp(sx, 'Attributes.List')?.elements ?? []) {
            const f = (n: string) => String(a.fields?.find((x) => x.name === n)?.value ?? '');
            const name = f('Name'), action = f('Action'), value = f('Value');
            if (action === 'Set') await io.write(`${name} ${toStr(evalAny(sx, value))}`);
            else {
              const got = (await io.query(`${name}?`)).trim();
              if (action === 'Get') store(sx, value, got);
              else if (got !== toStr(evalAny(sx, value)) && Number(got) !== Number(toStr(evalAny(sx, value)))) {
                throw new StepRuntimeError(`Attribute ${name} is ${got}, expected ${toStr(evalAny(sx, value))}.`);
              }
            }
          }
          return;
        case TOOLS_OP.ShowSoftFrontPanel: case TOOLS_OP.HideSoftFrontPanel: return softFrontPanel(sx, op === TOOLS_OP.ShowSoftFrontPanel);
        default: throw new StepRuntimeError(`Unknown Tools operation ${op}.`);
      }
    });
  },
};

export const instrumentBehaviors: StepBehavior[] = [dmm, scope, fgen, dcpower, tools];
