// Task 18: flow control execution and the block analyzer.
import { describe, expect, it } from 'vitest';
import { harness, action, statement, sequence, file, num, str, flow } from './testkit';
import { array, field, num as numProp } from '../shared/model/property';
import { validateBlocks, analyzeBlocks } from './flow-blocks';

const For = (n: number, v = 'Locals.I') => flow('For', `For ${v}`, { NumLoops: n, LoopVariable: v });
const End = (name = 'End') => flow('End', name);

describe('flow control', () => {
  it('nested loops run inner x outer times', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      For(3, 'Locals.I'),
      For(2, 'Locals.J'),
      statement('Count', 'Parameters.N += 1, Parameters.Trace += Str(Locals.I) + Str(Locals.J) + " "'),
      End('End J'),
      End('End I'),
    ], { locals: [num('I', 0), num('J', 0)], params: [num('N', 0), str('Trace', '')] })]));
    expect(r.status).toBe('Passed');
    expect(param(r, 'N')).toBe(6);
    expect(param(r, 'Trace')).toBe('00 01 10 11 20 21 ');
  });

  it('If / ElseIf / Else take exactly one branch', async () => {
    for (const [x, want] of [[1, 'one'], [2, 'two'], [3, 'other']] as const) {
      const h = harness();
      await h.run(file('t.seq', [sequence('MainSequence', [
        statement('Set', `Locals.X = ${x}`),
        flow('If', 'If', { ConditionExpr: 'Locals.X == 1' }), action('one', 'log:one'),
        flow('ElseIf', 'ElseIf', { ConditionExpr: 'Locals.X == 2' }), action('two', 'log:two'),
        flow('Else', 'Else'), action('other', 'log:other'),
        End(),
        action('after', 'log:after'),
      ], { locals: [num('X', 0)] })]));
      expect(h.log).toEqual([want, 'after']);
    }
  });

  it('While, Do While, Break and Continue', async () => {
    const h = harness();
    await h.run(file('t.seq', [sequence('MainSequence', [
      flow('While', 'While', { ConditionExpr: 'Locals.I < 10' }),
      statement('Inc', 'Locals.I += 1'),
      flow('If', 'If odd', { ConditionExpr: 'Locals.I % 2 == 1' }), flow('Continue', 'Continue'), End(),
      flow('If', 'If 6', { ConditionExpr: 'Locals.I == 6' }), flow('Break', 'Break'), End(),
      action('even', 'log:even'),
      End('End While'),
      flow('DoWhile', 'Do', { ConditionExpr: 'False' }),
      action('once', 'log:once'),
      End('End Do'),
    ], { locals: [num('I', 0)] })]));
    expect(h.log).toEqual(['even', 'even', 'once']);
  });

  it('For Each visits each element with its offset', async () => {
    const h = harness();
    const arr = array('A', { kind: 'Number' }, [numProp('[0]', 5), numProp('[1]', 7), numProp('[2]', 9)]);
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      flow('ForEach', 'For Each', { ArrayExpr: 'Locals.A', IterationVariable: 'Locals.V', OffsetVariable: 'Locals.K' }),
      statement('Sum', 'Parameters.S += Locals.V * (Locals.K + 1)'),
      End(),
    ], { locals: [arr, num('V', 0), num('K', 0)], params: [num('S', 0)] })]));
    expect(param(r, 'S')).toBe(5 + 14 + 27);
  });

  it('Select / Case picks the matching case or the default', async () => {
    for (const [x, want] of [[2, 'b'], [9, 'dflt']] as const) {
      const h = harness();
      await h.run(file('t.seq', [sequence('MainSequence', [
        flow('Select', 'Select', { ItemExpr: 'Locals.X' }),
        flow('Case', 'Case 1', { ItemExpr: '1' }), action('a', 'log:a'), End(),
        flow('Case', 'Case 2,3', { ItemExpr: '2, 3' }), action('b', 'log:b'), End(),
        flow('Case', 'Default', { IsDefault: true }), action('d', 'log:dflt'), End(),
        End('End Select'),
        action('after', 'log:after'),
      ], { locals: [num('X', x)] })]));
      expect(h.log).toEqual([want, 'after']);
    }
  });

  it('Goto jumps forward', async () => {
    const h = harness();
    const target = action('T', 'log:T');
    await h.run(file('t.seq', [sequence('MainSequence', [
      flow('Goto', 'Goto', { Target: target.id }), action('skipped', 'log:skipped'), target,
    ])]));
    expect(h.log).toEqual(['T']);
  });

  it('goto into block is an analyzer error', () => {
    const inside = action('Inside');
    const steps = [flow('Goto', 'Goto', { Target: inside.id }), For(2), inside, End()];
    const d = validateBlocks(steps);
    expect(d.some((x) => x.stepId === steps[0].id && /into the For block/i.test(x.message))).toBe(true);
    const ok = [For(2), flow('Goto', 'Goto out'), End()];
    expect(validateBlocks([...ok]).filter((x) => /into/.test(x.message))).toEqual([]);
  });

  it('unbalanced End loads and flags', async () => {
    const steps = [action('A', 'log:A'), End('Stray End'), For(2), action('B', 'log:B')];
    const info = analyzeBlocks(steps);
    expect(info.diagnostics.map((d) => d.message)).toEqual(['End step has no matching block.', 'For step has no matching End.']);
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', steps, { locals: [num('I', 0)] })]));
    expect(r.status).toBe('Passed');
    expect(h.log).toEqual(['A', 'B']);
  });
});

function param(r: { parameters: import('../shared/model/property').PropertyObject }, name: string): unknown {
  return field(r.parameters, name)?.value;
}
