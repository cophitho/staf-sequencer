// Instrument class step types (Task 22): Dmm, Scope, Fgen, Power Supply and Tools, after NI's IVI step types
// (NI docs: steps/{ivi-step-types,dmm-step,scope-step,fgen-step,power-supply-step,tools-step}.txt).
// The documented step properties are kept: LogicalName, InstrOperation, SettingsSource, Configuration,
// Readings, GetInfo, Result.Reading. Test Sequencer drives the classes with standard SCPI instead of IVI-C
// drivers, so the subproperties of Configuration and Readings are ours (NI documents only the dialog
// fields) and name the dialog options. The file type names (NI_IviDmm ...) are ours as well.
import { register } from '../catalog';
import { array, bool, container, num, str, type PropertyObject } from '../../model/property';
import { defineStepType, exprProp } from './custom';

export const DMM_OP = { Configure: 0, ShowSoftFrontPanel: 1, HideSoftFrontPanel: 2, Read: 3, Initiate: 4, Fetch: 5, Abort: 6, SendSoftwareTrigger: 7, GetInformation: 8 } as const;
export const SCOPE_OP = { Configure: 0, ShowSoftFrontPanel: 1, HideSoftFrontPanel: 2, Read: 3, Initiate: 4, Fetch: 5, Abort: 6, AutoSetup: 7, GetInformation: 8 } as const;
export const FGEN_OP = { Configure: 0, ShowSoftFrontPanel: 1, HideSoftFrontPanel: 2, Initiate: 3, Abort: 4, SendSoftwareTrigger: 5, GetInformation: 6 } as const;
export const DCPOWER_OP = { Configure: 0, ShowSoftFrontPanel: 1, HideSoftFrontPanel: 2, Measure: 3, Initiate: 4, Abort: 5, SendSoftwareTrigger: 6, ResetOutputProtection: 7, GetInformation: 8 } as const;
export const TOOLS_OP = {
  GetSessionInfo: 0, ShowSoftFrontPanel: 1, HideSoftFrontPanel: 2, Init: 3, Close: 4, Reset: 5, SelfTest: 6,
  RevisionQuery: 7, ErrorQuery: 8, GetErrorInfo: 9, Attributes: 10,
} as const;

const typed = (p: PropertyObject, typeName: string) => { p.typeName = typeName; return p; };
const common = () => [exprProp('LogicalName', '""'), num('InstrOperation', 0), str('SettingsSource', '')];
const singlePoint = () => typed(container('Reading', [num('Data', 0)]), 'NI_IviSinglePoint');
const sfp = () => typed(container('SoftFrontPanel', [bool('WaitForClose', false)]), 'NI_IviSoftFrontPanel');
const getInfo = () => container('GetInfo', [exprProp('Destination', '')]);
/** Read/Fetch settings: where the value goes and how timeouts and over-range set the status. */
const readings = (typeName: string, extra: PropertyObject[] = []) => typed(container('Readings', [
  exprProp('Destination', 'Step.Result.Reading'), num('TimeoutMs', 5000), exprProp('StatusOnTimeout', ''),
  exprProp('StatusIfOverRange', ''), bool('CopyDataToResults', true), ...extra,
]), typeName);

export const IVI_DMM = defineStepType({
  type: 'NI_IviDmm', displayName: 'Dmm', category: 'Instruments', editTabs: ['Edit IVI Dmm'],
  description: 'Configures a digital multimeter and reads measurements from it.',
  result: () => [singlePoint()],
  props: () => [
    ...common(),
    typed(container('Configuration', [
      str('Function', 'DCVolts'), num('Range', -1), num('Resolution', 0.001), num('SampleCount', 1), num('TriggerCount', 1),
      num('SampleTrigger', 1), num('SampleIntervalMs', 0), num('TriggerSource', 1),
    ]), 'NI_IviDmmConfig'),
    sfp(), readings('NI_IviDmmReadings'), getInfo(),
  ],
});

