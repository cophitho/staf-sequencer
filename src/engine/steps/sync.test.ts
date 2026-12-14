// One test per NI synchronization example (NI docs: steps/um/synchronization-step-types-*.txt), plus
// the operations those examples do not show.
import { describe, expect, it } from 'vitest';
import type { StepDoc } from '../../shared/model/doc';
import { bool, num, resolve, setValue, str, array } from '../../shared/model/property';
import {
  AUTO_SCHEDULE, BATCH_SYNCHRONIZATION, CPU_AFFINITY, LIFETIME, LOCK, NOTIFICATION, QUEUE, RENDEZVOUS, SEMAPHORE,
  SYNC_OPS, THREAD_PRIORITY, USE_AUTO_SCHEDULED_RESOURCE, WAIT,
} from '../../shared/steps/builtins/sync';
import { newStep } from '../../shared/model/factory';
import { autoScheduleBlocks, syncBehaviors, systemCpuMask } from './sync';
import { MemorySync, fakeExec, runBehavior, type FakeOpts } from './testing';
import { sleep } from './util';

const B = (t: string) => syncBehaviors.find((b) => b.type === t)!;
const set = (s: StepDoc, values: Record<string, string | number | boolean>) => {
  for (const [k, v] of Object.entries(values)) setValue(s.props, k, v);
  return s;
};
const run = (s: StepDoc, o: FakeOpts) => runBehavior(B(s.type), fakeExec(s, o));
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('Synchronization Step Types - Lock', () => {
  it('only one socket runs the locked section at a time; lock by reference with an object lifetime', async () => {
    const sync = new MemorySync();
    const log: string[] = [];
    let inside = 0;
    let maxInside = 0;
    await run(set(LOCK.create('Create Lock 1'), { Operation: SYNC_OPS.lock.Create, NameOrRefExpr: '"Lock 1"' }), { sync });

    const socket = async (n: number) => {
      const lockStep = set(LOCK.create('Lock "Lock 1"'), { NameOrRefExpr: '"Lock 1"' });
      const sx = fakeExec(lockStep, { sync, threadId: n, socket: n });
      await runBehavior(B('Lock'), sx);
      inside++; maxInside = Math.max(maxInside, inside);
      log.push(`in ${n}`);
      await sleep(10);
      log.push(`out ${n}`);
      inside--;
      const unlock = set(LOCK.create('Unlock "Lock 1"'), { Operation: SYNC_OPS.lock.EarlyUnlock, NameOrRefExpr: '"Lock 1"' });
      await runBehavior(B('Lock'), fakeExec(unlock, { sync, threadId: n, sessions: sx.services.sessions }));
      await sx.runExits('sequence'); // the lifetime release after an early unlock does nothing
    };
    await Promise.all([socket(0), socket(1), socket(2)]);
    expect(maxInside).toBe(1);
    for (let i = 0; i < log.length; i += 2) expect(log[i].replace('in', 'out')).toBe(log[i + 1]);

    // Section four: a lock named by a reference in a local; the lock operation stored in a second local.
    const sessions = new Map<string, unknown>();
    const locals = () => [str('LockRef', 'sync:lock:Lock 4'), str('LockOp')];
    const lk = set(LOCK.create(), { NameOrRefExpr: 'Locals.LockRef', LockLifetime: LIFETIME.ObjectRef, LifetimeRefExpr: 'Locals.LockOp' });
    const sx = fakeExec(lk, { sync, sessions, locals: locals() });
    await runBehavior(B('Lock'), sx);
    const handle = String(resolve(sx.ctx, 'Locals.LockOp')!.value);
    expect(handle).toMatch(/^lockop:/);
    const other = set(LOCK.create(), { NameOrRefExpr: '"Lock 4"', TimeoutEnabled: true, TimeoutExpr: '0.02', ErrorOnTimeout: false });
    const sx2 = fakeExec(other, { sync, threadId: 9 });
    await runBehavior(B('Lock'), sx2);
    expect(resolve(other.props, 'Result.TimeoutOccurred')!.value).toBe(true);
    (sessions.get(handle) as () => void)(); // releasing the reference unlocks
    await runBehavior(B('Lock'), fakeExec(other, { sync, threadId: 9 }));
    expect(resolve(other.props, 'Result.TimeoutOccurred')!.value).toBe(false);
  });

  it('a thread can lock again without unlocking; a timeout raises an error when Error On Timeout', async () => {
    const sync = new MemorySync();
    const sessions = new Map<string, unknown>();
    const lk = () => set(LOCK.create(), { NameOrRefExpr: '"L"' });
    await run(lk(), { sync, sessions });
    await run(lk(), { sync, sessions }); // nested lock by the same thread does not deadlock
    const t = set(LOCK.create(), { NameOrRefExpr: '"L"', TimeoutEnabled: true, TimeoutExpr: '0.01' });
    await expect(run(t, { sync, threadId: 2 })).rejects.toThrow(/Timed out waiting for lock "L"/);
    const status = set(LOCK.create(), { Operation: SYNC_OPS.lock.GetStatus, NameOrRefExpr: '"L"', AlreadyExistsExpr: 'Locals.E', NumThreadsWaitingExpr: 'Locals.W' });
    const sx = fakeExec(status, { sync, locals: [bool('E'), num('W', -1)] });
    await runBehavior(B('Lock'), sx);
    expect(resolve(sx.ctx, 'Locals.E')!.value).toBe(true);
    expect(resolve(sx.ctx, 'Locals.W')!.value).toBe(0);
  });
});

