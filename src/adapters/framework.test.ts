import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AdapterError } from '../engine/contracts';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { assignValue, evaluateInputs, remapArguments, runModuleCall, writeOutputs } from './framework';
import { encodeFrame, FrameDecoder, HostClient } from './host-client';
import { PythonAdapter } from './python';
import {
  DIR_TOKENS, defaultSearchDirectories, extensionAllowed, moveEntry, parseExtensionRestriction, resolveModulePath, type SearchDirEntry,
} from './search-dirs';
import { fakeStep, numP, strP } from './testing';

const FIX = join(__dirname, 'fixtures', 'python');
const py = new PythonAdapter();
afterAll(() => py.disposeAll());

const call = (member: string, params: ModuleParam[] = [], path = join(FIX, 'mathmod.py')): ModuleCall =>
  ({ adapter: 'Python', path, member, params });

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

describe('host processes', () => {
  it('frames round-trip through the decoder, split at any byte', () => {
    const a = encodeFrame({ id: 1, result: 'é' });
    const b = encodeFrame({ id: 2, method: 'ping' });
    const all = Buffer.concat([a, b]);
    const d = new FrameDecoder();
    const got: unknown[] = [];
    for (let i = 0; i < all.length; i += 3) got.push(...d.push(all.subarray(i, i + 3)));
    expect(got).toEqual([{ id: 1, result: 'é' }, { id: 2, method: 'ping' }]);
  });

  it('abort kills a hung host within 1 s and the engine keeps running', async () => {
    const execId = 'exec-abort';
    // Warm up so the timing measures the kill, not the interpreter start.
    const warm = fakeStep(call('pid', [{ name: 'r', direction: 'return', valueExpr: 'Locals.Pid' }]), { executionId: execId, locals: [numP('Pid')] });
    await runModuleCall(warm, () => py);
    const firstPid = warm.ctx.fields![0].fields![0].value as number;
    expect(alive(firstPid)).toBe(true);

    // The engine's event loop must keep turning while the module hangs.
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 10);
    const hung = fakeStep(call('hang'), { executionId: execId });
    const pending = runModuleCall(hung, () => py);
    pending.catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    const ticksBefore = ticks;
    expect(ticksBefore).toBeGreaterThan(5);

    const t0 = performance.now();
    hung.abort();
    await expect(pending).rejects.toBeInstanceOf(AdapterError);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(1000);
    const deadline = Date.now() + 1000;
    while (alive(firstPid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    expect(alive(firstPid)).toBe(false);
    // Let one more timer fire: Windows timers tick every ~15 ms, so a fast abort can finish between two ticks.
    await new Promise((r) => setTimeout(r, 50));
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(ticksBefore);

    // The next step runs on a fresh host.
    const next = fakeStep(call('add', [
      { name: 'a', direction: 'in', valueExpr: '2' }, { name: 'b', direction: 'in', valueExpr: '3' },
      { name: 'r', direction: 'return', valueExpr: 'Locals.Sum' },
    ]), { executionId: execId, locals: [numP('Sum')] });
    await runModuleCall(next, () => py);
    expect(next.ctx.fields![0].fields![0].value).toBe(5);
  }, 20_000);

  it('Abort from the engine (no signal) kills a host busy for that execution only', async () => {
    const hung = fakeStep(call('hang'), { executionId: 'exec-a2' });
    const pending = py.call(hung.step.module!, {}, hung);
    pending.catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    const t0 = performance.now();
    py.abort('exec-a2');
    await expect(pending).rejects.toThrow(/aborted/);
    expect(performance.now() - t0).toBeLessThan(1000);
  }, 20_000);

  it('a host that crashes is restarted on the next call', async () => {
    const h = new HostClient({ name: 'Python host', command: 'python3', args: [join(__dirname, '..', '..', 'hosts', 'python-host', 'host.py')] });
    try {
      await h.ping();
      await expect(h.request('call', { module: join(FIX, 'mathmod.py'), name: 'die', args: [] })).rejects.toThrow(/stopped unexpectedly/);
      expect(h.alive).toBe(false);
      const r = await h.request('call', { module: join(FIX, 'mathmod.py'), name: 'add', args: [1, 2] }) as { $result: number };
      expect(r.$result).toBe(3);
      expect(h.restarts).toBe(1);
      expect(await h.ping()).toBeLessThan(2000);
    } finally {
      h.dispose();
    }
  }, 20_000);

  it('a module that hangs while importing is still killed on Abort', async () => {
    const sx = fakeStep(call('anything', [], join(FIX, 'hang_at_import.py')), { executionId: 'exec-imp' });
    const p = runModuleCall(sx, () => py);
    p.catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    const t0 = performance.now();
    sx.abort();
    await expect(p).rejects.toThrow(/aborted/);
    expect(performance.now() - t0).toBeLessThan(1000);
  }, 20_000);
});

describe('search directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'sq-search-'));
  const seqDir = join(root, 'seq');
  const libA = join(root, 'libA');
  const libB = join(root, 'libB');
  const deep = join(root, 'deep', 'one', 'two');
  for (const d of [seqDir, libA, libB, deep, join(root, 'deep', '.hidden')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(libA, 'helper.py'), 'def who():\n    return "A"\n');
  writeFileSync(join(libB, 'helper.py'), 'def who():\n    return "B"\n');
  writeFileSync(join(deep, 'buried.py'), 'def who():\n    return "deep"\n');
  writeFileSync(join(root, 'deep', '.hidden', 'secret.py'), 'x = 1\n');
  writeFileSync(join(seqDir, 'local.py'), 'def who():\n    return "seq"\n');
  const row = (path: string, over: Partial<SearchDirEntry> = {}): SearchDirEntry => ({ path, searchSubdirs: false, enabled: true, ...over });

  it('relative module path resolves by search order', async () => {
    const ab = [row(libA), row(libB)];
    expect(resolveModulePath('helper.py', ab)?.path).toBe(join(libA, 'helper.py'));
    const ba = moveEntry(ab, 1, -1);
    expect(resolveModulePath('helper.py', ba)?.path).toBe(join(libB, 'helper.py'));
    // A disabled directory is skipped.
    expect(resolveModulePath('helper.py', [row(libA, { enabled: false }), row(libB)])?.path).toBe(join(libB, 'helper.py'));
    // The current sequence file directory comes first in the defaults.
    const dirs = [...defaultSearchDirectories(), row(libA)];
    expect(dirs[0].path).toBe(DIR_TOKENS.sequenceFile);
    expect(resolveModulePath('local.py', dirs, { sequenceFilePath: join(seqDir, 'Test.seq') })?.entryIndex).toBe(0);

    // And through the adapter: the step names only "helper.py"; the station's list decides which file runs.
    const station = { ...fakeStep(call('who')).services.station, searchDirectories: ba };
    const sx = fakeStep({ adapter: 'Python', path: 'helper.py', member: 'who', params: [{ name: 'r', direction: 'return', valueExpr: 'Locals.Who' }] },
      { station, locals: [strP('Who')] });
    await runModuleCall(sx, () => py);
    expect(sx.ctx.fields![0].fields![0].value).toBe('B');
  }, 20_000);

  it('recursive directories search every subdirectory, and can skip hidden ones', () => {
    expect(resolveModulePath('buried.py', [row(join(root, 'deep'))])).toBeNull();
    expect(resolveModulePath('buried.py', [row(join(root, 'deep'), { searchSubdirs: true })])?.path).toBe(join(deep, 'buried.py'));
    expect(resolveModulePath('secret.py', [row(join(root, 'deep'), { searchSubdirs: true })])).not.toBeNull();
    expect(resolveModulePath('secret.py', [row(join(root, 'deep'), { searchSubdirs: true, excludeHidden: true })])).toBeNull();
  });

  it('extension restrictions include or exclude', () => {
    const r = parseExtensionRestriction('DLL, EXE');
    expect(r).toEqual({ extensions: ['DLL', 'EXE'], excludeExtensions: false });
    expect(extensionAllowed(row('x', r), 'a.dll')).toBe(true);
    expect(extensionAllowed(row('x', r), 'a.py')).toBe(false);
    const ex = parseExtensionRestriction('~py');
    expect(extensionAllowed(row('x', ex), 'a.py')).toBe(false);
    expect(resolveModulePath('helper.py', [row(libA, ex), row(libB)])?.path).toBe(join(libB, 'helper.py'));
  });

  it('absolute paths are used as they are', () => {
    expect(resolveModulePath(join(libA, 'helper.py'), [])?.entryIndex).toBe(-1);
    expect(resolveModulePath(join(libA, 'missing.py'), [row(libB)])).toBeNull();
  });
});

describe('parameter mapping', () => {
  it('evaluates in/inout, skips defaults, writes out/return into lookups (Step.* too)', () => {
    const module: ModuleCall = {
      adapter: 'Python', params: [
        { name: 'a', direction: 'in', valueExpr: 'Locals.A' },
        { name: 'd', direction: 'in', valueExpr: '7', useDefault: true },
        { name: 'io', direction: 'inout', valueExpr: 'Locals.Arr' },
        { name: 'ret', direction: 'return', valueExpr: 'Step.Result.Numeric' },
        { name: 'pt', direction: 'out', valueExpr: 'Locals.Pt' },
      ],
    };
    const arr = { name: 'Arr', kind: 'Array' as const, flags: 0, elementType: { kind: 'Number' as const }, elements: [numP('[0]', 1)], lowerBounds: [0], upperBounds: [0] };
    const sx = fakeStep(module, { locals: [numP('A', 4), arr, container('Pt', [numP('x'), numP('y')])] });
    const inputs = evaluateInputs(module, sx);
    expect(Object.keys(inputs)).toEqual(['a', 'io']);
    expect(inputs.a).toBe(4);
    writeOutputs(module, {
      ret: 42, io: [5, 6, 7], pt: container('Value', [numP('y', 2), numP('x', 1), strP('extra', 'kept')]),
    }, sx);
    const locals = sx.ctx.fields![0];
    expect(sx.stepProps.fields![0].fields![0].value).toBe(42);
    expect(locals.fields![1].elements!.map((e) => e.value)).toEqual([5, 6, 7]);
    expect(locals.fields![1].upperBounds).toEqual([2]);
    expect(locals.fields![2].fields!.map((f) => [f.name, f.value])).toEqual([['x', 1], ['y', 2], ['extra', 'kept']]);
  });

  it('an output to an unknown property is a run-time error naming the parameter', () => {
    const module: ModuleCall = { adapter: 'Python', params: [{ name: 'ret', direction: 'return', valueExpr: 'Locals.Nope' }] };
    const sx = fakeStep(module);
    expect(() => writeOutputs(module, { ret: 1 }, sx)).toThrow(/Parameter "ret": unknown variable or property "Locals.Nope"/);
  });

  it('assigns 2-D arrays from nested lists and Int64 from bigint', () => {
    const t: PropertyObject = { name: 'M', kind: 'Array', flags: 0, elementType: { kind: 'Number' }, elements: [], lowerBounds: [0, 0], upperBounds: [-1, -1] };
    assignValue(t, [[1, 2, 3], [4, 5, 6]]);
    expect(t.upperBounds).toEqual([1, 2]);
    expect(t.elements!.map((e) => e.value)).toEqual([1, 2, 3, 4, 5, 6]);
    const i = { name: 'I', kind: 'Number' as const, numRep: 'Int64' as const, value: 0n, flags: 0 };
    assignValue(i, 2n ** 62n + 1n);
    expect(i.value).toBe(2n ** 62n + 1n);
  });

  it('unknown adapters raise the plan A4 error', async () => {
    const sx = fakeStep({ adapter: 'Martian', params: [] });
    await expect(runModuleCall(sx, () => undefined)).rejects.toThrow('Module not supported on this platform: Martian');
  });
});

describe('prototype re-mapping (NI Module Adapter Parameter Mapping Guidelines)', () => {
  const p = (name: string, valueExpr: string, type = 'Number', direction: ModuleParam['direction'] = 'in', extra?: Record<string, unknown>): ModuleParam =>
    ({ name, valueExpr, type, direction, ...(extra ? { extra } : {}) });

  it('LabVIEW: name, then connector position, then prefixes, all with compatible types', () => {
    const old = [p('Voltage', 'Locals.V'), p('Channel', 'Locals.Ch', 'String'), p('error in', 'Locals.E', 'Container', 'in', { connectorIndex: 9 }),
      p('Gain', 'Locals.G', 'Number', 'in', { connectorIndex: 3 })];
    const neu = [p('voltage', ''), p('Channel Name', '', 'String'), p('Scale', '', 'Number', 'in', { connectorIndex: 3 }), p('error', '', 'Container')];
    const r = remapArguments('LabVIEW', old, neu);
    expect(r.map((x) => x.valueExpr)).toEqual(['Locals.V', 'Locals.Ch', 'Locals.G', 'Locals.E']);
  });

  it('LabVIEW: an incompatible type never maps by name', () => {
    const r = remapArguments('LabVIEW', [p('x', 'Locals.S', 'String')], [p('x', '', 'Number')]);
    expect(r[0].valueExpr).toBe('');
  });

  it('CVI: name then position; Python: name then position; DLL and .NET: no mapping', () => {
    const old = [p('a', 'L.a'), p('b', 'L.b')];
    expect(remapArguments('CVI', old, [p('b', ''), p('z', '')]).map((x) => x.valueExpr)).toEqual(['L.b', '']);
    expect(remapArguments('CVI', old, [p('q', ''), p('z', '')]).map((x) => x.valueExpr)).toEqual(['L.a', 'L.b']);
    expect(remapArguments('Python', old, [p('b', ''), p('z', '')]).map((x) => x.valueExpr)).toEqual(['L.b', '']);
    expect(remapArguments('DLL', old, [p('a', ''), p('b', '')]).map((x) => x.valueExpr)).toEqual(['', '']);
    expect(remapArguments('DotNet', old, [p('a', '')]).map((x) => x.valueExpr)).toEqual(['']);
  });
});
