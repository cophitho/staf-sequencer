import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { isUnixLibrary, parseCType, parseHeader, peMachine } from './c-proto';
import { runModuleCall } from './framework';
import { buildPrototype, libraryCandidates, NativeAdapter } from './native';
import { fakeStep, numP, refP, strP, boolP, type FakeStep } from './testing';

const FIX = join(__dirname, 'fixtures', 'native');
const dll = new NativeAdapter('DLL', 'C/C++ DLL');
let dir = '';
let lib = '';
const canBuild = process.platform !== 'win32';

beforeAll(() => {
  if (!canBuild) return;
  dir = mkdtempSync(join(tmpdir(), 'sq-native-'));
  copyFileSync(join(FIX, 'structs.h'), join(dir, 'structs.h'));
  lib = join(dir, process.platform === 'darwin' ? 'libstructs.dylib' : 'libstructs.so');
  execFileSync('cc', ['-shared', '-fPIC', '-O1', '-o', lib, join(FIX, 'structs.c'), `-I${FIX}`]);
}, 60_000);
afterAll(() => dll.disposeAll());

const run = async (sx: FakeStep): Promise<FakeStep> => { await runModuleCall(sx, () => dll); return sx; };
const local = (sx: FakeStep, name: string): PropertyObject => sx.ctx.fields![0].fields!.find((f) => f.name === name)!;
const p = (name: string, valueExpr: string, direction: ModuleParam['direction'] = 'in', type?: string, extra?: Record<string, unknown>): ModuleParam =>
  ({ name, valueExpr, direction, ...(type ? { type } : {}), ...(extra ? { extra } : {}) });
const fn = (member: string, params: ModuleParam[], extra: Record<string, unknown> = { header: 'structs.h' }): ModuleCall =>
  ({ adapter: 'DLL', path: lib, member, params, extra });

const arr = (name: string, values: number[]): PropertyObject => ({
  name, kind: 'Array', flags: 0, elementType: { kind: 'Number' }, elements: values.map((v, i) => numP(`[${i}]`, v)), lowerBounds: [0], upperBounds: [values.length - 1],
});
const allTypes = (name: string, over: Partial<{ d: number; i: number; b: boolean; name: string; big: bigint; f: number; xs: number[] }> = {}): PropertyObject => container(name, [
  numP('d', over.d ?? 0), numP('i', over.i ?? 0), boolP('b', over.b ?? false), strP('name', over.name ?? ''),
  { name: 'big', kind: 'Number', numRep: 'Int64', value: over.big ?? 0n, flags: 0 }, numP('f', over.f ?? 0), arr('xs', over.xs ?? [0, 0, 0]),
], 'AllTypesPacked8');

