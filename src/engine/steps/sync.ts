// Behaviours of the Synchronization step types (Task 19), coded against the SyncRegistry contract so they
// run on the engine's registry (src/engine/sync) or any other. Semantics: NI docs: steps/*-step.txt
// and the synchronization examples in NI docs: steps/um/.
import os from 'node:os';
import { clone } from '../../shared/model/property';
import type { ExprValue } from '../../shared/expr/contracts';
import type { StepBehavior, StepExec, SyncRegistry } from '../contracts';
import { getStepType } from '../../shared/steps/catalog';
import { LIFETIME, SYNC_OPS } from '../../shared/steps/builtins/sync';
import {
  StepRuntimeError, evalNum, evalStr, isTimeout, newRef, onScopeExit, scratch, setStepValue, sleep, stepBool,
  stepNum, stepProp, stepStr, store, timeoutMs, toArray, toStr,
} from './util';

// ---- shared helpers -----------------------------------------------------------------------------

/** Bookkeeping per registry: created names, rendezvous sizes, semaphore initial counts and releases. */
interface RegistryState {
  created: Map<string, Set<string>>;
  rvCount: Map<string, number>;
  semInitial: Map<string, number>;
  semReleases: Map<string, (() => void)[]>;
  batches: Map<string, { threads: Map<number, unknown>; defaultSync: number }>;
  lockHolds: Map<string, Map<string, { count: number; release: () => void }>>;
}
const registries = new WeakMap<SyncRegistry, RegistryState>();
function reg(sx: StepExec): RegistryState {
  let r = registries.get(sx.services.sync);
  if (!r) {
    r = { created: new Map(), rvCount: new Map(), semInitial: new Map(), semReleases: new Map(), batches: new Map(), lockHolds: new Map() };
    registries.set(sx.services.sync, r);
  }
  return r;
}
function markCreated(sx: StepExec, kind: string, name: string): boolean {
  const r = reg(sx);
  const set = r.created.get(kind) ?? new Set<string>();
  r.created.set(kind, set);
  const existed = exists(sx, kind as StatusKind, name);
  set.add(name);
  return existed;
}
type StatusKind = 'lock' | 'semaphore' | 'rendezvous' | 'queue' | 'notification';
function exists(sx: StepExec, kind: StatusKind, name: string): boolean {
  if (reg(sx).created.get(kind)?.has(name)) return true;
  return sx.services.sync.status?.(kind, name).exists ?? false;
}

/** Object names from NameOrRefExpr: a name, a reference handle ("sync:<kind>:<name>") or an array of either. */
function names(sx: StepExec, expr = stepStr(sx, 'NameOrRefExpr')): string[] {
  const v = sx.evaluate(expr || '""');
  return toArray(v).map((x) => toStr(x as ExprValue).replace(/^sync:[a-z]+:/, ''));
}
function oneName(sx: StepExec, what: string): string {
  const n = names(sx)[0] ?? '';
  if (!n) throw new StepRuntimeError(`The ${what} has no name. Give the Name expression a non-empty string.`);
  return n;
}

/** Runs a wait; on timeout sets Result.TimeoutOccurred and raises a run-time error when ErrorOnTimeout. */
async function timed<T>(sx: StepExec, what: string, fn: (ms: number | undefined) => Promise<T>, errorProp = 'ErrorOnTimeout', ms = timeoutMs(sx)): Promise<{ ok: true; v: T } | { ok: false }> {
  if (stepProp(sx, 'Result.TimeoutOccurred')) setStepValue(sx, 'Result.TimeoutOccurred', false);
  try {
    return { ok: true, v: await fn(ms) };
  } catch (e) {
    if (!isTimeout(e) || sx.signal.aborted) throw e;
    setStepValue(sx, 'Result.TimeoutOccurred', true);
    if (stepBool(sx, errorProp, true)) throw new StepRuntimeError(`Timed out waiting for ${what}.`, -17400);
    return { ok: false };
  }
}

/** Scope of a lifetime value; object-reference lifetimes store a handle and end with the execution. */
function lifetimeScope(v: number): 'sequence' | 'thread' | 'execution' {
  return v === LIFETIME.Thread ? 'thread' : v === LIFETIME.Sequence ? 'sequence' : 'execution';
}

