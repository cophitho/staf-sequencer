// The 37 step actions in NI's documented order (Step_Execution.txt), one function per action, and the
// driver that walks them with the documented jumps:
//   3 Skip -> 34;  4 precondition False -> 29 then 33;  6 Force Pass/Fail -> 30;  10 loop False -> 27;
//   26 -> 10;  run-time errors: before the module -> 28; in the module -> 18 (Post-Step substeps), then
//   19 when they clear it, 23 when the step ignores run-time errors, else 28; after the module -> 21 when
//   not yet called, then 28. A run-time error inside a loop iteration also populates it (23).
// Actions a step does not use (no batch section, no lock, no loop) are skipped and not traced.
import { assign, clone, container, field, num, resolve, str, type PropertyObject } from '../shared/model/property';
import type { ModuleCall, PostAction, StepDoc, StepGroupName, StepStatus } from '../shared/model/doc';
import { ExprError, type ExprValue } from '../shared/expr/contracts';
import { AdapterError, type Measurement, type ResultRecord, type StepBehavior, type StepExec } from './contracts';
import type { BlockInfo } from './flow-blocks';
import type { Frame } from './context';
import { storeValue, stationOpt } from './context';
import { fillEntry, statusOf, toRecord } from './results';
import type { Thread } from './executor';
import { exprApi } from './expr/index';
import { runStepSwitching } from './steps/switching';

export class RuntimeError extends Error {
  constructor(message: string, public code = -17000) { super(message); }
}
/** Thrown to unwind every frame when an execution is aborted. */
export class AbortExecution extends Error {
  constructor() { super('Execution aborted.'); }
}

/** Run-time state of one step group pass (flow control). */
export interface GroupRun {
  steps: StepDoc[];
  blocks: BlockInfo;
  state: Map<number, unknown>;
  reentry: Set<number>;
}

export interface StepRun {
  thread: Thread;
  frame: Frame;
  step: StepDoc;
  index: number;
  group: StepGroupName;
  steps: StepDoc[];
  blocks: BlockInfo;
  gr: GroupRun;
  props: PropertyObject;
  result: PropertyObject;
  entry?: PropertyObject;
  record: boolean;
  startedAt: number;
  engineStart: number;
  t0: number;
  moduleTimeMs: number;
  measurements: Measurement[];
  simulated: boolean;
  additional: { name: string; value: unknown }[];
  error?: { code: number; msg: string };
  moduleError: boolean;
  postStepCalled: boolean;
  queue: number[];
  looping: boolean;
  inIteration: boolean;
  loop: { numIter: number; numPassed: number; numFailed: number; endingIndex: number; records: ResultRecord[];
    iterEntry?: PropertyObject; iterStartedAt: number; iterT0: number; iterMeasurementsFrom: number };
  lockRelease?: () => void;
  /** Disconnects the step's routes at action 28 (step lifetime or Connect and Disconnect). */
  switchDone?: () => Promise<void>;
  batchExit?: () => void;
  batchSkip: boolean;
  /** Next step index chosen by flow control, a Goto post action or the debugger. */
  jump?: number;
  children?: ResultRecord[];
  childResultList?: PropertyObject;
  childSequence?: string;
  server?: string;
  causedSeqFail: boolean;
  interactiveExeNum?: number;
  evalPreconditions: boolean;
  controller: AbortController;
  sx?: StepExec;
  afterUnload?: number;
  trace: number[];
  terminated: boolean;
  /** Set when a run-time error must propagate to the sequence after the step (not ignored, not cleared). */
  propagate?: { code: number; msg: string };
}

// ---- helpers ------------------------------------------------------------------------------------

const ENGINE_T0 = performance.now();

