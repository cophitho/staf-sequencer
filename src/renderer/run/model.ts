// Run state of the Execution window (Task 48), built only from EngineEvents (provenance rule: statuses,
// values and verdicts come from ResultRecord / UutResult, never from the UI). `ingest` is pure so it is
// tested without React or Electron.
import type { EngineEvent, ProfileSample, ResultRecord, UutResult } from '../../engine/contracts';

export type ExecState = 'Running' | 'Paused' | 'Completed';
export type ExecResult = 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted';

export interface ThreadView { id: number; file: string; sequence: string; stepId?: string; paused?: boolean }
export interface Frame { file: string; sequence: string; stepId: string }
export interface StepMeta { name: string; type: string }

export interface ExecView {
  id: string;
  name: string;
  file: string;
  socket?: number;
  parentId?: string;
  interactive?: boolean;
  state: ExecState;
  result?: ExecResult;
  pausedReason?: string;
  startedAt: number;
  endedAt?: number;
  threads: Record<number, ThreadView>;
  /** The step running now (the arrow), in sequence `seqKey`. */
  current?: { seqKey: string; stepId: string; threadId: number };
  callStack: Frame[];
  /** Step ids per sequence in the order the engine ran them (rows when the file is not open). */
  seqRows: Record<string, string[]>;
  steps: Record<string, StepMeta>;
  /** Last status of each step in the current call of each sequence: key `${seqKey}#${stepId}`. */
  cells: Record<string, { status: string; result: ResultRecord }>;
  uuts: UutResult[];
  results: ResultRecord[];
  serialNumber?: string;
  watch: Record<string, { value: unknown; error?: string }>;
  reports: { path: string; format: string }[];
  pluginWarnings?: { instanceId: string; message: string; timestamp: number }[];
}

export interface OutputLine { n: number; message: string; severity: 'info' | 'warning' | 'error'; executionId?: string; category?: string }
export interface PendingDialog { executionId: string; dialogId: string; kind: Extract<EngineEvent, { t: 'dialog' }>['kind']; payload: unknown }
export interface RuntimeErrorView { executionId: string; stepId: string; code: number; msg: string; dialogId: string }

export interface RunState {
  execs: Record<string, ExecView>;
  order: string[];
  /** The execution the window shows (a root execution). */
  active: string | null;
  output: OutputLine[];
  dialogs: PendingDialog[];
  errors: RuntimeErrorView[];
  /** First row (step id) of each sequence, from open documents; entering at it starts a new call. */
  firstRows: Record<string, string>;
  /** Profile samples sent when executions finish with profiler enabled. */
  profiles: Record<string, ProfileSample[]>;
}

export const emptyRun = (): RunState => ({ execs: {}, order: [], active: null, output: [], dialogs: [], errors: [], firstRows: {}, profiles: {} });

export const seqKeyOf = (file: string, sequence: string) => `${file}::${sequence}`;
export const cellKey = (seqKey: string, stepId: string) => `${seqKey}#${stepId}`;
const MAX_OUTPUT = 2000;

export function rootOf(s: RunState, id: string): string {
  let cur = s.execs[id];
  while (cur?.parentId && s.execs[cur.parentId]) cur = s.execs[cur.parentId];
  return cur?.id ?? id;
}

/** Executions shown as tiles for a root: the root, then its socket executions by socket number. */
export function tilesOf(s: RunState, root: string): ExecView[] {
  const kids = s.order.map((id) => s.execs[id]).filter((e) => e && e.parentId === root && e.socket !== undefined);
  kids.sort((a, b) => (a.socket ?? 0) - (b.socket ?? 0));
  const r = s.execs[root];
  return r ? [r, ...kids] : kids;
}

export const runningCount = (s: RunState) => s.order.filter((id) => !s.execs[id].parentId && s.execs[id].state !== 'Completed').length;

function upd(s: RunState, id: string, fn: (e: ExecView) => Partial<ExecView>): RunState {
  const e = s.execs[id];
  if (!e) return s;
  return { ...s, execs: { ...s.execs, [id]: { ...e, ...fn(e) } } };
}