/** Value to place in a queue or notification: a deep copy unless ByRef. */
function payload(sx: StepExec, expr: string): unknown {
  if (!expr.trim()) return null;
  const v = sx.evaluate(expr);
  if (stepBool(sx, 'ByRef')) return v;
  return v && typeof v === 'object' ? clone(v) : v;
}

const threadKey = (sx: StepExec) => `${sx.services.executionId}:${sx.services.threadId}`;

// ---- Lock ---------------------------------------------------------------------------------------

async function acquireLock(sx: StepExec, name: string, ms: number | undefined): Promise<() => void> {
  const holds = reg(sx).lockHolds;
  const mine = holds.get(threadKey(sx)) ?? new Map<string, { count: number; release: () => void }>();
  holds.set(threadKey(sx), mine);
  const held = mine.get(name);
  // A thread can lock the same item again without unlocking; it must balance each Lock with an Unlock.
  if (held) { held.count++; }
  else {
    const release = await sx.services.sync.lock(name, sx.signal, ms);
    mine.set(name, { count: 1, release });
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const h = mine.get(name);
    if (!h) return;
    if (--h.count <= 0) { mine.delete(name); h.release(); }
  };
}

const lock: StepBehavior = {
  type: 'Lock',
  async run(sx) {
    const op = stepNum(sx, 'Operation', SYNC_OPS.lock.Lock);
    if (op === SYNC_OPS.lock.Create) {
      const name = oneName(sx, 'lock');
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), markCreated(sx, 'lock', name));
      sx.setStatus('Done');
      return;
    }
    if (op === SYNC_OPS.lock.GetStatus) {
      const name = oneName(sx, 'lock');
      const st = sx.services.sync.status?.('lock', name);
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), exists(sx, 'lock', name));
      store(sx, stepStr(sx, 'NumThreadsWaitingExpr'), st?.waiting ?? 0);
      sx.setStatus('Done');
      return;
    }
    const list = [...new Set(names(sx))].sort(); // one order everywhere avoids deadlock between lock sets
    if (!list.length || list.some((n) => !n)) throw new StepRuntimeError('The lock has no name.');
    const tokens = scratch(sx, `locktokens:${threadKey(sx)}`, () => new Map<string, (() => void)[]>());
    if (op === SYNC_OPS.lock.EarlyUnlock) {
      for (const n of list) {
        const t = tokens.get(n)?.pop();
        if (!t) throw new StepRuntimeError(`This thread does not hold lock "${n}".`);
        t();
      }
      sx.setStatus('Done');
      return;
    }
    if (!stepBool(sx, 'CreateIfDoesNotExist', true)) {
      const missing = list.find((n) => !exists(sx, 'lock', n));
      if (missing) throw new StepRuntimeError(`Lock "${missing}" does not exist.`);
    }
    const releases: (() => void)[] = [];
    const r = await timed(sx, `lock "${list.join('", "')}"`, async (ms) => {
      try {
        for (const n of list) releases.push(await acquireLock(sx, n, ms));
      } catch (e) {
        releases.reverse().forEach((f) => f());
        throw e;
      }
    });
    if (!r.ok) { sx.setStatus('Done'); return; }
    list.forEach((n, i) => {
      const arr = tokens.get(n) ?? [];
      tokens.set(n, arr);
      const rel = releases[i];
      const tok = () => { const k = arr.indexOf(tok); if (k >= 0) arr.splice(k, 1); rel(); };
      arr.push(tok);
      const lifetime = stepNum(sx, 'LockLifetime', LIFETIME.Sequence);
      if (lifetime === LIFETIME.ObjectRef) store(sx, stepStr(sx, 'LifetimeRefExpr'), newRef(sx, 'lockop', tok));
      onScopeExit(sx, lifetimeScope(lifetime), tok);
    });
    sx.setStatus('Done');
  },
};

// ---- Rendezvous ---------------------------------------------------------------------------------

