import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import type { PropertyObject } from '../shared/model/property';
import { handleShimRequest, isContextParam, shimEnabled } from './api-shim';
import { DotNetAdapter } from './dotnet';
import { runModuleCall } from './framework';
import { PythonAdapter } from './python';
import { boolP, fakeStep, numP, strP, type FakeStep } from './testing';

const APP = resolve(__dirname, '..', '..');
const SHIM_USER = join(__dirname, 'fixtures', 'python', 'shim_user.py');
const py = new PythonAdapter();
const net = new DotNetAdapter();
const haveDotnet = spawnSync('dotnet', ['--version']).status === 0;
let asm = '';
const saved = process.env.SQ_ENABLE_API_SHIM;

beforeAll(() => {
  // The flag is read when a host starts and on each context request.
  process.env.SQ_ENABLE_API_SHIM = '1';
  if (!haveDotnet) return;
  execFileSync(process.execPath, [join(APP, 'scripts', 'build-hosts.mjs'), '--only', 'dotnet', '--if-missing'], { stdio: 'inherit' });
  const dir = mkdtempSync(join(tmpdir(), 'sq-shim-fixture-'));
  const src = join(__dirname, 'fixtures', 'dotnet', 'Instrument');
  copyFileSync(join(src, 'Dmm.cs'), join(dir, 'Dmm.cs'));
  writeFileSync(join(dir, 'Instrument.csproj'), readFileSync(join(src, 'Instrument.csproj'), 'utf8')
    // Reference the shim DLL built by scripts/vitest-global-setup.mjs, not its project: building the project from two
    // test files at once raced on its obj/ folder.
    .replace(/<ProjectReference Include="[^"]*TestSequencer\.ApiShim\.csproj"\s*\/>/, `<Reference Include="TestSequencer.ApiShim"><HintPath>${join(APP, 'hosts', 'api-shim', 'dotnet', 'bin', 'Release', 'net8.0', 'TestSequencer.ApiShim.dll')}</HintPath></Reference>`));
  execFileSync('dotnet', ['build', join(dir, 'Instrument.csproj'), '-c', 'Release', '-o', join(dir, 'out'), '--nologo', '-v', 'quiet'], { stdio: 'inherit' });
  asm = join(dir, 'out', 'Fixtures.Instrument.dll');
}, 300_000);
afterAll(() => {
  py.disposeAll();
  net.disposeAll();
  if (saved === undefined) delete process.env.SQ_ENABLE_API_SHIM;
  else process.env.SQ_ENABLE_API_SHIM = saved;
});

const ctxParam: ModuleParam = { name: 'seq_context', valueExpr: 'ThisContext', direction: 'in', type: 'SequenceContext' };
const locals = (): PropertyObject[] => [numP('Input', 4), numP('Output'), strP('Label'), boolP('Ok')];
const local = (sx: FakeStep, n: string): PropertyObject | undefined => sx.ctx.fields![0].fields!.find((f) => f.name === n);

describe('TestStand API shim (SQ_ENABLE_API_SHIM)', () => {
  it('python module sets Locals via ThisContext', async () => {
    const m: ModuleCall = { adapter: 'Python', path: SHIM_USER, member: 'set_locals',
      params: [ctxParam, { name: 'gain', valueExpr: '3', direction: 'in' }, { name: 'return', valueExpr: 'Locals.Ok', direction: 'return' }] };
    const sx = fakeStep(m, { locals: locals() });
    await runModuleCall(sx, () => py);
    expect(local(sx, 'Output')!.value).toBe(12);
    expect(local(sx, 'Label')!.value).toBe('gain 3');
    expect(local(sx, 'Created')!.value).toBe(true);   // inserted by PropOption_InsertIfMissing
    expect(local(sx, 'Ok')!.value).toBe(true);
  }, 60_000);

  it.runIf(haveDotnet)('.NET module sets Locals via its SequenceContext parameter', async () => {
    const m: ModuleCall = { adapter: 'DotNet', path: asm, className: 'Fixtures.Dmm', member: 'UseContext',
      params: [{ ...ctxParam, name: 'seqContext', type: 'NationalInstruments.TestStand.Interop.API.SequenceContext' },
        { name: 'gain', valueExpr: '2.5', direction: 'in', type: 'System.Double' }, { name: 'return', valueExpr: 'Locals.Ok', direction: 'return' }],
      extra: { static: true } };
    const sx = fakeStep(m, { locals: locals() });
    await runModuleCall(sx, () => net);
    expect(local(sx, 'Output')!.value).toBe(10);
    expect(local(sx, 'Label')!.value).toBe('gain 2.5');
    expect(local(sx, 'Created')!.value).toBe(true);
    expect(local(sx, 'Ok')!.value).toBe(true);
  }, 120_000);

  it('the flag gates it, and the context parameter is recognised by type or expression', async () => {
    process.env.SQ_ENABLE_API_SHIM = '0';
    try {
      expect(shimEnabled()).toBe(false);
      const sx = fakeStep({ adapter: 'Python', path: SHIM_USER, member: 'set_locals', params: [ctxParam, { name: 'gain', valueExpr: '1', direction: 'in' }] }, { locals: locals() });
      await expect(runModuleCall(sx, () => py)).rejects.toThrow(/Turn on the API shim \(SQ_ENABLE_API_SHIM=1\)/);
      expect(() => handleShimRequest({ token: 'x', op: 'GetValNumber', lookup: 'Locals.Input' })).toThrow(/shim is off/);
    } finally {
      process.env.SQ_ENABLE_API_SHIM = '1';
    }
    expect(() => handleShimRequest({ token: 'stale', op: 'GetValNumber', lookup: 'Locals.Input' })).toThrow(/no longer valid/);
    expect(isContextParam({ name: 'x', valueExpr: 'RunState.ThisContext', direction: 'in' })).toBe(true);
    expect(isContextParam({ name: 'x', valueExpr: 'Locals.A', direction: 'in', type: 'SequenceContext' })).toBe(true);
    expect(isContextParam({ name: 'x', valueExpr: 'Locals.A', direction: 'in', type: 'NationalInstruments.TestStand.Interop.API.SequenceContext' })).toBe(true);
    expect(isContextParam({ name: 'x', valueExpr: 'Locals.A', direction: 'in' })).toBe(false);
  });
});
