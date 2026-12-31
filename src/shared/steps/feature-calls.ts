// Feature Calls: reusable, parameter-guided high-level domain calls (HAL, Automotive, MES, custom modules)
// exposed directly in the Insertion Palette under "Feature Calls".
// 100% clean-room STAF Automations design — zero external vendor dependencies.
import { register } from './catalog';
import { bool, container, num, str, type PropertyObject } from '../model/property';
import { defineStepType } from './builtins/custom';

export type FeatureCallKind =
  | 'hal_psu'
  | 'hal_dmm'
  | 'hal_switch'
  | 'auto_uds'
  | 'auto_xcp'
  | 'mes_export'
  | 'sequence'
  | 'dotnet'
  | 'python';

export interface FeatureCallParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  defaultValue: string | number | boolean;
  description?: string;
}

export interface FeatureCallDef {
  id: string;
  name: string;
  category: string;
  description: string;
  kind: FeatureCallKind;
  builtin?: boolean;
  targetPath?: string;
  entry?: string;
  className?: string;
  params: FeatureCallParam[];
}

export const FEATURE_CALL_PREFIX = 'STAF_FC_';

export function sanitizeFeatureCallId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'custom_call';
}

export function featureCallStepTypeId(id: string): string {
  return `${FEATURE_CALL_PREFIX}${sanitizeFeatureCallId(id)}`;
}

export const BUILTIN_FEATURE_CALLS: FeatureCallDef[] = [
  {
    id: 'hal_psu_set',
    name: 'HAL: Power Supply Set',
    category: 'HAL',
    description: 'Sets DC voltage, current limit, and output enable on a station power supply (SIM::PSU or SCPI VISA).',
    kind: 'hal_psu',
    builtin: true,
    params: [
      { name: 'Resource', type: 'string', defaultValue: 'SIM::PSU', description: 'Instrument resource name or alias' },
      { name: 'Voltage', type: 'number', defaultValue: 5.0, description: 'Target output voltage (V)' },
      { name: 'CurrentLimit', type: 'number', defaultValue: 1.0, description: 'Current compliance limit (A)' },
      { name: 'OutputEnable', type: 'boolean', defaultValue: true, description: 'Turn PSU output ON or OFF' },
    ],
  },
  {
    id: 'hal_dmm_measure',
    name: 'HAL: DMM Measure Voltage',
    category: 'HAL',
    description: 'Reads a DC/AC voltage or resistance measurement from a DMM (SIM::DMM or SCPI VISA).',
    kind: 'hal_dmm',
    builtin: true,
    params: [
      { name: 'Resource', type: 'string', defaultValue: 'SIM::DMM', description: 'Instrument resource name or alias' },
      { name: 'Function', type: 'string', defaultValue: 'DCV', description: 'DCV, ACV, OHM, or DCI' },
      { name: 'Destination', type: 'string', defaultValue: 'Step.Result.Reading', description: 'Variable or result destination' },
    ],
  },
  {
    id: 'hal_switch_route',
    name: 'HAL: Switch Connect Route',
    category: 'HAL',
    description: 'Connects or disconnects a switch matrix route (SIM::SWITCH or configured switch device).',
    kind: 'hal_switch',
    builtin: true,
    params: [
      { name: 'Device', type: 'string', defaultValue: 'SIM::SWITCH', description: 'Switch device name' },
      { name: 'ChannelA', type: 'string', defaultValue: 'ch0', description: 'First route endpoint' },
      { name: 'ChannelB', type: 'string', defaultValue: 'com0', description: 'Second route endpoint' },
      { name: 'Action', type: 'string', defaultValue: 'Connect', description: 'Connect or Disconnect' },
    ],
  },
  {
    id: 'auto_uds_read_did',
    name: 'Auto: UDS Read DID',
    category: 'Automotive',
    description: 'Executes ISO 14229 service 0x22 ReadDataByIdentifier over the active CAN session.',
    kind: 'auto_uds',
    builtin: true,
    params: [
      { name: 'SessionName', type: 'string', defaultValue: 'CAN0', description: 'Open CAN session name' },
      { name: 'TxId', type: 'string', defaultValue: '0x7E0', description: 'Diagnostic request CAN ID' },
      { name: 'RxId', type: 'string', defaultValue: '0x7E8', description: 'Diagnostic response CAN ID' },
      { name: 'Did', type: 'string', defaultValue: '0xF190', description: '2-byte DID hex (e.g. 0xF190 VIN)' },
      { name: 'Destination', type: 'string', defaultValue: 'Step.Result.UdsResponse', description: 'Destination container' },
    ],
  },
  {
    id: 'auto_xcp_read',
    name: 'Auto: XCP Read Signal',
    category: 'Automotive',
    description: 'Reads an ASAM MCD-1 XCP measurement address via ShortUpload.',
    kind: 'auto_xcp',
    builtin: true,
    params: [
      { name: 'SessionName', type: 'string', defaultValue: 'CAN0', description: 'Open CAN session name' },
      { name: 'AddressHex', type: 'string', defaultValue: '0x08001000', description: 'ECU memory address (hex)' },
      { name: 'DataType', type: 'string', defaultValue: 'float32', description: 'float32, uint32, int32, uint16, int16, uint8' },
      { name: 'Destination', type: 'string', defaultValue: 'Step.Result.Reading', description: 'Destination reading/variable' },
    ],
  },
  {
    id: 'mes_export_testrun',
    name: 'MES: Export TestRun Result',
    category: 'MES',
    description: 'Writes a structured MES TestRun result file (JSON or XML) containing serial number, plan, verdict, and timestamp.',
    kind: 'mes_export',
    builtin: true,
    params: [
      { name: 'OutputDir', type: 'string', defaultValue: '', description: 'Folder for exported files (empty = temp STAF-MES dir)' },
      { name: 'Format', type: 'string', defaultValue: 'json', description: 'json or xml' },
      { name: 'PlanGroup', type: 'string', defaultValue: 'Default', description: 'Production test plan group' },
      { name: 'PlanName', type: 'string', defaultValue: 'ProductionTest', description: 'Production test plan name' },
      { name: 'SerialNumber', type: 'string', defaultValue: 'SN-0001', description: 'UUT serial number or identifier' },
      { name: 'Status', type: 'string', defaultValue: 'Passed', description: 'Passed, Failed, or Error' },
    ],
  },
];

