// Sequence calls (Task 25, Sequence_Call_Module_Tab.txt): this file or another one, by literal or by
// expression; parameters by value or by reference with defaults; on this thread, a new thread, a new
// execution or a remote station; model callbacks resolve to the client's override; a recursion limit.
import { clone, field, parseLookup, resolve, type PropertyObject } from '../shared/model/property';
import type { ModuleCall, SequenceDoc, SequenceFileDoc, StepStatus } from '../shared/model/doc';
import type { ExprValue } from '../shared/expr/contracts';
import type { ResultRecord } from './contracts';
import { stationOpt, storeValue, type AsyncOutcome, type Frame } from './context';
import { RuntimeError, type StepRun } from './step-actions';
import { toStepStatus, type Thread } from './executor';
import { exprApi } from './expr/index';

export interface CallOutcome { status: StepStatus; results: ResultRecord[]; error?: { code: number; msg: string } }

interface Target { file: SequenceFileDoc; seq: SequenceDoc; isProcessModel: boolean }

function evalString(thread: Thread, frame: Frame, src: string): string {
  const v = exprApi().evaluate(src, frame.ctx, thread.env());
  return v === null || v === undefined ? '' : String(v);
}

/** Finds the file and sequence a call names, applying model callback overrides (client over model). */
export async function resolveTarget(thread: Thread, frame: Frame, call: ModuleCall): Promise<Target> {
  const sc = call.seqCall ?? {};
  let file: SequenceFileDoc = frame.file;
  if (sc.fileExpr?.trim()) {
    const p = evalString(thread, frame, sc.fileExpr);
    if (p) file = await thread.engine.loadFile(p, frame.file.path);
  } else if (!sc.useCurrentFile && call.path) {
    file = await thread.engine.loadFile(call.path, frame.file.path);
  }
  const name = sc.sequenceExpr?.trim() ? evalString(thread, frame, sc.sequenceExpr) : (call.entry ?? '');
  const model = thread.exec.model;
  let seq = file.sequences.find((s) => s.name === name);
  if (model && model.isModelFile(file)) {
    // Model callbacks: a client sequence with the same name overrides the model's (file over model).
    const isCallback = (seq?.kind === 'Callback') || call.extra?.['modelCallback'] === true;
    const override = isCallback ? model.client.sequences.find((s) => s.name === name) : undefined;
    if (override) return { file: model.client, seq: override, isProcessModel: false };
  }
  if (!seq) throw new RuntimeError(`Sequence "${name}" not found in ${file.path ?? 'the sequence file'}.`, -17100);
  return { file, seq, isProcessModel: !!model?.isModelFile(file) };
}

interface CopyBack { name: string; target: PropertyObject }

/** Builds the callee's Parameters: explicit args, then the call's parameter values, then the defaults. */
function buildParams(thread: Thread, frame: Frame, callee: SequenceDoc, call: ModuleCall, args: PropertyObject): { params: PropertyObject; copyBack: CopyBack[] } {
  const params = clone(callee.parameters);
  params.name = 'Parameters';
  const copyBack: CopyBack[] = [];
  const byRefDefault = call.seqCall?.passByReference !== false;
  params.fields = (params.fields ?? []).map((p) => {
    const explicit = field(args, p.name);
    if (explicit) { storeValue(p, explicit.kind === 'Container' || explicit.kind === 'Array' ? explicit : (explicit.value ?? null)); return p; }
    const mp = call.params.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (!mp || mp.useDefault || !mp.valueExpr.trim()) return p;
    const byRef = byRefDefault && mp.extra?.['byValue'] !== true && mp.extra?.['passByReference'] !== false;
    let target: PropertyObject | undefined;
    if (byRef) { try { target = resolve(frame.ctx, parseLookup(mp.valueExpr)); } catch { target = undefined; } }
    const v: ExprValue = target ?? exprApi().evaluate(mp.valueExpr, frame.ctx, thread.env());
    try { storeValue(p, v as ExprValue); } catch (e) { throw new RuntimeError(`Parameter "${p.name}": ${(e as Error).message}`); }
    if (target) copyBack.push({ name: p.name, target });
    return p;
  });
  return { params, copyBack };
}

