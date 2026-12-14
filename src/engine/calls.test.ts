// Task 25: sequence calls (Sequence_Call_Module_Tab.txt, Sequence_Call_Advanced_Settings_Window.txt).
import { describe, expect, it } from 'vitest';
import { harness, action, statement, seqCall, sequence, file, num, str, station } from './testkit';
import { field } from '../shared/model/property';
import { InProcessRemoteRunner } from './remote';
import type { ExecResult } from './executor';

const p = (r: ExecResult, name: string) => field(r.parameters, name)?.value;

describe('sequence calls', () => {
  it('by reference writes back, by value does not, defaults apply', async () => {
    const h = harness();
    const byVal = seqCall('ByVal', 'Sub', { args: [['X', 'Parameters.B']] });
    byVal.module!.params[0].extra = { byValue: true };
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [
        seqCall('ByRef', 'Sub', { args: [['X', 'Parameters.A']] }),
        byVal,
        seqCall('Default', 'Sub'),
      ], { params: [num('A', 1), num('B', 1)] }),
      sequence('Sub', [statement('Inc', 'Parameters.X += 10, Parameters.Seen += Str(Parameters.X) + " "')], { params: [num('X', 5), str('Seen', '')] }),
    ]));
    expect(r.status).toBe('Passed');
    expect(p(r, 'A')).toBe(11);
    expect(p(r, 'B')).toBe(1);
    const sub = r.results.find((x) => x.stepName === 'Default');
    expect(sub?.children?.length).toBe(1);
  });

  it('dynamic call by expression', async () => {
    const h = harness();
    await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('Dyn', '', { sequenceExpr: '"Seq" + Str(Locals.N)' })], { locals: [num('N', 2)] }),
      sequence('Seq1', [action('one', 'log:1')]),
      sequence('Seq2', [action('two', 'log:2')]),
    ]));
    expect(h.log).toEqual(['2']);
  });

  it('calls a sequence in another file', async () => {
    const h = harness();
    h.register(file('lib.seq', [sequence('LibSeq', [action('lib', 'log:lib')])]));
    const r = await h.run(file('t.seq', [sequence('MainSequence', [seqCall('Other', 'LibSeq', { path: 'lib.seq' })])]));
    expect(r.status).toBe('Passed');
    expect(h.log).toEqual(['lib']);
  });

  it('subsequence failure and error propagate to the calling step', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('CallFail', 'Fails'), seqCall('CallErr', 'Errs', { settings: { ignoreRunTimeErrors: true } }), action('after', 'log:after')]),
      sequence('Fails', [action('F', 'ok', { statusExpression: '"Failed"' })]),
      sequence('Errs', [action('E', 'fail')]),
    ]));
    expect(r.results.map((x) => [x.stepName, x.status])).toEqual([['CallFail', 'Failed'], ['CallErr', 'Error'], ['after', 'Done']]);
    expect(r.status).toBe('Failed');
  });

  it('recursion limit', async () => {
    const h = harness({ station: station([num('MaxCallStackDepth', 20)]) });
    const r = await h.run(file('t.seq', [sequence('MainSequence', [seqCall('Again', 'MainSequence')])]));
    expect(r.status).toBe('Error');
    expect(r.error?.msg).toMatch(/recursion limit/);
  });

  it('new thread runs concurrently and can be waited for', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('Spawn', 'Worker', { mode: 'newThread' }), action('main', 'log:main')]),
      sequence('Worker', [action('w', 'sleep:30'), action('w2', 'log:worker')]),
    ]));
    expect(r.status).toBe('Passed');
    expect(h.log).toEqual(['main', 'worker']);
  });

  it('new execution has own result list', async () => {
    const h = harness();
    const started: string[] = [];
    h.engine.opts.emit = ((orig) => (e) => { if (e.t === 'executionStarted') started.push(e.name); orig(e); })(h.engine.opts.emit);
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('NewExec', 'Other', { mode: 'newExecution', wait: true }), action('mine', 'log:mine')]),
      sequence('Other', [action('o1', 'log:o1'), action('o2', 'log:o2')]),
    ]));
    expect(r.results.map((x) => x.stepName)).toEqual(['NewExec', 'mine']);
    expect(r.results[0].children ?? []).toEqual([]);
    const fin = h.events.filter((e) => e.t === 'executionFinished');
    const other = fin.find((e) => e.t === 'executionFinished' && e.results.some((x) => x.stepName === 'o1'));
    expect(other && other.t === 'executionFinished' && other.results.map((x) => x.stepName)).toEqual(['o1', 'o2']);
    expect(started.length).toBe(2);
  });

  it('remote call returns results', async () => {
    const remoteH = harness();
    const remoteFile = file('remote.seq', [sequence('RemoteSeq', [statement('Double', 'Parameters.X *= 2'), action('R', 'log:remote')], { params: [num('X', 0)] })]);
    remoteH.register(remoteFile);
    const runner = new InProcessRemoteRunner({ 'bench-2': remoteH.engine });
    const h = harness({ remote: runner, loadFile: async () => remoteFile });
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      seqCall('Remote', 'RemoteSeq', { mode: 'remote', remoteHost: '"bench-2"', path: 'remote.seq', args: [['X', 'Parameters.V']] }),
    ], { params: [num('V', 21)] })]));
    expect(r.status).toBe('Passed');
    expect(remoteH.log).toEqual(['remote']);
    expect(h.log).toEqual([]);
    expect(p(r, 'V')).toBe(42);
    const rec = r.results[0];
    expect(rec.server).toBe('bench-2');
    expect(rec.children?.map((c) => c.stepName)).toEqual(['Double', 'R']);
  });
});
