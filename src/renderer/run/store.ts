// Run store and the engine bridge (Task 48). Events come from window.sq.run (main's engine binding) or
// window.sq.engine when the engine lane exposes one; with SQ_TEST_HOOKS=1 e2e tests inject events through
// window.__sqRun. Every event goes through the pure `ingest` (model.ts).
import { create } from 'zustand';
import type { EngineEvent, EngineRequest } from '../../engine/contracts';
import type { RunControl, RunStart } from '../../shared/ipc/results';
import { emptyRun, ingest, runningCount, type RunState } from './model';

export const useRun = create<RunState & { view: Record<string, string | undefined>; tab: Record<string, 'steps' | 'report'> }>(() => ({
  ...emptyRun(), view: {}, tab: {},
}));

type EngineLike = { send(req: EngineRequest): unknown; onEvent(cb: (e: EngineEvent) => void): () => void };
const engineSlice = (): EngineLike | undefined => (window as unknown as { sq?: { engine?: EngineLike } }).sq?.engine;

const listeners = new Set<(e: EngineEvent) => void>();
/** Extra listeners (dialogs, banners) that act on events after the store has them. */
export function onRunEvent(cb: (e: EngineEvent) => void): () => void { listeners.add(cb); return () => listeners.delete(cb); }

let lastRunning = -1;
export function apply(e: EngineEvent): void {
  useRun.setState((s) => ingest(s, e) as typeof s);
  const n = runningCount(useRun.getState());
  if (n !== lastRunning) {
    lastRunning = n;
    void window.sq?.results?.setRunning(n);
    for (const l of runningListeners) l(n);
  }
  for (const l of [...listeners]) l(e);
}

const runningListeners = new Set<(n: number) => void>();
export function onRunningChange(cb: (n: number) => void): () => void { runningListeners.add(cb); return () => runningListeners.delete(cb); }

let installed = false;
/** Subscribes once to the engine event stream. */
export function installBridge(): void {
  if (installed || typeof window === 'undefined' || !window.sq) return;
  installed = true;
  const eng = engineSlice();
  if (eng) eng.onEvent(apply);
  else window.sq.run?.onEvent(apply);
  if (window.sq.results?.testHooks) {
    (window as unknown as { __sqRun: unknown }).__sqRun = {
      inject: (evs: EngineEvent | EngineEvent[]) => { for (const e of Array.isArray(evs) ? evs : [evs]) apply(e); },
      state: () => { const s = useRun.getState(); return { order: s.order, active: s.active, execs: s.execs, dialogs: s.dialogs }; },
    };
  }
}

export async function send(req: EngineRequest): Promise<string | null> {
  const eng = engineSlice();
  if (eng) { await eng.send(req); return null; }
  const r = await window.sq.run.send(req);
  return r.ok ? null : r.error ?? 'The engine did not accept the request.';
}

export async function control(action: RunControl, executionId: string | null, threadId?: number): Promise<string | null> {
  const r = await window.sq.run.control(executionId, action, threadId);
  return r.ok ? null : r.error ?? 'The engine did not accept the request.';
}

export async function start(req: RunStart): Promise<string | null> {
  const r = await window.sq.run.start(req);
  return 'error' in r ? r.error : null;
}