const rendezvous: StepBehavior = {
  type: 'Rendezvous',
  async run(sx) {
    const op = stepNum(sx, 'Operation', SYNC_OPS.rendezvous.Rendezvous);
    const name = oneName(sx, 'rendezvous');
    const r = reg(sx);
    if (op === SYNC_OPS.rendezvous.Create) {
      const count = Math.trunc(evalNum(sx, stepStr(sx, 'RendezvousCountExpr'), 2));
      if (count < 1) throw new StepRuntimeError('The number of threads per rendezvous must be at least 1.');
      const existed = markCreated(sx, 'rendezvous', name);
      if (!existed) r.rvCount.set(name, count);
      sx.services.sync.rendezvous(name, r.rvCount.get(name) ?? count);
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), existed);
    } else if (op === SYNC_OPS.rendezvous.GetStatus) {
      const st = sx.services.sync.status?.('rendezvous', name);
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), exists(sx, 'rendezvous', name));
      store(sx, stepStr(sx, 'NumThreadsWaitingExpr'), st?.waiting ?? 0);
      store(sx, stepStr(sx, 'RendezvousCountOutExpr'), r.rvCount.get(name) ?? st?.count ?? 0);
    } else {
      const count = r.rvCount.get(name);
      if (count === undefined && !exists(sx, 'rendezvous', name)) throw new StepRuntimeError(`Rendezvous "${name}" does not exist. Create it first.`);
      const rv = sx.services.sync.rendezvous(name, count ?? 2);
      await timed(sx, `rendezvous "${name}"`, (ms) => rv.arrive(sx.signal, ms));
    }
    sx.setStatus('Done');
  },
};

// ---- Queue --------------------------------------------------------------------------------------

const FULL = ['wait', 'discardFront', 'discardBack', 'doNotEnqueue'] as const;

const queue: StepBehavior = {
  type: 'Queue',
  async run(sx) {
    const op = stepNum(sx, 'Operation', SYNC_OPS.queue.Enqueue);
    const sync = sx.services.sync;
    if (op === SYNC_OPS.queue.Create) {
      const name = oneName(sx, 'queue');
      const existed = markCreated(sx, 'queue', name);
      sync.queue(name, Math.max(0, Math.trunc(evalNum(sx, stepStr(sx, 'MaxNumElementsExpr'), 0))));
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), existed);
    } else if (op === SYNC_OPS.queue.Enqueue) {
      const name = oneName(sx, 'queue');
      const q = sync.queue(name);
      const v = payload(sx, stepStr(sx, 'DataExpr'));
      const where = stepNum(sx, 'EnqueueLocation', 1) === 0 ? 'front' : 'back';
      const whenFull = FULL[stepNum(sx, 'FullQueueOption')] ?? 'wait';
      await timed(sx, `space in queue "${name}"`, async (ms) => {
        if (q.enqueueAt) await q.enqueueAt(v, where, whenFull, sx.signal, ms);
        else await q.enqueue(v, sx.signal, ms);
      });
    } else if (op === SYNC_OPS.queue.Dequeue) {
      const list = names(sx);
      const where = stepNum(sx, 'DequeueLocation') === 1 ? 'back' : 'front';
      const remove = stepBool(sx, 'RemoveElement', true);
      const take = (n: string, ms: number | undefined) => {
        const q = sync.queue(n);
        return q.dequeueAt ? q.dequeueAt(where, remove, sx.signal, ms) : q.dequeue(sx.signal, ms);
      };
      const r = await timed(sx, `an element in queue "${list.join('", "')}"`, async (ms) => {
        if (list.length === 1) return { i: 0, v: await take(list[0], ms) };
        // Several queues: take from the first one that has an element (polling keeps elements in place).
        const deadline = ms === undefined ? Infinity : Date.now() + ms;
        for (;;) {
          const i = list.findIndex((n) => sync.queue(n).size() > 0);
          if (i >= 0) return { i, v: await take(list[i], 0) };
          if (Date.now() >= deadline) throw Object.assign(new Error('Timed out'), { name: 'TimeoutError' });
          await sleep(5, sx.signal);
        }
      });
      if (r.ok) {
        store(sx, stepStr(sx, 'DataExpr'), r.v.v);
        store(sx, stepStr(sx, 'WhichQueueExpr'), r.v.i);
      }
    } else if (op === SYNC_OPS.queue.Flush) {
      const name = oneName(sx, 'queue');
      store(sx, stepStr(sx, 'DataExpr'), sync.queue(name).flush());
    } else {
      const name = oneName(sx, 'queue');
      const st = sync.status?.('queue', name);
      const q = exists(sx, 'queue', name) ? sync.queue(name) : undefined;
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), !!q);
      store(sx, stepStr(sx, 'NumElementsExpr'), q?.size() ?? 0);
      store(sx, stepStr(sx, 'MaxNumElementsOutExpr'), st?.maxSize ?? 0);
      store(sx, stepStr(sx, 'NumThreadsWaitingEnqueueExpr'), st?.waitingEnqueue ?? 0);
      store(sx, stepStr(sx, 'NumThreadsWaitingDequeueExpr'), st?.waitingDequeue ?? 0);
      store(sx, stepStr(sx, 'DataExpr'), q?.peekAll?.() ?? st?.elements ?? []);
    }
    sx.setStatus('Done');
  },
};

