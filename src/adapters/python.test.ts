import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { resetAdapterSettings, setAdapterSettings } from './config';
import { runModuleCall } from './framework';
import { pickInterpreter, PythonAdapter, PY_SESSION_PREFIX, sessionKey } from './python';
import { boolP, fakeStep, numP, refP, strP, type FakeStep } from './testing';

const FIX = join(__dirname, 'fixtures', 'python');
const MATH = join(FIX, 'mathmod.py');
const COUNTER = join(FIX, 'session_counter.py');
const py = new PythonAdapter();
afterAll(() => py.disposeAll());
afterEach(() => resetAdapterSettings());

const ret = (valueExpr: string): ModuleParam => ({ name: 'return', direction: 'return', valueExpr });
const arg = (name: string, valueExpr: string, extra: Partial<ModuleParam> = {}): ModuleParam => ({ name, direction: 'in', valueExpr, ...extra });
const local = (sx: FakeStep, name: string): PropertyObject => sx.ctx.fields![0].fields!.find((f) => f.name === name)!;
const run = async (sx: FakeStep): Promise<FakeStep> => { await runModuleCall(sx, () => py); return sx; };

describe('Python adapter: modules, functions, values', () => {
  it('calls a module function with positional arguments and stores the return value', async () => {
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'add', params: [arg('a', '2'), arg('b', '40'), ret('Locals.R')] }, { locals: [numP('R')] }));
    expect(local(sx, 'R').value).toBe(42);
  }, 20_000);

  it('containers go in as dicts and come back as containers; arrays as lists', async () => {
    const pt = container('Pt', [numP('x', 3), numP('y', 4)]);
    const out = container('Out', [numP('sum'), { name: 'names', kind: 'Array', flags: 0, elementType: { kind: 'String' }, elements: [], lowerBounds: [0], upperBounds: [-1] }]);
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'describe', params: [arg('d', 'Locals.Pt'), ret('Locals.Out')] }, { locals: [pt, out] }));
    expect(local(sx, 'Out').fields!.map((f) => f.name)).toEqual(['sum', 'names']);
    expect(local(sx, 'Out').fields![0].value).toBe(7);
    expect(local(sx, 'Out').fields![1].elements!.map((e) => e.value)).toEqual(['x', 'y']);

    const xs = { name: 'Xs', kind: 'Array' as const, flags: 0, elementType: { kind: 'Number' as const }, elements: [numP('[0]', 1), numP('[1]', 2.5)], lowerBounds: [0], upperBounds: [1] };
    const ys = { ...structuredClone(xs), name: 'Ys' };
    const sx2 = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'double_all', params: [arg('xs', 'Locals.Xs'), ret('Locals.Ys')] }, { locals: [xs, ys] }));
    expect(local(sx2, 'Ys').elements!.map((e) => e.value)).toEqual([2, 5]);
  }, 20_000);

  it('a list changed in place comes back through an inout parameter', async () => {
    const xs = { name: 'Xs', kind: 'Array' as const, flags: 0, elementType: { kind: 'Number' as const }, elements: [numP('[0]', 1)], lowerBounds: [0], upperBounds: [0] };
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'append_in_place', params: [{ name: 'xs', direction: 'inout', valueExpr: 'Locals.Xs' }] }, { locals: [xs] }));
    expect(local(sx, 'Xs').elements!.map((e) => e.value)).toEqual([1, 99]);
  }, 20_000);

  it('a tuple fills a container by position; a tuple hint passes a container as a tuple', async () => {
    const t = container('T', [numP('a'), strP('b'), boolP('c')]);
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'make_tuple', params: [ret('Locals.T')] }, { locals: [t] }));
    expect(local(sx, 'T').fields!.map((f) => f.value)).toEqual([1, 'two', true]);
    const sx2 = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'kind_of', params: [arg('v', 'Locals.T', { type: 'Tuple' }), ret('Locals.K')] },
      { locals: [structuredClone(t), strP('K')] }));
    expect(local(sx2, 'K').value).toBe('tuple');
    const sx3 = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'kind_of', params: [arg('v', 'Locals.T'), ret('Locals.K')] },
      { locals: [structuredClone(t), strP('K')] }));
    expect(local(sx3, 'K').value).toBe('dict');
  }, 20_000);

  it('64-bit integers keep every bit; Int64() constants arrive as int', async () => {
    const big = { name: 'Big', kind: 'Number' as const, numRep: 'Int64' as const, value: 0n, flags: 0 };
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'big', params: [ret('Locals.Big')] }, { locals: [big] }));
    expect(local(sx, 'Big').value).toBe(2n ** 62n + 1n);
    const sx2 = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'kind_of', params: [arg('v', 'Int64(5)'), ret('Locals.K')] }, { locals: [strP('K')] }));
    expect(local(sx2, 'K').value).toBe('int');
  }, 20_000);

  it('a Python exception is a run-time error with the traceback text', async () => {
    const sx = fakeStep({ adapter: 'Python', path: MATH, member: 'boom', params: [] });
    const err = await runModuleCall(sx, () => py).catch((e) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/^ValueError: bad value 42/);
    expect((err as Error).message).toMatch(/Traceback \(most recent call last\)/);
    expect((err as Error).message).toMatch(/mathmod\.py", line \d+, in boom/);
  }, 20_000);

  it('print() in a module does not break the protocol', async () => {
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'noisy', params: [ret('Locals.S')] }, { locals: [strP('S')] }));
    expect(local(sx, 'S').value).toBe('ok');
  }, 20_000);

  it('modules under a package get the namespace of the top-most package', async () => {
    const sx = await run(fakeStep({ adapter: 'Python', path: join(FIX, 'pkg', 'sub', 'tool.py'), member: 'name', params: [ret('Locals.S')] }, { locals: [strP('S')] }));
    expect(local(sx, 'S').value).toBe('pkg.sub.tool|helpers');
  }, 20_000);

  it('a missing module names the path and the search directories', async () => {
    const sx = fakeStep({ adapter: 'Python', path: 'no_such_module.py', member: 'x', params: [] });
    await expect(runModuleCall(sx, () => py)).rejects.toThrow(/Python module not found: no_such_module\.py/);
  }, 20_000);
});

