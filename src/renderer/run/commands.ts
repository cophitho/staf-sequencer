// Execute and Debug menu commands, breakpoints and watches (Task 48 + Phase 4.1 completions).
import { create } from 'zustand';
import type { Breakpoint } from '../../engine/contracts';
import type { RunControl, RunStart } from '../../shared/ipc/results';
import { hasCommand, registerCommand } from '../panels/registry';
import { dock } from '../shell/dock';
import { notify, saveSetting, setting, useShell } from '../shell/store';
import { useDocs } from '../store/docs';
import { useStation } from '../variables/stationStore';
import { closeCompleted, rootOf } from './model';
import { control, onRunningChange, send, useRun } from './store';

export interface Watch { id: string; expr: string; breakWhenChanged?: boolean; breakCondition?: string }

export const useDebug = create<{
  breakpoints: Breakpoint[];
  watches: Watch[];
  breakOnFirstStep: boolean;
  breakOnStepFailure: boolean;
  breakOnSequenceFailure: boolean;
  tracingEnabled: boolean;
  profilerEnabled: boolean;
}>(() => ({
  breakpoints: [],
  watches: [],
  breakOnFirstStep: false,
  breakOnStepFailure: false,
  breakOnSequenceFailure: false,
  tracingEnabled: true,
  profilerEnabled: false,
}));

export function loadDebugSettings(): void {
  useDebug.setState({
    breakpoints: setting<Breakpoint[]>('run.breakpoints') ?? [],
    watches: setting<Watch[]>('run.watches') ?? [],
    breakOnFirstStep: setting<boolean>('run.breakOnFirstStep') ?? false,
    breakOnStepFailure: setting<boolean>('run.breakOnStepFailure') ?? false,
    breakOnSequenceFailure: setting<boolean>('run.breakOnSequenceFailure') ?? false,
    tracingEnabled: setting<boolean>('run.tracingEnabled') ?? true,
    profilerEnabled: setting<boolean>('run.profilerEnabled') ?? false,
  });
}

export async function setBreakpoints(b: Breakpoint[]): Promise<void> {
  useDebug.setState({ breakpoints: b });
  saveSetting('run.breakpoints', b);
  await send({ t: 'setBreakpoints', breakpoints: b });
}

export async function setWatches(w: Watch[]): Promise<void> {
  useDebug.setState({ watches: w });
  saveSetting('run.watches', w);
  await send({ t: 'setWatches', watches: w });
}

export async function setProfilerEnabled(enabled: boolean): Promise<void> {
  useDebug.setState({ profilerEnabled: enabled });
  saveSetting('run.profilerEnabled', enabled);
  await send({ t: 'profiler', enabled });
}

// ---- starting runs ----

const lastStarts = new Map<string, RunStart>();
export const lastStartFor = (executionId: string) => lastStarts.get(executionId);

async function launch(req: RunStart): Promise<void> {
  const { breakpoints, watches, breakOnFirstStep, breakOnStepFailure, breakOnSequenceFailure, tracingEnabled, profilerEnabled } = useDebug.getState();
  const st = useStation.getState().options;
  const traceSpeed = st.execution.traceSpeed ?? 0;
  await send({ t: 'setBreakpoints', breakpoints });
  await send({ t: 'setWatches', watches });
  await send({ t: 'setTracing', enabled: tracingEnabled, delayMs: traceSpeed });
  await send({ t: 'setDebugOptions', breakOnStepFailure, breakOnSequenceFailure });
  await send({ t: 'profiler', enabled: profilerEnabled });
  const doc = useDocs.getState().docs[req.docId];
  const resolvedModel =
    req.entryPoint && req.model === undefined && (!doc || doc.modelOption.kind === 'station')
      ? st.model.stationModel || undefined
      : req.model;
  const full: RunStart = {
    ...req,
    ...(resolvedModel !== undefined ? { model: resolvedModel } : {}),
    breakOnFirstStep: req.breakOnFirstStep ?? breakOnFirstStep,
  };
  const r = await window.sq.run.start(full);
  if ('error' in r) { notify(r.error); return; }
  lastStarts.set(r.executionId, full);
  useRun.setState({ active: r.executionId });
  showExecutionWindow();
}

export function showExecutionWindow(): void {
  try {
    if (useShell.getState().mode !== 'run') dock.setMode('run');
    dock.openPanel('run.execution');
  } catch { /* the dock is not up (tests) */ }
}

function current(): { docId: string; sequence: string; stepIds: string[] } | null {
  const sel = useDocs.getState().selection;
  if (!sel.docId) return null;
  return { docId: sel.docId, sequence: sel.sequence ?? 'MainSequence', stepIds: sel.stepIds };
}