// ---- Notification -------------------------------------------------------------------------------

const notification: StepBehavior = {
  type: 'Notification',
  async run(sx) {
    const op = stepNum(sx, 'Operation', SYNC_OPS.notification.Set);
    const sync = sx.services.sync;
    if (op === SYNC_OPS.notification.Wait) {
      const list = names(sx);
      const r = await timed(sx, `notification "${list.join('", "')}"`, async (ms) => {
        // Wait on every named notification; the first one to fire wins and the other waits are withdrawn.
        const ctrls = list.map(() => new AbortController());
        const onAbort = () => ctrls.forEach((c) => c.abort());
        sx.signal.addEventListener('abort', onAbort, { once: true });
        try {
          return await Promise.any(list.map((n, i) => sync.notification(n).wait(ctrls[i].signal, ms).then((d) => ({ i, d }))));
        } catch (e) {
          const errs = (e as AggregateError).errors ?? [e];
          throw errs.find(isTimeout) ?? errs[0];
        } finally {
          sx.signal.removeEventListener('abort', onAbort);
          ctrls.forEach((c) => c.abort());
        }
      });
      if (r.ok) {
        store(sx, stepStr(sx, 'DataExpr'), r.v.d);
        store(sx, stepStr(sx, 'WhichNotificationExpr'), r.v.i);
      }
      sx.setStatus('Done');
      return;
    }
    const name = oneName(sx, 'notification');
    const n = sync.notification(name);
    switch (op) {
      case SYNC_OPS.notification.Create: store(sx, stepStr(sx, 'AlreadyExistsExpr'), markCreated(sx, 'notification', name)); break;
      case SYNC_OPS.notification.Set: n.set(payload(sx, stepStr(sx, 'DataExpr')), stepBool(sx, 'AutoClear')); break;
      case SYNC_OPS.notification.Clear: n.clear(); break;
      case SYNC_OPS.notification.Pulse: n.pulse(payload(sx, stepStr(sx, 'DataExpr')), stepNum(sx, 'PulseNotifyOpt') === 1); break;
      default: {
        const st = sync.status?.('notification', name);
        store(sx, stepStr(sx, 'AlreadyExistsExpr'), exists(sx, 'notification', name));
        store(sx, stepStr(sx, 'IsSetExpr'), st?.isSet ?? false);
        store(sx, stepStr(sx, 'IsAutoClearExpr'), st?.autoClear ?? false);
        store(sx, stepStr(sx, 'NumThreadsWaitingExpr'), st?.waiting ?? 0);
        store(sx, stepStr(sx, 'DataExpr'), st?.data ?? null);
      }
    }
    sx.setStatus('Done');
  },
};

// ---- Wait ---------------------------------------------------------------------------------------

const GROUPS = ['Setup', 'Main', 'Cleanup'] as const;