describe('Python adapter: classes and instances kept across steps', () => {
  it('instance created in setup is used in main, attributes get and set, static members work', async () => {
    const locals = () => [refP('Meter'), numP('V'), strP('S')];
    const shared = locals();
    const setup = fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', params: [arg('serial', '"SN-7"'), ret('Locals.Meter')], extra: { scope: 'class', operation: 'create' } },
      { locals: shared });
    await run(setup);
    const handle = local(setup, 'Meter').value as string;
    expect(handle).toMatch(/^pyobj:s\d+:\d+$/);

    const read = (): FakeStep => {
      const sx = fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'read', params: [ret('Locals.V')], extra: { scope: 'instance', instance: 'Locals.Meter' } },
        { locals: shared });
      return sx;
    };
    expect(local(await run(read()), 'V').value).toBe(1.5);
    expect(local(await run(read()), 'V').value).toBe(3);

    const get = await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'serial', params: [ret('Locals.S')], extra: { scope: 'instance', instance: 'Locals.Meter', operation: 'get' } }, { locals: shared }));
    expect(local(get, 'S').value).toBe('SN-7');
    await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'serial', params: [arg('v', '"SN-8"')], extra: { scope: 'instance', instance: 'Locals.Meter', operation: 'set' } }, { locals: shared }));
    const get2 = await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'serial', params: [ret('Locals.S')], extra: { scope: 'instance', instance: 'Locals.Meter', operation: 'get' } }, { locals: shared }));
    expect(local(get2, 'S').value).toBe('SN-8');

    const model = await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'model', params: [ret('Locals.S')], extra: { scope: 'class', operation: 'get' } }, { locals: shared }));
    expect(local(model, 'S').value).toBe('DMM-1');
    const unit = await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'unit', params: [ret('Locals.S')], extra: { scope: 'class' } }, { locals: shared }));
    expect(local(unit, 'S').value).toBe('V');
  }, 20_000);

  it('an empty Class Instance reference is a clear error', async () => {
    const sx = fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'read', params: [], extra: { scope: 'instance', instance: 'Locals.Meter' } }, { locals: [refP('Meter')] });
    await expect(runModuleCall(sx, () => py)).rejects.toThrow(/Create the class instance first/);
  });
});