function applyCopyBack(params: PropertyObject, copyBack: CopyBack[]): void {
  for (const c of copyBack) {
    const p = field(params, c.name);
    if (p) storeValue(c.target, p.kind === 'Container' || p.kind === 'Array' ? p : (p.value ?? null));
  }
}

const asyncKey = (name: string) => `step:${name.toLowerCase()}`;

/** StepServices.callSequence for a step: runs the call and records children on the calling step. */
export async function callSequenceFromStep(thread: Thread, sr: StepRun, call: ModuleCall, args: PropertyObject): Promise<CallOutcome> {
  const frame = sr.frame;
  const target = await resolveTarget(thread, frame, call);
  const maxDepth = stationOpt(thread.engine.station, 'MaxCallStackDepth', 256);
  if (thread.frames.length >= maxDepth) {
    throw new RuntimeError(`The call stack is deeper than ${maxDepth} sequences (recursion limit).`, -17101);
  }
  const { params, copyBack } = buildParams(thread, frame, target.seq, call, args);
  const mode = call.seqCall?.executionMode ?? 'sameThread';
  const wait = call.extra?.['waitForCompletion'] === true;
  sr.childSequence = target.seq.name;

  if (mode === 'newThread') {
    const t = thread.exec.newThread();
    const p = t.runRoot({ file: target.file, seq: target.seq, params, isProcessModel: target.isProcessModel });
    frame.asyncCalls.set(asyncKey(sr.step.name), p);
    const refLookup = call.extra?.['threadRefLookup'];
    if (typeof refLookup === 'string' && refLookup) trySet(frame, refLookup, `thread:${t.id}`);
    if (!wait) return { status: 'Done', results: [] };
    const r = await p;
    applyCopyBack(params, copyBack);
    sr.children = r.results;
    return { status: r.status, results: r.results, ...(r.error ? { error: r.error } : {}) };
  }

  if (mode === 'newExecution') {
    const ex = thread.engine.startExecution({ file: target.file, sequence: target.seq.name, params, parent: thread.exec, name: target.seq.name });
    const p: Promise<AsyncOutcome> = ex.done.then((r) => ({ status: toStepStatus(r.status), results: r.results, ...(r.error ? { error: r.error } : {}) }));
    frame.asyncCalls.set(asyncKey(sr.step.name), p);
    const refLookup = call.extra?.['executionRefLookup'];
    if (typeof refLookup === 'string' && refLookup) trySet(frame, refLookup, ex.id);
    if (!wait) return { status: 'Done', results: [] };
    const r = await p;
    applyCopyBack(params, copyBack);
    // The new execution keeps its own result list; the calling step records only its status.
    return { status: r.status === 'Error' ? 'Error' : r.status, results: [], ...(r.error ? { error: r.error } : {}) };
  }

  if (mode === 'remote') {
    const runner = thread.engine.opts.remote;
    if (!runner) throw new RuntimeError('Remote execution is not configured on this station.', -17102);
    const hostExpr = call.seqCall?.remoteHost ?? '';
    let host = hostExpr;
    try { const v = exprApi().evaluate(hostExpr, frame.ctx, thread.env()); if (typeof v === 'string' && v) host = v; } catch { /* a literal host name */ }
    const res = await runner.call({ host, file: target.file, filePath: target.file.path ?? undefined, sequence: target.seq.name, parameters: params }, sr.controller.signal);
    if (res.parameters) {
      for (const c of copyBack) {
        const p = field(res.parameters, c.name);
        if (p) storeValue(c.target, p.kind === 'Container' || p.kind === 'Array' ? p : (p.value ?? null));
      }
    }
    sr.children = res.results;
    sr.server = host;
    return { status: res.status as StepStatus, results: res.results, ...(res.error ? { error: res.error } : {}) };
  }

  const out = await thread.runSequence({
    file: target.file, seq: target.seq, params, caller: frame, callingStep: sr.props, isProcessModel: target.isProcessModel,
  });
  if (frame.isProcessModel && !target.isProcessModel && target.seq.name === 'PreUUT' && thread.exec.model) {
    const stepCount = target.seq.setup.length + target.seq.main.length + target.seq.cleanup.length;
    if (stepCount === 0) {
      const count = (thread.exec.model.emptyPreUutCalls.get(thread.exec.id) ?? 0) + 1;
      thread.exec.model.emptyPreUutCalls.set(thread.exec.id, count);
      if (count >= 2) {
        thread.engine.emit({
          t: 'output',
          executionId: thread.exec.id,
          message: 'Client PreUUT override has no steps; stopping UUT loop to prevent an infinite loop.',
          severity: 'warning',
        });
        const ct = field(params, 'ContinueTesting');
        if (ct) storeValue(ct, false);
        const callerArg = call.params.find((x) => x.name.toLowerCase() === 'continuetesting')?.valueExpr
          ?? (field(args, 'ContinueTesting') ? undefined : 'Locals.ContinueTesting');
        if (callerArg) {
          try {
            const targetProp = resolve(frame.ctx, parseLookup(callerArg));
            if (targetProp) storeValue(targetProp, false);
          } catch { /* ignore */ }
        }
        const argField = field(args, 'ContinueTesting');
        if (argField) storeValue(argField, false);
      }
    }
  }
  applyCopyBack(params, copyBack);
  sr.children = out.records;
  sr.childResultList = out.frame.resultList;
  thread.exec.model?.noteCall(thread.exec, frame, target.seq.name, out, sr.startedAt);
  // A run-time error the subsequence already reported is not reported again (RunState.ErrorReported).
  if (out.error && out.frame.rsBool('ErrorReported')) frame.setRS('ErrorReported', true);
  return { status: toStepStatus(out.status), results: out.records, ...(out.error ? { error: out.error } : {}) };
}

