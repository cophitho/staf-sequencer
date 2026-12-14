// Synchronization objects (Task 30 / A8): named locks, semaphores, rendezvous, queues, notifications and
// batch synchronization sections. The executor owns one registry per engine; the steps lane builds the
// Lock/Queue/... step behaviours on top of it (StepServices.sync). Every wait honours an AbortSignal and an
// optional timeout, so Terminate and Abort never leave a thread stuck.
import type { SyncRegistry } from '../contracts';

export class SyncTimeoutError extends Error {
  constructor(what: string) { super(`Timed out waiting for ${what}.`); }
}
export class SyncAbortError extends Error {
  constructor() { super('The wait was stopped.'); this.name = 'AbortError'; }
}

interface Waiter<T> { resolve(v: T): void; reject(e: Error): void }

/** Waits for a waiter to be resolved by someone else, with abort and timeout handling. */
function wait<T>(list: Waiter<T>[], what: string, signal: AbortSignal, timeoutMs?: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) { reject(new SyncAbortError()); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const w: Waiter<T> = {
      resolve: (v) => { cleanup(); resolve(v); },
      reject: (e) => { cleanup(); reject(e); },
    };
    const onAbort = () => { remove(); cleanup(); reject(new SyncAbortError()); };
    const remove = () => { const i = list.indexOf(w); if (i >= 0) list.splice(i, 1); };
    const cleanup = () => { if (timer) clearTimeout(timer); signal.removeEventListener('abort', onAbort); };
    signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== undefined && timeoutMs >= 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => { remove(); cleanup(); reject(new SyncTimeoutError(what)); }, timeoutMs);
    }
    list.push(w);
  });
}

class Mutex {
  held = false;
  waiters: Waiter<void>[] = [];
  async acquire(what: string, signal: AbortSignal, timeoutMs?: number): Promise<() => void> {
    if (!this.held) { this.held = true; return this.releaser(); }
    await wait(this.waiters, what, signal, timeoutMs);
    return this.releaser();
  }
  private releaser(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.waiters.shift();
      if (next) next.resolve(); else this.held = false;
    };
  }
}

class Semaphore {
  waiters: Waiter<void>[] = [];
  readonly initial: number;
  constructor(public avail: number) { this.initial = avail; }
  /** Release without a matching acquire (Semaphore step Release): wakes a waiter or raises the count. */
  release(): void {
    const next = this.waiters.shift();
    if (next) next.resolve(); else this.avail++;
  }
  async acquire(what: string, signal: AbortSignal, timeoutMs?: number): Promise<() => void> {
    if (this.avail > 0) { this.avail--; return this.releaser(); }
    await wait(this.waiters, what, signal, timeoutMs);
    return this.releaser();
  }
  private releaser(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.waiters.shift();
      if (next) next.resolve(); else this.avail++;
    };
  }
}

class Rendezvous {
  waiters: Waiter<void>[] = [];
  constructor(public count: number) {}
  async arrive(what: string, signal: AbortSignal, timeoutMs?: number): Promise<void> {
    if (this.waiters.length + 1 >= this.count) {
      const all = this.waiters.splice(0);
      for (const w of all) w.resolve();
      return;
    }
    await wait(this.waiters, what, signal, timeoutMs);
  }
}

class Queue {
  items: unknown[] = [];
  getters: Waiter<unknown>[] = [];
  putters: Waiter<void>[] = [];
  /** Peeks (dequeue without removing) waiting for an element; they see it but do not take it. */
  peekers: Waiter<unknown>[] = [];
  constructor(public maxSize: number) {}
  private full(): boolean { return this.maxSize > 0 && this.items.length >= this.maxSize && this.getters.length === 0; }
  async enqueue(v: unknown, what: string, signal: AbortSignal, timeoutMs?: number) {
    await this.enqueueAt(v, 'back', 'wait', what, signal, timeoutMs);
  }
  async enqueueAt(v: unknown, where: 'front' | 'back', whenFull: 'wait' | 'discardFront' | 'discardBack' | 'doNotEnqueue',
    what: string, signal: AbortSignal, timeoutMs?: number): Promise<boolean> {
    if (this.full()) {
      if (whenFull === 'doNotEnqueue') return false;
      if (whenFull === 'discardFront') this.items.shift();
      else if (whenFull === 'discardBack') this.items.pop();
      else while (this.full()) await wait(this.putters, what, signal, timeoutMs);
    }
    for (const p of this.peekers.splice(0)) p.resolve(v);
    const g = this.getters.shift();
    if (g) g.resolve(v);
    else if (where === 'front') this.items.unshift(v);
    else this.items.push(v);
    return true;
  }
  async dequeue(what: string, signal: AbortSignal, timeoutMs?: number): Promise<unknown> {
    return this.dequeueAt('front', true, what, signal, timeoutMs);
  }
  async dequeueAt(where: 'front' | 'back', remove: boolean, what: string, signal: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (this.items.length) {
      if (!remove) return where === 'front' ? this.items[0] : this.items[this.items.length - 1];
      const v = where === 'front' ? this.items.shift() : this.items.pop();
      this.putters.shift()?.resolve();
      return v;
    }
    return wait(remove ? this.getters : this.peekers, what, signal, timeoutMs);
  }
}

