import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readSequenceFile } from '../files';
import { harness } from '../engine/testkit';
import '../shared/steps/builtins/index';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import type { PropertyObject } from '../shared/model/property';
import { peImageInfo } from './c-proto';
import { DotNetAdapter, hostFor } from './dotnet';
import { runModuleCall } from './framework';
import { NativeAdapter } from './native';
import { boolP, fakeStep, numP, refP, strP, type FakeStep } from './testing';

const ROOT = resolve(__dirname, '..', '..');
const PREBUILT = join(ROOT, 'examples', 'dlls', 'staf-sim-dut', 'prebuilt');
const NATIVE_X86 = join(PREBUILT, 'x86', 'StafSimNative_x86.dll');
const NATIVE_X64 = join(PREBUILT, 'x64', 'StafSimNative_x64.dll');
const DOTNET_X86 = join(PREBUILT, 'x86', 'StafSimDotNet_x86.dll');
const DOTNET_X64 = join(PREBUILT, 'x64', 'StafSimDotNet_x64.dll');
const DOTNET_FX_X86 = join(PREBUILT, 'net48-x86', 'StafSimDotNetFx_x86.dll');
const DEMO_SEQ = join(ROOT, 'examples', 'sequences', 'Mixed_32bit_64bit_DLL_Demo.seq');

const dll = new NativeAdapter('DLL', 'C/C++ DLL');
const net = new DotNetAdapter();

afterAll(() => {
  dll.disposeAll();
  net.disposeAll();
});

const local = (sx: FakeStep, name: string): PropertyObject => sx.ctx.fields![0].fields!.find((f) => f.name === name)!;
const p = (name: string, valueExpr: string, direction: ModuleParam['direction'] = 'in', type?: string, extra?: Record<string, unknown>): ModuleParam =>
  ({ name, valueExpr, direction, ...(type ? { type } : {}), ...(extra ? { extra } : {}) });
const ret = (valueExpr: string, type?: string): ModuleParam => p('return', valueExpr, 'return', type);
const arr = (name: string, values: number[]): PropertyObject => ({
  name, kind: 'Array', flags: 0, elementType: { kind: 'Number' },
  elements: values.map((v, i) => numP(`[${i}]`, v)),
  lowerBounds: [0], upperBounds: [values.length - 1],
});

const runDll = async (sx: FakeStep): Promise<FakeStep> => { await runModuleCall(sx, () => dll); return sx; };
const runNet = async (sx: FakeStep): Promise<FakeStep> => { await runModuleCall(sx, () => net); return sx; };

describe('PE/CLR image bitness & routing', () => {
  it('routes core, core-x86, fx, fx-x86 cleanly across platforms', () => {
    expect(hostFor({ kind: 'core', version: '8.0' }, 'win32', 'anycpu')).toBe('core');
    expect(hostFor({ kind: 'core', version: '8.0' }, 'win32', 'x64')).toBe('core');
    expect(hostFor({ kind: 'core', version: '8.0' }, 'win32', 'x86')).toBe('core-x86');
    expect(hostFor({ kind: 'core', version: '8.0' }, 'linux', 'x86')).toBeNull();
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'win32', 'anycpu')).toBe('fx');
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'win32', 'x64')).toBe('fx');
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'win32', 'x86')).toBe('fx-x86');
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'darwin', 'x86')).toBeNull();
  });

  it.runIf(existsSync(NATIVE_X86) && existsSync(DOTNET_FX_X86))('distinguishes native x86/x64 and managed 32BITREQUIRED / x64 images', () => {
    expect(peImageInfo(readFileSync(NATIVE_X86))).toMatchObject({ machine: 'x86', isManaged: false, bitness: 'x86' });
    expect(peImageInfo(readFileSync(NATIVE_X64))).toMatchObject({ machine: 'x64', isManaged: false, bitness: 'x64' });
    expect(peImageInfo(readFileSync(DOTNET_X86))).toMatchObject({ machine: 'x86', isManaged: true, bitness: 'x86' });
    expect(peImageInfo(readFileSync(DOTNET_X64))).toMatchObject({ machine: 'x64', isManaged: true, bitness: 'x64' });
    expect(peImageInfo(readFileSync(DOTNET_FX_X86))).toMatchObject({ machine: 'x86', isManaged: true, bitness: 'x86' });
  });
});

