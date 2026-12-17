// Debugging (Task 29): breakpoints with conditions and pass counts (Breakpoint_Settings_Dialog_Box.txt:
// skip n, break on n+1, repeat; the count moves only when the condition is True), Step Over / Into / Out,
// Set Next Step, break on first step, break on failure, a Break post action, watch expressions with
// break-when-changed and break conditions. Paused threads wait here between steps (RunState.Step does not
// exist while paused).
import type { StepDoc } from '../shared/model/doc';
import type { EngineEvent } from './contracts';
import type { Frame } from './context';
import { plainValue, stationOpt } from './context';
import type { Thread } from './executor';
import { getStatus, type StepRun } from './step-actions';
import { exprApi } from './expr/index';

type Reason = Extract<EngineEvent, { t: 'paused' }>['reason'];

export function pauseThread(thread: Thread, frame: Frame, stepId: string, reason: Reason): Promise<void> {
  const exec = thread.exec;
  thread.breakRequested = false;
  thread.pausedDepth = frame.depth;
  frame.setRS('StepIndex', -1);
  return new Promise<void>((resolve) => {
    thread.paused = { resolve };
    thread.engine.emit({
      t: 'callStack', executionId: exec.id, threadId: thread.id,
      frames: thread.frames.map((f) => ({ file: f.file.path ?? '', sequence: f.seq.name, stepId: f === frame ? stepId : '' })).reverse(),
    });
    thread.engine.emit({ t: 'paused', executionId: exec.id, threadId: thread.id, stepId, reason });
    // Terminate and Abort release a paused thread.
    if (exec.terminating || exec.aborted) thread.resume('run');
  });
}

function breakpointHit(thread: Thread, frame: Frame, step: StepDoc): boolean {
  const eng = thread.engine;
  if (!stationOpt(eng.station, 'BreakpointsEnabled', true)) return false;
  for (const bp of eng.breakpoints) {
    if (!bp.enabled || bp.stepId !== step.id) continue;
    if (bp.sequence && bp.sequence !== frame.seq.name) continue;
    if (bp.file && frame.file.path && bp.file !== frame.file.path) continue;
    if (bp.condition?.trim()) {
      let ok = false;
      try { ok = exprApi().evaluateBool(bp.condition, frame.ctx, thread.env()); } catch { ok = true; }
      if (!ok) continue;
    }
    const key = `${bp.file}|${bp.sequence}|${bp.stepId}`;
    const n = bp.passCount ?? 0;
    const seen = (eng.bpPasses.get(key) ?? 0) + 1;
    if (seen > n) { eng.bpPasses.set(key, 0); return true; }
    eng.bpPasses.set(key, seen);
  }
  return false;
}

/**
 * Called before each step. Returns a step index when the debugger moved the next step (Set Next Step);
 * the runner then continues from there without running this step.
 */
export async function beforeStep(thread: Thread, frame: Frame, step: StepDoc, idx: number, steps: StepDoc[]): Promise<number | undefined> {
  let reason: Reason | undefined;
  if (thread.firstStepPending) { thread.firstStepPending = false; reason = 'firstStep'; }
  else if (thread.breakRequested) reason = 'break';
  else if (thread.mode === 'stepInto') reason = 'step';
  else if (thread.mode === 'stepOver' && frame.depth <= thread.stepDepth) reason = 'step';
  else if (thread.mode === 'stepOut' && frame.depth < thread.stepDepth) reason = 'step';
  else if (thread.watchBreak) { thread.watchBreak = false; reason = 'watch'; }
  else if (breakpointHit(thread, frame, step)) reason = 'breakpoint';
  if (!reason) return undefined;
  thread.mode = 'run';
  await pauseThread(thread, frame, step.id, reason);
  frame.setRS('StepIndex', idx);
  if (thread.redirect) {
    const target = steps.findIndex((s) => s.id === thread.redirect);
    thread.redirect = undefined;
    if (target >= 0 && target !== idx) return target;
  }
  return undefined;
}

/** After each step: Break post action, break on failure, watch expressions. */
export async function afterStep(thread: Thread, frame: Frame, sr: StepRun): Promise<void> {
  const eng = thread.engine;
  if (eng.watches.length) {
    const values: { id: string; value: unknown; error?: string }[] = [];
    let changed = false;
    for (const w of eng.watches) {
      let value: unknown;
      let error: string | undefined;
      try { value = plainValue(exprApi().evaluate(w.expr, frame.ctx, thread.env())); } catch (e) { error = (e as Error).message; }
      const key = `${thread.exec.id}:${w.id}`;
      const s = JSON.stringify(value ?? null) + (error ?? '');
      const prev = eng.watchValues.get(key);
      if (prev !== s) {
        changed = true;
        if (prev !== undefined && w.breakWhenChanged) thread.watchBreak = true;
        eng.watchValues.set(key, s);
      }
      if (w.breakCondition?.trim()) {
        try { if (exprApi().evaluateBool(w.breakCondition, frame.ctx, thread.env())) thread.watchBreak = true; } catch { /* shown as the watch error */ }
      }
      values.push({ id: w.id, value, ...(error ? { error } : {}) });
    }
    if (changed) eng.emit({ t: 'watch', executionId: thread.exec.id, values });
  }
  const breakOnStepFail = eng.debugOptions.breakOnStepFailure || stationOpt(eng.station, 'BreakOnStepFailure', false);
  const breakOnSeqFail = eng.debugOptions.breakOnSequenceFailure || stationOpt(eng.station, 'BreakOnSequenceFailure', false);
  if ((getStatus(sr) === 'Failed' && breakOnStepFail) || (frame.rsBool('SequenceFailed') && breakOnSeqFail)) {
    await pauseThread(thread, frame, sr.step.id, 'failure');
  }
}