export function getStatus(sr: StepRun): StepStatus | '' {
  return statusOf(sr);
}
export function setStatus(sr: StepRun, s: StepStatus | ''): void {
  let p = field(sr.result, 'Status');
  if (!p) { p = str('Status'); sr.result.fields!.push(p); }
  p.value = s;
}
function errorProp(sr: StepRun): PropertyObject {
  let e = field(sr.result, 'Error');
  if (!e) {
    e = container('Error', [{ name: 'Occurred', kind: 'Boolean', value: false, flags: 0 }, num('Code', 0, 'Int64'), str('Msg')], 'Error');
    sr.result.fields!.push(e);
  }
  return e;
}
function setError(sr: StepRun, code: number, msg: string): void {
  const e = errorProp(sr);
  assign(field(e, 'Occurred')!, true);
  assign(field(e, 'Code')!, code);
  assign(field(e, 'Msg')!, msg);
  sr.error = { code, msg };
  setStatus(sr, 'Error');
}
export function errorOccurred(sr: StepRun): boolean {
  return Boolean(field(errorProp(sr), 'Occurred')?.value);
}
function evalStr(sr: StepRun, src: string): ExprValue {
  return exprApi().evaluate(src, sr.frame.ctx, sr.thread.env());
}
function evalBool(sr: StepRun, src: string): boolean {
  return exprApi().evaluateBool(src, sr.frame.ctx, sr.thread.env());
}
function runModeOf(sr: StepRun) {
  return sr.step.settings.runMode ?? 'Normal';
}
function lockName(sr: StepRun): string | undefined {
  const l = sr.step.settings.lock;
  if (!l || l.lockType === 'none') return undefined;
  if (l.lockType === 'step') return `step:${sr.frame.file.path ?? ''}:${sr.step.id}`;
  try {
    const v = evalStr(sr, l.name);
    return typeof v === 'string' && v ? v : l.name;
  } catch { return l.name; }
}
function batchKind(sr: StepRun) {
  const b = sr.step.settings.batchSync;
  return b && b !== 'none' && sr.thread.exec.batch() ? b : undefined;
}
function moduleOf(sr: StepRun): ModuleCall | undefined {
  return sr.step.module;
}
function adapterIdOf(sr: StepRun): string {
  return sr.step.module?.adapter ?? sr.step.adapter ?? 'None';
}

/** Whether an action applies to this step at all (conditional actions are skipped, not traced). */
function applies(sr: StepRun, n: number): boolean {
  switch (n) {
    case 2: case 34: return !!batchKind(sr) && (n === 2 || !!sr.batchExit);
    case 5: return !!lockName(sr);
    case 33: return !!sr.lockRelease;
    case 9: case 10: case 11: case 23: case 24: case 25: case 26: case 27: return sr.looping;
    case 22: return sr.looping && getStatus(sr) === 'Failed';
    case 31: return getStatus(sr) === 'Failed';
    default: return true;
  }
}

// ---- the 37 actions ---------------------------------------------------------------------------

/** 1. Allocate step result: append a container to Locals.ResultList before the step runs. */
function a1_allocateResult(sr: StepRun) {
  if (!sr.record) return;
  sr.entry = container('[0]');
  sr.frame.appendResult(sr.entry);
}

/** 2. Enter batch synchronization section. */
async function a2_enterBatchSection(sr: StepRun) {
  const kind = batchKind(sr)!;
  const b = sr.thread.exec.batch()!;
  const r = await sr.thread.sync.batch(b.name, b.size).enterSection(kind, sr.thread.exec.socket ?? 0, sr.controller.signal);
  sr.batchExit = r.exit;
  sr.batchSkip = !r.run;
}

/** 3. Check run mode for Skip (one-thread-only batch sections skip the other sockets too). */
function a3_checkSkip(sr: StepRun): number | void {
  if (runModeOf(sr) === 'Skip' || sr.batchSkip) {
    setStatus(sr, 'Skipped');
    return 34;
  }
}

/** 4. Evaluate precondition. False: unload (29), then release the lock (33). */
function a4_precondition(sr: StepRun): number | void {
  const pre = sr.step.settings.precondition ?? '';
  if (!sr.evalPreconditions || !pre.trim()) return;
  if (!evalBool(sr, pre)) {
    setStatus(sr, 'Skipped');
    sr.afterUnload = 33;
    return 29;
  }
}

/** 5. Acquire step lock. */
async function a5_acquireLock(sr: StepRun) {
  sr.lockRelease = await sr.thread.sync.lock(lockName(sr)!, sr.controller.signal);
}

/** 6. Check run mode for Force Pass or Force Fail. */
function a6_forcePassFail(sr: StepRun): number | void {
  const m = runModeOf(sr);
  if (m === 'ForcePass' || m === 'ForceFail') {
    setStatus(sr, m === 'ForcePass' ? 'Passed' : 'Failed');
    return 30;
  }
}