describe('Synchronization Step Types - Rendezvous and Semaphore', () => {
  it('two sockets at a time in the semaphore section; four sockets meet at the rendezvous', async () => {
    const sync = new MemorySync();
    const sessions = new Map<string, unknown>();
    await run(set(SEMAPHORE.create('Create Semaphore 1'), { Operation: SYNC_OPS.semaphore.Create, NameOrRefExpr: '"Semaphore 1"', InitialCountExpr: '2' }), { sync, sessions });
    await run(set(RENDEZVOUS.create('Create Rendezvous 1'), { Operation: SYNC_OPS.rendezvous.Create, NameOrRefExpr: '"Rendezvous 1"', RendezvousCountExpr: '4' }), { sync, sessions });
    let inside = 0, maxInside = 0;
    const arrivals: number[] = [];
    const departures: number[] = [];
    const socket = async (n: number) => {
      await run(set(SEMAPHORE.create('Acquire Semaphore 1'), { NameOrRefExpr: '"Semaphore 1"' }), { sync, sessions, threadId: n });
      inside++; maxInside = Math.max(maxInside, inside);
      await sleep(10);
      inside--;
      await run(set(SEMAPHORE.create('Release Semaphore 1'), { Operation: SYNC_OPS.semaphore.Release, NameOrRefExpr: '"Semaphore 1"' }), { sync, sessions, threadId: n });
      await sleep(n * 5);
      arrivals.push(Date.now());
      await run(set(RENDEZVOUS.create('Start Rendezvous'), { NameOrRefExpr: '"Rendezvous 1"' }), { sync, sessions, threadId: n });
      departures.push(Date.now());
    };
    await Promise.all([0, 1, 2, 3].map(socket));
    expect(maxInside).toBe(2);
    expect(Math.min(...departures)).toBeGreaterThanOrEqual(Math.max(...arrivals));

    const st = set(SEMAPHORE.create(), { Operation: SYNC_OPS.semaphore.GetStatus, NameOrRefExpr: '"Semaphore 1"', CurrentCountExpr: 'Locals.C', InitialCountOutExpr: 'Locals.I' });
    const sx = fakeExec(st, { sync, sessions, locals: [num('C'), num('I')] });
    await runBehavior(B('Semaphore'), sx);
    expect([resolve(sx.ctx, 'Locals.C')!.value, resolve(sx.ctx, 'Locals.I')!.value]).toEqual([2, 2]);

    const rs = set(RENDEZVOUS.create(), { Operation: SYNC_OPS.rendezvous.GetStatus, NameOrRefExpr: '"Rendezvous 1"', RendezvousCountOutExpr: 'Locals.N' });
    const sx2 = fakeExec(rs, { sync, sessions, locals: [num('N')] });
    await runBehavior(B('Rendezvous'), sx2);
    expect(resolve(sx2.ctx, 'Locals.N')!.value).toBe(4);
  });

  it('auto release ends the acquire with its lifetime', async () => {
    const sync = new MemorySync();
    const sessions = new Map<string, unknown>();
    await run(set(SEMAPHORE.create(), { Operation: SYNC_OPS.semaphore.Create, NameOrRefExpr: '"S"', InitialCountExpr: '1' }), { sync, sessions });
    const acq = set(SEMAPHORE.create(), { NameOrRefExpr: '"S"', AutoRelease: true, AcquireLifetime: LIFETIME.Thread });
    const sx = fakeExec(acq, { sync, sessions });
    await runBehavior(B('Semaphore'), sx);
    expect(sync.semaphore('S', 1).count()).toBe(0);
    await sx.runExits('thread');
    expect(sync.semaphore('S', 1).count()).toBe(1);
  });
});