class Notification {
  isSet = false;
  data: unknown;
  autoClear = false;
  waiters: Waiter<unknown>[] = [];
  set(data?: unknown, autoClear = false) {
    this.data = data;
    this.autoClear = autoClear;
    if (autoClear) {
      const w = this.waiters.shift();
      if (w) { w.resolve(data); return; }
      this.isSet = true;
      return;
    }
    this.isSet = true;
    for (const w of this.waiters.splice(0)) w.resolve(data);
  }
  /** Pulse: wakes the waiting threads (or only the first when `all` is false) without staying set. */
  pulse(data?: unknown, all?: boolean) {
    this.data = data;
    if (all === false) { this.waiters.shift()?.resolve(data); return; }
    for (const w of this.waiters.splice(0)) w.resolve(data);
  }
  clear() { this.isSet = false; }
  async wait(what: string, signal: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (this.isSet) {
      const d = this.data;
      if (this.autoClear) this.isSet = false;
      return d;
    }
    return wait(this.waiters, what, signal, timeoutMs);
  }
}

interface Section {
  arrived: Set<number>;
  barrier: Waiter<void>[];
  mutex: Mutex;
  runner?: number;
  runnerDone?: Promise<void>;
  finishRunner?: () => void;
}

/**
 * A batch: the sockets testing one batch. Each call to enterSection by a socket is that socket's k-th
 * synchronized section; the k-th sections of all sockets meet. Serial: one socket at a time. Parallel: all
 * together. One thread only: the lowest socket index runs it, the others wait for it and skip.
 */
class Batch {
  counters = new Map<number, number>();
  sections = new Map<number, Section>();
  constructor(public size: number) {}

  async enterSection(kind: 'serial' | 'parallel' | 'oneThreadOnly', socket: number, signal: AbortSignal) {
    const gen = this.counters.get(socket) ?? 0;
    this.counters.set(socket, gen + 1);
    let sec = this.sections.get(gen);
    if (!sec) { sec = { arrived: new Set(), barrier: [], mutex: new Mutex() }; this.sections.set(gen, sec); }
    sec.arrived.add(socket);
    if (sec.arrived.size >= this.size) {
      for (const w of sec.barrier.splice(0)) w.resolve();
    } else {
      await wait(sec.barrier, 'the batch', signal);
    }
    const s = sec;
    if (kind === 'parallel') return { run: true, exit: () => {} };
    if (kind === 'serial') {
      const release = await s.mutex.acquire('the serial section', signal);
      return { run: true, exit: release };
    }
    if (s.runner === undefined) {
      s.runner = Math.min(...s.arrived);
      s.runnerDone = new Promise<void>((r) => { s.finishRunner = r; });
    }
    if (socket === s.runner) return { run: true, exit: () => s.finishRunner?.() };
    await s.runnerDone;
    return { run: false, exit: () => {} };
  }
}

export class SyncRegistryImpl implements SyncRegistry {
  private locks = new Map<string, Mutex>();
  private sems = new Map<string, Semaphore>();
  private rvs = new Map<string, Rendezvous>();
  private queues = new Map<string, Queue>();
  private notes = new Map<string, Notification>();
  private batches = new Map<string, Batch>();

  private get<T>(m: Map<string, T>, name: string, make: () => T): T {
    const key = name.toLowerCase();
    let v = m.get(key);
    if (!v) { v = make(); m.set(key, v); }
    return v;
  }

  lock(name: string, signal: AbortSignal, timeoutMs?: number): Promise<() => void> {
    return this.get(this.locks, name, () => new Mutex()).acquire(`lock "${name}"`, signal, timeoutMs);
  }

  semaphore(name: string, initial: number) {
    const s = this.get(this.sems, name, () => new Semaphore(initial));
    return {
      acquire: (signal: AbortSignal, timeoutMs?: number) => s.acquire(`semaphore "${name}"`, signal, timeoutMs),
      count: () => s.avail,
      release: () => s.release(),
    };
  }

  rendezvous(name: string, count: number) {
    const r = this.get(this.rvs, name, () => new Rendezvous(count));
    return { arrive: (signal: AbortSignal, timeoutMs?: number) => r.arrive(`rendezvous "${name}"`, signal, timeoutMs) };
  }

  queue(name: string, maxSize = 0) {
    const q = this.get(this.queues, name, () => new Queue(maxSize));
    return {
      enqueue: (v: unknown, signal: AbortSignal, timeoutMs?: number) => q.enqueue(v, `queue "${name}"`, signal, timeoutMs),
      dequeue: (signal: AbortSignal, timeoutMs?: number) => q.dequeue(`queue "${name}"`, signal, timeoutMs),
      size: () => q.items.length,
      flush: () => q.items.splice(0),
      enqueueAt: (v: unknown, where: 'front' | 'back', whenFull: 'wait' | 'discardFront' | 'discardBack' | 'doNotEnqueue', signal: AbortSignal, timeoutMs?: number) =>
        q.enqueueAt(v, where, whenFull, `queue "${name}"`, signal, timeoutMs),
      dequeueAt: (where: 'front' | 'back', remove: boolean, signal: AbortSignal, timeoutMs?: number) => q.dequeueAt(where, remove, `queue "${name}"`, signal, timeoutMs),
      peekAll: () => q.items.slice(),
    };
  }

