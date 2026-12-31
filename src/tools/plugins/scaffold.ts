// Pure plug-in scaffolding generator for STAF Sequencer (zero Electron imports).
// Generates 100% original, ready-to-run templates for:
//   - Result / MES Plug-In (.seq) with Model Plugin - Begin/UUT Start/UUT Done/End
//   - .NET HAL / Instrument Driver (.csproj + C# XML-doc class + smoke test .seq)
//   - Python HAL / Instrument Driver (.py typed class + docstrings + smoke test .seq)
//   - Feature Call Pack (.featurecalls.json importable via Tools > Feature Calls...)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeSequenceFile } from '../../files';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { field, str } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import type { FeatureCallDef } from '../../shared/steps/feature-calls';

export type PluginScaffoldKind = 'resultSeq' | 'dotnetDriver' | 'pythonDriver' | 'featureCallPack';

export interface PluginScaffoldRequest {
  kind: PluginScaffoldKind;
  name: string;
  outputDir: string;
  author?: string;
  namespace?: string;
  includeMesExport?: boolean;
  registerInResultProcessing?: boolean;
}

export interface PluginScaffoldResult {
  pluginDir: string;
  files: string[];
  primarySeqPath?: string;
  summary: string;
}

export function sanitizeIdentifier(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9]+/g, ' ').trim();
  if (!cleaned) return 'MyPlugin';
  return cleaned
    .split(/\s+/)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('');
}