/** 7. Load module if not already loaded (and refuse modules this platform cannot run, plan A4). */
function a7_loadModule(sr: StepRun) {
  if (!sr.thread.engine.usesModule(sr.step)) return;
  const id = adapterIdOf(sr);
  if (id === 'None' || id === 'Sequence') return;
  sr.thread.engine.adapterFor(id);
}

/** 8. Execute step switching (connect routes). */
async function a8_switching(sr: StepRun) {
  const sw = sr.step.settings.switching;
  if (!sw || !sw.routes.length) return;
  // The station's switching provider (SwitchRoutes, InstrumentSessions) connects and settles the routes;
  // sequence and execution lifetimes register their disconnect with services.onExit.
  sr.switchDone = await runStepSwitching(sr.thread.stepExec(sr));
}

/** 9. Evaluate Loop Initialization expression. */
function a9_loopInit(sr: StepRun) {
  const l = sr.step.settings.looping;
  for (const n of ['LoopIndex', 'LoopNumPassed', 'LoopNumFailed', 'LoopNumIterations']) sr.frame.setRS(n, 0);
  if (l.type === 'Custom' && l.initExpr?.trim()) evalStr(sr, l.initExpr);
}

/** 10. Evaluate Loop While expression; False skips to 27. */
function a10_loopWhile(sr: StepRun): number | void {
  const l = sr.step.settings.looping;
  const lp = sr.loop;
  let go: boolean;
  if (l.type === 'FixedIterations') go = sr.frame.rsNum('LoopIndex') < (l.iterations ?? 1);
  else if (l.type === 'PassFailCount') {
    const max = l.iterations ?? Number.POSITIVE_INFINITY;
    if (lp.numIter >= max) go = false;
    else if (l.stopOn === 'fail') go = lp.numFailed < (l.failCount ?? 1);
    else go = lp.numPassed < (l.passCount ?? 1);
  } else go = l.whileExpr?.trim() ? evalBool(sr, l.whileExpr) : false;
  if (!go) { sr.inIteration = false; return 27; }
  sr.inIteration = true;
}

/** 11. Allocate loop iteration result; each iteration starts with a fresh status and error. */
function a11_allocIterationResult(sr: StepRun) {
  setStatus(sr, '');
  const e = errorProp(sr);
  assign(field(e, 'Occurred')!, false); assign(field(e, 'Code')!, 0); assign(field(e, 'Msg')!, '');
  sr.error = undefined;
  sr.loop.iterStartedAt = Date.now();
  sr.loop.iterT0 = performance.now();
  sr.loop.iterMeasurementsFrom = sr.measurements.length;
  sr.loop.iterEntry = undefined;
  if (sr.record && sr.step.settings.looping.recordIterationResults) {
    sr.loop.iterEntry = container('[0]');
    sr.frame.appendResult(sr.loop.iterEntry);
  }
}

/** 12. Call Pre-Step engine callbacks. */
async function a12_preStepCallbacks(sr: StepRun) {
  await sr.thread.engineCallbacks('PreStep', sr.frame, sr);
}

/** 13. Evaluate Pre-Expression. */
function a13_preExpression(sr: StepRun) {
  const e = sr.step.settings.preExpression;
  if (e?.trim()) evalStr(sr, e);
}

/** 14. Call Pre-Step substeps for the step type. */
async function a14_preSubsteps(sr: StepRun) {
  await sr.thread.runSubsteps(sr, 'PreStep');
}

/** 15. Process additional results for input parameters (parameters marked Log). */
function a15_additionalIn(sr: StepRun) {
  for (const p of moduleOf(sr)?.params ?? []) {
    if (!p.extra?.log || (p.direction !== 'in' && p.direction !== 'inout') || p.useDefault) continue;
    try { sr.additional.push({ name: p.direction === 'inout' ? `${p.name} [In]` : p.name, value: plain(evalStr(sr, p.valueExpr)) }); } catch { /* logged below as missing */ }
  }
}