const registry = new Map<string, FeatureCallDef>();

function paramToProp(p: FeatureCallParam): PropertyObject {
  if (p.type === 'number') return num(p.name, Number(p.defaultValue) || 0);
  if (p.type === 'boolean') return bool(p.name, Boolean(p.defaultValue));
  return str(p.name, String(p.defaultValue ?? ''));
}

export function registerFeatureCalls(defs: readonly FeatureCallDef[]): void {
  for (const def of defs) {
    const cleanId = sanitizeFeatureCallId(def.id);
    const stored: FeatureCallDef = { ...def, id: cleanId };
    const stepType = featureCallStepTypeId(cleanId);
    registry.set(stepType, stored);

    register(defineStepType({
      type: stepType,
      displayName: stored.name,
      category: 'Feature Calls',
      editTabs: ['Feature Call'],
      description: stored.description,
      result: () => {
        if (stored.kind === 'hal_dmm' || stored.kind === 'auto_xcp') {
          return [container('Reading', [num('Data', 0), str('RawHex', '')])];
        }
        if (stored.kind === 'auto_uds') {
          return [container('UdsResponse', [bool('Positive', false), str('ServiceId', ''), str('Nrc', ''), str('RawHex', ''), str('DecodedText', '')])];
        }
        return [];
      },
      props: () => [
        str('_FeatureCallId', cleanId),
        str('_FeatureCallKind', stored.kind),
        ...stored.params.map(paramToProp),
      ],
    }));
  }
}

export function listFeatureCalls(): FeatureCallDef[] {
  return [...registry.values()];
}

export function listCustomFeatureCalls(): FeatureCallDef[] {
  return [...registry.values()].filter((d) => !d.builtin);
}

export function getFeatureCallByStepType(type: string): FeatureCallDef | undefined {
  return registry.get(type);
}

export function replaceCustomFeatureCalls(customDefs: readonly FeatureCallDef[]): void {
  for (const [k, v] of [...registry.entries()]) {
    if (!v.builtin) registry.delete(k);
  }
  registerFeatureCalls(customDefs.map((d) => ({ ...d, builtin: false })));
}

// Auto-register the 6 built-in starter Feature Calls immediately on import.
registerFeatureCalls(BUILTIN_FEATURE_CALLS);
