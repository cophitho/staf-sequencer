// Engine behaviors for DAQ class steps (STAF_DaqAnalogInput, STAF_DaqAnalogOutput,
// STAF_DaqDigitalIO, STAF_DaqCounter, STAF_DaqTask).
import type { StepBehavior, StepExec } from '../contracts';
import { isSimDaq, niDaqmx, simDaq } from '../instruments/daq';
import { evalNum, locate, setStepValue, stepNum, stepStr, store } from './util';

function storeReading(sx: StepExec, val: number | string): void {
  const dest = stepStr(sx, 'Destination').trim();
  if (dest && !/^Step\.Result\.Reading$/i.test(dest)) {
    const target = locate(sx, dest);
    if (target?.kind === 'Container') store(sx, `${dest}.Data`, val);
    else store(sx, dest, val);
  }
  if (typeof val === 'number') setStepValue(sx, 'Result.Reading.Data', val);
  else setStepValue(sx, 'Result.ReportText', val);
}

const daqAi: StepBehavior = {
  type: 'STAF_DaqAnalogInput',
  async run(sx) {
    const ch = stepStr(sx, 'DeviceChannel') || 'SIM::DAQ/ai0';
    const minVal = stepNum(sx, 'MinVal', -10);
    const maxVal = stepNum(sx, 'MaxVal', 10);
    const count = stepNum(sx, 'SampleCount', 1);
    const sim = isSimDaq(ch);
    if (sim) sx.markSimulated();
    const samples = sim ? simDaq.readAnalog(ch, count) : niDaqmx.readAnalog(ch, minVal, maxVal, count);
    const avg = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
    storeReading(sx, avg);
  },
};

const daqAo: StepBehavior = {
  type: 'STAF_DaqAnalogOutput',
  async run(sx) {
    const ch = stepStr(sx, 'DeviceChannel') || 'SIM::DAQ/ao0';
    const voltage = evalNum(sx, stepStr(sx, 'VoltageExpr') || '0');
    const minVal = stepNum(sx, 'MinVal', -10);
    const maxVal = stepNum(sx, 'MaxVal', 10);
    const sim = isSimDaq(ch);
    if (sim) {
      sx.markSimulated();
      simDaq.writeAnalog(ch, voltage);
    } else {
      niDaqmx.writeAnalog(ch, voltage, minVal, maxVal);
    }
  },
};

const daqDio: StepBehavior = {
  type: 'STAF_DaqDigitalIO',
  async run(sx) {
    const ch = stepStr(sx, 'DeviceChannel') || 'SIM::DAQ/port0';
    const dir = (stepStr(sx, 'Direction') || 'Read').toLowerCase();
    const sim = isSimDaq(ch);
    if (sim) sx.markSimulated();
    if (dir === 'write') {
      const val = evalNum(sx, stepStr(sx, 'WriteValueExpr') || '0');
      if (sim) simDaq.writeDigital(ch, val);
      else niDaqmx.writeDigital(ch, val);
      storeReading(sx, Math.floor(val) >>> 0);
    } else {
      const val = sim ? simDaq.readDigital(ch) : niDaqmx.readDigital(ch);
      storeReading(sx, val);
    }
  },
};

const daqCtr: StepBehavior = {
  type: 'STAF_DaqCounter',
  async run(sx) {
    const ch = stepStr(sx, 'DeviceChannel') || 'SIM::DAQ/ctr0';
    const mode = stepStr(sx, 'Mode') || 'Frequency';
    if (!isSimDaq(ch)) {
      throw new Error('Hardware counter/timer timing requires NI-DAQmx counter task setup; use SIM::DAQ/ctr0 for simulation.');
    }
    sx.markSimulated();
    const reading = simDaq.readCounter(ch, mode);
    storeReading(sx, reading);
  },
};

const daqTask: StepBehavior = {
  type: 'STAF_DaqTask',
  async run(sx) {
    const dev = stepStr(sx, 'DeviceName') || 'SIM::DAQ';
    const op = stepStr(sx, 'Operation') || 'SelfTest';
    const sim = isSimDaq(dev);
    if (sim) sx.markSimulated();
    const msg = sim ? simDaq.taskOp(dev, op) : niDaqmx.taskOp(dev, op);
    storeReading(sx, msg);
  },
};

export const daqBehaviors: StepBehavior[] = [daqAi, daqAo, daqDio, daqCtr, daqTask];