/** 16. Call module: the step type's behaviour (default: call the code module, then Done). */
async function a16_callModule(sr: StepRun) {
  const t0 = performance.now();
  const beh: StepBehavior | undefined = sr.thread.engine.behaviorFor(sr.step.type);
  const sx = sr.thread.stepExec(sr);
  try {
    if (beh?.loop) {
      // Block steps that loop (steps lane): begin here; the matching End calls next/end.
      const ok = await beh.loop.begin(sx);
      if (!ok) sr.jump = (sr.blocks.endOf[sr.index] >= 0 ? sr.blocks.endOf[sr.index] : sr.steps.length - 1) + 1;
      else sr.gr.state.set(sr.index, { loopBehavior: beh, sx });
    } else if (beh) await beh.run(sx);
    else if (sr.thread.engine.usesModule(sr.step)) await sx.callModule();
    if (!getStatus(sr) && !errorOccurred(sr)) setStatus(sr, 'Done');
  } finally {
    sr.thread.profileSample('module', `${sr.step.name}`, t0, performance.now());
  }
}

/** 17. Process additional results for output parameters. */
function a17_additionalOut(sr: StepRun) {
  for (const p of moduleOf(sr)?.params ?? []) {
    if (!p.extra?.log || p.direction === 'in') continue;
    try { sr.additional.push({ name: p.direction === 'inout' ? `${p.name} [Out]` : p.name, value: plain(evalStr(sr, p.valueExpr)) }); } catch { /* not written */ }
  }
}

/**
 * 18. Call Post-Step substeps. They run even after a module error so they can handle it. Cleared error:
 * 19. Ignore run-time errors: 23. Otherwise the module error goes to 28.
 */
async function a18_postSubsteps(sr: StepRun): Promise<number | void> {
  await sr.thread.runSubsteps(sr, 'PostStep');
  if (!sr.moduleError) return;
  sr.moduleError = false;
  if (!errorOccurred(sr)) { sr.error = undefined; if (getStatus(sr) === 'Error') setStatus(sr, 'Done'); return 19; }
  if (sr.step.settings.ignoreRunTimeErrors) return sr.looping && sr.inIteration ? 23 : 28;
  sr.propagate = sr.error;
  if (sr.looping && sr.inIteration) { sr.queue.push(28); return 23; }
  return 28;
}

/** 19. Evaluate Post-Expression (the Statement step's expression lives here). */
function a19_postExpression(sr: StepRun) {
  const e = sr.step.settings.postExpression;
  if (e?.trim()) evalStr(sr, e);
}

/** 20. Evaluate Status expression. */
function a20_statusExpression(sr: StepRun) {
  const e = sr.step.settings.statusExpression;
  if (e?.trim()) {
    const v = evalStr(sr, e);
    setStatus(sr, String(v) as StepStatus);
  }
  if (!getStatus(sr)) setStatus(sr, 'Done');
}

/** 21. Call Post-Step engine callbacks. */
async function a21_postStepCallbacks(sr: StepRun) {
  sr.postStepCalled = true;
  await sr.thread.engineCallbacks('PostStep', sr.frame, sr);
}

/** 22. Call Post-Step Failure engine callback (a loop iteration failed). */
async function a22_iterationFailure(sr: StepRun) {
  await sr.thread.engineCallbacks('PostStepFailure', sr.frame, sr);
}

/** 23. Populate loop iteration result. */
function a23_populateIteration(sr: StepRun) {
  const lp = sr.loop;
  const s = getStatus(sr) || 'Done';
  if (!getStatus(sr)) setStatus(sr, 'Done');
  lp.numIter++;
  if (s === 'Passed' || s === 'Done') lp.numPassed++;
  if (s === 'Failed') lp.numFailed++;
  sr.frame.setRS('LoopNumIterations', lp.numIter);
  sr.frame.setRS('LoopNumPassed', lp.numPassed);
  sr.frame.setRS('LoopNumFailed', lp.numFailed);
  const loopIndex = sr.frame.rsNum('LoopIndex');
  lp.endingIndex = loopIndex;
  if (lp.iterEntry) fillEntry(lp.iterEntry, sr, { iteration: true, loopIndex });
  if (sr.step.settings.looping.recordIterationResults) {
    const rec = toRecord(sr, { loopIndex, startedAt: lp.iterStartedAt, t0: lp.iterT0 });
    const ms = sr.measurements.slice(lp.iterMeasurementsFrom);
    if (ms.length) rec.measurements = ms; else delete rec.measurements;
    lp.records.push(rec);
  }
}

