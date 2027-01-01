import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { assemblyTargetFramework, DotNetAdapter, hostFor } from './dotnet';
import { runModuleCall } from './framework';
import { fakeStep, numP, refP, strP, type FakeStep } from './testing';

const APP = resolve(__dirname, '..', '..');
const net = new DotNetAdapter();
const haveDotnet = spawnSync('dotnet', ['--version']).status === 0;
let asm = '';

beforeAll(() => {
  if (!haveDotnet) return; // no .NET SDK here; the suite below skips, as in api-shim.test.ts
  execFileSync(process.execPath, [join(APP, 'scripts', 'build-hosts.mjs'), '--only', 'dotnet', '--if-missing'], { stdio: 'inherit' });
  // Build the test assembly in a temp folder so no build output lands in src/.
  const dir = mkdtempSync(join(tmpdir(), 'sq-dotnet-fixture-'));
  const src = join(__dirname, 'fixtures', 'dotnet', 'Instrument');
  copyFileSync(join(src, 'Dmm.cs'), join(dir, 'Dmm.cs'));
  const proj = readFileSync(join(src, 'Instrument.csproj'), 'utf8')
    // Reference the shim DLL built by scripts/vitest-global-setup.mjs, not its project: building the project from two
    // test files at once raced on its obj/ folder.
    .replace(/<ProjectReference Include="[^"]*TestSequencer\.ApiShim\.csproj"\s*\/>/, `<Reference Include="TestSequencer.ApiShim"><HintPath>${join(APP, 'hosts', 'api-shim', 'dotnet', 'bin', 'Release', 'net8.0', 'TestSequencer.ApiShim.dll')}</HintPath></Reference>`);
  writeFileSync(join(dir, 'Instrument.csproj'), proj);
  execFileSync('dotnet', ['build', join(dir, 'Instrument.csproj'), '-c', 'Release', '-o', join(dir, 'out'), '--nologo', '-v', 'quiet'], { stdio: 'inherit' });
  asm = join(dir, 'out', 'Fixtures.Instrument.dll');
}, 300_000);
afterAll(() => net.disposeAll());

const run = async (sx: FakeStep): Promise<FakeStep> => { await runModuleCall(sx, () => net); return sx; };
const local = (sx: FakeStep, name: string): PropertyObject => sx.ctx.fields![0].fields!.find((f) => f.name === name)!;
const ret = (valueExpr: string): ModuleParam => ({ name: 'return', direction: 'return', valueExpr });
const arg = (name: string, valueExpr: string, type?: string, direction: ModuleParam['direction'] = 'in'): ModuleParam => ({ name, valueExpr, direction, ...(type ? { type } : {}) });
const dmm = (member: string | undefined, params: ModuleParam[], extra: Record<string, unknown> = {}): ModuleCall =>
  ({ adapter: 'DotNet', path: asm, className: 'Fixtures.Dmm', member, params, extra });

