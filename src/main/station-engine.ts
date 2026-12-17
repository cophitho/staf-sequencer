// The operator-interface side of the engine (Tasks 54-55): the EngineBinding the station and the gRPC API
// talk to, the ExecutionTracker that turns EngineEvents into ExecutionViews, and a SimulatedEngine used when
// the engine lane's host is not available (labelled "Simulated engine" everywhere; every result it makes
// carries simulated: true, and it never invents a measurement).
import { hostname } from 'node:os';
import type { EngineEvent, EngineRequest, ResultRecord, UutResult } from '../engine/contracts';
import type { SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../shared/model/doc';
import { extractModelDescriptor } from '../shared/model/process-model';
import type { ExecutionProgress, ExecutionView, StepRow } from '../shared/ipc/station';

/** What the station needs from an engine: send requests, hear events. The engine lane's host fits this. */
export interface EngineBinding {
  readonly name: string;
  /** True when results are simulated (the built-in SimulatedEngine). */
  readonly simulated: boolean;
  send(req: EngineRequest): void | Promise<void>;
  onEvent(cb: (e: EngineEvent) => void): () => void;
}

// ---- step rows ----------------------------------------------------------------------------------

const OPENS = new Set(['If', 'For', 'ForEach', 'While', 'DoWhile', 'Select', 'Case', 'Else', 'ElseIf', 'DefaultCase', 'Batch Synchronization', 'BatchSynchronization', 'Lock', 'Group']);
const MIDDLE = new Set(['Else', 'ElseIf', 'Case', 'DefaultCase']);
const TEST_TYPES = /^(PassFailTest|NumericLimitTest|NumericLimitTest2|MultipleNumericLimitTest|StringValueTest|.*Test)$/;

function describe(step: StepDoc): string {
  if (step.comment) return step.comment;
  const m = step.module;
  if (!m || step.adapter === 'None') return step.type;
  const target = [m.path, m.entry ?? m.member].filter(Boolean).join(' ');
  return `${step.type}${target ? `, ${target}` : ''}`;
}

/** The rows the OIs show, with block nesting derived from flow-control steps (never stored, plan doc.ts). */
export function stepRows(seq: SequenceDoc): StepRow[] {
  const rows: StepRow[] = [];
  const groups: [StepGroupName, StepDoc[]][] = [['Setup', seq.setup], ['Main', seq.main], ['Cleanup', seq.cleanup]];
  for (const [group, steps] of groups) {
    let depth = 0;
    for (const s of steps) {
      if (s.type === 'End' || MIDDLE.has(s.type)) depth = Math.max(0, depth - 1);
      rows.push({ stepId: s.id, name: s.name, type: s.type, group, description: describe(s), depth });
      if (OPENS.has(s.type)) depth++;
    }
  }
  return rows;
}

/** Entry points a file offers through its model (A8 names, or extracted from a resolved model doc). */
export function entryPointsFor(
  doc: SequenceFileDoc,
  stationModel: string,
  resolvedModelDoc?: SequenceFileDoc | null,
): { model: string | null; entryPoints: string[] } {
  if (doc.modelOption.kind === 'none') return { model: null, entryPoints: [] };
  const path = doc.modelOption.kind === 'file' && doc.modelOption.path ? doc.modelOption.path : stationModel;
  const base = path.replace(/^.*[\\/]/, '').replace(/\.seq$/i, '');
  const model = /parallel/i.test(base) ? 'Parallel' : /batch/i.test(base) ? 'Batch' : /sequential/i.test(base) || !base ? 'Sequential' : base;
  if (resolvedModelDoc) {
    const desc = extractModelDescriptor(resolvedModelDoc, path);
    const eps = desc.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.name);
    if (eps.length) return { model, entryPoints: eps };
  }
  return { model, entryPoints: ['Test UUTs', 'Single Pass'] };
}

// ---- tracker -------------------------------------------------------------------------------------

