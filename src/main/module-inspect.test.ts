import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { peExports } from '../adapters/c-proto';
import { dotnetAdapter } from '../adapters/dotnet';
import { inspectDll, inspectDotNet, inspectDotNetType, listGacAssemblies, parseXmlDoc } from './module-inspect';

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
});