describe.runIf(haveDotnet)('.NET adapter', () => {
  it('instance created in setup used in main', async () => {
    const locals = [refP('Dmm'), numP('V'), strP('S'), numP('Reads')];
    // Setup: the constructor stores the new object in the Class Object reference.
    await run(fakeStep(dmm(undefined, [arg('serial', '"SN-42"', 'System.String')], { memberKind: 'constructor', instance: 'Locals.Dmm' }), { locals }));
    const handle = locals[0].value;
    expect(String(handle)).toMatch(/^netobj:\d+$/);

    // Main: two calls on the same object; its state carries over.
    const read = () => fakeStep(dmm('Read', [ret('Locals.V')], { instance: 'Locals.Dmm' }), { locals });
    expect(local(await run(read()), 'V').value).toBe(1.25);
    expect(local(await run(read()), 'V').value).toBe(2.5);

    // Properties and fields, get and set.
    const serial = await run(fakeStep(dmm('Serial', [ret('Locals.S')], { instance: 'Locals.Dmm', memberKind: 'property', access: 'get' }), { locals }));
    expect(local(serial, 'S').value).toBe('SN-42');
    await run(fakeStep(dmm('Serial', [arg('value', '"SN-43"')], { instance: 'Locals.Dmm', memberKind: 'property', access: 'set' }), { locals }));
    const serial2 = await run(fakeStep(dmm('Serial', [ret('Locals.S')], { instance: 'Locals.Dmm', memberKind: 'property', access: 'get' }), { locals }));
    expect(local(serial2, 'S').value).toBe('SN-43');
    const reads = await run(fakeStep(dmm('Reads', [ret('Locals.Reads')], { instance: 'Locals.Dmm', memberKind: 'field', access: 'get' }), { locals }));
    expect(local(reads, 'Reads').value).toBe(2);
    const vendor = await run(fakeStep(dmm('Vendor', [ret('Locals.S')], { static: true, memberKind: 'field', access: 'get' }), { locals }));
    expect(local(vendor, 'S').value).toBe('TestFlow');
  }, 60_000);

  it('ref and out parameters come back', async () => {
    const locals = [refP('Dmm'), numP('Value'), numP('Count', 4)];
    await run(fakeStep(dmm(undefined, [], { memberKind: 'constructor', instance: 'Locals.Dmm' }), { locals }));
    const sx = await run(fakeStep(dmm('Measure', [arg('value', 'Locals.Value', 'System.Double', 'out'), arg('count', 'Locals.Count', 'System.Int32', 'inout')], { instance: 'Locals.Dmm' }), { locals }));
    expect(local(sx, 'Count').value).toBe(5);
    expect(local(sx, 'Value').value).toBe(17.5);
  }, 60_000);

  it('static overloads resolve by declared type, arrays and 2-D arrays map, Int64 keeps its bits', async () => {
    const d = await run(fakeStep(dmm('Scale', [arg('x', '3', 'System.Double'), arg('gain', '2', 'System.Double'), ret('Locals.R')], { static: true }), { locals: [numP('R')] }));
    expect(local(d, 'R').value).toBe(6);
    const i = await run(fakeStep(dmm('Scale', [arg('x', '3', 'System.Int32'), arg('gain', '2', 'System.Int32'), ret('Locals.R')], { static: true }), { locals: [numP('R')] }));
    expect(local(i, 'R').value).toBe(1006);

    const j = await run(fakeStep(dmm('Join', [arg('parts', '{"a","b","c"}'), ret('Locals.S')], { static: true }), { locals: [strP('S')] }));
    expect(local(j, 'S').value).toBe('a,b,c');
    const sq = { name: 'Sq', kind: 'Array' as const, flags: 0, elementType: { kind: 'Number' as const }, elements: [], lowerBounds: [0], upperBounds: [-1] };
    const s = await run(fakeStep(dmm('Squares', [arg('n', '4'), ret('Locals.Sq')], { static: true }), { locals: [sq] }));
    expect(local(s, 'Sq').elements!.map((e) => e.value)).toEqual([0, 1, 4, 9]);

    const grid: PropertyObject = { name: 'G', kind: 'Array', flags: 0, elementType: { kind: 'Number' }, elements: [], lowerBounds: [0, 0], upperBounds: [-1, -1] };
    const g = await run(fakeStep(dmm('Grid', [ret('Locals.G')], { static: true }), { locals: [grid, numP('Sum')] }));
    expect(local(g, 'G').upperBounds).toEqual([1, 2]);
    const sum = await run(fakeStep(dmm('Sum2D', [arg('g', 'Locals.G'), ret('Locals.Sum')], { static: true }), { locals: g.ctx.fields![0].fields }));
    expect(local(sum, 'Sum').value).toBe(21);

    const big = { name: 'B', kind: 'Number' as const, numRep: 'Int64' as const, value: 0n, flags: 0 };
    const b = await run(fakeStep(dmm('Big', [ret('Locals.B')], { static: true }), { locals: [big] }));
    expect(local(b, 'B').value).toBe(2n ** 62n + 1n);
  }, 60_000);

  it('structs map to containers both ways, including ref structs; dictionaries take containers', async () => {
    const pt = (name: string, x: number, y: number, label: string) => container(name, [numP('X', x), numP('Y', y), strP('Label', label)]);
    const locals = [pt('A', 0, 0, 'a'), pt('B', 4, 10, 'b'), pt('M', 0, 0, '')];
    const m = await run(fakeStep(dmm('Mid', [arg('a', 'Locals.A'), arg('b', 'Locals.B'), ret('Locals.M')], { static: true }), { locals }));
    expect(local(m, 'M').fields!.map((f) => f.value)).toEqual([2, 5, 'a|b']);
    const n = await run(fakeStep(dmm('Nudge', [arg('p', 'Locals.B', 'Fixtures.Point', 'inout')], { static: true }), { locals }));
    expect(local(n, 'B').fields!.map((f) => f.value)).toEqual([5, 11, 'b']);
    const t = await run(fakeStep(dmm('Total', [arg('d', 'Locals.A'), ret('Locals.T')], { static: true }), { locals: [container('A', [numP('p', 1.5), numP('q', 2)]), numP('T')] }));
    expect(local(t, 'T').value).toBe(3.5);
  }, 60_000);

  it('enums pass as numbers and import for custom data types', async () => {
    const r = await run(fakeStep(dmm('RangeValue', [arg('r', '100'), ret('Locals.R')], { static: true }), { locals: [numP('R')] }));
    expect(local(r, 'R').value).toBe(100);
    const rStr = await run(fakeStep(dmm('RangeValue', [arg('r', '"High"'), ret('Locals.R')], { static: true }), { locals: [numP('R')] }));
    expect(local(rStr, 'R').value).toBe(100);
    const info = await net.enumInfo(asm, 'Fixtures.Channels');
    expect(info.flags).toBe(true);
    expect(info.values).toEqual([{ name: 'None', value: 0 }, { name: 'A', value: 1 }, { name: 'B', value: 2 }, { name: 'C', value: 4 }]);
    const d = (await net.describe(asm)) as {
      types: {
        name: string;
        isEnum: boolean;
        isFlags?: boolean;
        enumValues?: { name: string; value: number }[];
        members: { name: string; params?: { name: string; isEnum?: boolean; enumValues?: { name: string; value: number }[] }[] }[];
      }[];
    };
    const dmmType = d.types.find((t) => t.name === 'Fixtures.Dmm')!;
    expect(dmmType.members.map((x) => x.name)).toEqual(expect.arrayContaining(['Read', 'Measure', 'Serial', 'Reads']));
    const rangeVal = dmmType.members.find((m) => m.name === 'RangeValue')!;
    expect(rangeVal.params?.[0]?.isEnum).toBe(true);
    expect(rangeVal.params?.[0]?.enumValues).toEqual([
      { name: 'Low', value: 1 }, { name: 'Mid', value: 10 }, { name: 'High', value: 100 },
    ]);
    const chType = d.types.find((t) => t.name === 'Fixtures.Channels')!;
    expect(chType.isEnum).toBe(true);
    expect(chType.isFlags).toBe(true);
    expect(chType.enumValues).toEqual(info.values);

    const dt = (await net.describeType('Fixtures.Range', asm)) as { isEnum: boolean; enumValues?: { name: string; value: number }[] };
    expect(dt.isEnum).toBe(true);
    expect(dt.enumValues).toEqual([{ name: 'Low', value: 1 }, { name: 'Mid', value: 10 }, { name: 'High', value: 100 }]);
  }, 60_000);

  it('an exception is a run-time error with the .NET stack trace; Console output does not break the protocol', async () => {
    const locals = [refP('Dmm'), strP('S')];
    await run(fakeStep(dmm(undefined, [], { memberKind: 'constructor', instance: 'Locals.Dmm' }), { locals }));
    const err = await runModuleCall(fakeStep(dmm('Fail', [], { instance: 'Locals.Dmm' }), { locals }), () => net).catch((e) => e as Error);
    expect((err as Error).message).toMatch(/^System\.InvalidOperationException: relay stuck/);
    expect((err as Error).message).toMatch(/at Fixtures\.Dmm\.Fail\(\)/);
    const c = await run(fakeStep(dmm('Chatty', [ret('Locals.S')], { static: true }), { locals }));
    expect(local(c, 'S').value).toBe('ok');
  }, 60_000);

  it('runtime assemblies by name work without a file', async () => {
    const sx = await run(fakeStep({ adapter: 'DotNet', className: 'System.Math', member: 'Max', params: [arg('a', '3', 'System.Double'), arg('b', '9', 'System.Double'), ret('Locals.R')], extra: { static: true, assemblyName: 'System.Runtime' } }, { locals: [numP('R')] }));
    expect(local(sx, 'R').value).toBe(9);
  }, 60_000);

  it('abort kills a hung .NET call and the next call works', async () => {
    const sx = fakeStep(dmm('Hang', [], { static: true }), { executionId: 'net-abort' });
    const p = runModuleCall(sx, () => net);
    p.catch(() => {});
    await new Promise((r) => setTimeout(r, 500));
    const t0 = performance.now();
    sx.abort();
    await expect(p).rejects.toThrow(/aborted/);
    expect(performance.now() - t0).toBeLessThan(1000);
    const ok = await run(fakeStep(dmm('Scale', [arg('x', '2', 'System.Double'), arg('gain', '2', 'System.Double'), ret('Locals.R')], { static: true }), { locals: [numP('R')] }));
    expect(local(ok, 'R').value).toBe(4);
  }, 60_000);

  it('reads the target framework from assembly bytes and routes Framework assemblies to Windows only', () => {
    const tf = assemblyTargetFramework(readFileSync(asm));
    expect(tf).toEqual({ kind: 'core', version: '8.0' });
    const fx = Buffer.from('....\u0000.NETFramework,Version=v4.8\u0000...', 'latin1');
    expect(assemblyTargetFramework(fx)).toEqual({ kind: 'framework', version: '4.8' });
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'win32')).toBe('fx');
    expect(hostFor({ kind: 'framework', version: '4.8' }, 'darwin')).toBeNull();
    expect(hostFor({ kind: 'standard', version: '2.0' }, 'linux')).toBe('core');
  });

  it('expands complex DTO classes into containers and supports per-member fieldBindings (in, out, and both)', async () => {
    const req = container('Req', [
      numP('ServiceId', 0x22),
      strP('Name', 'ReadVIN'),
      { name: 'Data', kind: 'Array', flags: 0, elementType: { kind: 'Number' }, elements: [numP('[0]', 0x22), numP('[1]', 0xf1), numP('[2]', 0x90)], lowerBounds: [0], upperBounds: [2] },
    ]);
    const resp = container('Resp');
    const sx = await run(fakeStep(dmm('ExecuteUds', [
      arg('req', 'Locals.Req', 'Fixtures.UdsRequest'),
      ret('Locals.Resp'),
    ], { static: true }), { locals: [req, resp] }));

    const r = local(sx, 'Resp');
    expect(r.kind).toBe('Container');
    expect(r.fields!.find((f) => f.name === 'StatusCode')?.value).toBe(0x62);
    expect(r.fields!.find((f) => f.name === 'Message')?.value).toBe('OK:ReadVIN');
    expect(r.fields!.find((f) => f.name === 'Payload')?.elements!.map((e) => e.value)).toEqual([0x22, 0xf1, 0x90]);
    expect(r.fields!.find((f) => f.name === 'Tags')?.elements!.map((e) => e.value)).toEqual(['uds', 'ok']);
    const meta = r.fields!.find((f) => f.name === 'Meta');
    expect(meta?.fields!.find((f) => f.name === 'X')?.value).toBe(0x22);
    expect(meta?.fields!.find((f) => f.name === 'Label')?.value).toBe('ReadVIN');

    // Direct fieldBindings for both input DTO and output DTO without Container variables, plus Reference handle ('both').
    const locals2 = [
      refP('RespRef'),
      numP('Code', 0),
      strP('Msg', ''),
      { name: 'Bytes', kind: 'Array' as const, flags: 0, elementType: { kind: 'Number' as const }, elements: [], lowerBounds: [0], upperBounds: [-1] },
    ];
    const sx2 = await run(fakeStep(dmm('ExecuteUds', [
      {
        name: 'req',
        direction: 'in',
        valueExpr: '',
        type: 'Fixtures.UdsRequest',
        extra: { fieldBindings: { ServiceId: '16', Name: '"DiagSession"' } },
      },
      {
        name: 'return',
        direction: 'return',
        valueExpr: 'Locals.RespRef',
        type: 'Fixtures.UdsResponse',
        extra: { fieldBindings: { StatusCode: 'Locals.Code', Message: 'Locals.Msg', Payload: 'Locals.Bytes' } },
      },
    ], { static: true }), { locals: locals2 }));
    expect(String(local(sx2, 'RespRef').value)).toMatch(/^netobj:\d+$/);
    expect(local(sx2, 'Code').value).toBe(0x50);
    expect(local(sx2, 'Msg').value).toBe('OK:DiagSession');
    expect(local(sx2, 'Bytes').elements!.map((e) => e.value)).toEqual([0x62, 0xf1, 0x90]);
  }, 60_000);

  it('round-trips Dictionary<string, string> and Dictionary<int, string>', async () => {
    const dtcMap = container('DtcMap', [], 'Dictionary');
    const intMap = container('IntMap', [strP('1', 'One'), strP('2', 'Two')], 'Dictionary');
    const intOut = container('IntOut', [], 'Dictionary');
    const locals = [dtcMap, strP('Desc', ''), intMap, intOut];

    const sx1 = await run(fakeStep(dmm('GetDtcMap', [ret('Locals.DtcMap')], { static: true }), { locals }));
    expect(local(sx1, 'DtcMap').fields!.find((f) => f.name === 'P0100')?.value).toBe('MAF Sensor');
    expect(local(sx1, 'DtcMap').fields!.find((f) => f.name === 'U0100')?.value).toBe('Lost Comm ECM');

    const sx2 = await run(fakeStep(dmm('LookupCode', [
      arg('map', 'Locals.DtcMap', 'System.Collections.Generic.Dictionary`2[[System.String],[System.String]]'),
      arg('code', '"P0100"', 'System.String'),
      ret('Locals.Desc'),
    ], { static: true }), { locals: sx1.ctx.fields![0].fields }));
    expect(local(sx2, 'Desc').value).toBe('MAF Sensor');

    const sx3 = await run(fakeStep(dmm('EchoIntDict', [
      arg('map', 'Locals.IntMap'),
      ret('Locals.IntOut'),
    ], { static: true }), { locals: sx2.ctx.fields![0].fields }));
    expect(local(sx3, 'IntOut').fields!.find((f) => f.name === '1')?.value).toBe('One');
    expect(local(sx3, 'IntOut').fields!.find((f) => f.name === '2')?.value).toBe('Two');
  }, 60_000);
});
