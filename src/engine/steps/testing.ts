// Test harness for step behaviours: a fake StepExec, a tiny expression evaluator (enough for step
// tests; the real one is src/shared/expr), and an in-memory SyncRegistry. Tests only, never shipped logic.
import {
  array, bool, container, field, num, parseLookup, resolve, str,
  type PropertyObject,
} from '../../shared/model/property';
import { defaultSettings, newStep } from '../../shared/model/factory';
import type { ModuleCall, StationDoc, StepDoc, StepStatus, TypeDef } from '../../shared/model/doc';
import type { ExprValue } from '../../shared/expr/contracts';
import type { Measurement, StepBehavior, StepExec, StepServices, SyncRegistry } from '../contracts';
import { assignAny, toBool, toNumber, toStr } from './util';

// ---- tiny evaluator -----------------------------------------------------------------------------

type Tok = { t: 'num' | 'str' | 'id' | 'op'; v: string };
function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(0x[0-9a-f]+|[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?)/i.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (c === '"') {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\') { const n = src[j + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else s += src[j++];
      }
      out.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0] }); i += m[0].length; continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    out.push({ t: 'op', v: c }); i++;
  }
  return out;
}

/** Evaluates a small subset of the TestStand expression language against a context container. */
export function miniEvaluate(src: string, ctx: PropertyObject): ExprValue {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (v?: string) => {
    const t = toks[p++];
    if (!t || (v !== undefined && t.v !== v)) throw new Error(`Expected ${v ?? 'token'} in "${src}"`);
    return t;
  };
  type LV = { lookup: string };
  const prec: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
  const val = (x: ExprValue | LV): ExprValue => {
    if (x && typeof x === 'object' && 'lookup' in x) {
      const prop = resolve(ctx, (x as LV).lookup);
      if (!prop) throw new Error(`Unknown property "${(x as LV).lookup}"`);
      return prop.kind === 'Container' || prop.kind === 'Array' ? prop : (prop.value ?? null);
    }
    return x as ExprValue;
  };
  const scalar = (v: ExprValue): ExprValue => (typeof v === 'bigint' ? Number(v) : v);
  function primary(): ExprValue | LV {
    const t = eat();
    if (t.t === 'num') return t.v.toLowerCase().startsWith('0x') ? parseInt(t.v, 16) : Number(t.v);
    if (t.t === 'str') return t.v;
    if (t.t === 'op' && t.v === '(') { const v = expr(0); eat(')'); return v; }
    if (t.t === 'op' && t.v === '-') return -toNumber(val(primary()));
    if (t.t === 'op' && t.v === '!') return !toBool(val(primary()));
    if (t.t === 'op' && t.v === '{') {
      const items: ExprValue[] = [];
      if (peek()?.v !== '}') { do { items.push(val(expr(0))); } while (peek()?.v === ',' && eat(',')); }
      eat('}');
      return items;
    }
    if (t.t === 'id') {
      const low = t.v.toLowerCase();
      if (low === 'true') return true;
      if (low === 'false') return false;
      if (low === 'nothing') return null;
      if (peek()?.v === '(') {
        eat('(');
        const args: ExprValue[] = [];
        if (peek()?.v !== ')') { do { args.push(val(expr(0))); } while (peek()?.v === ',' && eat(',')); }
        eat(')');
        if (low === 'str') return toStr(args[0]);
        if (low === 'val') return Number(toStr(args[0]));
        if (low === 'len') return toStr(args[0]).length;
        throw new Error(`Function ${t.v} is not in the test evaluator`);
      }
      let lookup = t.v;
      for (;;) {
        const n = peek();
        if (n?.v === '.') { eat('.'); lookup += '.' + eat().v; continue; }
        if (n?.v === '[') {
          eat('[');
          const k = val(expr(0));
          eat(']');
          lookup += typeof k === 'string' ? `["${k}"]` : `[${k}]`;
          continue;
        }
        break;
      }
      return { lookup };
    }
    throw new Error(`Unexpected "${t.v}" in "${src}"`);
  }
  function expr(min: number): ExprValue | LV {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.t !== 'op') break;
      if (t.v === '=' && min === 0) {
        eat('=');
        const right = val(expr(0));
        if (!(left && typeof left === 'object' && 'lookup' in left)) throw new Error('Left side of = is not assignable');
        const target = resolve(ctx, (left as LV).lookup);
        if (!target) throw new Error(`Unknown property "${(left as LV).lookup}"`);
        assignAny(target, right);
        left = right;
        continue;
      }
      const pr = prec[t.v];
      if (pr === undefined || pr <= min) break;
      eat();
      const a = scalar(val(left));
      const b = scalar(val(expr(pr)));
      switch (t.v) {
        case '+': left = typeof a === 'string' || typeof b === 'string' ? toStr(a) + toStr(b) : toNumber(a) + toNumber(b); break;
        case '-': left = toNumber(a) - toNumber(b); break;
        case '*': left = toNumber(a) * toNumber(b); break;
        case '/': left = toNumber(a) / toNumber(b); break;
        case '%': left = toNumber(a) % toNumber(b); break;
        case '==': left = a === b; break;
        case '!=': left = a !== b; break;
        case '<': left = toNumber(a) < toNumber(b); break;
        case '>': left = toNumber(a) > toNumber(b); break;
        case '<=': left = toNumber(a) <= toNumber(b); break;
        case '>=': left = toNumber(a) >= toNumber(b); break;
        case '&&': left = toBool(a) && toBool(b); break;
        case '||': left = toBool(a) || toBool(b); break;
      }
    }
    return left;
  }
  let last: ExprValue = null;
  do { last = val(expr(0)); } while (peek()?.v === ',' && eat(','));
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}" in "${src}"`);
  return last;
}