const waitStep: StepBehavior = {
  type: 'Wait',
  async run(sx) {
    const target = stepNum(sx, 'WaitForTarget', SYNC_OPS.wait.TimeInterval);
    if (target === SYNC_OPS.wait.TimeInterval || target === SYNC_OPS.wait.TimeMultiple) {
      const ms = Math.max(0, evalNum(sx, stepStr(sx, 'TimeExpr'), 0) * 1000);
      // Time Multiple waits until the clock reaches the next multiple of the interval.
      const wait = target === SYNC_OPS.wait.TimeMultiple && ms > 0 ? ms - (Date.now() % ms) : ms;
      await sleep(wait, sx.signal);
      sx.setStatus('Done');
      return;
    }
    const kind = target === SYNC_OPS.wait.Thread ? 'thread' : 'execution';
    if (!sx.services.waitFor) throw new StepRuntimeError(`This engine cannot wait for a ${kind}.`);
    const t = stepBool(sx, 'SpecifyBySeqCall', true)
      ? { kind, seqCallStep: { name: stepStr(sx, 'SeqCallName'), group: GROUPS[stepNum(sx, 'SeqCallStepGroupIdx', 1)] ?? 'Main' } } as const
      : { kind, ref: sx.evaluate(stepStr(sx, kind === 'thread' ? 'ThreadRefExpr' : 'ExecutionRefExpr')) } as const;
    const r = await timed(sx, `the ${kind}`, (ms) => sx.services.waitFor!(t, sx.signal, ms));
    if (!r.ok) { sx.setStatus('Done'); return; }
    if (r.v.error) throw new StepRuntimeError(r.v.error.msg, r.v.error.code);
    sx.setStatus(r.v.status);
  },
};

// ---- Batch Synchronization ----------------------------------------------------------------------

const SECTION: Record<number, 'serial' | 'parallel' | 'oneThreadOnly'> = { 1: 'serial', 2: 'parallel', 3: 'oneThreadOnly' };

const batchSync: StepBehavior = {
  type: 'BatchSynchronization',
  async run(sx) {
    const b = sx.services.batch;
    const section = evalStr(sx, stepStr(sx, 'SectionNameExpr'));
    const stack = scratch(sx, `batchsec:${sx.services.threadId}`, () => [] as { section: string; exit: () => void }[]);
    if (stepNum(sx, 'Operation') === SYNC_OPS.batchSync.Exit) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].section !== section) i--;
      if (i < 0) { sx.services.output(`${sx.step.name}: no open synchronized section "${section}"; nothing to exit.`, 'warning'); sx.setStatus('Done'); return; }
      // Exiting an outer section also exits the nested ones (Nested Sections).
      for (const e of stack.splice(i).reverse()) e.exit();
      sx.setStatus('Done');
      return;
    }
    if (!b) { sx.setStatus('Done'); return; } // not in a batch: sections have no effect
    const kind = SECTION[stepNum(sx, 'SectionType', 1)] ?? 'serial';
    const r = await timed(sx, `the batch section "${section}"`, async () =>
      sx.services.sync.batch(b.name, b.size).enterSection(kind, sx.services.socket ?? 0, sx.signal));
    if (!r.ok) { sx.setStatus('Done'); return; }
    const entry = { section, exit: once(r.v.exit) };
    stack.push(entry);
    onScopeExit(sx, 'sequence', () => { const k = stack.indexOf(entry); if (k >= 0) stack.splice(k, 1); entry.exit(); });
    if (!r.v.run) {
      // One Thread Only: the other threads skip to the matching Exit step.
      const exitIdx = findSectionExit(sx, section);
      const jump = (sx.flow as { jump?(i: number): void } | undefined)?.jump;
      if (exitIdx >= 0 && jump) jump(exitIdx);
      else sx.services.output(`${sx.step.name}: cannot skip the one-thread-only section; this engine gives steps no jump.`, 'warning');
    }
    sx.setStatus('Done');
  },
};

function findSectionExit(sx: StepExec, section: string): number {
  const f = sx.flow;
  if (!f) return -1;
  for (let i = f.index + 1; i < f.steps.length; i++) {
    const s = f.steps[i];
    if (s.type !== 'BatchSynchronization') continue;
    const op = s.props.fields?.find((p) => p.name === 'Operation')?.value;
    if (Number(op) !== SYNC_OPS.batchSync.Exit) continue;
    const exprText = String(s.props.fields?.find((p) => p.name === 'SectionNameExpr')?.value ?? '');
    try { if (toStr(sx.evaluate(exprText || '""')) === section) return i; } catch { /* not this one */ }
  }
  return -1;
}

function once(fn: () => void): () => void { let d = false; return () => { if (!d) { d = true; fn(); } }; }

// ---- Auto Schedule / Use Auto Scheduled Resource ------------------------------------------------