interface Pending { file: SequenceFileDoc; fileId?: string; sequence: string; entryPoint: string | null; taskId?: string | null; req: EngineRequest & { t: 'start' } }

export function computeExecutionProgress(v: ExecutionView, expectedDurationMs?: number): ExecutionProgress {
  const runnable = v.steps.filter((s) => s.type !== 'End');
  const list = runnable.length ? runnable : v.steps;
  const totalSteps = list.length;
  const finishedClean = v.state === 'Completed' && (v.result === 'Passed' || v.result === 'Failed');
  const completedSteps = finishedClean
    ? totalSteps
    : list.filter((s) => s.status && s.status !== 'Running').length;
  const percent = finishedClean
    ? 100
    : totalSteps > 0
      ? Math.min(v.state === 'Completed' ? 100 : 99, Math.round((completedSteps / totalSteps) * 100))
      : 0;
  const cur = v.steps.find((r) => r.stepId === v.currentStepId);
  const elapsedMs = Math.max(0, (v.endedAt ?? Date.now()) - v.startedAt);
  let estimatedRemainingMs: number | undefined;
  if (v.state !== 'Completed') {
    if (expectedDurationMs && expectedDurationMs > 0) {
      estimatedRemainingMs = Math.max(0, Math.round(expectedDurationMs - elapsedMs));
    } else if (percent >= 10 && elapsedMs > 0) {
      estimatedRemainingMs = Math.max(0, Math.round((elapsedMs / percent) * (100 - percent)));
    }
  }
  return {
    completedSteps,
    totalSteps,
    percent,
    currentStepName: cur?.name ?? '',
    currentGroup: cur?.group ?? '',
    elapsedMs,
    estimatedRemainingMs,
  };
}

/** Builds ExecutionViews from engine events. One tracker per station; the API and the OIs both read it. */
export class ExecutionTracker {
  private views = new Map<string, ExecutionView>();
  private pending = new Map<string, Pending>();
  private pendingOrder: string[] = [];
  private starts = new Map<string, Pending>();
  private listeners = new Set<(v: ExecutionView, e: EngineEvent) => void>();
  private durationEstimator?: (file: string, entryPoint: string | null) => number | undefined;

  constructor(private simulated: () => boolean) {}

  setDurationEstimator(fn: (file: string, entryPoint: string | null) => number | undefined): void {
    this.durationEstimator = fn;
  }

  on(cb: (v: ExecutionView, e: EngineEvent) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }

  /** Call before sending a start request so its executionStarted can be matched. */
  expect(requestId: string, p: Pending): void { this.pending.set(requestId, p); this.pendingOrder.push(requestId); }

  startRequest(executionId: string): (EngineRequest & { t: 'start' }) | undefined { return this.starts.get(executionId)?.req; }

  list(): ExecutionView[] { return [...this.views.values()]; }
  get(id: string): ExecutionView | undefined { return this.views.get(id); }
  remove(id: string): boolean { this.starts.delete(id); return this.views.delete(id); }

