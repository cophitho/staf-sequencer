// DAQ class step types: Analog Input, Analog Output, Digital I/O, Counter/Timer, and Task Control.
// Supports stateful SIM::DAQ simulation and Windows NI-DAQmx (nicaiu.dll via koffi).
import { register } from '../catalog';
import { container, num, str } from '../../model/property';
import { defineStepType, exprProp } from './custom';

export const DAQ_ANALOG_INPUT = defineStepType({
  type: 'STAF_DaqAnalogInput',
  displayName: 'DAQ Analog Input',
  category: 'DAQ',
  editTabs: ['DAQ Settings'],
  description: 'Reads voltage sample(s) from a DAQ analog input channel (SIM::DAQ/ai0 or NI-DAQmx Dev1/ai0).',
  result: () => [container('Reading', [num('Data', 0)])],
  props: () => [
    str('DeviceChannel', 'SIM::DAQ/ai0'),
    num('MinVal', -10),
    num('MaxVal', 10),
    num('SampleRate', 1000),
    num('SampleCount', 1),
    str('TerminalConfig', 'RSE'),
    exprProp('Destination', 'Step.Result.Reading'),
  ],
});

export const DAQ_ANALOG_OUTPUT = defineStepType({
  type: 'STAF_DaqAnalogOutput',
  displayName: 'DAQ Analog Output',
  category: 'DAQ',
  editTabs: ['DAQ Settings'],
  description: 'Writes a DC voltage to a DAQ analog output channel (SIM::DAQ/ao0 or NI-DAQmx Dev1/ao0).',
  props: () => [
    str('DeviceChannel', 'SIM::DAQ/ao0'),
    exprProp('VoltageExpr', '0'),
    num('MinVal', -10),
    num('MaxVal', 10),
  ],
});

export const DAQ_DIGITAL_IO = defineStepType({
  type: 'STAF_DaqDigitalIO',
  displayName: 'DAQ Digital I/O',
  category: 'DAQ',
  editTabs: ['DAQ Settings'],
  description: 'Reads or writes a digital I/O port value (SIM::DAQ/port0 or NI-DAQmx Dev1/port0).',
  result: () => [container('Reading', [num('Data', 0)])],
  props: () => [
    str('DeviceChannel', 'SIM::DAQ/port0'),
    str('Direction', 'Read'),
    exprProp('WriteValueExpr', '0'),
    exprProp('Destination', 'Step.Result.Reading'),
  ],
});

export const DAQ_COUNTER = defineStepType({
  type: 'STAF_DaqCounter',
  displayName: 'DAQ Counter / Timer',
  category: 'DAQ',
  editTabs: ['DAQ Settings'],
  description: 'Reads frequency (Hz), edge count, or pulse width (s) from a DAQ counter channel.',
  result: () => [container('Reading', [num('Data', 0)])],
  props: () => [
    str('DeviceChannel', 'SIM::DAQ/ctr0'),
    str('Mode', 'Frequency'),
    num('TimeoutMs', 2000),
    exprProp('Destination', 'Step.Result.Reading'),
  ],
});

export const DAQ_TASK = defineStepType({
  type: 'STAF_DaqTask',
  displayName: 'DAQ Task Control',
  category: 'DAQ',
  editTabs: ['DAQ Settings'],
  description: 'Runs SelfTest, ResetDevice, ClearAll, or GetDeviceInfo on a DAQ device.',
  props: () => [
    str('DeviceName', 'SIM::DAQ'),
    str('Operation', 'SelfTest'),
    exprProp('Destination', 'Step.Result.ReportText'),
  ],
});

export const DAQ_TYPES = [DAQ_ANALOG_INPUT, DAQ_ANALOG_OUTPUT, DAQ_DIGITAL_IO, DAQ_COUNTER, DAQ_TASK];
for (const t of DAQ_TYPES) register(t);