interface AutoState {
  fallback: boolean;
  remaining: string[];
  scheduled: string | null;
  selected: string;
  held: (() => void)[];
}

const OPENERS = new Set(['If', 'For', 'ForEach', 'While', 'DoWhile', 'Select', 'Case']);
const opens = (type: string) => OPENERS.has(type) || !!getStepType(type)?.opensBlock;

/** Ids of the Use Auto Scheduled Resource steps directly inside the block that starts at `index`. */
export function autoScheduleBlocks(steps: { id: string; type: string }[], index: number): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let i = index + 1; i < steps.length; i++) {
    const t = steps[i].type;
    if (t === 'End') { if (depth === 0) break; depth--; continue; }
    if (depth === 0 && t === 'UseAutoScheduledResource') out.push(steps[i].id);
    if (opens(t)) depth++;
  }
  return out;
}

/** Each alternative is a lock name or an array of names that must all be free. */
function alternatives(sx: StepExec, step = sx.step): string[][] {
  const arr = step.props.fields?.find((f) => f.name === 'ResourceExpressions');
  return (arr?.elements ?? []).map((e) => toArray(sx.evaluate(String(e.value ?? '""'))).map((x) => toStr(x as ExprValue)).filter(Boolean).sort());
}

/** Tries to lock every name of one alternative without waiting; all or nothing. */
async function tryAlternative(sx: StepExec, names: string[]): Promise<(() => void)[] | null> {
  const held: (() => void)[] = [];
  try {
    for (const n of names) held.push(await sx.services.sync.lock(n, sx.signal, 0));
    return held;
  } catch (e) {
    held.reverse().forEach((f) => f());
    if (isTimeout(e)) return null;
    throw e;
  }
}

const autoKey = (sx: StepExec) => `autosched:${threadKey(sx)}`;
function autoStack(sx: StepExec): AutoState[] { return scratch(sx, autoKey(sx), () => [] as AutoState[]); }

/** Picks the next sub-block whose resources are free, waiting (polling) until one is or the timeout ends. */
async function schedule(sx: StepExec, st: AutoState, steps: { id: string }[]): Promise<boolean> {
  const ms = stepBool(sx, 'TimeoutEnabled') ? evalNum(sx, stepStr(sx, 'TimeoutExpression'), 0) * 1000 : undefined;
  const deadline = ms === undefined ? Infinity : Date.now() + ms;
  for (;;) {
    for (const id of st.remaining) {
      const step = steps.find((s) => s.id === id) as StepExec['step'];
      for (const alt of alternatives(sx, step)) {
        const held = await tryAlternative(sx, alt);
        if (held) { st.scheduled = id; st.held = held; st.selected = alt.join(','); return true; }
      }
    }
    if (Date.now() >= deadline) {
      setStepValue(sx, 'Result.TimeoutOccurred', true);
      if (stepBool(sx, 'TimeoutIsRuntimeError', true)) throw new StepRuntimeError('Timed out waiting for an auto-scheduled resource.', -17400);
      return false;
    }
    await sleep(5, sx.signal);
  }
}

const autoSchedule: StepBehavior = {
  type: 'AutoSchedule',
  run() { /* driven through loop */ },
  loop: {
    async begin(sx) {
      const f = sx.flow;
      const st: AutoState = { fallback: !f, remaining: f ? autoScheduleBlocks(f.steps, f.index) : [], scheduled: null, selected: '', held: [] };
      autoStack(sx).push(st);
      if (stepProp(sx, 'Result.TimeoutOccurred')) setStepValue(sx, 'Result.TimeoutOccurred', false);
      if (st.fallback) return true; // without look-ahead each block runs once in order, locking as it goes
      if (!st.remaining.length) return false;
      return schedule(sx, st, f!.steps);
    },
    async next(sx) {
      const st = autoStack(sx).at(-1);
      if (!st || st.fallback) return false;
      st.held.splice(0).forEach((r) => r());
      st.remaining = st.remaining.filter((id) => id !== st.scheduled);
      st.scheduled = null;
      if (!st.remaining.length) return false;
      return schedule(sx, st, sx.flow!.steps);
    },
    end(sx) {
      const stack = autoStack(sx);
      const st = stack.pop();
      st?.held.splice(0).forEach((r) => r());
    },
  },
};