export function toSnakeCase(raw: string): string {
  return sanitizeIdentifier(raw)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

function makeLabel(name: string, text: string) {
  const s = getStepType('Label')!.create(name);
  const f = field(s.props, 'Description');
  if (f) f.value = text;
  return s;
}

function makeMesExportStep(planName: string) {
  const s = getStepType('STAF_FC_mes_export_testrun')!.create('Export MES TestRun');
  const set = (k: string, v: string) => { const f = field(s.props, k); if (f) f.value = v; };
  set('Format', 'json');
  set('PlanGroup', 'Production');
  set('PlanName', planName);
  set('SerialNumber', 'UUT-0001');
  set('Status', 'Passed');
  return s;
}

export async function scaffoldPlugin(req: PluginScaffoldRequest): Promise<PluginScaffoldResult> {
  const safeName = sanitizeIdentifier(req.name);
  const snake = toSnakeCase(safeName);
  const author = (req.author || 'STAF Automations').trim();
  const ns = (req.namespace || `StafPlugins.${safeName}`).replace(/[^a-zA-Z0-9_.]/g, '');
  const pluginDir = join(req.outputDir, safeName);
  mkdirSync(pluginDir, { recursive: true });
  const files: string[] = [];

  const write = (rel: string, content: string): string => {
    const full = join(pluginDir, rel);
    writeFileSync(full, content, 'utf8');
    files.push(full);
    return full;
  };

  if (req.kind === 'resultSeq') {
    const seqFile = `${safeName}_Plugin.seq`;
    const seqPath = join(pluginDir, seqFile);

    const begin = newSequence('Model Plugin - Begin', { kind: 'Normal' });
    begin.parameters.fields = [str('ModelType', ''), str('ClientFile', '')];
    begin.main = [makeLabel('Initialize Plug-In', `Called once at execution start for ${safeName}.`)];

    const uutStart = newSequence('Model Plugin - UUT Start', { kind: 'Normal' });
    uutStart.parameters.fields = [str('SerialNumber', ''), str('Socket', '0')];
    uutStart.main = [makeLabel('UUT Started', 'Initialize per-UUT traceability or database records here.')];

    const uutDone = newSequence('Model Plugin - UUT Done', { kind: 'Normal' });
    uutDone.parameters.fields = [str('SerialNumber', ''), str('Status', ''), str('StationId', '')];
    uutDone.main = [
      makeLabel('UUT Finished', 'Process UUT verdict, push to MES, or generate custom reports here.'),
      ...(req.includeMesExport !== false ? [makeMesExportStep(safeName)] : []),
    ];

    const end = newSequence('Model Plugin - End', { kind: 'Normal' });
    end.parameters.fields = [str('Status', ''), str('ModelType', '')];
    end.main = [makeLabel('Finalize Plug-In', 'Close handles, flush queues, and finalize session logs here.')];

    const doc = newSequenceFile({ path: seqPath, sequences: [begin, uutStart, uutDone, end], modelOption: { kind: 'none' } });
    await writeSequenceFile(doc, seqPath);
    files.push(seqPath);

    write('README.md', [
      `# ${safeName} — STAF Result / MES Plug-In`,
      '',
      `Author: ${author}`,
      '',
      '## Usage',
      `1. Open **Configure > Result Processing** in STAF Sequencer.`,
      `2. Click **Add > Custom Model Plug-In (.seq)** and select \`${seqFile}\`.`,
      '3. Run any sequence with a Process Model (`Test UUTs` or `Single Pass`).',
      '',
      'Implemented entry points:',
      '- `Model Plugin - Begin`',
      '- `Model Plugin - UUT Start`',
      '- `Model Plugin - UUT Done`' + (req.includeMesExport !== false ? ' (includes `MES: Export TestRun Result`)' : ''),
      '- `Model Plugin - End`',
      '',
    ].join('\n'));

    return {
      pluginDir,
      files,
      primarySeqPath: seqPath,
      summary: `Created Result / MES .seq plug-in "${safeName}" (${files.length} files).`,
    };
  }

  if (req.kind === 'dotnetDriver') {
    write(`${safeName}Driver.csproj`, [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <PropertyGroup>',
      '    <TargetFramework>net8.0</TargetFramework>',
      '    <Nullable>enable</Nullable>',
      '    <GenerateDocumentationFile>true</GenerateDocumentationFile>',
      `    <AssemblyName>${safeName}Driver</AssemblyName>`,
      `    <RootNamespace>${ns}</RootNamespace>`,
      '  </PropertyGroup>',
      '</Project>',
      '',
    ].join('\n'));

    write(`${safeName}Driver.cs`, [
      `// Generated by STAF Sequencer Plug-In Studio — Author: ${author}`,
      'using System;',
      '',
      `namespace ${ns}`,
      '{',
      `    /// <summary>${safeName} HAL instrument driver for STAF Sequencer.</summary>`,
      `    public class ${safeName}Driver : IDisposable`,
      '    {',
      '        private bool _connected;',
      '        private string _resource = "SIM::DEVICE";',
      '',
      '        /// <summary>Opens the instrument session (SIM:: resources run in simulation mode).</summary>',
      '        /// <param name="resource">VISA, COM, CAN, or SIM:: resource identifier.</param>',
      '        /// <returns>Status summary message.</returns>',
      '        public string Initialize(string resource = "SIM::DEVICE")',
      '        {',
      '            _resource = string.IsNullOrWhiteSpace(resource) ? "SIM::DEVICE" : resource.Trim();',
      '            _connected = true;',
      `            return "${safeName} initialized on " + _resource;`,
      '        }',
      '',
      '        /// <summary>Configures the operating setpoint or channel mode.</summary>',
      '        /// <param name="setpoint">Target numeric setpoint.</param>',
      '        public bool Configure(double setpoint)',
      '        {',
      '            if (!_connected) throw new InvalidOperationException("Call Initialize() first.");',
      '            return double.IsFinite(setpoint);',
      '        }',
      '',
      '        /// <summary>Reads a measurement value from the device.</summary>',
      '        /// <returns>Measured value (simulated 5.0 when using SIM::).</returns>',
      '        public double Measure()',
      '        {',
      '            if (!_connected) throw new InvalidOperationException("Call Initialize() first.");',
      '            return 5.0;',
      '        }',
      '',
      '        /// <summary>Runs a built-in hardware self-test.</summary>',
      '        public string SelfTest() => _connected ? "PASS" : "DISCONNECTED";',
      '',
      '        /// <summary>Closes the instrument handle cleanly.</summary>',
      '        public void Close() => _connected = false;',
      '',
      '        /// <summary>Disposes driver resources.</summary>',
      '        public void Dispose() => Close();',
      '    }',
      '}',
      '',
    ].join('\n'));

    const seqPath = join(pluginDir, `${safeName}_SmokeTest.seq`);
    const main = newSequence('MainSequence', { kind: 'Normal' });
    main.main = [
      makeLabel('Build Instructions', `Run "dotnet build" in ${pluginDir}, then point a .NET Action step at bin/Debug/net8.0/${safeName}Driver.dll. XML Help docs load automatically from ${safeName}Driver.xml.`),
    ];
    await writeSequenceFile(newSequenceFile({ path: seqPath, sequences: [main], modelOption: { kind: 'none' } }), seqPath);
    files.push(seqPath);

    write('README.md', [
      `# ${safeName} — .NET HAL Driver Plug-In`,
      '',
      `Author: ${author}`,
      '',
      '## Build & Use',
      '1. Run `dotnet build` in this folder.',
      `2. In STAF Sequencer, add a **.NET** step and browse to \`bin/Debug/net8.0/${safeName}Driver.dll\`.`,
      `3. Select class \`${ns}.${safeName}Driver\` — all methods & XML Help docs appear automatically.`,
      '',
    ].join('\n'));

    return {
      pluginDir,
      files,
      primarySeqPath: seqPath,
      summary: `Created .NET HAL driver "${safeName}Driver" (${files.length} files).`,
    };
  }

  if (req.kind === 'pythonDriver') {
    const pyFile = `${snake}_driver.py`;
    write(pyFile, [
      `"""${safeName} HAL instrument driver for STAF Sequencer.`,
      '',
      `Author: ${author}`,
      '"""',
      '',
      '',
      `class ${safeName}Driver:`,
      `    """Reusable hardware driver supporting SIM:: offline simulation."""`,
      '',
      '    def __init__(self, resource: str = "SIM::DEVICE") -> None:',
      '        self.resource = resource',
      '        self.connected = False',
      '',
      '    def initialize(self) -> str:',
      '        """Open the instrument session."""',
      '        self.connected = True',
      `        return f"${safeName} initialized on {self.resource}"`,
      '',
      '    def configure(self, setpoint: float = 5.0) -> bool:',
      '        """Configure operating setpoint."""',
      '        if not self.connected:',
      '            raise RuntimeError("Call initialize() first.")',
      '        return True',
      '',
      '    def measure(self) -> float:',
      '        """Read primary measurement value."""',
      '        if not self.connected:',
      '            raise RuntimeError("Call initialize() first.")',
      '        return 5.0',
      '',
      '    def self_test(self) -> str:',
      '        """Execute instrument self-test."""',
      '        return "PASS" if self.connected else "DISCONNECTED"',
      '',
      '    def close(self) -> None:',
      '        """Close instrument session."""',
      '        self.connected = False',
      '',
    ].join('\n'));

    const seqPath = join(pluginDir, `${safeName}_SmokeTest.seq`);
    const main = newSequence('MainSequence', { kind: 'Normal' });
    main.main = [
      makeLabel('Python Driver Ready', `Select ${pyFile} in a Python step — STAF Sequencer automatically inspects class ${safeName}Driver, typed parameters, and docstrings.`),
    ];
    await writeSequenceFile(newSequenceFile({ path: seqPath, sequences: [main], modelOption: { kind: 'none' } }), seqPath);
    files.push(seqPath);

    write('README.md', [
      `# ${safeName} — Python HAL Driver Plug-In`,
      '',
      `Author: ${author}`,
      '',
      `Select \`${pyFile}\` from any **Python** step in STAF Sequencer. All methods, type hints, and docstrings load automatically.`,
      '',
    ].join('\n'));

    return {
      pluginDir,
      files,
      primarySeqPath: seqPath,
      summary: `Created Python HAL driver "${pyFile}" (${files.length} files).`,
    };
  }

  // featureCallPack
  const pack: FeatureCallDef[] = [
    {
      id: `${snake}_init`,
      name: `${safeName}: Initialize`,
      category: safeName,
      description: `Initializes the ${safeName} subsystem.`,
      kind: 'hal_psu',
      params: [
        { name: 'Resource', type: 'string', defaultValue: 'SIM::PSU', description: 'Device resource' },
        { name: 'Voltage', type: 'number', defaultValue: 5.0, description: 'Initial voltage (V)' },
        { name: 'CurrentLimit', type: 'number', defaultValue: 1.0, description: 'Current limit (A)' },
        { name: 'OutputEnable', type: 'boolean', defaultValue: true, description: 'Enable output' },
      ],
    },
    {
      id: `${snake}_measure`,
      name: `${safeName}: Measure`,
      category: safeName,
      description: `Reads a measurement from ${safeName}.`,
      kind: 'hal_dmm',
      params: [
        { name: 'Resource', type: 'string', defaultValue: 'SIM::DMM', description: 'Measurement resource' },
        { name: 'Function', type: 'string', defaultValue: 'DCV', description: 'DCV, ACV, OHM, or DCI' },
        { name: 'Destination', type: 'string', defaultValue: 'Step.Result.Reading', description: 'Target variable' },
      ],
    },
  ];
  write(`${safeName}.featurecalls.json`, JSON.stringify({ schema: 'staf.featurecalls.v1', name: safeName, author, calls: pack }, null, 2));
  write('README.md', [
    `# ${safeName} — Feature Call Pack`,
    '',
    `Author: ${author}`,
    '',
    `Import \`${safeName}.featurecalls.json\` via **Tools > Feature Calls... > Import JSON** to add these calls to your Insertion Palette.`,
    '',
  ].join('\n'));

  return {
    pluginDir,
    files,
    summary: `Created Feature Call Pack "${safeName}.featurecalls.json" (${files.length} files).`,
  };
}