function enter(e: ExecView, seqKey: string, stepId: string, firstRows: RunState['firstRows'], threadId: number): Partial<ExecView> {
  const rows = e.seqRows[seqKey] ?? [];
  const seqRows = rows.includes(stepId) ? e.seqRows : { ...e.seqRows, [seqKey]: [...rows, stepId] };
  let cells = e.cells;
  // A new call of a sequence starts with clean status cells (the first row runs again from another sequence).
  const first = firstRows[seqKey] ?? rows[0];
  if (e.current && e.current.seqKey !== seqKey && first === stepId) {
    cells = Object.fromEntries(Object.entries(cells).filter(([k]) => !k.startsWith(`${seqKey}#`)));
  }
  return { seqRows, cells, current: { seqKey, stepId, threadId } };
}

/** Applies one engine event. Unknown executions are created on first sight so late subscribers still draw. */
export function ingest(s: RunState, ev: EngineEvent): RunState {
  switch (ev.t) {
    case 'executionStarted': {
      const e: ExecView = {
        id: ev.executionId, name: ev.name, file: ev.file, socket: ev.socket, parentId: ev.parentId, interactive: ev.interactive,
        state: 'Running', startedAt: Date.now(), threads: {}, callStack: [], seqRows: {}, steps: {}, cells: {}, uuts: [], results: [], watch: {}, reports: [],
      };
      const execs = { ...s.execs, [e.id]: e };
      const order = s.order.includes(e.id) ? s.order : [...s.order, e.id];
      return { ...s, execs, order, active: ev.parentId ? s.active ?? ev.parentId : e.id };
    }
    case 'stepStarted': {
      const st = ensure(s, ev.executionId);
      const key = seqKeyOf(ev.file, ev.sequence);
      return upd(st, ev.executionId, (e) => ({
        ...enter(e, key, ev.stepId, st.firstRows, ev.threadId),
        threads: { ...e.threads, [ev.threadId]: { id: ev.threadId, file: ev.file, sequence: ev.sequence, stepId: ev.stepId } },
        state: e.state === 'Completed' ? e.state : 'Running',
      }));
    }
    case 'stepFinished': {
      const r = ev.result;
      if (!r.stepId) return s; // a sequence-level record, not a row
      const st = ensure(s, ev.executionId);
      const key = seqKeyOf(r.sequenceFile, r.sequencePath.at(-1) ?? '');
      return upd(st, ev.executionId, (e) => {
        const entered = e.seqRows[key]?.includes(r.stepId) ? {} : { seqRows: { ...e.seqRows, [key]: [...(e.seqRows[key] ?? []), r.stepId] } };
        return {
          ...entered,
          steps: { ...e.steps, [r.stepId]: { name: r.stepName, type: r.stepType } },
          cells: { ...e.cells, [cellKey(key, r.stepId)]: { status: r.status, result: r } },
          // Back in the caller after a Sequence Call: the arrow returns to the call step.
          current: { seqKey: key, stepId: r.stepId, threadId: ev.threadId },
        };
      });
    }
    case 'paused':
      return upd(ensure(s, ev.executionId), ev.executionId, (e) => ({
        state: 'Paused', pausedReason: ev.reason,
        threads: { ...e.threads, [ev.threadId]: { ...(e.threads[ev.threadId] ?? { id: ev.threadId, file: '', sequence: '' }), stepId: ev.stepId, paused: true } },
        current: e.current ? { ...e.current, stepId: ev.stepId, threadId: ev.threadId } : e.current,
      }));
    case 'resumed':
      return upd(s, ev.executionId, (e) => ({
        state: e.state === 'Completed' ? e.state : 'Running', pausedReason: undefined,
        threads: Object.fromEntries(Object.entries(e.threads).map(([k, t]) => [k, { ...t, paused: false }])),
      }));
    case 'callStack':
      return upd(ensure(s, ev.executionId), ev.executionId, () => ({ callStack: ev.frames }));
    case 'uutStarted':
      return upd(ensure(s, ev.executionId), ev.executionId, () => ({ serialNumber: ev.serialNumber }));
    case 'uutDone':
      return upd(ensure(s, ev.executionId), ev.executionId, (e) => ({ uuts: [...e.uuts, ev.uut] }));
    case 'executionFinished': {
      const st = upd(ensure(s, ev.executionId), ev.executionId, () => ({
        state: 'Completed', result: ev.status, endedAt: Date.now(), results: ev.results, current: undefined, pausedReason: undefined,
      }));
      return { ...st, dialogs: st.dialogs.filter((d) => d.executionId !== ev.executionId), errors: st.errors.filter((x) => x.executionId !== ev.executionId) };
    }
    case 'watch':
      return upd(s, ev.executionId, (e) => ({ watch: { ...e.watch, ...Object.fromEntries(ev.values.map((v) => [v.id, { value: v.value, error: v.error }])) } }));
    case 'output':
      return addOutput(s, { message: ev.message, severity: ev.severity ?? 'info', executionId: ev.executionId, category: ev.category });
    case 'error':
      return addOutput(s, { message: ev.message, severity: 'error' });
    case 'dialog':
      if (ev.kind === 'uutBanner') return s; // shown, never waited for (handled by the window, not queued)
      return { ...s, dialogs: [...s.dialogs, { executionId: ev.executionId, dialogId: ev.dialogId, kind: ev.kind, payload: ev.payload }] };
    case 'runtimeError':
      return { ...s, errors: [...s.errors, { executionId: ev.executionId, stepId: ev.stepId, code: ev.code, msg: ev.msg, dialogId: ev.dialogId }] };
    case 'profile':
      return { ...s, profiles: { ...s.profiles, [ev.executionId]: ev.samples } };
    default:
      return s;
  }
}

