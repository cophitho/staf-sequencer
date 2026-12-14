// Task 29: debugging (Breakpoint_Settings_Dialog_Box.txt, Interactively_Executing_Steps.txt).
import { describe, expect, it } from 'vitest';
import { harness, action, seqCall, sequence, file, num, flow, station, bool } from './testkit';
import type { EngineEvent } from './contracts';
import type { Engine } from './executor';

type Paused = Extract<EngineEvent, { t: 'paused' }>;

/** A debugger script: called on every pause, gets the engine and the pause; must send a resume-like request. */
function debuggerHarness(onPause: (engine: Engine, p: Paused, evalExpr: (e: string) => unknown) => void, extra: Parameters<typeof harness>[0] = {}) {
  let engine!: Engine;
  let n = 0;
  const results = new Map<string, unknown>();
  const h = harness({
    ...extra,
    emit: (e) => {
      if (e.t === 'evalResult') results.set(e.requestId, e.value ?? e.error);
      if (e.t !== 'paused') return;
      queueMicrotask(() => onPause(engine, e, (expr) => {
        const id = `q${n++}`;
        void engine.handle({ t: 'evaluate', executionId: e.executionId, threadId: e.threadId, expr, requestId: id });
        return results.get(id);
      }));
    },
  });
  engine = h.engine;
  return h;
}

describe('debugging', () => {
  it('conditional breakpoint with pass count 3', async () => {
    const seen: unknown[] = [];
    const h = debuggerHarness((eng, p, ev) => {
      seen.push(ev('Locals.I'));
      void eng.handle({ t: 'resume', executionId: p.executionId });
    });
    const a = action('A', 'ok');
    const f = file('t.seq', [sequence('MainSequence', [flow('For', 'For', { NumLoops: 10, LoopVariable: 'Locals.I' }), a, flow('End', 'End')], { locals: [num('I', 0)] })]);
    await h.engine.handle({ t: 'setBreakpoints', breakpoints: [{ file: 't.seq', sequence: 'MainSequence', stepId: a.id, enabled: true, condition: 'Locals.I % 2 == 0', passCount: 3 }] });
    const r = await h.run(f);
    expect(r.status).toBe('Passed');
    // True at I = 0, 2, 4, 6, 8: three are skipped, the fourth breaks, then counting restarts.
    expect(seen).toEqual([6]);
  });

  it('breakpoint without pass count breaks every time', async () => {
    let breaks = 0;
    const h = debuggerHarness((eng, p) => { breaks++; void eng.handle({ t: 'resume', executionId: p.executionId }); });
    const a = action('A', 'ok', { looping: { type: 'None' } });
    await h.engine.handle({ t: 'setBreakpoints', breakpoints: [{ file: 't.seq', sequence: 'MainSequence', stepId: a.id, enabled: true }] });
    await h.run(file('t.seq', [sequence('MainSequence', [flow('For', 'For', { NumLoops: 3 }), a, flow('End', 'End')])]));
    expect(breaks).toBe(3);
  });

  it('set next step skips', async () => {
    const c = action('C', 'log:C');
    const h = debuggerHarness((eng, p) => {
      void eng.handle({ t: 'setNextStep', executionId: p.executionId, threadId: p.threadId, stepId: c.id });
      void eng.handle({ t: 'resume', executionId: p.executionId });
    });
    const f = file('t.seq', [sequence('MainSequence', [action('A', 'log:A'), action('B', 'log:B'), c])]);
    const ex = h.engine.startExecution({ file: f, sequence: 'MainSequence', breakOnFirstStep: true });
    const r = await ex.done;
    expect(h.log).toEqual(['C']);
    expect(r.results.map((x) => x.stepName)).toEqual(['C']);
  });

  it('step into, step out and step over', async () => {
    const where: string[] = [];
    const plan: ('stepInto' | 'stepOut' | 'stepOver' | 'resume')[] = ['stepInto', 'stepOut', 'stepOver', 'resume'];
    const h = debuggerHarness((eng, p) => {
      const ex = eng.executions.get(p.executionId)!;
      const th = ex.threadById(p.threadId)!;
      const fr = th.frames[th.frames.length - 1];
      where.push(`${fr.seq.name}:${[...fr.seq.main].find((s) => s.id === p.stepId)?.name}`);
      const next = plan.shift()!;
      if (next === 'resume') void eng.handle({ t: 'resume', executionId: p.executionId });
      else void eng.handle({ t: next, executionId: p.executionId, threadId: p.threadId });
    });
    const f = file('t.seq', [
      sequence('MainSequence', [seqCall('Call', 'Sub'), action('M2', 'log:M2'), action('M3', 'log:M3')]),
      sequence('Sub', [action('S1', 'log:S1'), action('S2', 'log:S2')]),
    ]);
    const ex = h.engine.startExecution({ file: f, sequence: 'MainSequence', breakOnFirstStep: true });
    await ex.done;
    expect(where).toEqual(['MainSequence:Call', 'Sub:S1', 'MainSequence:M2', 'MainSequence:M3']);
    expect(h.log).toEqual(['S1', 'S2', 'M2', 'M3']);
  });

  it('loop on selected steps N times records results', async () => {
    const h = harness();
    const b = action('B', 'log:B');
    const f = file('t.seq', [sequence('MainSequence', [action('A', 'log:A'), b, action('C', 'log:C')])]);
    const ex = h.engine.startExecution({ file: f, sequence: 'MainSequence', interactive: { stepIds: [b.id], loopCount: 3 } });
    const r = await ex.done;
    expect(h.log).toEqual(['B', 'B', 'B']);
    expect(r.results.map((x) => x.stepName)).toEqual(['B', 'B', 'B']);
    expect(r.results.every((x) => x.interactiveExeNum === ex.interactiveExeNum)).toBe(true);
  });

  it('run from step runs to the end', async () => {
    const h = harness();
    const b = action('B', 'log:B');
    const f = file('t.seq', [sequence('MainSequence', [action('A', 'log:A'), b, action('C', 'log:C')])]);
    await h.engine.startExecution({ file: f, sequence: 'MainSequence', interactive: { stepIds: [], runFromStepId: b.id } }).done;
    expect(h.log).toEqual(['B', 'C']);
  });

  it('break on step failure and watch expressions', async () => {
    const reasons: string[] = [];
    const h = debuggerHarness((eng, p) => { reasons.push(p.reason); void eng.handle({ t: 'resume', executionId: p.executionId }); },
      { station: station([bool('BreakOnStepFailure', true)]) });
    await h.engine.handle({ t: 'setWatches', watches: [{ id: 'w', expr: 'Locals.X', breakWhenChanged: true }] });
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      action('F', 'ok', { statusExpression: '"Failed"' }),
      action('Set', 'ok', { postExpression: 'Locals.X = 5' }),
      action('Next', 'log:next'),
    ], { locals: [num('X', 0)] })]));
    expect(r.status).toBe('Failed');
    expect(reasons).toEqual(['failure', 'watch']);
    const watch = h.events.filter((e) => e.t === 'watch');
    expect(watch.length).toBe(2);
  });

  it('terminate releases a paused execution and runs cleanup', async () => {
    const h = debuggerHarness((eng, p) => { void eng.handle({ t: 'terminate', executionId: p.executionId }); });
    const f = file('t.seq', [sequence('MainSequence', [action('A', 'log:A')], { cleanup: [action('C', 'log:C')] })]);
    const r = await h.engine.startExecution({ file: f, sequence: 'MainSequence', breakOnFirstStep: true }).done;
    expect(r.status).toBe('Terminated');
    expect(h.log).toEqual(['C']);
  });
});
