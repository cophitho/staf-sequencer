// Clean-room 2-tier STAF Reference Test Framework generator (zero Electron imports).
// Structure:
//   01_Library/
//     01_HAL/          -> Reusable simulated/SCPI hardware drivers + DeviceConfig.json
//     02_Plugins/      -> Working Result / MES TestRun .seq plug-in
//     03_Public/       -> Shared FeatureCalls.json pack
//     04_OperatorUI/   -> Production OI profile + starter StationTasks.json
//   02_Projects/<ProjectName>/
//     Station.tsenv    -> Isolated station environment pointing cleanly to 01_Library
//     Config/          -> SearchDirectories.json
//     Sequences/       -> Runnable MainTest.seq (passes out of the box on SIM:: hardware)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeSequenceFile } from '../../files';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { field, str } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import { BUILTIN_FEATURE_CALLS } from '../../shared/steps/feature-calls';
import { sanitizeIdentifier } from '../plugins/scaffold';

export interface FrameworkScaffoldRequest {
  targetDir: string;
  projectName: string;
  stationId?: string;
  includeAutomotive?: boolean;
  includeMesPlugin?: boolean;
}

export interface FrameworkScaffoldResult {
  rootDir: string;
  projectDir: string;
  mainSeqPath: string;
  envPath: string;
  pluginSeqPath?: string;
  files: string[];
}

function setProps(stepType: string, name: string, values: Record<string, string | number | boolean>) {
  const s = getStepType(stepType)!.create(name);
  for (const [k, v] of Object.entries(values)) {
    const f = field(s.props, k);
    if (f) f.value = v;
  }
  return s;
}