describe.runIf(canBuild)('C/C++ DLL adapter', () => {
  it('struct round-trips through a test DLL we build', async () => {
    const src = allTypes('Out8', { d: 1.25, i: -7, b: true, name: 'UUT-1', big: 2n ** 62n + 3n, f: 0.5, xs: [1, 2, 3] });
    const locals = [src, allTypes('In8'), allTypes('ByVal')];
    // By reference: the DLL copies the container into another (NI Passing Structs: GetStructByRef).
    await run(fakeStep(fn('CopyStructByRef', [p('in', 'Locals.Out8'), p('out', 'Locals.In8', 'out')]), { locals }));
    const byRef = locals[1].fields!;
    expect(byRef.map((f) => f.name)).toEqual(['d', 'i', 'b', 'name', 'big', 'f', 'xs']);
    expect(byRef[0].value).toBe(1.25);
    expect(byRef[1].value).toBe(-7);
    expect(byRef[2].value).toBe(true);
    expect(byRef[3].value).toBe('UUT-1');
    expect(byRef[4].value).toBe(2n ** 62n + 3n);
    expect(byRef[5].value).toBe(0.5);
    expect(byRef[6].elements!.map((e) => e.value)).toEqual([1, 2, 3]);

    // By value, returned by value.
    await run(fakeStep(fn('RoundTrip', [p('v', 'Locals.Out8'), p('return', 'Locals.ByVal', 'return')]), { locals }));
    const byVal = locals[2].fields!;
    expect(byVal.map((f) => f.value).slice(0, 6)).toEqual([2.5, -6, false, 'UUT-1!', 2n ** 62n + 4n, 1]);
    expect(byVal[6].elements!.map((e) => e.value)).toEqual([2, 3, 4]);

    // In/out by pointer.
    await run(fakeStep(fn('Bump', [p('v', 'Locals.In8', 'inout')]), { locals }));
    expect(locals[1].fields![1].value).toBe(93);
    expect(locals[1].fields![0].value).toBe(1.75);
  }, 30_000);

  it('numbers, strings, string buffers, arrays, scalars by reference and struct values', async () => {
    const r = await run(fakeStep(fn('Add', [p('a', '2'), p('b', '40.5'), p('return', 'Locals.R', 'return')]), { locals: [numP('R')] }));
    expect(local(r, 'R').value).toBe(42.5);
    const s = await run(fakeStep(fn('SumArray', [p('xs', 'Locals.Xs'), p('n', '4'), p('return', 'Locals.R', 'return')]), { locals: [arr('Xs', [1, 2, 3, 4]), numP('R')] }));
    expect(local(s, 'R').value).toBe(10);
    const f = await run(fakeStep(fn('FillArray', [p('xs', 'Locals.Ys', 'out'), p('n', '3')]), { locals: [arr('Ys', [0, 0, 0])] }));
    expect(local(f, 'Ys').elements!.map((e) => e.value)).toEqual([0, 1.5, 3]);
    const sc = await run(fakeStep(fn('Scale', [p('v', 'Locals.V', 'inout'), p('k', '3')]), { locals: [numP('V', 2.5)] }));
    expect(local(sc, 'V').value).toBe(7.5);
    const g = await run(fakeStep(fn('Greet', [p('name', '"Ada"'), p('out', 'Locals.S', 'out', undefined, { bufferSize: 64 }), p('len', '64'), p('return', 'Locals.N', 'return')]),
      { locals: [strP('S'), numP('N')] }));
    expect(local(g, 'S').value).toBe('Hello, Ada');
    expect(local(g, 'N').value).toBe(10);
    const pt = (n: string, x: number, y: number) => container(n, [numP('x', x), numP('y', y)]);
    const m = await run(fakeStep(fn('Midpoint', [p('a', 'Locals.A'), p('b', 'Locals.B'), p('return', 'Locals.M', 'return')]), { locals: [pt('A', 0, 0), pt('B', 2, 8), pt('M', 0, 0)] }));
    expect(local(m, 'M').fields!.map((x) => x.value)).toEqual([1, 4]);
    const e = await run(fakeStep(fn('RangeValue', [p('r', '100'), p('return', 'Locals.R', 'return')]), { locals: [numP('R')] }));
    expect(local(e, 'R').value).toBe(100);
    const ps = await run(fakeStep(fn('PtrSized', [p('v', '21'), p('return', 'Locals.R', 'return')]), { locals: [numP('R')] }));
    expect(local(ps, 'R').value).toBe(42);
  }, 30_000);

  it('opaque pointers live in object references across steps', async () => {
    const locals = [refP('Counter'), numP('N')];
    await run(fakeStep(fn('MakeCounter', [p('return', 'Locals.Counter', 'return')]), { locals }));
    expect(String(locals[0].value)).toMatch(/^ptr:\d+$/);
    await run(fakeStep(fn('CountUp', [p('c', 'Locals.Counter'), p('return', 'Locals.N', 'return')]), { locals }));
    const sx = await run(fakeStep(fn('CountUp', [p('c', 'Locals.Counter'), p('return', 'Locals.N', 'return')]), { locals }));
    expect(local(sx, 'N').value).toBe(2);
    await run(fakeStep(fn('FreeCounter', [p('c', 'Locals.Counter')]), { locals }));
  }, 30_000);

  it('prototypes can be entered by hand instead of read from a header', async () => {
    const module: ModuleCall = {
      adapter: 'DLL', path: lib, member: 'Midpoint',
      params: [p('a', 'Locals.A', 'in', 'Point'), p('b', 'Locals.B', 'in', 'Point'), p('return', 'Locals.M', 'return', 'Point')],
      extra: { structs: { Point: { fields: [{ name: 'x', type: 'double' }, { name: 'y', type: 'double' }] } } },
    };
    const pt = (n: string, x: number, y: number) => container(n, [numP('x', x), numP('y', y)]);
    const sx = await run(fakeStep(module, { locals: [pt('A', 1, 1), pt('B', 3, 5), pt('M', 0, 0)] }));
    expect(local(sx, 'M').fields!.map((x) => x.value)).toEqual([2, 3]);
    const add = await run(fakeStep({ adapter: 'DLL', path: lib, member: 'Add', params: [p('a', '1', 'in', 'double'), p('b', '2', 'in', 'double'), p('r', 'Locals.R', 'return', 'double')] }, { locals: [numP('R')] }));
    expect(local(add, 'R').value).toBe(3);
  }, 30_000);

  it('a crashing DLL takes down only its host; the next call works', async () => {
    const err = await runModuleCall(fakeStep(fn('Crash', [])), () => dll).catch((e) => e as Error);
    expect((err as Error).message).toMatch(/native host stopped unexpectedly \(signal SIG(SEGV|BUS)\)/);
    const sx = await run(fakeStep(fn('Add', [p('a', '1'), p('b', '1'), p('return', 'Locals.R', 'return')]), { locals: [numP('R')] }));
    expect(local(sx, 'R').value).toBe(2);
  }, 30_000);

  it('abort kills a DLL call that never returns', async () => {
    const sx = fakeStep(fn('Hang', []), { executionId: 'dll-abort' });
    const pr = runModuleCall(sx, () => dll);
    pr.catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    const t0 = performance.now();
    sx.abort();
    await expect(pr).rejects.toThrow(/aborted/);
    expect(performance.now() - t0).toBeLessThan(1000);
  }, 30_000);

  it('a Windows DLL on this platform raises the A4 error; Foo.dll finds a rebuilt libFoo', async () => {
    const pe = new Uint8Array(512);
    pe.set([0x4d, 0x5a]);
    new DataView(pe.buffer).setUint32(0x3c, 0x80, true);
    pe.set([0x50, 0x45, 0, 0, 0x64, 0x86], 0x80);
    writeFileSync(join(dir, 'Vendor.dll'), pe);
    const sx = fakeStep({ adapter: 'DLL', path: join(dir, 'Vendor.dll'), member: 'Add', params: [] });
    await expect(runModuleCall(sx, () => dll)).rejects.toThrow(/^Module not supported on this platform: DLL\. Vendor\.dll is a Windows DLL/);
    // The same file name, rebuilt for this platform, is found next to it.
    copyFileSync(lib, join(dir, process.platform === 'darwin' ? 'libVendor.dylib' : 'libVendor.so'));
    const ok = await run(fakeStep({ ...fn('Add', [p('a', '5'), p('b', '5'), p('return', 'Locals.R', 'return')]), path: join(dir, 'Vendor.dll') }, { locals: [numP('R')] }));
    expect(local(ok, 'R').value).toBe(10);
  }, 30_000);
});