  handle(e: EngineEvent): void {
    const id = 'executionId' in e ? e.executionId : undefined;
    if (e.t === 'executionStarted') {
      // Match by requestId; engines that do not echo it are matched in request order.
      const rid = e.requestId && this.pending.has(e.requestId) ? e.requestId : this.pendingOrder.find((r) => this.pending.has(r));
      const p = rid ? this.pending.get(rid) : undefined;
      if (rid) { this.pending.delete(rid); this.pendingOrder = this.pendingOrder.filter((r) => r !== rid); }
      if (p) this.starts.set(e.executionId, p);
      const seq = p?.file.sequences.find((s) => s.name === p.sequence);
      const v: ExecutionView = {
        executionId: e.executionId, name: e.name, file: e.file, fileId: p?.fileId, sequence: p?.sequence ?? e.name,
        entryPoint: p?.entryPoint ?? null, taskId: p?.taskId ?? null, state: 'Running', startedAt: Date.now(), steps: seq ? stepRows(seq) : [],
        errors: [], uuts: [], simulated: this.simulated(), interactive: !!e.interactive, socket: e.socket,
      };
      v.progress = computeExecutionProgress(v, this.durationEstimator?.(v.file, v.entryPoint));
      this.views.set(e.executionId, v);
      return this.emit(v, e);
    }
    if (!id) return;
    const v = this.views.get(id);
    if (!v) return;
    switch (e.t) {
      case 'stepStarted': {
        v.currentStepId = e.stepId;
        const row = v.steps.find((r) => r.stepId === e.stepId);
        if (row) row.status = 'Running';
        break;
      }
      case 'stepFinished': {
        const row = v.steps.find((r) => r.stepId === e.result.stepId);
        if (row) row.status = e.result.status;
        if (e.result.simulated) v.simulated = true;
        // A step error the engine handled without a run-time error prompt still belongs in View Error(s).
        if (e.result.error && !v.errors.some((x) => x.stepId === e.result.stepId && x.code === e.result.error!.code)) {
          v.errors.push({ code: e.result.error.code, msg: e.result.error.msg, stepId: e.result.stepId, location: `${e.result.sequencePath.join(' > ') || v.sequence} > ${e.result.stepName}` });
        }
        break;
      }
      case 'paused': v.state = 'Paused'; v.currentStepId = e.stepId || v.currentStepId; break;
      case 'resumed': v.state = 'Running'; break;
      case 'runtimeError': {
        const row = v.steps.find((r) => r.stepId === e.stepId);
        v.errors.push({ code: e.code, msg: e.msg, stepId: e.stepId, dialogId: e.dialogId, location: `${v.sequence} > ${row?.name ?? e.stepId}` });
        v.waiting = { kind: 'runtimeError', dialogId: e.dialogId, payload: { code: e.code, msg: e.msg, stepId: e.stepId } };
        break;
      }
      case 'dialog': {
        if (e.kind === 'uutInfo') {
          // A new UUT: the step list starts fresh for it.
          for (const r of v.steps) r.status = undefined;
          v.currentStepId = undefined;
        }
        if (e.kind === 'uutInfo' || e.kind === 'messagePopup' || e.kind === 'input') v.waiting = { kind: e.kind, dialogId: e.dialogId, payload: e.payload };
        break;
      }
      case 'uutStarted': v.serialNumber = e.serialNumber; break;
      case 'uutDone': v.uuts.push(e.uut); v.serialNumber = e.uut.serialNumber || v.serialNumber; break;
      case 'executionFinished':
        v.state = 'Completed'; v.result = e.status; v.results = e.results; v.endedAt = Date.now(); v.waiting = undefined; v.currentStepId = undefined;
        break;
      default: return;
    }
    v.progress = computeExecutionProgress(v, this.durationEstimator?.(v.file, v.entryPoint));
    this.emit(v, e);
  }

  /** The OI answered a prompt: clear it now so the UI does not show it twice. */
  answered(dialogId: string): { view: ExecutionView; kind: NonNullable<ExecutionView['waiting']>['kind'] } | undefined {
    for (const v of this.views.values()) {
      if (v.waiting?.dialogId === dialogId) { const kind = v.waiting.kind; v.waiting = undefined; return { view: v, kind }; }
    }
    return undefined;
  }

  private emit(v: ExecutionView, e: EngineEvent): void { for (const cb of this.listeners) cb(structuredClone(v), e); }
}

// ---- simulated engine ----------------------------------------------------------------------------

type Ctl = { paused: boolean; stepOnce: boolean; terminate: boolean; abort: boolean; wake?: () => void };

/**
 * Runs a file's steps without code modules: actions finish Done, test steps Passed, unless the serial number
 * contains FAIL (test steps in Main fail) or ERROR (the first Main test raises a run-time error). It exists
 * so operator interfaces, the API and their tests work before the engine host lands, and as a demo mode.
 */