function trySet(frame: Frame, lookup: string, v: string): void {
  try { const p = resolve(frame.ctx, parseLookup(lookup)); if (p) storeValue(p, v); } catch { /* optional */ }
}

/** StepServices.waitFor: waits for a new thread or execution a Sequence Call step of this sequence started. */
export async function waitForAsync(
  thread: Thread, frame: Frame,
  target: { kind: 'thread' | 'execution'; ref?: unknown; seqCallStep?: { name: string; group: 'Setup' | 'Main' | 'Cleanup' } },
  signal: AbortSignal, timeoutMs?: number,
): Promise<AsyncOutcome> {
  let p: Promise<AsyncOutcome> | undefined;
  if (target.seqCallStep) p = frame.asyncCalls.get(asyncKey(target.seqCallStep.name));
  if (!p && typeof target.ref === 'string') {
    const ref = target.ref;
    if (ref.startsWith('thread:')) {
      const t = thread.exec.threadById(Number(ref.slice(7)));
      if (t) p = t.finished.then(() => ({ status: 'Done' as StepStatus, results: [] }));
    } else {
      const ex = thread.engine.executions.get(ref);
      if (ex) p = ex.done.then((r) => ({ status: toStepStatus(r.status), results: r.results, ...(r.error ? { error: r.error } : {}) }));
    }
  }
  if (!p) return { status: 'Done', results: [] };
  return new Promise<AsyncOutcome>((res, rej) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => { if (timer) clearTimeout(timer); const e = new Error('The wait was stopped.'); e.name = 'AbortError'; rej(e); };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== undefined && timeoutMs >= 0) timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); rej(new RuntimeError('Timed out waiting for the thread or execution.')); }, timeoutMs);
    p!.then((v) => { if (timer) clearTimeout(timer); signal.removeEventListener('abort', onAbort); res(v); }, rej);
  });
}