function ensure(s: RunState, id: string): RunState {
  if (s.execs[id]) return s;
  return ingest(s, { t: 'executionStarted', executionId: id, name: id, file: '' });
}

let outN = 0;
function addOutput(s: RunState, l: Omit<OutputLine, 'n'>): RunState {
  const output = [...s.output, { ...l, n: ++outN }];
  return { ...s, output: output.length > MAX_OUTPUT ? output.slice(-MAX_OUTPUT) : output };
}

export const dropDialog = (s: RunState, dialogId: string): RunState => ({
  ...s, dialogs: s.dialogs.filter((d) => d.dialogId !== dialogId), errors: s.errors.filter((d) => d.dialogId !== dialogId),
});

/** Closes completed executions (Window > Close Completed Executions). */
export function closeCompleted(s: RunState): RunState {
  const keep = s.order.filter((id) => s.execs[rootOf(s, id)]?.state !== 'Completed');
  const execs = Object.fromEntries(keep.map((id) => [id, s.execs[id]]));
  return { ...s, order: keep, execs, active: s.active && execs[s.active] ? s.active : keep.find((id) => !execs[id].parentId) ?? null };
}

/** The UUTs a report shows for an execution and its sockets; a run without a model reports its results as one. */
export function reportUuts(s: RunState, root: string): UutResult[] {
  const tiles = tilesOf(s, root);
  const uuts = tiles.flatMap((t) => t.uuts);
  if (uuts.length) return uuts;
  const r = s.execs[root];
  if (!r || r.state !== 'Completed' || !r.results.length) return [];
  // Times come from the records themselves (provenance), not from when the UI heard about them.
  const start = Math.min(...r.results.map((x) => x.startedAt));
  const end = Math.max(...r.results.map((x) => x.startedAt + x.durationMs));
  return [{
    executionId: r.id, serialNumber: '', status: r.result === 'Aborted' ? 'Terminated' : r.result ?? 'Terminated', startedAt: start,
    durationMs: end - start, stationId: '', loginName: '', sequenceFile: r.file, entryPoint: '', results: r.results,
  }];
}