export async function scaffoldReferenceFramework(req: FrameworkScaffoldRequest): Promise<FrameworkScaffoldResult> {
  const project = sanitizeIdentifier(req.projectName || 'SampleECU');
  const stationId = (req.stationId || 'STAF-STATION-01').trim();
  const includeAuto = req.includeAutomotive !== false;
  const includeMes = req.includeMesPlugin !== false;

  const rootDir = req.targetDir;
  const libHal = join(rootDir, '01_Library', '01_HAL');
  const libPlugins = join(rootDir, '01_Library', '02_Plugins');
  const libPublic = join(rootDir, '01_Library', '03_Public');
  const libOi = join(rootDir, '01_Library', '04_OperatorUI');
  const projectDir = join(rootDir, '02_Projects', project);
  const projConfig = join(projectDir, 'Config');
  const projSeq = join(projectDir, 'Sequences');

  for (const d of [libHal, libPlugins, libPublic, libOi, projConfig, projSeq]) {
    mkdirSync(d, { recursive: true });
  }

  const files: string[] = [];
  const write = (full: string, content: string) => {
    writeFileSync(full, content, 'utf8');
    files.push(full);
    return full;
  };

  // 01_HAL drivers
  write(join(libHal, 'hal_power_supply.py'), [
    '"""STAF Reference HAL — Programmable Power Supply driver (SIM:: or SCPI)."""',
    '',
    'class HalPowerSupply:',
    '    def __init__(self, resource: str = "SIM::PSU") -> None:',
    '        self.resource = resource',
    '        self.voltage = 0.0',
    '        self.current_limit = 1.0',
    '        self.output_enabled = False',
    '',
    '    def set_output(self, voltage: float, current_limit: float = 1.0, enable: bool = True) -> str:',
    '        """Set DC output voltage, compliance current, and enable state."""',
    '        self.voltage = float(voltage)',
    '        self.current_limit = float(current_limit)',
    '        self.output_enabled = bool(enable)',
    '        return f"{self.resource}: {self.voltage}V / {self.current_limit}A ON={self.output_enabled}"',
    '',
    '    def power_off(self) -> str:',
    '        """Safely disable PSU output."""',
    '        self.output_enabled = False',
    '        return f"{self.resource}: OFF"',
    '',
  ].join('\n'));

  write(join(libHal, 'hal_dmm.py'), [
    '"""STAF Reference HAL — Digital Multimeter driver (SIM:: or SCPI)."""',
    '',
    'class HalDmm:',
    '    def __init__(self, resource: str = "SIM::DMM") -> None:',
    '        self.resource = resource',
    '',
    '    def measure_dc_voltage(self) -> float:',
    '        """Measure DC voltage (returns simulated 5.0 V on SIM::DMM)."""',
    '        return 5.0',
    '',
  ].join('\n'));

  write(join(libHal, 'DeviceConfig.json'), JSON.stringify({
    schema: 'staf.hal.devices.v1',
    stationId,
    devices: {
      PSU_MAIN: { driver: 'hal_power_supply.py', resource: 'SIM::PSU', defaultVoltage: 5.0, currentLimit: 1.5 },
      DMM_MAIN: { driver: 'hal_dmm.py', resource: 'SIM::DMM', function: 'DCV' },
      SWITCH_MAIN: { resource: 'SIM::SWITCH' },
      ...(includeAuto ? { CAN_DUT: { interface: 'SIM::CAN0', bitrate: 500000, txId: '0x7E0', rxId: '0x7E8' } } : {}),
    },
  }, null, 2));

  // 02_Plugins MES TestRun plug-in
  let pluginSeqPath: string | undefined;
  if (includeMes) {
    pluginSeqPath = join(libPlugins, 'STAF_MES_TestRun_Plugin.seq');
    const begin = newSequence('Model Plugin - Begin', { kind: 'Normal' });
    begin.main = [setProps('Label', 'Begin MES Session', { Description: 'Open MES traceability session or validate station credentials.' })];
    const done = newSequence('Model Plugin - UUT Done', { kind: 'Normal' });
    done.parameters.fields = [str('SerialNumber', ''), str('Status', '')];
    done.main = [
      setProps('STAF_FC_mes_export_testrun', 'Export MES TestRun JSON', {
        Format: 'json',
        PlanGroup: 'ReferenceFramework',
        PlanName: project,
        SerialNumber: 'SN-REF-001',
        Status: 'Passed',
      }),
    ];
    const end = newSequence('Model Plugin - End', { kind: 'Normal' });
    end.main = [setProps('Label', 'End MES Session', { Description: 'Flush queued MES records and close session.' })];
    await writeSequenceFile(newSequenceFile({ path: pluginSeqPath, sequences: [begin, done, end], modelOption: { kind: 'none' } }), pluginSeqPath);
    files.push(pluginSeqPath);
  }

  // 03_Public Feature Calls pack
  write(join(libPublic, 'FeatureCalls.json'), JSON.stringify({
    schema: 'staf.featurecalls.v1',
    name: 'STAF Reference Framework Calls',
    calls: BUILTIN_FEATURE_CALLS.map(({ builtin: _b, ...rest }) => rest),
  }, null, 2));

  // 04_OperatorUI starter profile + station tasks
  write(join(libOi, 'ProductionProfile.json'), JSON.stringify({
    id: 'staf-reference-prod',
    name: `${project} Production UI`,
    theme: 'dark',
    kiosk: false,
    fpyWarnThreshold: 95,
    fpyFailThreshold: 90,
    widgets: [
      { id: 'kpi', kind: 'kpi', visible: true, colSpan: 12 },
      { id: 'progress', kind: 'progress', visible: true, colSpan: 12 },
      { id: 'tasks', kind: 'taskSelector', visible: true, colSpan: 6 },
      { id: 'barcode', kind: 'barcode', visible: true, colSpan: 6 },
      { id: 'entries', kind: 'entryButtons', visible: true, colSpan: 12 },
      { id: 'exec', kind: 'execution', visible: true, colSpan: 12 },
    ],
  }, null, 2));

  write(join(libOi, 'StationTasks.json'), JSON.stringify([
    {
      id: `task-${project.toLowerCase()}`,
      name: `${project} Functional Test`,
      productCode: project.toUpperCase(),
      description: 'Starter production task generated by the STAF Reference Test Framework.',
      sequenceFile: `../../02_Projects/${project}/Sequences/MainTest.seq`,
      targetLotQty: 100,
    },
  ], null, 2));

  // 02_Projects/<ProjectName>
  const envPath = write(join(projectDir, 'Station.tsenv'), [
    '[Environment]',
    `Name = ${project}`,
    `StationId = ${stationId}`,
    `CommonAppData = ../../01_Library`,
    `LocalAppData = ./Config`,
    `Public = ../../01_Library/03_Public`,
    '',
  ].join('\n'));

  write(join(projConfig, 'SearchDirectories.json'), JSON.stringify({
    searchDirectories: [
      { path: '../../01_Library/01_HAL', enabled: true, searchSubdirs: true },
      { path: '../../01_Library/02_Plugins', enabled: true, searchSubdirs: true },
      { path: '../../01_Library/03_Public', enabled: true, searchSubdirs: true },
      { path: './Sequences', enabled: true, searchSubdirs: true },
    ],
  }, null, 2));

  const mainSeqPath = join(projSeq, 'MainTest.seq');
  const main = newSequence('MainSequence', { kind: 'Normal' });
  main.setup = [
    setProps('STAF_FC_hal_psu_set', 'HAL: Power On 5V Rail', { Resource: 'SIM::PSU', Voltage: 5.0, CurrentLimit: 1.5, OutputEnable: true }),
    setProps('STAF_FC_hal_switch_route', 'HAL: Route DMM to 5V Rail', { Device: 'SIM::SWITCH', ChannelA: 'ch0', ChannelB: 'com0', Action: 'Connect' }),
  ];
  main.main = [
    setProps('STAF_FC_hal_dmm_measure', 'HAL: Measure 5V Rail (DMM)', { Resource: 'SIM::DMM', Function: 'DCV' }),
    ...(includeAuto ? [
      setProps('STAF_CanInit', 'Auto: Open SIM::CAN0', { SessionName: 'CAN0', Interface: 'SIM::CAN0', Bitrate: 500000, CanFd: false }),
      setProps('STAF_FC_auto_uds_read_did', 'Auto: UDS Read VIN (0xF190)', { SessionName: 'CAN0', TxId: '0x7E0', RxId: '0x7E8', Did: '0xF190' }),
      setProps('STAF_XcpCommand', 'Auto: XCP Connect', { SessionName: 'CAN0', Operation: 'Connect' }),
      setProps('STAF_FC_auto_xcp_read', 'Auto: XCP Read RPM', { SessionName: 'CAN0', AddressHex: '0x08001000', DataType: 'float32' }),
      setProps('STAF_CanClose', 'Auto: Close SIM::CAN0', { SessionName: 'CAN0' }),
    ] : []),
    ...(includeMes ? [
      setProps('STAF_FC_mes_export_testrun', 'MES: Export TestRun JSON', {
        Format: 'json',
        PlanGroup: 'ReferenceFramework',
        PlanName: project,
        SerialNumber: 'SN-REF-001',
        Status: 'Passed',
      }),
    ] : []),
  ];
  main.cleanup = [
    setProps('STAF_FC_hal_switch_route', 'HAL: Disconnect Switch', { Device: 'SIM::SWITCH', ChannelA: 'ch0', ChannelB: 'com0', Action: 'Disconnect' }),
    setProps('STAF_FC_hal_psu_set', 'HAL: Power Off PSU', { Resource: 'SIM::PSU', Voltage: 0.0, CurrentLimit: 0.5, OutputEnable: false }),
  ];

  await writeSequenceFile(newSequenceFile({ path: mainSeqPath, sequences: [main], modelOption: { kind: 'none' } }), mainSeqPath);
  files.push(mainSeqPath);

  write(join(rootDir, 'README.md'), [
    `# STAF Reference Test Framework — ${project}`,
    '',
    'A clean-room, open-source 2-tier manufacturing test framework built for **STAF Sequencer**.',
    '',
    '## Folder Architecture',
    '```text',
    '01_Library/',
    '  01_HAL/         Reusable hardware abstraction drivers (PSU, DMM) + DeviceConfig.json',
    '  02_Plugins/     Custom Result / MES .seq plug-in (STAF_MES_TestRun_Plugin.seq)',
    '  03_Public/      Shared FeatureCalls.json pack for the Insertion Palette',
    '  04_OperatorUI/  Production OI profile & starter StationTasks.json',
    `02_Projects/${project}/`,
    '  Station.tsenv   Isolated station environment referencing 01_Library',
    '  Config/         SearchDirectories.json',
    '  Sequences/      MainTest.seq (runs out of the box on SIM:: hardware)',
    '```',
    '',
    '## Quick Start',
    `1. Open \`02_Projects/${project}/Sequences/MainTest.seq\` in **STAF Sequencer**.`,
    '2. Click **Single Pass** or **Run Sequence** — all steps run cleanly on `SIM::` simulation.',
    '3. To connect real hardware, edit `01_Library/01_HAL/DeviceConfig.json` (e.g. `NIXNET::CAN1`, `PCAN::USBBUS1`, `VectorXL::0`, or VISA addresses).',
    '4. To add a new product project, clone `02_Projects/' + project + '` or run **File > New > Framework Project...**.',
    '',
  ].join('\n'));

  return { rootDir, projectDir, mainSeqPath, envPath, pluginSeqPath, files };
}