/** 24. Call Post-ResultList Entry engine callback for the iteration. */
async function a24_iterationPostResultListEntry(sr: StepRun) {
  if (sr.loop.iterEntry) await sr.thread.engineCallbacks('PostResultListEntry', sr.frame, sr, sr.loop.iterEntry);
}

/** 25. Call Post-Results engine callback for the iteration. */
async function a25_iterationPostResults(sr: StepRun) {
  if (sr.loop.iterEntry) await sr.thread.postResults(sr, sr.loop.records[sr.loop.records.length - 1]);
}

/** 26. Evaluate Loop Increment expression, back to 10. */
function a26_loopIncrement(sr: StepRun): number {
  const l = sr.step.settings.looping;
  if (l.type === 'Custom') { if (l.incrementExpr?.trim()) evalStr(sr, l.incrementExpr); }
  else sr.frame.setRS('LoopIndex', sr.frame.rsNum('LoopIndex') + 1);
  return 10;
}

/** 27. Evaluate Loop Status expression (default: Failed when any iteration failed). */
function a27_loopStatus(sr: StepRun) {
  const l = sr.step.settings.looping;
  const lp = sr.loop;
  sr.inIteration = false;
  if (sr.propagate) return;
  if (l.type === 'Custom' && l.statusExpr?.trim()) { setStatus(sr, String(evalStr(sr, l.statusExpr)) as StepStatus); return; }
  if (l.type === 'PassFailCount') {
    if (l.stopOn === 'fail') setStatus(sr, lp.numFailed >= (l.failCount ?? 1) ? 'Failed' : 'Passed');
    else setStatus(sr, lp.numPassed >= (l.passCount ?? 1) ? 'Passed' : 'Failed');
    return;
  }
  if (getStatus(sr) === 'Error' && errorOccurred(sr)) return;
  if (lp.numFailed > 0) setStatus(sr, 'Failed');
  else if (lp.numIter === 0) setStatus(sr, 'Done');
  else if (lp.records.some((r) => r.status === 'Passed') || getStatus(sr) === 'Passed') setStatus(sr, 'Passed');
  else setStatus(sr, getStatus(sr) || 'Done');
}

/** 28. Disconnect switching routes with step lifetime. */
async function a28_disconnectRoutes(sr: StepRun) {
  const done = sr.switchDone;
  sr.switchDone = undefined;
  if (done) await done();
}

/** 29. Unload module when required. */
async function a29_unloadModule(sr: StepRun): Promise<number | void> {
  const m = moduleOf(sr);
  if (m && (m.unloadOption === 'afterStep' || (m.unloadOption === 'onError' && errorOccurred(sr)))) {
    const id = adapterIdOf(sr);
    const ad = sr.thread.engine.findAdapter(id);
    await ad?.unload?.(sr.thread.exec.id);
  }
  if (sr.afterUnload !== undefined) { const n = sr.afterUnload; sr.afterUnload = undefined; return n; }
}

/** 30. Update sequence failed state. */
function a30_updateSequenceFailed(sr: StepRun) {
  if (getStatus(sr) !== 'Failed' || !sr.step.settings.stepFailureCausesSequenceFailure) return;
  if (sr.interactiveExeNum !== undefined && !sr.thread.exec.interactivePropagates) return;
  if (!sr.frame.failed) {
    sr.causedSeqFail = true;
    sr.frame.failed = true;
    sr.frame.setRS('SequenceFailed', true);
    if (stationOpt(sr.thread.engine.station, 'GotoCleanupOnSequenceFailure', false)) sr.frame.setRS('GotoCleanup', true);
  }
}

/** 31. Call Post-Step Failure engine callback (the step failed). */
async function a31_postStepFailure(sr: StepRun) {
  await sr.thread.engineCallbacks('PostStepFailure', sr.frame, sr);
}