describe('C prototypes', () => {
  it('parses the header subset: pack, typedef structs, multi-declarators, enums, defines, conventions', () => {
    const h = parseHeader(readFileSync(join(FIX, 'structs.h'), 'utf8'));
    expect(h.skipped).toEqual([]);
    const all = h.structs.AllTypes;
    expect(all.pack).toBe(8);
    expect(all.fields.map((f) => f.name)).toEqual(['d', 'i', 'b', 'name', 'big', 'f', 'xs']);
    expect(all.fields[3].type).toEqual({ k: 'array', of: { k: 'prim', t: 'char' }, len: 16 });
    expect(h.structs.Point.fields.map((f) => f.name)).toEqual(['x', 'y']);
    expect(h.structs.Point.pack).toBeUndefined();
    expect(h.enums.Range.map((e) => e.value)).toEqual([1, 10, 100]);
    expect(h.defines.NAME_LEN).toBe(16);
    expect(h.functions.Greet.params.map((x) => x.type.k)).toEqual(['string', 'ptr', 'prim']);
    expect(h.functions.CopyStructByRef.params[0].type).toMatchObject({ k: 'ptr', isConst: true });
    expect(h.functions.MakeCounter.ret).toEqual({ k: 'ptr', to: { k: 'void' } });
    expect(Object.keys(h.functions)).toHaveLength(16);
  });

  it('reads Windows and CVI declarations', () => {
    const h = parseHeader(`
      #pragma pack(1)
      struct Rec { BYTE flag; DWORD count; };
      #pragma pack()
      int __stdcall Init(ViRsrc resource, ViSession *vi);
      void CVICALLBACK Done(int, double *);
      typedef int (*Callback)(int);
    `);
    expect(h.structs.Rec.pack).toBe(1);
    expect(h.functions.Init.convention).toBe('stdcall');
    expect(h.functions.Init.params[1].type).toEqual({ k: 'ptr', to: { k: 'prim', t: 'uint32' } });
    expect(h.functions.Done.params.map((x) => x.name)).toEqual(['arg1', 'arg2']);
    expect(h.skipped[0]).toMatch(/Callback/);
  });

  it('parses type strings', () => {
    expect(parseCType('const char *')).toEqual({ k: 'string' });
    expect(parseCType('char *')).toEqual({ k: 'ptr', to: { k: 'prim', t: 'char' } });
    expect(parseCType('double[]')).toEqual({ k: 'ptr', to: { k: 'prim', t: 'double' } });
    expect(parseCType('unsigned long long')).toEqual({ k: 'prim', t: 'uint64' });
    expect(parseCType('int32_t * *')).toEqual({ k: 'ptr', to: { k: 'ptr', to: { k: 'prim', t: 'int32' } } });
    expect(() => parseCType('Widget *')).toThrow(/Unknown type "Widget"/);
  });

  it('builds a prototype from the step when there is no header, and names a missing type', () => {
    const f = buildPrototype({ adapter: 'DLL', member: 'F', params: [p('a', '', 'in', 'double'), p('r', '', 'return', 'int32_t')] }, null);
    expect(f).toEqual({ name: 'F', ret: { k: 'prim', t: 'int32' }, params: [{ name: 'a', type: { k: 'prim', t: 'double' } }], convention: 'cdecl' });
    expect(() => buildPrototype({ adapter: 'DLL', member: 'F', params: [p('a', '')] }, null)).toThrow(/Parameter "a" has no C type/);
  });

  it('knows PE bitness and Unix library magic; maps Foo.dll to rebuilt names off Windows', () => {
    const pe = (machine: number): Uint8Array => {
      const b = new Uint8Array(256);
      b.set([0x4d, 0x5a]);
      new DataView(b.buffer).setUint32(0x3c, 0x40, true);
      b.set([0x50, 0x45, 0, 0, machine & 0xff, machine >> 8], 0x40);
      return b;
    };
    expect(peMachine(pe(0x014c))).toBe('x86');
    expect(peMachine(pe(0x8664))).toBe('x64');
    expect(peMachine(pe(0xaa64))).toBe('arm64');
    expect(peMachine(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toBeNull();
    expect(isUnixLibrary(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toBe(true);
    expect(isUnixLibrary(new Uint8Array([0xcf, 0xfa, 0xed, 0xfe]))).toBe(true);
    expect(libraryCandidates('bin/Foo.dll', 'darwin')).toEqual(['bin/Foo.dll', join('bin', 'Foo.dylib'), join('bin', 'libFoo.dylib'), join('bin', 'Foo.so'), join('bin', 'libFoo.so')]);
    expect(libraryCandidates('Foo.dll', 'win32')).toEqual(['Foo.dll']);
  });
});

describe.runIf(process.platform === 'win32')('C/C++ DLL adapter (Windows system DLLs)', () => {
  it('calls real kernel32.dll functions via koffi without requiring a C compiler', async () => {
    const k32 = 'C:\\Windows\\System32\\kernel32.dll';
    const mul = await run(fakeStep({
      adapter: 'DLL',
      path: k32,
      member: 'MulDiv',
      params: [
        p('nNumber', '6', 'in', 'int32_t'),
        p('nNumerator', '7', 'in', 'int32_t'),
        p('nDenominator', '2', 'in', 'int32_t'),
        p('return', 'Locals.R', 'return', 'int32_t'),
      ],
      extra: { convention: 'stdcall' },
    }, { locals: [numP('R', 0)] }));
    expect(local(mul, 'R').value).toBe(21);

    const pid = await run(fakeStep({
      adapter: 'DLL',
      path: k32,
      member: 'GetCurrentProcessId',
      params: [p('return', 'Locals.Pid', 'return', 'uint32_t')],
      extra: { convention: 'stdcall' },
    }, { locals: [numP('Pid', 0)] }));
    expect(Number(local(pid, 'Pid').value)).toBeGreaterThan(0);

    const len = await run(fakeStep({
      adapter: 'DLL',
      path: k32,
      member: 'lstrlenA',
      params: [
        p('lpString', '"STAF-Sequencer"', 'in', 'const char *'),
        p('return', 'Locals.Len', 'return', 'int32_t'),
      ],
      extra: { convention: 'stdcall' },
    }, { locals: [numP('Len', 0)] }));
    expect(local(len, 'Len').value).toBe(14);
  }, 30_000);
});