describe('Synchronization Step Types - Queue', () => {
  it('enqueue, dequeue that waits for data, get status, flush', async () => {
    const sync = new MemorySync();
    const sessions = new Map<string, unknown>();
    await run(set(QUEUE.create('Create Queue 1'), { Operation: SYNC_OPS.queue.Create, NameOrRefExpr: '"Queue 1"' }), { sync, sessions });

    // Section two: the dequeue waits until another socket enqueues.
    const deq = set(QUEUE.create('Dequeue Data'), { Operation: SYNC_OPS.queue.Dequeue, NameOrRefExpr: '"Queue 1"', DataExpr: 'Locals.Got' });
    const dsx = fakeExec(deq, { sync, sessions, threadId: 1, locals: [num('Got')] });
    const waiting = runBehavior(B('Queue'), dsx);
    await tick();
    const enq = set(QUEUE.create('Enqueue Data'), { Operation: SYNC_OPS.queue.Enqueue, NameOrRefExpr: '"Queue 1"', DataExpr: 'Locals.EnqueueData' });
    await run(enq, { sync, sessions, locals: [num('EnqueueData', 42)] });
    await waiting;
    expect(resolve(dsx.ctx, 'Locals.Got')!.value).toBe(42);

    // Section three: Get Status copies the contents without changing the queue; Flush empties it.
    for (const v of [1, 2, 3]) await run(set(QUEUE.create(), { Operation: SYNC_OPS.queue.Enqueue, NameOrRefExpr: '"Queue 1"', DataExpr: String(v) }), { sync, sessions });
    const st = set(QUEUE.create('Get Status'), { Operation: SYNC_OPS.queue.GetStatus, NameOrRefExpr: '"Queue 1"', DataExpr: 'Locals.QueueStatus', NumElementsExpr: 'Locals.N' });
    const ssx = fakeExec(st, { sync, sessions, locals: [array('QueueStatus', { kind: 'Number' }, []), num('N')] });
    await runBehavior(B('Queue'), ssx);
    expect(resolve(ssx.ctx, 'Locals.N')!.value).toBe(3);
    expect(resolve(ssx.ctx, 'Locals.QueueStatus')!.elements!.map((e) => e.value)).toEqual([1, 2, 3]);
    expect(sync.queue('Queue 1').size()).toBe(3);
    const fl = set(QUEUE.create('Flush Queue'), { Operation: SYNC_OPS.queue.Flush, NameOrRefExpr: '"Queue 1"', DataExpr: 'Locals.All' });
    const fsx = fakeExec(fl, { sync, sessions, locals: [array('All', { kind: 'Number' }, [])] });
    await runBehavior(B('Queue'), fsx);
    expect(resolve(fsx.ctx, 'Locals.All')!.elements!.length).toBe(3);
    expect(sync.queue('Queue 1').size()).toBe(0);
  });

  it('full queue options, front placement, peek, dequeue from several queues', async () => {
    const sync = new MemorySync();
    await run(set(QUEUE.create(), { Operation: SYNC_OPS.queue.Create, NameOrRefExpr: '"Q"', MaxNumElementsExpr: '2' }), { sync });
    const put = (v: number, o: Record<string, number> = {}) => run(set(QUEUE.create(), { Operation: SYNC_OPS.queue.Enqueue, NameOrRefExpr: '"Q"', DataExpr: String(v), ...o }), { sync });
    await put(1); await put(2);
    await put(3, { FullQueueOption: 1 }); // discard front
    expect(sync.queue('Q').peekAll!()).toEqual([2, 3]);
    await put(4, { FullQueueOption: 3 }); // do not enqueue
    expect(sync.queue('Q').peekAll!()).toEqual([2, 3]);
    await put(0, { FullQueueOption: 2, EnqueueLocation: 0 }); // discard back, then add at the front
    expect(sync.queue('Q').peekAll!()).toEqual([0, 2]);
    await expect(run(set(QUEUE.create(), { Operation: SYNC_OPS.queue.Enqueue, NameOrRefExpr: '"Q"', DataExpr: '5', TimeoutEnabled: true, TimeoutExpr: '0.01' }), { sync }))
      .rejects.toThrow(/Timed out/);

    const peek = set(QUEUE.create(), { Operation: SYNC_OPS.queue.Dequeue, NameOrRefExpr: '"Q"', RemoveElement: false, DequeueLocation: 1, DataExpr: 'Locals.V' });
    const psx = fakeExec(peek, { sync, locals: [num('V')] });
    await runBehavior(B('Queue'), psx);
    expect(resolve(psx.ctx, 'Locals.V')!.value).toBe(2);
    expect(sync.queue('Q').size()).toBe(2);

    sync.queue('Other').enqueue('x', new AbortController().signal);
    const multi = set(QUEUE.create(), { Operation: SYNC_OPS.queue.Dequeue, NameOrRefExpr: '{"Empty", "Other"}', DataExpr: 'Locals.V', WhichQueueExpr: 'Locals.W' });
    const msx = fakeExec(multi, { sync, locals: [str('V'), num('W', -1)] });
    await runBehavior(B('Queue'), msx);
    expect([resolve(msx.ctx, 'Locals.V')!.value, resolve(msx.ctx, 'Locals.W')!.value]).toEqual(['x', 1]);
  });
});