describe('Interpreter Session Management in Python (NI example scenario)', () => {
  // Each subsequence of the example gets and sets a module attribute; sessions must keep it apart.
  const bump = (interpreter: string, opts: { executionId?: string; threadId?: number; locals?: PropertyObject[] } = {}, extra: Record<string, unknown> = {}): FakeStep =>
    fakeStep({ adapter: 'Python', path: COUNTER, member: 'bump', params: [ret('Locals.N')], extra: { interpreter, ...extra } },
      { executionId: opts.executionId, threadId: opts.threadId, locals: opts.locals ?? [numP('N'), refP('Interp')] });
  const n = (sx: FakeStep): unknown => local(sx, 'N').value;

  it('Global, Per Thread, Per Execution and Object Reference sessions keep their own state', async () => {
    // Global: the subsequence runs twice (even from two executions) and sees one module.
    expect(n(await run(bump('global', { executionId: 'main' })))).toBe(1);
    expect(n(await run(bump('global', { executionId: 'other' })))).toBe(2);

    // Per Thread: three calls on a new thread share that thread's session; another thread starts fresh.
    expect(n(await run(bump('perThread', { executionId: 'main', threadId: 2 })))).toBe(1);
    expect(n(await run(bump('perThread', { executionId: 'main', threadId: 2 })))).toBe(2);
    expect(n(await run(bump('perThread', { executionId: 'main', threadId: 2 })))).toBe(3);
    expect(n(await run(bump('perThread', { executionId: 'main', threadId: 3 })))).toBe(1);

    // Per Execution: a new execution has its own session.
    expect(n(await run(bump('perExecution', { executionId: 'newExec' })))).toBe(1);
    expect(n(await run(bump('perExecution', { executionId: 'newExec' })))).toBe(2);
    expect(n(await run(bump('perExecution', { executionId: 'main' })))).toBe(1);

    // Object Reference: the step creates the session into Locals.Interp, later steps reuse it.
    const locals = [numP('N'), refP('Interp')];
    const first = await run(bump('objectReference', { locals }, { interpreterRef: 'Locals.Interp', createInterpreter: true }));
    expect(String(local(first, 'Interp').value)).toMatch(new RegExp(`^${PY_SESSION_PREFIX}`));
    expect(n(first)).toBe(1);
    const second = await run(bump('objectReference', { locals }, { interpreterRef: 'Locals.Interp' }));
    expect(n(second)).toBe(2);

    // The global session was untouched by all of that.
    expect(n(await run(bump('global', { executionId: 'main' })))).toBe(3);
  }, 60_000);

  it('sessions are separate processes; Per Execution sessions end with their execution', async () => {
    const pid = (interpreter: string, executionId: string, threadId = 1): FakeStep =>
      fakeStep({ adapter: 'Python', path: COUNTER, member: 'pid', params: [ret('Locals.N')], extra: { interpreter } }, { executionId, threadId, locals: [numP('N')] });
    const g = n(await run(pid('global', 'e1')));
    const e = n(await run(pid('perExecution', 'e1')));
    const t = n(await run(pid('perThread', 'e1', 7)));
    expect(new Set([g, e, t]).size).toBe(3);
    await py.unload('e1');
    expect(n(await run(pid('global', 'e1')))).toBe(g);
    expect(n(await run(pid('perExecution', 'e1')))).not.toBe(e);
  }, 60_000);

  it('an Object Reference session that does not exist is an error unless the step may create it', async () => {
    const sx = bump('objectReference', {}, { interpreterRef: 'Locals.Interp' });
    await expect(runModuleCall(sx, () => py)).rejects.toThrow(/holds no Python interpreter session/);
  });

  it('the adapter setting chooses the session when the step says "use adapter settings"', async () => {
    setAdapterSettings({ python: { interpreter: 'perExecution' } });
    const a = await run(bump('adapter', { executionId: 'cfg-1' }));
    const b = await run(bump('adapter', { executionId: 'cfg-2' }));
    expect([n(a), n(b)]).toEqual([1, 1]);
  }, 30_000);

  it('an object from one session cannot be used in another', async () => {
    const locals = [refP('Meter'), numP('V')];
    await run(fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', params: [arg('s', '"X"'), ret('Locals.Meter')], extra: { scope: 'class', operation: 'create', interpreter: 'global' } }, { locals }));
    const sx = fakeStep({ adapter: 'Python', path: MATH, className: 'Meter', member: 'read', params: [ret('Locals.V')], extra: { scope: 'instance', instance: 'Locals.Meter', interpreter: 'perExecution' } }, { locals, executionId: 'iso' });
    await expect(runModuleCall(sx, () => py)).rejects.toThrow(/created in another interpreter session/);
  }, 30_000);
});

describe('interpreter selection', () => {
  it('picks an explicit path, then a venv, then a version, then the default', () => {
    expect(pickInterpreter({ pythonPath: '/opt/py/bin/python3', venv: '/v' }).command).toBe('/opt/py/bin/python3');
    expect(pickInterpreter({ venv: '/v' }, 'darwin').command).toBe(join('/v', 'bin', 'python'));
    expect(pickInterpreter({ venv: 'C:/v' }, 'win32').command).toBe(join('C:/v', 'Scripts', 'python.exe'));
    expect(pickInterpreter({ version: '3.12' }, 'linux')).toEqual({ command: 'python3.12', prefixArgs: [] });
    expect(pickInterpreter({ version: '3.12' }, 'win32')).toEqual({ command: 'py', prefixArgs: ['-3.12'] });
    expect(pickInterpreter({}, 'linux').command).toBe('python3');
    const ctx = { executionId: 'e', threadId: 4 };
    expect(sessionKey('perThread', pickInterpreter({}, 'linux'), ctx)).toBe('thread:e:4|python3');
  });

  it('runs the module in a virtual environment chosen per step', async () => {
    const venv = join(realpathSync(mkdtempSync(join(tmpdir(), 'sq-venv-'))), 'env');
    execFileSync('python3', ['-m', 'venv', '--without-pip', venv]);
    const sx = await run(fakeStep({ adapter: 'Python', path: MATH, member: 'prefix', params: [ret('Locals.S')], extra: { venv, interpreter: 'perExecution' } }, { locals: [strP('S')], executionId: 'venv' }));
    expect(local(sx, 'S').value).toBe(venv);
  }, 60_000);
});
