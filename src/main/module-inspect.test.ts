import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { peExports } from '../adapters/c-proto';
import { comAdapter } from '../adapters/com';
import { dotnetAdapter } from '../adapters/dotnet';
import {
  inspectCom,
  inspectDll,
  inspectDotNet,
  inspectDotNetType,
  listComServers,
  listGacAssemblies,
  parseLvprojXml,
  parsePythonSource,
  parseXmlDoc,
} from './module-inspect';

const ROOT = resolve(__dirname, '..', '..');
const PREBUILT = join(ROOT, 'examples', 'dlls', 'staf-sim-dut', 'prebuilt');
const NATIVE_X86 = join(PREBUILT, 'x86', 'StafSimNative_x86.dll');
const NATIVE_X64 = join(PREBUILT, 'x64', 'StafSimNative_x64.dll');
const DOTNET_X86 = join(PREBUILT, 'x86', 'StafSimDotNet_x86.dll');
const DOTNET_X64 = join(PREBUILT, 'x64', 'StafSimDotNet_x64.dll');
const DOTNET_FX_X86 = join(PREBUILT, 'net48-x86', 'StafSimDotNetFx_x86.dll');

afterAll(() => {
  dotnetAdapter.disposeAll();
});

describe('Module introspection (PE exports, GAC, .NET reflection, C header)', () => {
  it.runIf(existsSync(NATIVE_X86))('reads PE export directory names from native simulation DLLs and kernel32.dll', () => {
    const exp86 = peExports(readFileSync(NATIVE_X86));
    expect(exp86).toEqual(expect.arrayContaining([
      'SimDut_GetBitness',
      'SimDut_MeasureRailVoltage',
      'SimDut_CalculateEfficiency',
      'SimDut_MeasureTempAndStatus',
      'SimDut_FormatCalibrationTag',
      'SimDut_AnalyzeWaveform',
    ]));
    const exp64 = peExports(readFileSync(NATIVE_X64));
    expect(exp64).toContain('SimDut_GetBitness');
    if (process.platform === 'win32') {
      const k32 = peExports(readFileSync('C:\\Windows\\System32\\kernel32.dll'));
      expect(k32).toEqual(expect.arrayContaining(['MulDiv', 'GetCurrentProcessId', 'lstrlenA']));
    }
  });

  it.runIf(process.platform === 'win32')('lists installed Windows GAC / .NET runtime assemblies', () => {
    const list = listGacAssemblies(true);
    expect(list.length).toBeGreaterThan(20);
    expect(list.some((a) => a.scope === 'GAC_MSIL' || a.scope === 'Runtime')).toBe(true);
  }, 30_000);

  it.runIf(process.platform === 'win32' && existsSync(DOTNET_FX_X86))('reflects classes, constructors, static/instance methods, out params, and properties across x86/x64 .NET 8 and .NET Framework 4.8', async () => {
    for (const [asm, wantBits, wantFw] of [
      [DOTNET_X86, 'x86', '.NET 8.0'],
      [DOTNET_X64, 'x64', '.NET 8.0'],
      [DOTNET_FX_X86, 'x86', '.NET Framework 4.8'],
    ] as const) {
      const r = await inspectDotNet({ path: asm });
      expect(r.ok).toBe(true);
      expect(r.bitness).toBe(wantBits);
      expect(r.targetFramework).toBe(wantFw);
      expect(r.assemblyFullName).toContain('Version=');
      const cls = r.types.find((t) => t.name === 'Staf.SimDut.BenchSimulator');
      expect(cls).toBeDefined();
      expect(cls!.members.some((m) => m.kind === 'constructor')).toBe(true);
      expect(cls!.members.some((m) => m.kind === 'method' && m.name === 'GetProcessBitness' && m.isStatic)).toBe(true);
      const selfTest = cls!.members.find((m) => m.kind === 'method' && m.name === 'RunSelfTest');
      expect(selfTest).toBeDefined();
      expect(selfTest!.params!.map((p) => p.direction)).toEqual(['out', 'out']);
      expect(cls!.members.some((m) => m.kind === 'property' && m.name === 'Serial')).toBe(true);
      // Inherited System.Object members are exposed directly in Describe().
      expect(cls!.members.some((m) => m.kind === 'method' && m.name === 'ToString')).toBe(true);
      expect(cls!.members.some((m) => m.kind === 'method' && m.name === 'Equals')).toBe(true);
      expect(cls!.members.some((m) => m.kind === 'method' && m.name === 'GetType')).toBe(true);
    }
  }, 60_000);

  it.runIf(existsSync(NATIVE_X86))('inspects native DLL with auto-detected sibling C header and infers output pointers', () => {
    const r = inspectDll({ path: NATIVE_X86 });
    expect(r.ok).toBe(true);
    expect(r.bitness).toBe('x86');
    expect(r.isManaged).toBe(false);
    expect(r.headerPath).toMatch(/staf_sim_native\.h$/i);
    expect(r.functions).toHaveLength(6);

    const fmt = r.functions.find((f) => f.name === 'SimDut_FormatCalibrationTag')!;
    expect(fmt.fromHeader).toBe(true);
    expect(fmt.convention).toBe('cdecl');
    const outBuf = fmt.params.find((p) => p.name === 'outBuf')!;
    expect(outBuf.direction).toBe('out');
    expect(outBuf.isStringBuffer).toBe(true);
    const ret = fmt.params.find((p) => p.direction === 'return')!;
    expect(ret.type).toBe('int32');
    expect(fmt.doc).toMatch(/calibration tag/i);
  });

  it.runIf(process.platform === 'win32' && existsSync(DOTNET_X86))('resolves chained CLR types (including inherited Object members and cross-assembly System.String)', async () => {
    const sim = await inspectDotNetType({ path: DOTNET_X86, typeName: 'Staf.SimDut.BenchSimulator' });
    expect(sim.ok).toBe(true);
    expect(sim.type!.members.some((m) => m.kind === 'property' && m.name === 'Serial')).toBe(true);
    expect(sim.type!.members.some((m) => m.kind === 'method' && m.name === 'ToString')).toBe(true);
    expect(sim.type!.members.some((m) => m.kind === 'method' && m.name === 'GetType')).toBe(true);

    const strType = await inspectDotNetType({ path: DOTNET_X86, typeName: 'System.String' });
    expect(strType.ok).toBe(true);
    expect(strType.type!.members.some((m) => m.kind === 'property' && m.name === 'Length')).toBe(true);
    expect(strType.type!.members.some((m) => m.kind === 'method' && m.name === 'ToUpper')).toBe(true);
  }, 60_000);

  it('parses C# XML documentation comments for types, properties, methods, params, returns, and see cref tags', () => {
    const sample = `<?xml version="1.0"?>
<doc>
  <assembly><name>Demo</name></assembly>
  <members>
    <member name="T:Demo.Adapter">
      <summary>Controls a <see cref="T:Demo.CanBus"/> interface.</summary>
    </member>
    <member name="P:Demo.Adapter.IsConnected">
      <summary>True when connected.</summary>
    </member>
    <member name="M:Demo.Adapter.Send(System.Int32,System.Byte[])">
      <summary>Sends one frame.</summary>
      <param name="id">Arbitration ID.</param>
      <param name="data">Payload bytes.</param>
      <returns>True if queued.</returns>
    </member>
  </members>
</doc>`;
    const map = parseXmlDoc(sample);
    expect(map.get('T:Demo.Adapter')?.summary).toBe('Controls a CanBus interface.');
    expect(map.get('P:Demo.Adapter.IsConnected')?.summary).toBe('True when connected.');
    const m = map.get('M:Demo.Adapter.Send(System.Int32,System.Byte[])');
    expect(m?.summary).toBe('Sends one frame.');
    expect(m?.params).toEqual({ id: 'Arbitration ID.', data: 'Payload bytes.' });
    expect(m?.returns).toBe('True if queued.');
  });

  it('parses Python functions, classes, constructors, staticmethods, properties, defaults, and docstrings', () => {
    const py = `"""Simulated bench module."""

def measure_rail(rail: int, load_amps: float = 1.0) -> float:
    """Measure a power rail voltage."""
    return 3.3

class BenchRig:
    """Controls the simulated test rig."""
    timeout_ms: int = 5000

    def __init__(self, serial: str):
        """Open a rig session."""
        pass

    @staticmethod
    def version() -> str:
        return "2.0"

    @property
    def connected(self) -> bool:
        """True when online."""
        return True

    @connected.setter
    def connected(self, val: bool) -> None:
        pass
`;
    const r = parsePythonSource(py);
    expect(r.ok).toBe(true);
    expect(r.moduleDoc).toBe('Simulated bench module.');
    expect(r.functions).toHaveLength(1);
    expect(r.functions[0]).toMatchObject({
      kind: 'function',
      name: 'measure_rail',
      returnType: 'float',
      doc: 'Measure a power rail voltage.',
    });
    expect(r.functions[0].params).toEqual([
      { name: 'rail', type: 'int', kind: 'positional' },
      { name: 'load_amps', type: 'float', hasDefault: true, defaultValue: '1.0', kind: 'positional' },
    ]);
    expect(r.classes).toHaveLength(1);
    const cls = r.classes[0];
    expect(cls.name).toBe('BenchRig');
    expect(cls.doc).toBe('Controls the simulated test rig.');
    expect(cls.members.map((x) => `${x.kind}:${x.name}`)).toEqual([
      'constructor:__init__',
      'attribute:timeout_ms',
      'staticmethod:version',
      'property:connected',
    ]);
    expect(cls.members.find((x) => x.name === 'connected')?.canWrite).toBe(true);
  });

  it('parses LabVIEW .lvproj XML for VI and LVClass items', () => {
    const lvproj = `<?xml version='1.0' encoding='UTF-8'?>
<Project Type="Project" LVVersion="21008000">
  <Item Name="My Computer" Type="My Computer">
    <Item Name="MeasureVout.vi" Type="VI" URL="../VIs/MeasureVout.vi"/>
    <Item Name="PowerSupply.lvclass" Type="LVClass" URL="../Classes/PowerSupply.lvclass"/>
    <Item Name="Readme.txt" Type="Document" URL="../Readme.txt"/>
  </Item>
</Project>`;
    const items = parseLvprojXml(lvproj, 'C:\\Proj\\Sub');
    expect(items.map((x) => [x.name, x.kind])).toEqual([
      ['MeasureVout.vi', 'VI'],
      ['PowerSupply.lvclass', 'LVClass'],
    ]);
  });

  it.runIf(process.platform === 'win32')('lists COM servers and reflects Scripting.Dictionary via IDispatch', async () => {
    const servers = listComServers(true);
    expect(servers.some((s) => s.progId === 'Scripting.Dictionary')).toBe(true);
    const r = await inspectCom({ progId: 'Scripting.Dictionary' });
    expect(r.ok).toBe(true);
    expect(r.types.length).toBeGreaterThanOrEqual(1);
    const names = r.types[0].members.map((mb) => mb.name);
    expect(names).toEqual(expect.arrayContaining(['Add', 'Exists', 'Item', 'Count', 'RemoveAll']));
    void comAdapter;
  }, 30_000);
});