describe.runIf(process.platform === 'win32' && existsSync(NATIVE_X86) && existsSync(DOTNET_FX_X86))(
  'Mixed 32-bit and 64-bit DLL execution from 64-bit STAF Sequencer',
  () => {
    it('calls 32-bit Windows SysWOW64\\kernel32.dll from the 64-bit host', async () => {
      const k32x86 = 'C:\\Windows\\SysWOW64\\kernel32.dll';
      const mul = await runDll(fakeStep({
        adapter: 'DLL', path: k32x86, member: 'MulDiv',
        params: [p('nNumber', '6', 'in', 'int32_t'), p('nNumerator', '7', 'in', 'int32_t'), p('nDenominator', '2', 'in', 'int32_t'), ret('Locals.R', 'int32_t')],
        extra: { callingConvention: 'stdcall' },
      }, { locals: [numP('R', 0)] }));
      expect(local(mul, 'R').value).toBe(21);

      const len = await runDll(fakeStep({
        adapter: 'DLL', path: k32x86, member: 'lstrlenA',
        params: [p('lpString', '"STAF-x86"', 'in', 'const char *'), ret('Locals.Len', 'int32_t')],
        extra: { callingConvention: 'stdcall' },
      }, { locals: [numP('Len', 0)] }));
      expect(local(len, 'Len').value).toBe(8);

      const pid = await runDll(fakeStep({
        adapter: 'DLL', path: k32x86, member: 'GetCurrentProcessId',
        params: [ret('Locals.Pid', 'uint32_t')],
        extra: { callingConvention: 'stdcall' },
      }, { locals: [numP('Pid', 0)] }));
      expect(Number(local(pid, 'Pid').value)).toBeGreaterThan(0);
    }, 30_000);

    it('runs 32-bit and 64-bit native simulation DLLs side-by-side', async () => {
      const b32 = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X86, member: 'SimDut_GetBitness',
        params: [ret('Locals.B', 'int32_t')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [numP('B', 0)] }));
      expect(local(b32, 'B').value).toBe(32);

      const b64 = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X64, member: 'SimDut_GetBitness',
        params: [ret('Locals.B', 'int32_t')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [numP('B', 0)] }));
      expect(local(b64, 'B').value).toBe(64);

      const rail = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X86, member: 'SimDut_MeasureRailVoltage',
        params: [p('railIndex', '0', 'in', 'int32_t'), p('loadAmps', '1.5', 'in', 'double'), ret('Locals.V', 'double')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [numP('V', 0)] }));
      expect(Number(local(rail, 'V').value)).toBeCloseTo(3.2775, 4);

      const temp = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X86, member: 'SimDut_MeasureTempAndStatus',
        params: [p('ambientC', '25', 'in', 'double'), p('powerW', '5', 'in', 'double'), p('tempOutC', 'Locals.TempC', 'out', 'double *'), p('overTempOut', 'Locals.Over', 'out', 'int32_t *'), ret('Locals.Rc', 'int32_t')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [numP('TempC', 0), numP('Over', 0), numP('Rc', -1)] }));
      expect(Number(local(temp, 'TempC').value)).toBeCloseTo(46, 4);
      expect(local(temp, 'Over').value).toBe(0);
      expect(local(temp, 'Rc').value).toBe(0);

      const tag = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X86, member: 'SimDut_FormatCalibrationTag',
        params: [p('serial', '"UUT1"', 'in', 'const char *'), p('bitness', '32', 'in', 'int32_t'), p('outBuf', 'Locals.Tag', 'out', 'char *', { bufferSize: 64 }), p('bufLen', '64', 'in', 'int32_t'), ret('Locals.Len', 'int32_t')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [strP('Tag', ''), numP('Len', 0)] }));
      expect(local(tag, 'Tag').value).toBe('CAL-UUT1-x32');
      expect(local(tag, 'Len').value).toBe(12);

      const wave = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X86, member: 'SimDut_AnalyzeWaveform',
        params: [p('samples', 'Locals.Wave', 'in', 'const double *'), p('count', '4', 'in', 'int32_t'), p('meanOut', 'Locals.Mean', 'out', 'double *'), p('peakToPeakOut', 'Locals.PP', 'out', 'double *'), ret('Locals.Rc', 'int32_t')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [arr('Wave', [1, 2, 3, 4]), numP('Mean', 0), numP('PP', 0), numP('Rc', -1)] }));
      expect(Number(local(wave, 'Mean').value)).toBeCloseTo(2.5, 4);
      expect(Number(local(wave, 'PP').value)).toBeCloseTo(3, 4);

      const eff = await runDll(fakeStep({
        adapter: 'DLL', path: NATIVE_X64, member: 'SimDut_CalculateEfficiency',
        params: [p('vIn', '12', 'in', 'double'), p('iIn', '1.2', 'in', 'double'), p('vOut', '5', 'in', 'double'), p('iOut', '2.5', 'in', 'double'), ret('Locals.Eff', 'double')],
        extra: { header: 'staf_sim_native.h' },
      }, { locals: [numP('Eff', 0)] }));
      expect(Number(local(eff, 'Eff').value)).toBeCloseTo(86.8055, 3);
    }, 60_000);

    it('runs .NET 8 x86, .NET 8 x64, and .NET Framework 4.8 x86 assemblies side-by-side', async () => {
      const simCall = (path: string, member: string | undefined, params: ModuleParam[], extra: Record<string, unknown> = {}): ModuleCall =>
        ({ adapter: 'DotNet', path, className: 'Staf.SimDut.BenchSimulator', member, params, extra });

      // .NET 8 x86
      const locals86 = [numP('Bits', 0), refP('Sim'), numP('V', 0), boolP('Ok', false), numP('Leak', 0), strP('Fw', ''), arr('Sweep', [])];
      await runNet(fakeStep(simCall(DOTNET_X86, 'GetProcessBitness', [ret('Locals.Bits')], { static: true }), { locals: locals86 }));
      expect(locals86[0].value).toBe(32);

      await runNet(fakeStep(simCall(DOTNET_X86, undefined, [p('serial', '"SN-86"', 'in', 'System.String')], { memberKind: 'constructor', instance: 'Locals.Sim' }), { locals: locals86 }));
      expect(String(locals86[1].value)).toMatch(/^netobj:\d+$/);

      const v86 = await runNet(fakeStep(simCall(DOTNET_X86, 'MeasureVoltage', [p('nominalV', '5.0', 'in', 'System.Double'), p('loadOhms', '10.0', 'in', 'System.Double'), ret('Locals.V')], { instance: 'Locals.Sim' }), { locals: locals86 }));
      expect(Number(local(v86, 'V').value)).toBeCloseTo(4.99, 4);

      const st86 = await runNet(fakeStep(simCall(DOTNET_X86, 'RunSelfTest', [p('leakageMicroAmps', 'Locals.Leak', 'out', 'System.Double'), p('firmwareRev', 'Locals.Fw', 'out', 'System.String'), ret('Locals.Ok')], { instance: 'Locals.Sim' }), { locals: locals86 }));
      expect(local(st86, 'Ok').value).toBe(true);
      expect(Number(local(st86, 'Leak').value)).toBeCloseTo(1.25, 4);
      expect(local(st86, 'Fw').value).toBe('STAF-FW-2.4-x32');

      const sw86 = await runNet(fakeStep(simCall(DOTNET_X86, 'SweepRail', [p('startV', '3.0', 'in', 'System.Double'), p('stepV', '0.5', 'in', 'System.Double'), p('points', '3', 'in', 'System.Int32'), ret('Locals.Sweep')], { instance: 'Locals.Sim' }), { locals: locals86 }));
      expect(local(sw86, 'Sweep').elements!.map((e) => e.value)).toEqual([3, 3.5, 4]);

      // .NET 8 x64
      const b64 = await runNet(fakeStep(simCall(DOTNET_X64, 'GetProcessBitness', [ret('Locals.Bits')], { static: true }), { locals: [numP('Bits', 0)] }));
      expect(local(b64, 'Bits').value).toBe(64);

      // .NET Framework 4.8 x86
      const localsFx = [numP('Bits', 0), refP('Sim'), numP('V', 0)];
      await runNet(fakeStep(simCall(DOTNET_FX_X86, 'GetProcessBitness', [ret('Locals.Bits')], { static: true }), { locals: localsFx }));
      expect(localsFx[0].value).toBe(32);
      await runNet(fakeStep(simCall(DOTNET_FX_X86, undefined, [p('serial', '"SN-FX86"', 'in', 'System.String')], { memberKind: 'constructor', instance: 'Locals.Sim' }), { locals: localsFx }));
      const vfx = await runNet(fakeStep(simCall(DOTNET_FX_X86, 'MeasureVoltage', [p('nominalV', '12.0', 'in', 'System.Double'), p('loadOhms', '12.0', 'in', 'System.Double'), ret('Locals.V')], { instance: 'Locals.Sim' }), { locals: localsFx }));
      expect(Number(local(vfx, 'V').value)).toBeCloseTo(11.98, 4);
    }, 60_000);

    it('executes a chained .NET call in one step on 32-bit x86 (new BenchSimulator("SN-CHAIN").MeasureVoltage(5.0, 10.0))', async () => {
      const locals = [refP('Sim'), numP('V', 0)];
      const sx = await runNet(fakeStep({
        adapter: 'DotNet',
        path: DOTNET_X86,
        className: 'Staf.SimDut.BenchSimulator',
        member: 'MeasureVoltage',
        params: [
          p('serial', '"SN-CHAIN"', 'in', 'System.String', { segmentIndex: 0 }),
          p('nominalV', '5.0', 'in', 'System.Double', { segmentIndex: 1 }),
          p('loadOhms', '10.0', 'in', 'System.Double', { segmentIndex: 1 }),
          p('return', 'Locals.V', 'return', 'System.Double', { segmentIndex: 1 }),
        ],
        extra: {
          instance: 'Locals.Sim',
          chain: [
            { kind: 'ctor', isStatic: false },
            { kind: 'method', member: 'MeasureVoltage', isStatic: false },
          ],
        },
      }, { locals }));
      expect(String(local(sx, 'Sim').value)).toMatch(/^netobj:\d+$/);
      expect(Number(local(sx, 'V').value)).toBeCloseTo(4.99, 4);
    }, 60_000);

    it.runIf(existsSync(DEMO_SEQ))('executes Mixed_32bit_64bit_DLL_Demo.seq end-to-end with Passed verdict', async () => {
      const loaded = await readSequenceFile(DEMO_SEQ);
      const h = harness({ adapters: [dll, net] });
      const ex = await h.engine.start({ t: 'start', file: loaded.doc, sequence: 'MainSequence', modelPath: null });
      const res = await ex.done;
      expect(res.status).toBe('Passed');
    }, 90_000);
  },
);