/** 32. Execute post action (On Pass / On Fail; nothing after a run-time error). */
async function a32_postAction(sr: StepRun) {
  const s = getStatus(sr);
  if (s === 'Error' || s === 'Terminated' || s === 'Skipped') return;
  let pa: PostAction = s === 'Failed' ? sr.step.settings.onFail : sr.step.settings.onPass;
  while (pa.kind === 'customCondition') pa = evalBool(sr, pa.condition) ? pa.onTrue : pa.onFalse;
  switch (pa.kind) {
    case 'next': return;
    case 'goto': {
      const i = sr.steps.findIndex((x) => x.id === pa.stepId);
      if (i < 0) throw new RuntimeError(`Post action target step is not in the ${sr.group} step group.`);
      sr.jump = i;
      return;
    }
    case 'terminate': sr.thread.exec.terminate(); return;
    case 'break': sr.thread.requestBreak(); return;
    case 'callback': await sr.thread.callNamedSequence(sr, pa.sequence); return;
  }
}

/** 33. Release step lock. */
function a33_releaseLock(sr: StepRun) {
  sr.lockRelease?.();
  sr.lockRelease = undefined;
}

/** 34. Exit batch synchronization section. */
function a34_exitBatchSection(sr: StepRun) {
  sr.batchExit?.();
  sr.batchExit = undefined;
}

/** 35. Populate step result (custom additional results too), and emit the ResultRecord. */
function a35_populateResult(sr: StepRun) {
  for (const ar of sr.step.settings.additionalResults ?? []) {
    try {
      if (ar.condition?.trim() && !evalBool(sr, ar.condition)) continue;
      sr.additional.push({ name: ar.name, value: plain(evalStr(sr, ar.valueExpr)) });
    } catch (e) {
      sr.additional.push({ name: ar.name, value: `Error: ${(e as Error).message}` });
    }
  }
  if (sr.entry) fillEntry(sr.entry, sr);
  sr.thread.finishRecord(sr, toRecord(sr));
}

/** 36. Call Post-ResultList Entry engine callback. */
async function a36_postResultListEntry(sr: StepRun) {
  if (sr.entry) await sr.thread.engineCallbacks('PostResultListEntry', sr.frame, sr, sr.entry);
}

/** 37. Call Post-Results engine callback (when the result threshold is reached). */
async function a37_postResults(sr: StepRun) {
  if (sr.record) await sr.thread.postResults(sr, sr.frame.records[sr.frame.records.length - 1]);
}

export const ACTIONS: Record<number, { name: string; run: (sr: StepRun) => unknown }> = {
  1: { name: 'Allocate step result', run: a1_allocateResult },
  2: { name: 'Enter batch synchronization section', run: a2_enterBatchSection },
  3: { name: 'Check run mode for Skip', run: a3_checkSkip },
  4: { name: 'Evaluate precondition', run: a4_precondition },
  5: { name: 'Acquire step lock', run: a5_acquireLock },
  6: { name: 'Check run mode for Force Pass or Force Fail', run: a6_forcePassFail },
  7: { name: 'Load module if not already loaded', run: a7_loadModule },
  8: { name: 'Execute step switching', run: a8_switching },
  9: { name: 'Evaluate Loop Initialization expression', run: a9_loopInit },
  10: { name: 'Evaluate Loop While expression', run: a10_loopWhile },
  11: { name: 'Allocate loop iteration result', run: a11_allocIterationResult },
  12: { name: 'Call Pre-Step Engine callbacks', run: a12_preStepCallbacks },
  13: { name: 'Evaluate Pre-Expression', run: a13_preExpression },
  14: { name: 'Call Pre-Step substeps for step type', run: a14_preSubsteps },
  15: { name: 'Process additional results for input parameters', run: a15_additionalIn },
  16: { name: 'Call module', run: a16_callModule },
  17: { name: 'Process additional results for output parameters', run: a17_additionalOut },
  18: { name: 'Call Post-Step substeps for step type', run: a18_postSubsteps },
  19: { name: 'Evaluate Post-Expression', run: a19_postExpression },
  20: { name: 'Evaluate Status expression', run: a20_statusExpression },
  21: { name: 'Call Post-Step Engine callbacks', run: a21_postStepCallbacks },
  22: { name: 'Call Post-Step Failure Engine callback', run: a22_iterationFailure },
  23: { name: 'Populate loop iteration result', run: a23_populateIteration },
  24: { name: 'Call Post-ResultList Entry Engine callback', run: a24_iterationPostResultListEntry },
  25: { name: 'Call Post-Results Engine callback', run: a25_iterationPostResults },
  26: { name: 'Evaluate Loop Increment expression', run: a26_loopIncrement },
  27: { name: 'Evaluate Loop Status expression', run: a27_loopStatus },
  28: { name: 'Disconnect switching routes with step lifetime', run: a28_disconnectRoutes },
  29: { name: 'Unload module when required', run: a29_unloadModule },
  30: { name: 'Update sequence failed state', run: a30_updateSequenceFailed },
  31: { name: 'Call Post-Step Failure Engine callback', run: a31_postStepFailure },
  32: { name: 'Execute post action', run: a32_postAction },
  33: { name: 'Release step lock', run: a33_releaseLock },
  34: { name: 'Exit batch synchronization section', run: a34_exitBatchSection },
  35: { name: 'Populate step result', run: a35_populateResult },
  36: { name: 'Call Post-ResultList Entry Engine callback', run: a36_postResultListEntry },
  37: { name: 'Call Post-Results Engine callback', run: a37_postResults },
};