export const IVI_SCOPE = defineStepType({
  type: 'NI_IviScope', displayName: 'Scope', category: 'Instruments', editTabs: ['Edit IVI Scope'],
  description: 'Configures an oscilloscope and reads waveforms from it.',
  result: () => [array('Reading', { kind: 'Container', typeName: 'NI_IviWave' }, [])],
  props: () => [
    ...common(),
    typed(container('Configuration', [
      array('Channels', { kind: 'Container', typeName: 'NI_IviScopeChannel' }, [scopeChannel(1)]),
      num('SecondsPerDiv', 0.001), num('TriggerSource', 1), num('TriggerLevel', 0),
    ]), 'NI_IviScopeConfig'),
    sfp(), readings('NI_IviScopeReadings', [str('Channels', '1')]), getInfo(),
  ],
});

/** One scope channel's vertical settings. */
export function scopeChannel(n: number, voltsPerDiv = 1, coupling: 'AC' | 'DC' | 'GND' = 'DC'): PropertyObject {
  return typed(container(`[${n - 1}]`, [num('Channel', n), bool('Enabled', true), num('VoltsPerDiv', voltsPerDiv), str('Coupling', coupling)]), 'NI_IviScopeChannel');
}

export const IVI_FGEN = defineStepType({
  type: 'NI_IviFgen', displayName: 'Fgen', category: 'Instruments', editTabs: ['Edit IVI Fgen'],
  description: 'Configures a function generator: waveform, frequency, amplitude, offset and output.',
  props: () => [
    ...common(),
    typed(container('Configuration', [
      num('Channel', 1), str('Waveform', 'Sine'), num('Frequency', 1000), num('Amplitude', 1), num('Offset', 0), bool('OutputEnabled', true),
    ]), 'NI_IviFgenConfig'),
    sfp(), getInfo(),
  ],
});

export const IVI_DCPOWER = defineStepType({
  type: 'NI_IviDCPower', displayName: 'Power Supply', category: 'Instruments', editTabs: ['Edit IVI Power Supply'],
  description: 'Configures a DC power supply, switches its outputs and measures voltage or current.',
  result: () => [array('Reading', { kind: 'Container', typeName: 'NI_IviSinglePoint' }, [])],
  props: () => [
    ...common(),
    typed(container('Configuration', [
      num('Channel', 1), num('Voltage', 0), num('CurrentLimit', 0.1), num('OVPLimit', 0), bool('OutputEnabled', true),
    ]), 'NI_IviDCPowerConfig'),
    sfp(),
    typed(container('Readings', [str('Channels', '1'), str('Measurement', 'Voltage'), exprProp('Destination', 'Step.Result.Reading')]), 'NI_IviDCPowerReadings'),
    container('ResetOutputProtection', [str('Channel', '1')]),
    getInfo(),
  ],
});

export const IVI_TOOLS = defineStepType({
  type: 'NI_IviTools', displayName: 'Tools', category: 'Instruments', editTabs: ['Edit IVI Tools'],
  description: 'Instrument utilities: open and close the session, reset, self test, revision and error query, and SCPI attributes.',
  props: () => [
    ...common(), sfp(),
    container('Init', [bool('Reset', false), bool('IdQuery', true)]),
    container('SelfTest', [exprProp('ResultCode', ''), exprProp('Message', '')]),
    container('SessionInfo', [exprProp('Resource', ''), exprProp('Simulated', ''), exprProp('Identification', '')]),
    container('RevisionQuery', [exprProp('Driver', ''), exprProp('Firmware', '')]),
    container('ErrorQuery', [exprProp('ErrorCode', ''), exprProp('Message', '')]),
    container('ErrorInfo', [exprProp('Code', ''), exprProp('Description', '')]),
    container('Attributes', [array('List', { kind: 'Container', typeName: 'NI_IviAttribute' }, [])]),
  ],
});

/**
 * One Set/Get/Check attribute row. Our attributes are SCPI headers: Set writes "<Name> <Value>", Get queries
 * "<Name>?" into the Value location, Check queries and fails the step when the reply differs.
 */
export function iviAttribute(name: string, action: 'Set' | 'Get' | 'Check', value: string): PropertyObject {
  return typed(container('[0]', [str('Name', name), str('Action', action), exprProp('Value', value)]), 'NI_IviAttribute');
}

export const INSTRUMENT_TYPES = [IVI_DMM, IVI_SCOPE, IVI_FGEN, IVI_DCPOWER, IVI_TOOLS];
for (const t of INSTRUMENT_TYPES) register(t);