// ---- in-memory SyncRegistry ---------------------------------------------------------------------

export class TimeoutError extends Error { override name = 'TimeoutError'; timeout = true; }

interface Waiter<T> { resolve(v: T): void; reject(e: Error): void; cleanup(): void }

function wait<T>(list: Waiter<T>[], signal: AbortSignal, timeoutMs?: number): Promise<T> {
  return new Promise<T>((resolveP, reject) => {
    if (signal.aborted) { reject(new Error('aborted')); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const w: Waiter<T> = {
      resolve: (v) => { w.cleanup(); resolveP(v); },
      reject: (e) => { w.cleanup(); reject(e); },
      cleanup: () => {
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        const i = list.indexOf(w); if (i >= 0) list.splice(i, 1);
      },
    };
    const onAbort = () => w.reject(new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== undefined) timer = setTimeout(() => w.reject(new TimeoutError('Timed out')), timeoutMs);
    list.push(w);
  });
}

/** A process-local SyncRegistry for tests: FIFO waiters, timeouts, abort. */
export class MemorySync implements SyncRegistry {
  private locks = new Map<string, { held: boolean; waiters: Waiter<void>[] }>();
  private sems = new Map<string, { count: number; initial: number; waiters: Waiter<void>[] }>();
  private rvs = new Map<string, { count: number; arrived: Waiter<void>[] }>();
  private queues = new Map<string, { items: unknown[]; max: number; deq: Waiter<void>[]; enq: Waiter<void>[] }>();
  private notes = new Map<string, { isSet: boolean; autoClear: boolean; data: unknown; waiters: Waiter<unknown>[] }>();
  private batches = new Map<string, { size: number; sections: Map<string, { arrived: number; gate: Waiter<void>[]; turn: Promise<void> }> }>();

  lock(name: string, signal: AbortSignal, timeoutMs?: number): Promise<() => void> {
    const l = this.locks.get(name) ?? { held: false, waiters: [] };
    this.locks.set(name, l);
    const release = () => {
      const next = l.waiters[0];
      if (next) next.resolve(); else l.held = false;
    };
    if (!l.held) { l.held = true; return Promise.resolve(once(release)); }
    if (timeoutMs === 0) return Promise.reject(new TimeoutError('Timed out'));
    return wait(l.waiters, signal, timeoutMs).then(() => once(release));
  }

  semaphore(name: string, initial: number) {
    const s = this.sems.get(name) ?? { count: initial, initial, waiters: [] };
    this.sems.set(name, s);
    const release = () => {
      const next = s.waiters[0];
      if (next) next.resolve(); else s.count++;
    };
    return {
      acquire: (signal: AbortSignal, timeoutMs?: number) => {
        if (s.count > 0) { s.count--; return Promise.resolve(once(release)); }
        if (timeoutMs === 0) return Promise.reject(new TimeoutError('Timed out'));
        return wait(s.waiters, signal, timeoutMs).then(() => once(release));
      },
      count: () => s.count,
      release,
    };
  }

  rendezvous(name: string, count: number) {
    const r = this.rvs.get(name) ?? { count, arrived: [] };
    this.rvs.set(name, r);
    return {
      arrive: (signal: AbortSignal, timeoutMs?: number) => {
        if (r.arrived.length + 1 >= r.count) {
          const all = [...r.arrived];
          all.forEach((w) => w.resolve());
          return Promise.resolve();
        }
        return wait(r.arrived, signal, timeoutMs);
      },
    };
  }

  queue(name: string, maxSize = 0) {
    const q = this.queues.get(name) ?? { items: [], max: maxSize, deq: [], enq: [] };
    this.queues.set(name, q);
    const full = () => q.max > 0 && q.items.length >= q.max;
    const enqueueAt = async (v: unknown, where: 'front' | 'back', whenFull: 'wait' | 'discardFront' | 'discardBack' | 'doNotEnqueue', signal: AbortSignal, timeoutMs?: number) => {
      if (full()) {
        if (whenFull === 'doNotEnqueue') return false;
        if (whenFull === 'discardFront') q.items.shift();
        else if (whenFull === 'discardBack') q.items.pop();
        else while (full()) await wait(q.enq, signal, timeoutMs);
      }
      if (where === 'front') q.items.unshift(v); else q.items.push(v);
      q.deq[0]?.resolve();
      return true;
    };
    const dequeueAt = async (where: 'front' | 'back', remove: boolean, signal: AbortSignal, timeoutMs?: number) => {
      while (q.items.length === 0) await wait(q.deq, signal, timeoutMs);
      const v = remove ? (where === 'front' ? q.items.shift() : q.items.pop()) : (where === 'front' ? q.items[0] : q.items[q.items.length - 1]);
      if (remove) q.enq[0]?.resolve();
      return v;
    };
    return {
      enqueue: async (v: unknown, signal: AbortSignal, timeoutMs?: number) => { await enqueueAt(v, 'back', 'wait', signal, timeoutMs); },
      dequeue: (signal: AbortSignal, timeoutMs?: number) => dequeueAt('front', true, signal, timeoutMs),
      size: () => q.items.length,
      flush: () => { const all = q.items.splice(0); q.enq.forEach((w) => w.resolve()); return all; },
      enqueueAt, dequeueAt,
      peekAll: () => [...q.items],
    };
  }

  notification(name: string) {
    const n = this.notes.get(name) ?? { isSet: false, autoClear: false, data: undefined, waiters: [] };
    this.notes.set(name, n);
    return {
      set: (data?: unknown, autoClear = false) => {
        n.data = data; n.autoClear = autoClear;
        if (autoClear) {
          const first = n.waiters[0];
          if (first) { first.resolve(data); return; }
          n.isSet = true; return;
        }
        n.isSet = true;
        [...n.waiters].forEach((w) => w.resolve(data));
      },
      pulse: (data?: unknown, all = false) => {
        n.data = data;
        if (all) [...n.waiters].forEach((w) => w.resolve(data)); else n.waiters[0]?.resolve(data);
      },
      clear: () => { n.isSet = false; },
      wait: (signal: AbortSignal, timeoutMs?: number) => {
        if (n.isSet) { if (n.autoClear) n.isSet = false; return Promise.resolve(n.data); }
        return wait(n.waiters, signal, timeoutMs);
      },
    };
  }

  batch(name: string, size: number) {
    const b = this.batches.get(name) ?? { size, sections: new Map() };
    this.batches.set(name, b);
    return {
      enterSection: async (kind: 'serial' | 'parallel' | 'oneThreadOnly', socket: number, signal: AbortSignal) => {
        const key = `${kind}`;
        const sec = b.sections.get(key) ?? { arrived: 0, gate: [], turn: Promise.resolve() };
        b.sections.set(key, sec);
        sec.arrived++;
        // Every thread of the batch gathers at the section entry first; the last one opens the gate and
        // resets the count so the next section of the same kind gathers again.
        if (sec.arrived < b.size) await wait(sec.gate, signal);
        else { const g = sec.gate; sec.gate = []; sec.arrived = 0; [...g].forEach((w) => w.resolve()); }
        if (kind === 'parallel') return { run: true, exit: () => {} };
        if (kind === 'oneThreadOnly') return { run: socket === 0, exit: () => {} };
        let done!: () => void;
        const mine = new Promise<void>((r) => { done = r; });
        const prev = sec.turn;
        sec.turn = prev.then(() => mine);
        await prev;
        return { run: true, exit: done };
      },
    };
  }

  status(kind: 'lock' | 'semaphore' | 'rendezvous' | 'queue' | 'notification', name: string) {
    switch (kind) {
      case 'lock': { const l = this.locks.get(name); return { exists: !!l, waiting: l?.waiters.length ?? 0 }; }
      case 'semaphore': { const s = this.sems.get(name); return { exists: !!s, waiting: s?.waiters.length ?? 0, count: s?.count, initial: s?.initial }; }
      case 'rendezvous': { const r = this.rvs.get(name); return { exists: !!r, waiting: r?.arrived.length ?? 0, count: r?.count }; }
      case 'queue': {
        const q = this.queues.get(name);
        return { exists: !!q, size: q?.items.length ?? 0, maxSize: q?.max, elements: q ? [...q.items] : [], waitingEnqueue: q?.enq.length ?? 0, waitingDequeue: q?.deq.length ?? 0 };
      }
      case 'notification': { const n = this.notes.get(name); return { exists: !!n, waiting: n?.waiters.length ?? 0, isSet: n?.isSet, autoClear: n?.autoClear, data: n?.data }; }
    }
  }
}

function once(fn: () => void): () => void {
  let done = false;
  return () => { if (!done) { done = true; fn(); } };
}

// ---- fake StepExec ------------------------------------------------------------------------------

export interface FakeExec extends StepExec {
  status?: StepStatus;
  measurements: Measurement[];
  simulated: boolean;
  outputs: { message: string; severity?: string }[];
  dialogs: { kind: string; payload: unknown }[];
  exits: { scope: 'sequence' | 'thread' | 'execution'; fn: () => void | Promise<void> }[];
  moduleCalls: ModuleCall[];
  runExits(scope: 'sequence' | 'thread' | 'execution'): Promise<void>;
}

export interface FakeOpts {
  locals?: PropertyObject[];
  parameters?: PropertyObject[];
  fileGlobals?: PropertyObject[];
  stationGlobals?: PropertyObject[];
  /** Runs as the step's code module (callModule). */
  module?: (sx: FakeExec) => void | Promise<void>;
  /** Runs for callModuleWith (substeps). */
  moduleWith?: (m: ModuleCall, sx: FakeExec) => void | Promise<void>;
  dialog?: (kind: 'messagePopup' | 'input', payload: unknown) => Promise<unknown>;
  sync?: SyncRegistry;
  sessions?: Map<string, unknown>;
  threadId?: number;
  executionId?: string;
  socket?: number;
  signal?: AbortSignal;
  station?: StationDoc;
  typeDef?: TypeDef;
  services?: Partial<StepServices>;
  flow?: { steps: StepDoc[]; index: number };
}

export function emptyStation(): StationDoc {
  return { stationGlobals: container('StationGlobals'), options: container('StationOptions'), searchDirectories: [], typePalettes: [], modelPath: '' };
}

/** Builds a fake StepExec for a step. The step's props container is used as the run-time Step.* copy. */
export function fakeExec(step: StepDoc, o: FakeOpts = {}): FakeExec {
  const station = o.station ?? emptyStation();
  if (o.stationGlobals) station.stationGlobals.fields!.push(...o.stationGlobals);
  const ctx = container('ThisContext', [
    container('Locals', o.locals ?? []),
    container('Parameters', o.parameters ?? []),
    container('FileGlobals', o.fileGlobals ?? []),
    station.stationGlobals,
    step.props,
    container('RunState', [num('ThreadIndex', o.threadId ?? 0)]),
  ]);
  step.props.name = 'Step';
  const exits: FakeExec['exits'] = [];
  const sx: FakeExec = {
    step,
    stepProps: step.props,
    ctx,
    evaluate: (e: string) => miniEvaluate(e, ctx),
    env: {},
    async callModule() { if (o.module) await o.module(sx); },
    setStatus(s) { sx.status = s; setResultStatus(step.props, s); },
    addMeasurement(m) { sx.measurements.push(m); },
    markSimulated() { sx.simulated = true; },
    services: {
      sync: o.sync ?? new MemorySync(),
      sessions: o.sessions ?? new Map(),
      dialog: o.dialog ?? (async (kind, payload) => { sx.dialogs.push({ kind, payload }); return { button: 1, response: '' }; }),
      output(message, severity) { sx.outputs.push({ message, severity }); },
      async callSequence() { return { status: 'Done', results: [] }; },
      station,
      executionId: o.executionId ?? 'exec-1',
      threadId: o.threadId ?? 0,
      socket: o.socket,
      onExit(scope, fn) { exits.push({ scope, fn }); },
      ...o.services,
    },
    signal: o.signal ?? new AbortController().signal,
    typeDef: o.typeDef,
    flow: o.flow,
    async callModuleWith(m) { sx.moduleCalls.push(m); if (o.moduleWith) await o.moduleWith(m, sx); },
    measurements: [],
    simulated: false,
    outputs: [],
    dialogs: [],
    exits,
    moduleCalls: [],
    async runExits(scope) {
      for (const e of exits.filter((x) => x.scope === scope).reverse()) await e.fn();
      for (let i = exits.length - 1; i >= 0; i--) if (exits[i].scope === scope) exits.splice(i, 1);
    },
  };
  if (o.dialog) sx.services.dialog = async (kind, payload) => { sx.dialogs.push({ kind, payload }); return o.dialog!(kind, payload); };
  return sx;
}

function setResultStatus(props: PropertyObject, s: StepStatus): void {
  const r = field(props, 'Result');
  const st = r && field(r, 'Status');
  if (st) st.value = s;
}

/** Runs a behaviour the way the executor's action 16 does: run, and when no status was set, Done. */
export async function runBehavior(b: StepBehavior, sx: FakeExec): Promise<FakeExec> {
  await b.run(sx);
  if (!sx.status) sx.setStatus('Done');
  return sx;
}

/** Drives a looping block step the way the executor does, calling `body` for each pass. */
export async function runLoop(b: StepBehavior, sx: FakeExec, body: (i: number) => void | Promise<void>, breakAt?: number): Promise<number> {
  if (!b.loop) throw new Error(`${b.type} is not a loop`);
  let n = 0;
  if (!(await b.loop.begin(sx))) { await b.loop.end(sx, 'complete'); return 0; }
  for (;;) {
    await body(n++);
    if (breakAt !== undefined && n >= breakAt) { await b.loop.end(sx, 'break'); return n; }
    if (!(await b.loop.next(sx))) break;
  }
  await b.loop.end(sx, 'complete');
  return n;
}

export { array, bool, container, defaultSettings, newStep, num, parseLookup, str };