const useAutoScheduledResource: StepBehavior = {
  type: 'UseAutoScheduledResource',
  run() { /* driven through loop */ },
  loop: {
    async begin(sx) {
      const st = autoStack(sx).at(-1);
      const own = scratch(sx, `uar:${threadKey(sx)}:${sx.step.id}`, () => ({ held: [] as (() => void)[] }));
      if (st && !st.fallback) {
        if (st.scheduled !== sx.step.id) return false;
        store(sx, stepStr(sx, 'SelectedResourceExpression'), st.selected);
        return true;
      }
      // Fallback (or outside Auto Schedule): wait for the first alternative that becomes free.
      const alts = alternatives(sx);
      for (;;) {
        for (const alt of alts) {
          const held = await tryAlternative(sx, alt);
          if (held) { own.held = held; store(sx, stepStr(sx, 'SelectedResourceExpression'), alt.join(',')); return true; }
        }
        await sleep(5, sx.signal);
      }
    },
    next(sx) {
      const st = autoStack(sx).at(-1);
      if (st && !st.fallback && st.scheduled === sx.step.id) st.held.splice(0).forEach((r) => r());
      const own = scratch(sx, `uar:${threadKey(sx)}:${sx.step.id}`, () => ({ held: [] as (() => void)[] }));
      own.held.splice(0).forEach((r) => r());
      return false;
    },
    end(sx) {
      const own = scratch(sx, `uar:${threadKey(sx)}:${sx.step.id}`, () => ({ held: [] as (() => void)[] }));
      own.held.splice(0).forEach((r) => r());
    },
  },
};

// ---- Semaphore ----------------------------------------------------------------------------------

const semaphore: StepBehavior = {
  type: 'Semaphore',
  async run(sx) {
    const op = stepNum(sx, 'Operation', SYNC_OPS.semaphore.Acquire);
    const name = oneName(sx, 'semaphore');
    const r = reg(sx);
    const initial = () => r.semInitial.get(name) ?? 1;
    if (op === SYNC_OPS.semaphore.Create) {
      const count = Math.trunc(evalNum(sx, stepStr(sx, 'InitialCountExpr'), 1));
      if (count < 0) throw new StepRuntimeError('The initial semaphore count cannot be negative.');
      const existed = markCreated(sx, 'semaphore', name);
      if (!existed) r.semInitial.set(name, count);
      sx.services.sync.semaphore(name, initial());
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), existed);
    } else if (op === SYNC_OPS.semaphore.Acquire) {
      const sem = sx.services.sync.semaphore(name, initial());
      const res = await timed(sx, `semaphore "${name}"`, (ms) => sem.acquire(sx.signal, ms));
      if (res.ok) {
        const release = once(res.v);
        if (stepBool(sx, 'AutoRelease')) {
          const lifetime = stepNum(sx, 'AcquireLifetime', LIFETIME.Sequence);
          if (lifetime === LIFETIME.ObjectRef) store(sx, stepStr(sx, 'LifetimeRefExpr'), newRef(sx, 'semop', release));
          onScopeExit(sx, lifetimeScope(lifetime), release);
        } else {
          const list = r.semReleases.get(name) ?? [];
          r.semReleases.set(name, list);
          list.push(release);
        }
      }
    } else if (op === SYNC_OPS.semaphore.Release) {
      const sem = sx.services.sync.semaphore(name, initial());
      const rel = r.semReleases.get(name)?.shift();
      if (rel) rel();
      else if (sem.release) sem.release();
      else throw new StepRuntimeError(`Semaphore "${name}" has no acquire to release.`);
    } else {
      const st = sx.services.sync.status?.('semaphore', name);
      const ex = exists(sx, 'semaphore', name);
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), ex);
      store(sx, stepStr(sx, 'InitialCountOutExpr'), ex ? initial() : 0);
      store(sx, stepStr(sx, 'CurrentCountExpr'), ex ? sx.services.sync.semaphore(name, initial()).count() : 0);
      store(sx, stepStr(sx, 'NumThreadsWaitingExpr'), st?.waiting ?? 0);
    }
    sx.setStatus('Done');
  },
};

// ---- Batch Specification, Thread Priority, CPU Affinity (recorded) ------------------------------