const needDoc = () => (current() ? true : 'Open a sequence file first.');

export async function startCurrent(entryPoint: string | null, extra: Partial<RunStart> = {}): Promise<void> {
  const c = current();
  if (!c) { notify('Open a sequence file first.'); return; }
  await launch({ docId: c.docId, sequence: c.sequence, entryPoint, ...extra });
}

export async function restart(executionId: string): Promise<void> {
  const r = lastStarts.get(executionId);
  if (r) await launch(r);
}

/** Run / Loop On Selected Steps from the Execution window (or the editor selection when no ids). */
export async function runSelected(executionId: string | null, stepIds: string[], loopCount: number, entryPoint: string | null = null): Promise<void> {
  const base = executionId ? lastStarts.get(executionId) : undefined;
  const c = current();
  const ids = stepIds.length ? stepIds : c?.stepIds ?? [];
  if (!ids.length) { notify('Select one or more steps first.'); return; }
  const docId = base?.docId ?? c?.docId;
  if (!docId) { notify('Open a sequence file first.'); return; }
  await launch({ docId, sequence: base?.sequence ?? c?.sequence, entryPoint, stepIds: ids, ...(loopCount ? { loopCount } : {}) });
}

function entryPointChoices(): { id: string; label: string }[] {
  const eps = useStation.getState().activeModel?.executionEntryPoints.filter((e) => !e.hidden) ?? [];
  return eps.length ? eps.map((e) => ({ id: e.name, label: e.label })) : [{ id: 'Test UUTs', label: 'Test UUTs' }, { id: 'Single Pass', label: 'Single Pass' }];
}

// ---- execution control ----

function target(): { id: string | null; threadId?: number } {
  const s = useRun.getState();
  const ids = s.active ? s.order.filter((id) => rootOf(s, id) === s.active) : [];
  const paused = ids.map((id) => s.execs[id]).find((e) => e.state === 'Paused');
  const t = paused ? Object.values(paused.threads).find((x) => x.paused) : undefined;
  return { id: paused?.id ?? s.active, threadId: t?.id };
}
const act = (a: RunControl) => async () => { const t = target(); const e = await control(a, t.id, t.threadId); if (e) notify(e); };
const activeExec = () => { const s = useRun.getState(); return s.active ? s.execs[s.active] : undefined; };
const isRunning = () => (activeExec() && activeExec()!.state !== 'Completed' ? true : 'No execution is running.');
const isPaused = () => {
  const s = useRun.getState();
  return s.order.some((id) => s.execs[id].state === 'Paused' && rootOf(s, id) === s.active) ? true : 'Available while an execution is paused.';
};
const anyRunning = () => (useRun.getState().order.some((id) => useRun.getState().execs[id].state !== 'Completed') ? true : 'No execution is running.');

function reg(id: string, handler: () => void | Promise<void>, enabled?: () => boolean | string, checked?: () => boolean): void {
  if (!hasCommand(id)) registerCommand(id, handler, enabled, checked);
}