export class SimulatedEngine implements EngineBinding {
  readonly name = 'Simulated engine';
  readonly simulated = true;
  private listeners = new Set<(e: EngineEvent) => void>();
  private ctl = new Map<string, Ctl>();
  private waiters = new Map<string, (v: unknown) => void>();
  private n = 0;
  private d = 0;

  constructor(public stepDelayMs = 120) {}

  onEvent(cb: (e: EngineEvent) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(e: EngineEvent): void { for (const cb of this.listeners) cb(e); }

  send(req: EngineRequest): void {
    switch (req.t) {
      case 'start': void this.run(req); return;
      case 'uutInfo': this.waiters.get(req.requestId)?.(req.serialNumber); return;
      case 'dialogReply': this.waiters.get(req.dialogId)?.(req.value); return;
      case 'pause': return this.set(req.executionId, (c) => { c.paused = true; });
      case 'resume': return this.set(req.executionId, (c) => { c.paused = false; c.stepOnce = false; });
      case 'stepOver': case 'stepInto': case 'stepOut': return this.set(req.executionId, (c) => { c.paused = false; c.stepOnce = true; });
      case 'terminate': return this.set(req.executionId, (c) => { c.terminate = true; c.paused = false; });
      case 'abort': return this.set(req.executionId, (c) => { c.abort = true; c.paused = false; });
      case 'breakAll': for (const id of this.ctl.keys()) this.set(id, (c) => { c.paused = true; }); return;
      case 'resumeAll': for (const id of this.ctl.keys()) this.set(id, (c) => { c.paused = false; c.stepOnce = false; }); return;
      case 'terminateAll': for (const id of this.ctl.keys()) this.set(id, (c) => { c.terminate = true; c.paused = false; }); return;
      case 'abortAll': for (const id of this.ctl.keys()) this.set(id, (c) => { c.abort = true; c.paused = false; }); return;
      default: return;
    }
  }

  private set(id: string, f: (c: Ctl) => void): void {
    const c = this.ctl.get(id);
    if (!c) return;
    const wasPaused = c.paused;
    f(c);
    if (wasPaused && !c.paused) this.emit({ t: 'resumed', executionId: id });
    c.wake?.();
  }

  private wait(dialogId: string, c: Ctl): Promise<unknown> {
    return new Promise((res) => {
      this.waiters.set(dialogId, (v) => { this.waiters.delete(dialogId); res(v); });
      // Terminate and abort release a pending prompt as "stop".
      c.wake = () => { if (c.terminate || c.abort) { this.waiters.delete(dialogId); res(null); } };
    });
  }

  private async gate(id: string, c: Ctl, stepId: string): Promise<void> {
    if (c.stepOnce) { c.stepOnce = false; c.paused = true; }
    if (!c.paused) return;
    this.emit({ t: 'paused', executionId: id, threadId: 0, stepId, reason: 'break' });
    while (c.paused && !c.terminate && !c.abort) await new Promise<void>((r) => { c.wake = r; });
  }

  private async run(req: EngineRequest & { t: 'start' }): Promise<void> {
    const id = `sim${++this.n}`;
    const c: Ctl = { paused: !!req.breakOnFirstStep, stepOnce: false, terminate: false, abort: false };
    this.ctl.set(id, c);
    const seq = req.file.sequences.find((s) => s.name === req.sequence) ?? req.file.sequences[0];
    const file = req.file.path ?? 'Untitled.seq';
    const name = req.entryPoint ? `${req.entryPoint} - ${seq?.name ?? req.sequence}` : seq?.name ?? req.sequence;
    this.emit({ t: 'executionStarted', executionId: id, name, file, requestId: req.requestId });
    const all: ResultRecord[] = [];
    const uuts: UutResult[] = [];
    let error = false;
    const pass = async (serial: string): Promise<UutResult['status']> => {
      const startedAt = Date.now();
      const results = seq ? await this.runSeq(id, c, seq, file, serial) : [];
      all.push(...results);
      const status: UutResult['status'] = c.abort || c.terminate ? 'Terminated' : results.some((r) => r.status === 'Error') ? 'Error' : results.some((r) => r.status === 'Failed') ? 'Failed' : 'Passed';
      if (status === 'Error') error = true;
      if (req.entryPoint) {
        const uut: UutResult = { executionId: id, serialNumber: serial, status, startedAt, durationMs: Date.now() - startedAt, stationId: hostname(), loginName: req.user ?? '', sequenceFile: file, entryPoint: req.entryPoint, results };
        uuts.push(uut);
        this.emit({ t: 'uutDone', executionId: id, uut });
      }
      return status;
    };
    if (req.entryPoint && /test uuts/i.test(req.entryPoint)) {
      for (;;) {
        const dialogId = `${id}-uut${++this.d}`;
        this.emit({ t: 'dialog', executionId: id, dialogId, kind: 'uutInfo', payload: { socket: 0, message: 'Enter the UUT serial number' } });
        const serial = await this.wait(dialogId, c);
        if (serial === null || serial === undefined || c.terminate || c.abort) break;
        this.emit({ t: 'uutStarted', executionId: id, serialNumber: String(serial), startedAt: Date.now() });
        await pass(String(serial));
        if (c.terminate || c.abort) break;
      }
    } else {
      await pass('');
    }
    this.ctl.delete(id);
    const status = c.abort ? 'Aborted' : c.terminate ? 'Terminated' : error ? 'Error'
      : uuts.length ? (uuts[uuts.length - 1].status as 'Passed' | 'Failed') : all.some((r) => r.status === 'Failed') ? 'Failed' : 'Passed';
    this.emit({ t: 'executionFinished', executionId: id, status, results: all });
  }

  private async runSeq(id: string, c: Ctl, seq: SequenceDoc, file: string, serial: string): Promise<ResultRecord[]> {
    const out: ResultRecord[] = [];
    const fail = /fail/i.test(serial);
    let raise = /error/i.test(serial);
    for (const [group, steps] of [['Setup', seq.setup], ['Main', seq.main], ['Cleanup', seq.cleanup]] as [StepGroupName, StepDoc[]][]) {
      // Terminate still runs Cleanup; abort skips it (Terminating_and_Aborting_Executions.txt).
      if (c.abort || (c.terminate && group !== 'Cleanup')) continue;
      for (const s of steps) {
        if (c.abort || (c.terminate && group !== 'Cleanup')) break;
        await this.gate(id, c, s.id);
        if (c.abort || (c.terminate && group !== 'Cleanup')) break;
        this.emit({ t: 'stepStarted', executionId: id, threadId: 0, stepId: s.id, sequence: seq.name, file });
        const startedAt = Date.now();
        await new Promise((r) => setTimeout(r, this.stepDelayMs));
        const isTest = TEST_TYPES.test(s.type);
        let status: ResultRecord['status'] = s.settings.runMode === 'Skip' ? 'Skipped' : isTest ? (fail && group === 'Main' ? 'Failed' : 'Passed') : 'Done';
        let err: ResultRecord['error'];
        if (raise && isTest && group === 'Main') {
          raise = false;
          status = 'Error';
          err = { code: -17500, msg: 'Simulated run-time error (serial number contains ERROR).' };
          const dialogId = `${id}-err${++this.d}`;
          this.emit({ t: 'runtimeError', executionId: id, stepId: s.id, code: err.code, msg: err.msg, dialogId });
          await this.wait(dialogId, c);
        }
        const r: ResultRecord = { stepId: s.id, stepName: s.name, stepType: s.type, status, sequencePath: [seq.name], sequenceFile: file, group, startedAt, durationMs: Date.now() - startedAt, simulated: true, ...(err ? { error: err } : {}) };
        out.push(r);
        this.emit({ t: 'stepFinished', executionId: id, threadId: 0, result: r });
      }
    }
    return out;
  }
}