  notification(name: string) {
    const nt = this.get(this.notes, name, () => new Notification());
    return {
      set: (data?: unknown, autoClear?: boolean) => nt.set(data, autoClear),
      pulse: (data?: unknown, all?: boolean) => nt.pulse(data, all),
      clear: () => nt.clear(),
      wait: (signal: AbortSignal, timeoutMs?: number) => nt.wait(`notification "${name}"`, signal, timeoutMs),
    };
  }

  batch(name: string, size: number) {
    const b = this.get(this.batches, name, () => new Batch(size));
    b.size = size;
    return { enterSection: (kind: 'serial' | 'parallel' | 'oneThreadOnly', socket: number, signal: AbortSignal) => b.enterSection(kind, socket, signal) };
  }

  /** Get Status for the synchronization steps; never creates the object it asks about. */
  status(kind: 'lock' | 'semaphore' | 'rendezvous' | 'queue' | 'notification', name: string) {
    const key = name.toLowerCase();
    switch (kind) {
      case 'lock': { const m = this.locks.get(key); return m ? { exists: true, waiting: m.waiters.length, count: m.held ? 1 : 0 } : { exists: false }; }
      case 'semaphore': { const m = this.sems.get(key); return m ? { exists: true, waiting: m.waiters.length, count: m.avail, initial: m.initial } : { exists: false }; }
      case 'rendezvous': { const m = this.rvs.get(key); return m ? { exists: true, waiting: m.waiters.length, count: m.count } : { exists: false }; }
      case 'queue': {
        const m = this.queues.get(key);
        return m ? { exists: true, maxSize: m.maxSize, size: m.items.length, elements: m.items.slice(), waitingEnqueue: m.putters.length, waitingDequeue: m.getters.length + m.peekers.length } : { exists: false };
      }
      case 'notification': { const m = this.notes.get(key); return m ? { exists: true, waiting: m.waiters.length, isSet: m.isSet, autoClear: m.autoClear, data: m.data } : { exists: false }; }
    }
  }

  /** Drops a batch when its UUTs are done (the model calls this per batch). */
  disposeBatch(name: string): void {
    this.batches.delete(name.toLowerCase());
  }
}

/** Wraps a registry so lock and wait times land in the profiler for one thread. */
export function instrumentSync(
  reg: SyncRegistry,
  record: (kind: 'wait' | 'lock', name: string, start: number, end: number) => void,
): SyncRegistry {
  const timed = async <T>(kind: 'wait' | 'lock', name: string, p: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try { return await p(); } finally { record(kind, name, start, performance.now()); }
  };
  return {
    lock: (name, signal, t) => timed('lock', name, () => reg.lock(name, signal, t)),
    semaphore: (name, initial) => {
      const s = reg.semaphore(name, initial);
      return { ...s, acquire: (signal, t) => timed('lock', name, () => s.acquire(signal, t)), count: () => s.count() };
    },
    rendezvous: (name, count) => {
      const r = reg.rendezvous(name, count);
      return { arrive: (signal, t) => timed('wait', name, () => r.arrive(signal, t)) };
    },
    queue: (name, max) => {
      const q = reg.queue(name, max);
      return {
        enqueue: (v, signal, t) => timed('wait', name, () => q.enqueue(v, signal, t)),
        dequeue: (signal, t) => timed('wait', name, () => q.dequeue(signal, t)),
        size: () => q.size(), flush: () => q.flush(),
        ...(q.enqueueAt ? { enqueueAt: (v: unknown, w: 'front' | 'back', f: 'wait' | 'discardFront' | 'discardBack' | 'doNotEnqueue', signal: AbortSignal, t?: number) => timed('wait', name, () => q.enqueueAt!(v, w, f, signal, t)) } : {}),
        ...(q.dequeueAt ? { dequeueAt: (w: 'front' | 'back', r: boolean, signal: AbortSignal, t?: number) => timed('wait', name, () => q.dequeueAt!(w, r, signal, t)) } : {}),
        ...(q.peekAll ? { peekAll: () => q.peekAll!() } : {}),
      };
    },
    notification: (name) => {
      const n = reg.notification(name);
      return { ...n, wait: (signal, t) => timed('wait', name, () => n.wait(signal, t)) };
    },
    batch: (name, size) => {
      const b = reg.batch(name, size);
      return { enterSection: (kind, socket, signal) => timed('wait', `Batch ${name}`, () => b.enterSection(kind, socket, signal)) };
    },
    ...(reg.status ? { status: (kind: Parameters<NonNullable<SyncRegistry['status']>>[0], name: string) => reg.status!(kind, name) } : {}),
  };
}