export function registerRunCommands(): void {
  reg('execute.testUuts', () => startCurrent('Test UUTs'), needDoc);
  reg('execute.singlePass', () => startCurrent('Single Pass'), needDoc);
  reg('execute.runSequence', () => startCurrent(null), needDoc);
  reg('execute.restart', async () => { const e = activeExec(); if (e) await restart(e.id); }, () => (activeExec() && lastStarts.has(activeExec()!.id) && activeExec()!.state === 'Completed' ? true : 'Restart needs a completed execution.'));
  reg('execute.runSelectedSteps', () => runSelected(null, [], 0), () => ((current()?.stepIds.length ?? 0) > 0 ? true : 'Select one or more steps first.'));
  reg('execute.runSelectedStepsUsing', async () => {
    const { openRunSelectedUsing } = await import('./dialogs');
    const ep = await openRunSelectedUsing(entryPointChoices());
    if (ep) await runSelected(null, [], 0, ep);
  }, () => ((current()?.stepIds.length ?? 0) > 0 ? true : 'Select one or more steps first.'));
  reg('execute.loopOnSelectedSteps', async () => {
    const { openLoopSelectedSteps } = await import('./dialogs');
    const r = await openLoopSelectedSteps(false, entryPointChoices());
    if (r) await runSelected(null, [], r.count, null);
  }, () => ((current()?.stepIds.length ?? 0) > 0 ? true : 'Select one or more steps first.'));
  reg('execute.loopOnSelectedStepsUsing', async () => {
    const { openLoopSelectedSteps } = await import('./dialogs');
    const r = await openLoopSelectedSteps(true, entryPointChoices());
    if (r) await runSelected(null, [], r.count, r.entryPoint);
  }, () => ((current()?.stepIds.length ?? 0) > 0 ? true : 'Select one or more steps first.'));

  reg('execute.breakOnFirstStep', () => {
    const v = !useDebug.getState().breakOnFirstStep;
    useDebug.setState({ breakOnFirstStep: v });
    saveSetting('run.breakOnFirstStep', v);
  }, undefined, () => useDebug.getState().breakOnFirstStep);

  reg('execute.breakOnStepFailure', async () => {
    const v = !useDebug.getState().breakOnStepFailure;
    useDebug.setState({ breakOnStepFailure: v });
    saveSetting('run.breakOnStepFailure', v);
    await send({ t: 'setDebugOptions', breakOnStepFailure: v });
  }, undefined, () => useDebug.getState().breakOnStepFailure);

  reg('execute.breakOnSequenceFailure', async () => {
    const v = !useDebug.getState().breakOnSequenceFailure;
    useDebug.setState({ breakOnSequenceFailure: v });
    saveSetting('run.breakOnSequenceFailure', v);
    await send({ t: 'setDebugOptions', breakOnSequenceFailure: v });
  }, undefined, () => useDebug.getState().breakOnSequenceFailure);

  reg('execute.tracingEnabled', async () => {
    const v = !useDebug.getState().tracingEnabled;
    useDebug.setState({ tracingEnabled: v });
    saveSetting('run.tracingEnabled', v);
    const delayMs = useStation.getState().options.execution.traceSpeed ?? 0;
    await send({ t: 'setTracing', enabled: v, delayMs });
  }, undefined, () => useDebug.getState().tracingEnabled);

  reg('debug.break', act('break'), isRunning);
  reg('debug.resume', act('resume'), isPaused);
  reg('debug.stepOver', act('stepOver'), isPaused);
  reg('debug.stepInto', act('stepInto'), isPaused);
  reg('debug.stepOut', act('stepOut'), isPaused);
  reg('debug.setNextStepToCursor', async () => {
    const t = target();
    if (!t.id) return;
    const domSel = document.querySelector<HTMLElement>(`[data-execution-id="${t.id}"]`)?.dataset.selectedSteps?.split(',').filter(Boolean) ?? [];
    const stepId = domSel[0] ?? current()?.stepIds[0];
    if (!stepId) { notify('Select a target step in the Execution or Steps grid first.'); return; }
    const e = await send({ t: 'setNextStep', executionId: t.id, threadId: t.threadId ?? 0, stepId });
    if (e) notify(e);
    else notify('Next step updated.');
  }, isPaused);
  reg('debug.terminate', act('terminate'), isRunning);
  reg('debug.abort', act('abort'), isRunning);
  reg('debug.breakAll', act('breakAll'), anyRunning);
  reg('debug.resumeAll', act('resumeAll'), anyRunning);
  reg('debug.terminateAll', act('terminateAll'), anyRunning);
  reg('debug.abortAll', act('abortAll'), anyRunning);
  reg('debug.toggleBreakpoint', async () => {
    const c = current();
    const path = c ? useDocs.getState().infos[c.docId]?.path : null;
    if (!c || !c.stepIds.length) { notify('Select a step first.'); return; }
    if (!path) { notify('Save the file before setting breakpoints.'); return; }
    const b = useDebug.getState().breakpoints;
    const hit = (x: Breakpoint, id: string) => x.file === path && x.sequence === c.sequence && x.stepId === id;
    let next = b;
    for (const id of c.stepIds) next = next.some((x) => hit(x, id)) ? next.filter((x) => !hit(x, id)) : [...next, { file: path, sequence: c.sequence, stepId: id, enabled: true }];
    await setBreakpoints(next);
  }, () => ((current()?.stepIds.length ?? 0) > 0 ? true : 'Select a step first.'));
  reg('debug.breakpointsWatches', async () => { const { editBreakpointsAndWatches } = await import('./dialogs'); await editBreakpointsAndWatches(); });

  reg('window.closeCompletedExecutions', () => useRun.setState((s) => closeCompleted(s) as typeof s), () => (useRun.getState().order.some((id) => useRun.getState().execs[id].state === 'Completed') ? true : 'No completed executions.'));

  // Title bar [Running...] while any execution runs.
  onRunningChange((n) => useShell.setState({ running: n > 0 }));
}