function plain(v: ExprValue): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) return clone(v);
  return typeof v === 'bigint' ? Number(v) : v;
}

function errorCode(e: unknown): { code: number; msg: string } {
  if (e instanceof RuntimeError) return { code: e.code, msg: e.message };
  if (e instanceof AdapterError) return { code: e.code, msg: e.message };
  if (e instanceof ExprError) return { code: -17300, msg: e.message };
  return { code: -17000, msg: e instanceof Error ? e.message : String(e) };
}

/** Where to go after a run-time error that the Post-Step error callbacks did not clear. */
function afterError(sr: StepRun, n: number): number {
  const ignore = sr.step.settings.ignoreRunTimeErrors;
  if (!ignore) sr.propagate = sr.error;
  const iter = sr.looping && sr.inIteration;
  // A module error still runs the Post-Step substeps (18), which decide where to go.
  if (n === 16) { sr.moduleError = true; sr.propagate = undefined; return 18; }
  if (ignore && iter) return 23;
  if (n < 16) {
    if (iter) { sr.queue.push(28); return 23; }
    return 28;
  }
  if (n < 28) {
    const q: number[] = [];
    if (!sr.postStepCalled && n !== 21) q.push(21);
    if (iter && n !== 23) q.push(23);
    q.push(28);
    const first = q.shift()!;
    sr.queue.push(...q);
    return first;
  }
  return n + 1;
}

function isAbortLike(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e instanceof AbortExecution);
}

/**
 * Runs one step through the 37 actions. Returns when the step is done; the caller reads sr.jump,
 * sr.propagate and the status.
 */
export async function executeStep(sr: StepRun, trace?: (n: number, name: string) => void): Promise<void> {
  let n = 1;
  const exec = sr.thread.exec;
  try {
    while (n <= 37) {
      if (exec.aborted) throw new AbortExecution();
      if (!applies(sr, n)) { n++; continue; }
      sr.trace.push(n);
      trace?.(n, ACTIONS[n].name);
      let next: number | void;
      try {
        next = (await ACTIONS[n].run(sr)) as number | void;
      } catch (e) {
        if (exec.aborted) throw new AbortExecution();
        if (isAbortLike(e) || (sr.controller.signal.aborted && exec.terminating)) {
          // A Terminate stopped this step's code module or wait: Terminated, no run-time error.
          sr.terminated = true;
          setStatus(sr, 'Terminated');
          next = n < 28 ? 28 : n + 1;
        } else {
          const ec = errorCode(e);
          setError(sr, ec.code, ec.msg);
          await sr.thread.engineCallbacks('PostStepRuntimeError', sr.frame, sr).catch(() => undefined);
          if (!errorOccurred(sr)) {
            sr.error = undefined;
            next = n + 1;
          } else {
            next = afterError(sr, n);
          }
        }
      }
      // After a run-time error the remaining route (21, 23, 28) is queued.
      if (next === undefined && sr.queue.length) next = sr.queue.shift();
      n = next ?? n + 1;
    }
  } finally {
    // Never leave a lock or batch section held (Abort unwinds through here).
    sr.lockRelease?.();
    sr.batchExit?.();
  }
}
