// Task 24: executor core. The 37-action order (Step_Execution.txt), Terminate vs Abort, run-time errors.
import { describe, expect, it } from 'vitest';
import { harness, action, statement, sequence, file, station, str, num, bool, flow } from './testkit';
import type { StepDoc } from '../shared/model/doc';

const ALL = (s: number[]) => s;
// Common prefix/suffix of a plain step that runs its module.
const PLAIN = ALL([1, 3, 4, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 28, 29, 30, 32, 35, 36, 37]);

async function traceOf(step: StepDoc, opts: { locals?: ReturnType<typeof num>[] } = {}) {
  const h = harness();
  await h.run(file('t.seq', [sequence('MainSequence', [step], { locals: opts.locals })]));
  return h.actionsOf(step.name)[0];
}

describe('executor: 37-action order', () => {
  it('37-action trace matches the documented order for 12 configurations', async () => {
    const iter = (n: number) => Array.from({ length: n }, () => [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26]).flat();
    const cases: [string, StepDoc, number[]][] = [
      ['plain', action('A'), PLAIN],
      ['skip', action('A', 'ok', { runMode: 'Skip' }), [1, 3, 35, 36, 37]],
      ['precondition false', action('A', 'ok', { precondition: 'False' }), [1, 3, 4, 29, 35, 36, 37]],
      ['force pass', action('A', 'ok', { runMode: 'ForcePass' }), [1, 3, 4, 6, 30, 32, 35, 36, 37]],
      ['force fail', action('A', 'ok', { runMode: 'ForceFail' }), [1, 3, 4, 6, 30, 31, 32, 35, 36, 37]],
      ['lock', action('A', 'ok', { lock: { name: 'L', lockType: 'useLockName' } }), [1, 3, 4, 5, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 28, 29, 30, 32, 33, 35, 36, 37]],
      ['fixed loop x2', action('A', 'ok', { looping: { type: 'FixedIterations', iterations: 2 } }),
        [1, 3, 4, 6, 7, 8, 9, ...iter(2), 10, 27, 28, 29, 30, 32, 35, 36, 37]],
      ['module error', action('A', 'fail'), [1, 3, 4, 6, 7, 8, 12, 13, 14, 15, 16, 18, 28, 29, 30, 32, 35, 36, 37]],
      ['module error ignored', action('A', 'fail', { ignoreRunTimeErrors: true }), [1, 3, 4, 6, 7, 8, 12, 13, 14, 15, 16, 18, 28, 29, 30, 32, 35, 36, 37]],
      ['pre-expression error', action('A', 'ok', { preExpression: 'Locals.Nope = 1' }), [1, 3, 4, 6, 7, 8, 12, 13, 28, 29, 30, 32, 35, 36, 37]],
      ['post-expression error', action('A', 'ok', { postExpression: 'Locals.Nope = 1' }), [1, 3, 4, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 21, 28, 29, 30, 32, 35, 36, 37]],
      ['status expression Failed', action('A', 'ok', { statusExpression: '"Failed"' }), [1, 3, 4, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 28, 29, 30, 31, 32, 35, 36, 37]],
      ['loop iteration error ignored', action('A', 'fail', { ignoreRunTimeErrors: true, looping: { type: 'FixedIterations', iterations: 2 } }),
        [1, 3, 4, 6, 7, 8, 9, ...Array.from({ length: 2 }, () => [10, 11, 12, 13, 14, 15, 16, 18, 23, 24, 25, 26]).flat(), 10, 27, 28, 29, 30, 32, 35, 36, 37]],
    ];
    expect(cases.length).toBeGreaterThanOrEqual(12);
    for (const [label, step, expected] of cases) {
      expect({ label, trace: await traceOf(step) }).toEqual({ label, trace: expected });
    }
  });

  it('records statuses: skipped, forced, error', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      action('S', 'ok', { runMode: 'Skip' }),
      action('P', 'ok', { runMode: 'ForcePass' }),
      action('D'),
      action('E', 'fail', { ignoreRunTimeErrors: true }),
    ])]));
    expect(r.results.map((x) => [x.stepName, x.status])).toEqual([['S', 'Skipped'], ['P', 'Passed'], ['D', 'Done'], ['E', 'Error']]);
    expect(r.status).toBe('Passed');
  });
});

describe('executor: errors, terminate, abort', () => {
  it('a run-time error goes to Cleanup and the execution ends in Error', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [action('A', 'fail'), action('B', 'log:B')], { cleanup: [action('C', 'log:C')] })]));
    expect(r.status).toBe('Error');
    expect(r.error?.code).toBe(-9001);
    expect(h.log).toEqual(['C']);
  });

  it('ignore run-time errors continues', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [action('A', 'fail', { ignoreRunTimeErrors: true }), action('B', 'log:B')])]));
    expect(h.log).toEqual(['B']);
    expect(r.status).toBe('Passed');
    expect(r.results[0].status).toBe('Error');
    expect(r.results[0].error?.code).toBe(-9001);
  });

  it('station RTE option Ignore continues the sequence', async () => {
    const h = harness({ station: station([str('RTEOption', 'Ignore')]) });
    await h.run(file('t.seq', [sequence('MainSequence', [action('A', 'fail'), action('B', 'log:B')])]));
    expect(h.log).toEqual(['B']);
  });

  it('cleanup runs on terminate', async () => {
    const h = harness();
    const f = file('t.seq', [sequence('MainSequence', [action('Wait', 'sleep:5000'), action('After', 'log:after')], { cleanup: [action('C', 'log:cleanup')] })]);
    h.register(f);
    const ex = h.engine.startExecution({ file: f, sequence: 'MainSequence' });
    await new Promise((r) => setTimeout(r, 20));
    ex.terminate();
    const r = await ex.done;
    expect(r.status).toBe('Terminated');
    expect(h.log).toEqual(['cleanup']);
    expect(r.results.find((x) => x.stepName === 'Wait')?.status).toBe('Terminated');
  });

  it('abort skips cleanup', async () => {
    const h = harness();
    const f = file('t.seq', [sequence('MainSequence', [action('Wait', 'sleep:5000'), action('After', 'log:after')], { cleanup: [action('C', 'log:cleanup')] })]);
    const ex = h.engine.startExecution({ file: f, sequence: 'MainSequence' });
    await new Promise((r) => setTimeout(r, 20));
    ex.abort();
    const r = await ex.done;
    expect(r.status).toBe('Aborted');
    expect(h.log).toEqual([]);
  });

  it('failed step fails the sequence; goto cleanup on failure option', async () => {
    const h = harness({ station: station([bool('GotoCleanupOnSequenceFailure', true)]) });
    const r = await h.run(file('t.seq', [sequence('MainSequence', [action('F', 'ok', { statusExpression: '"Failed"' }), action('B', 'log:B')], { cleanup: [action('C', 'log:C')] })]));
    expect(r.status).toBe('Failed');
    expect(h.log).toEqual(['C']);
  });

  it('module outputs and Locals.ResultList', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      action('Out', 'out:42', {}, [{ name: 'x', valueExpr: 'Locals.X', direction: 'out' }]),
      statement('Check', 'Locals.N = GetNumElements(Locals.ResultList)'),
      flow('If', 'If', { ConditionExpr: 'Locals.X == 42' }),
      action('Yes', 'log:42'),
      flow('End', 'End'),
    ], { locals: [num('X', 0), num('N', 0)] })]));
    expect(h.log).toEqual(['42']);
    expect(r.status).toBe('Passed');
  });
});