const batchSpec: StepBehavior = {
  type: 'BatchSpecification',
  run(sx) {
    const op = stepNum(sx, 'Operation');
    const name = oneName(sx, 'batch');
    const batches = reg(sx).batches;
    const b = batches.get(name);
    if (op === SYNC_OPS.batchSpec.Create) {
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), !!b);
      if (!b) batches.set(name, { threads: new Map(), defaultSync: evalNum(sx, stepStr(sx, 'DefaultBatchSyncExpr'), 0) });
    } else if (op === SYNC_OPS.batchSpec.AddThread || op === SYNC_OPS.batchSpec.RemoveThread) {
      if (!b) throw new StepRuntimeError(`Batch "${name}" does not exist.`);
      const ref = sx.evaluate(stepStr(sx, 'ThreadRefExpr') || 'RunState.ThreadIndex');
      if (op === SYNC_OPS.batchSpec.AddThread) b.threads.set(Math.trunc(evalNum(sx, stepStr(sx, 'OrderNumExpr'), b.threads.size)), ref);
      else for (const [k, v] of b.threads) if (v === ref || toStr(v as ExprValue) === toStr(ref)) b.threads.delete(k);
    } else {
      store(sx, stepStr(sx, 'AlreadyExistsExpr'), !!b);
      store(sx, stepStr(sx, 'NumThreadsInBatchExpr'), b?.threads.size ?? 0);
      store(sx, stepStr(sx, 'NumThreadsWaitingExpr'), 0);
      store(sx, stepStr(sx, 'DefaultBatchSyncOutExpr'), b?.defaultSync ?? 0);
    }
    sx.setStatus('Done');
  },
};

const threadPriority: StepBehavior = {
  type: 'ThreadPriority',
  run(sx) {
    const key = `priority:${sx.services.threadId}`;
    if (stepNum(sx, 'Operation') === SYNC_OPS.threadPriority.Set) {
      sx.services.sessions.set(key, Math.trunc(evalNum(sx, stepStr(sx, 'SetPriorityExpr'), 0)));
    } else {
      store(sx, stepStr(sx, 'GetPriorityExpr'), (sx.services.sessions.get(key) as number | undefined) ?? 0);
    }
    sx.setStatus('Done');
  },
};

/** Bit mask with one bit per logical CPU. */
export function systemCpuMask(): number {
  const n = Math.min(52, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  return 2 ** n - 1;
}

const cpuAffinity: StepBehavior = {
  type: 'CPUAffinity',
  run(sx) {
    const op = stepNum(sx, 'Operation');
    const sys = systemCpuMask();
    const procKey = 'cpuAffinity:process';
    const threadKeyName = `cpuAffinity:thread:${sx.services.threadId}`;
    const expr = stepStr(sx, 'Expr');
    const setMask = (key: string) => {
      const mask = Math.trunc(evalNum(sx, expr, 0));
      if (mask <= 0 || (mask & ~sys) !== 0 && mask > sys) throw new StepRuntimeError(`CPU affinity ${mask} names no CPU of this computer (mask ${sys}).`);
      // Node gives no thread or process affinity control: the mask is recorded and reported back.
      sx.services.sessions.set(key, mask);
    };
    switch (op) {
      case SYNC_OPS.cpuAffinity.GetSystem: store(sx, expr, sys); break;
      case SYNC_OPS.cpuAffinity.GetProcess: store(sx, expr, (sx.services.sessions.get(procKey) as number | undefined) ?? sys); break;
      case SYNC_OPS.cpuAffinity.SetProcess: setMask(procKey); break;
      case SYNC_OPS.cpuAffinity.GetThread: store(sx, expr, (sx.services.sessions.get(threadKeyName) as number | undefined) ?? (sx.services.sessions.get(procKey) as number | undefined) ?? sys); break;
      case SYNC_OPS.cpuAffinity.SetThread: setMask(threadKeyName); break;
    }
    sx.setStatus('Done');
  },
};

export const syncBehaviors: StepBehavior[] = [
  lock, rendezvous, queue, notification, waitStep, batchSync, autoSchedule, useAutoScheduledResource,
  semaphore, batchSpec, threadPriority, cpuAffinity,
];