describe('Synchronization Step Types - Notification and Wait', () => {
  it('socket 1 waits for the Stimulus Started notification that the stimulus execution sets after a 2 s (here 20 ms) wait', async () => {
    const sync = new MemorySync();
    const sessions = new Map<string, unknown>();
    await run(set(NOTIFICATION.create('Notification'), { Operation: SYNC_OPS.notification.Create, NameOrRefExpr: '"Stimulus Started"' }), { sync, sessions });
    const waitStep = set(NOTIFICATION.create('Wait for Notification'), { Operation: SYNC_OPS.notification.Wait, NameOrRefExpr: '"Stimulus Started"', DataExpr: 'Locals.Level' });
    const wsx = fakeExec(waitStep, { sync, sessions, threadId: 1, locals: [num('Level')] });
    const t0 = Date.now();
    const waiting = runBehavior(B('Notification'), wsx);
    const stimulus = (async () => {
      await run(set(WAIT.create('Initialize Stimulus'), { WaitForTarget: SYNC_OPS.wait.TimeInterval, TimeExpr: '0.02' }), { sync, sessions, threadId: 2 });
      await run(set(NOTIFICATION.create('Set "Stimulus Started" Notification'), { Operation: SYNC_OPS.notification.Set, NameOrRefExpr: '"Stimulus Started"', DataExpr: '3.3' }), { sync, sessions, threadId: 2 });
    })();
    await Promise.all([waiting, stimulus]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(18);
    expect(resolve(wsx.ctx, 'Locals.Level')!.value).toBe(3.3);
  });

  it('pulse wakes only waiting threads; auto clear lets one waiter through; get status', async () => {
    const sync = new MemorySync();
    const pulse = set(NOTIFICATION.create(), { Operation: SYNC_OPS.notification.Pulse, NameOrRefExpr: '"N"', PulseNotifyOpt: 1 });
    await run(pulse, { sync }); // nobody waiting: nothing stays set
    const w = () => set(NOTIFICATION.create(), { Operation: SYNC_OPS.notification.Wait, NameOrRefExpr: '"N"', TimeoutEnabled: true, TimeoutExpr: '0.03', ErrorOnTimeout: false });
    const s1 = w();
    await run(s1, { sync });
    expect(resolve(s1.props, 'Result.TimeoutOccurred')!.value).toBe(true);
    const a = w(), b = w();
    const pa = run(a, { sync, threadId: 1 }), pb = run(b, { sync, threadId: 2 });
    await tick();
    await run(pulse, { sync });
    await Promise.all([pa, pb]);
    expect([resolve(a.props, 'Result.TimeoutOccurred')!.value, resolve(b.props, 'Result.TimeoutOccurred')!.value]).toEqual([false, false]);

    await run(set(NOTIFICATION.create(), { Operation: SYNC_OPS.notification.Set, NameOrRefExpr: '"N"', AutoClear: true }), { sync });
    const st = set(NOTIFICATION.create(), { Operation: SYNC_OPS.notification.GetStatus, NameOrRefExpr: '"N"', IsSetExpr: 'Locals.S', IsAutoClearExpr: 'Locals.A' });
    const ssx = fakeExec(st, { sync, locals: [bool('S'), bool('A')] });
    await runBehavior(B('Notification'), ssx);
    expect([resolve(ssx.ctx, 'Locals.S')!.value, resolve(ssx.ctx, 'Locals.A')!.value]).toEqual([true, true]);
    const c = w(), d = w();
    await run(c, { sync });
    await run(d, { sync });
    expect([resolve(c.props, 'Result.TimeoutOccurred')!.value, resolve(d.props, 'Result.TimeoutOccurred')!.value]).toEqual([false, true]);
  });

  it('Wait for a thread started by a Sequence Call step, and for a time multiple', async () => {
    const calls: unknown[] = [];
    const ws = set(WAIT.create(), { WaitForTarget: SYNC_OPS.wait.Thread, SeqCallName: 'Start Stimulus', SeqCallStepGroupIdx: 1 });
    const sx = fakeExec(ws, { services: { waitFor: async (t) => { calls.push(t); return { status: 'Passed', results: [] }; } } });
    await runBehavior(B('Wait'), sx);
    expect(calls[0]).toEqual({ kind: 'thread', seqCallStep: { name: 'Start Stimulus', group: 'Main' } });
    expect(sx.status).toBe('Passed');

    const tm = set(WAIT.create(), { WaitForTarget: SYNC_OPS.wait.TimeMultiple, TimeExpr: '0.05' });
    await run(tm, {});
    expect(Date.now() % 50).toBeLessThan(45); // just past a multiple of 50 ms (slack for a loaded machine)
  });
});

describe('Synchronization Step Types - Batch Synchronization', () => {
  it('serial block: one socket at a time, every socket runs it, nobody continues until all finished', async () => {
    const sync = new MemorySync();
    const events: string[] = [];
    let inside = 0, maxInside = 0;
    const socket = async (n: number) => {
      const sessions = new Map<string, unknown>();
      const o = { sync, sessions, threadId: n, socket: n, services: { batch: { name: 'B', size: 4 } } };
      const enter = set(BATCH_SYNCHRONIZATION.create('Enter Serial'), { SectionNameExpr: '"Temperature"', SectionType: SYNC_OPS.batchSection.Serial });
      const sx = fakeExec(enter, o);
      await runBehavior(B('BatchSynchronization'), sx);
      inside++; maxInside = Math.max(maxInside, inside);
      events.push(`test ${n}`);
      await sleep(3);
      inside--;
      const exit = set(BATCH_SYNCHRONIZATION.create('Exit Serial'), { Operation: SYNC_OPS.batchSync.Exit, SectionNameExpr: '"Temperature"' });
      await runBehavior(B('BatchSynchronization'), fakeExec(exit, o));
      // Parallel block after the serial one: all sockets gather, then run together.
      const par = set(BATCH_SYNCHRONIZATION.create('Enter Parallel'), { SectionNameExpr: '"Stress"', SectionType: SYNC_OPS.batchSection.Parallel });
      await runBehavior(B('BatchSynchronization'), fakeExec(par, o));
      events.push(`stress ${n}`);
    };
    await Promise.all([0, 1, 2, 3].map(socket));
    expect(maxInside).toBe(1);
    expect(events.slice(0, 4).sort()).toEqual(['test 0', 'test 1', 'test 2', 'test 3']);
    expect(events.slice(4).length).toBe(4);
  });

  it('one thread only: the other sockets jump to the Exit step', async () => {
    const sync = new MemorySync();
    const steps = [
      set(BATCH_SYNCHRONIZATION.create('Enter'), { SectionNameExpr: '"Stim"', SectionType: SYNC_OPS.batchSection.OneThreadOnly }),
      newStep('Action', 'Apply Voltage Stimulus'),
      set(BATCH_SYNCHRONIZATION.create('Exit'), { Operation: SYNC_OPS.batchSync.Exit, SectionNameExpr: '"Stim"' }),
    ];
    const jumps: number[][] = [[], []];
    await Promise.all([0, 1].map(async (n) => {
      const flow = { steps, index: 0, jump: (i: number) => jumps[n].push(i) };
      await run(steps[0], { sync, threadId: n, socket: n, services: { batch: { name: 'B', size: 2 } }, flow });
    }));
    expect(jumps).toEqual([[], [2]]);
  });
});

describe('Synchronization Step Types - Auto Schedule', () => {
  it('each sub-block runs once, in the order its resources become free; alternatives and arrays of locks', async () => {
    const sync = new MemorySync();
    const uar = (name: string, resources: string[]) => {
      const s = USE_AUTO_SCHEDULED_RESOURCE.create(name);
      const arr = resolve(s.props, 'ResourceExpressions')!;
      arr.elements = resources.map((r, i) => str(`[${i}]`, r));
      setValue(s.props, 'SelectedResourceExpression', 'Locals.Selected');
      return s;
    };
    const steps: StepDoc[] = [
      AUTO_SCHEDULE.create('Auto Schedule'),
      uar('DMM tests', ['"DMM"']), newStep('Action', 'Measure'), newStep('End', 'End'),
      uar('Scope or DMM2', ['"Scope"', '{"DMM2", "Fgen"}']), newStep('Action', 'Capture'), newStep('End', 'End'),
      newStep('End', 'End'),
    ];
    expect(autoScheduleBlocks(steps, 0)).toEqual([steps[1].id, steps[4].id]);

    // Another socket holds the DMM, so this socket runs the Scope block first.
    const dmm = await sync.lock('DMM', new AbortController().signal);
    const sessions = new Map<string, unknown>();
    const order: string[] = [];
    const selected: string[] = [];
    const sx = (i: number) => fakeExec(steps[i], { sync, sessions, flow: { steps, index: i }, locals: [str('Selected')] });

    // A tiny executor for this block shape: opener, sub-blocks, End.
    const auto = B('AutoSchedule').loop!;
    const use = B('UseAutoScheduledResource').loop!;
    const top = sx(0);
    let again = await auto.begin(top);
    let passes = 0;
    while (again) {
      for (const i of [1, 4]) {
        const usx = sx(i);
        if (await use.begin(usx)) {
          order.push(steps[i].name);
          selected.push(String(resolve(usx.ctx, 'Locals.Selected')!.value));
          if (passes === 0) setTimeout(dmm, 10); // the other socket frees the DMM while we test
          await use.next(usx);
          await use.end(usx, 'complete');
        }
      }
      passes++;
      again = await auto.next(top);
    }
    await auto.end(top, 'complete');
    expect(order).toEqual(['Scope or DMM2', 'DMM tests']);
    expect(selected).toEqual(['Scope', 'DMM']);
    expect(sync.status('lock', 'DMM').waiting).toBe(0);
    // Every lock is free again.
    const free = await sync.lock('Scope', new AbortController().signal, 0);
    free();
  });

  it('a whole alternative must be free: an array of locks takes none unless all are available', async () => {
    const sync = new MemorySync();
    const s = USE_AUTO_SCHEDULED_RESOURCE.create();
    resolve(s.props, 'ResourceExpressions')!.elements = [str('[0]', '{"A", "B"}')];
    const b = await sync.lock('B', new AbortController().signal);
    const usx = fakeExec(s, { sync });
    const p = B('UseAutoScheduledResource').loop!.begin(usx);
    await tick();
    // While B is held, A must stay free.
    const a = await sync.lock('A', new AbortController().signal, 0);
    a();
    b();
    expect(await p).toBe(true);
    await B('UseAutoScheduledResource').loop!.end(usx, 'complete');
  });
});

describe('Thread Priority and CPU Affinity (recorded)', () => {
  it('records the priority and the affinity masks', async () => {
    const sessions = new Map<string, unknown>();
    await run(set(THREAD_PRIORITY.create(), { SetPriorityExpr: '15' }), { sessions });
    const g = set(THREAD_PRIORITY.create(), { Operation: SYNC_OPS.threadPriority.Get, GetPriorityExpr: 'Locals.P' });
    const gsx = fakeExec(g, { sessions, locals: [num('P')] });
    await runBehavior(B('ThreadPriority'), gsx);
    expect(resolve(gsx.ctx, 'Locals.P')!.value).toBe(15);

    const sys = set(CPU_AFFINITY.create(), { Operation: SYNC_OPS.cpuAffinity.GetSystem, Expr: 'Locals.M' });
    const ssx = fakeExec(sys, { sessions, locals: [num('M')] });
    await runBehavior(B('CPUAffinity'), ssx);
    expect(resolve(ssx.ctx, 'Locals.M')!.value).toBe(systemCpuMask());
    await run(set(CPU_AFFINITY.create(), { Operation: SYNC_OPS.cpuAffinity.SetThread, Expr: '1' }), { sessions });
    const gt = set(CPU_AFFINITY.create(), { Operation: SYNC_OPS.cpuAffinity.GetThread, Expr: 'Locals.M' });
    const tsx = fakeExec(gt, { sessions, locals: [num('M')] });
    await runBehavior(B('CPUAffinity'), tsx);
    expect(resolve(tsx.ctx, 'Locals.M')!.value).toBe(1);
  });
});
