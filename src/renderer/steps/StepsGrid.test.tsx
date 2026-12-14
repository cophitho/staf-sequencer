// Steps grid logic (Task 42): rows, indentation, columns, clipboard, Surround Selection, drop targets.
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { applyOpDraft } from '../../shared/ops/apply';
import type { SequenceFileDoc } from '../../shared/model/doc';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { getStepType } from '../../shared/steps/registry';
import {
  buildRows, cloneSteps, describeStep, dropTarget, orderedSelection, rangeIds, settingsSummary, stepsFromText, stepsToText,
  surroundOps, uniqueName,
} from './model';

const applyOps = (doc: SequenceFileDoc, ops: SeqEditOp[]) => {
  const d = structuredClone(doc);
  for (const op of ops) applyOpDraft(d, op);
  return d;
};

const make = (type: string, name?: string) => getStepType(type)?.create(name) ?? newStep(type, name ?? type);

describe('rows', () => {
  it('shows the three groups with End Group and Insert Steps Here rows', () => {
    const seq = newSequence('MainSequence');
    const rows = buildRows(seq);
    expect(rows.map((r) => r.kind)).toEqual(['group', 'group', 'insertHere', 'endGroup', 'group']);
    expect(rows[1]).toMatchObject({ group: 'Main', count: 0, expanded: true });
    expect(rows[0]).toMatchObject({ group: 'Setup', expanded: false });
  });

  it('indents blocks and adds comment lines', () => {
    const seq = newSequence('S');
    const a = make('Action', 'Measure');
    a.comment = 'first line\nsecond line';
    seq.main.push(make('If'), a, make('End'));
    const rows = buildRows(seq).filter((r) => r.kind === 'step' || r.kind === 'comment');
    expect(rows.map((r) => [r.kind, r.depth])).toEqual([['step', 0], ['comment', 1], ['comment', 1], ['step', 1], ['step', 0]]);
  });

  it('collapses a group on toggle', () => {
    const seq = newSequence('S');
    seq.main.push(make('Action'));
    expect(buildRows(seq, { Main: false }).some((r) => r.kind === 'step')).toBe(false);
  });
});

describe('columns', () => {
  it('describes numeric limit tests with the comparison and module', () => {
    const s = make('NumericLimitTest', 'Video');
    s.module = { adapter: 'LabVIEW', path: 'C:/tests/Video Test.vi', params: [] };
    const d = describeStep(s);
    expect(d).toContain('Numeric Limit Test');
    expect(d).toContain('<= x <=');
    expect(d).toContain('Video Test.vi');
  });

  it('describes flow control by its condition', () => {
    expect(describeStep(make('If'))).toBe('True');
    expect(describeStep(make('For'))).toMatch(/iterations/);
  });

  it('lists settings that differ from the defaults', () => {
    const s = make('Action');
    expect(settingsSummary(s)).toBe('');
    s.settings.runMode = 'Skip';
    s.settings.precondition = 'Locals.x > 1';
    expect(settingsSummary(s)).toBe('Skip, Precondition');
  });
});

describe('clipboard', () => {
  it('deep copies with new ids and keeps Goto targets inside the copy', () => {
    const a = make('Action', 'A');
    const b = make('Action', 'B');
    b.settings.onPass = { kind: 'goto', stepId: a.id };
    const [ca, cb] = cloneSteps([a, b]);
    expect(ca.id).not.toBe(a.id);
    expect(cb.settings.onPass).toEqual({ kind: 'goto', stepId: ca.id });
    expect(b.settings.onPass).toEqual({ kind: 'goto', stepId: a.id });
  });

  it('round-trips through clipboard text, bigints included', () => {
    const a = make('Action', 'A');
    (a.props.fields ??= []).push({ name: 'Big', type: { kind: 'Number', representation: 'Int64' }, value: 12345678901234567n } as never);
    const back = stepsFromText(stepsToText([a]));
    expect(back?.[0].name).toBe('A');
    expect(back?.[0].props.fields?.find((f) => f.name === 'Big')?.value).toBe(12345678901234567n);
    expect(stepsFromText('hello')).toBeNull();
  });

  it('makes unique names', () => {
    expect(uniqueName('Action', ['Action', 'Action 1'])).toBe('Action 2');
    expect(uniqueName('New', ['Action'])).toBe('New');
  });
});

describe('selection and drops', () => {
  it('orders a selection and finds ranges', () => {
    const seq = newSequence('S');
    const [a, b, c] = [make('Action', 'a'), make('Action', 'b'), make('Action', 'c')];
    seq.main.push(a, b, c);
    expect(orderedSelection(seq, [c.id, a.id]).steps.map((s) => s.name)).toEqual(['a', 'c']);
    expect(rangeIds(buildRows(seq), c.id, a.id)).toEqual([a.id, b.id, c.id]);
  });

  it('drops above or below a step, and at the end of a group', () => {
    const seq = newSequence('S');
    seq.main.push(make('Action', 'a'), make('Action', 'b'));
    const rows = buildRows(seq);
    const b = rows.find((r) => r.kind === 'step' && r.step.name === 'b')!;
    expect(dropTarget(b, true, seq)).toEqual({ group: 'Main', index: 1 });
    expect(dropTarget(b, false, seq)).toEqual({ group: 'Main', index: 2 });
    const end = rows.find((r) => r.kind === 'endGroup')!;
    expect(dropTarget(end, true, seq)).toEqual({ group: 'Main', index: 2 });
  });
});

describe('Surround Selection With', () => {
  it('wraps contiguous steps in a block in one edit', () => {
    const doc = newSequenceFile();
    const seq = doc.sequences[0];
    const [a, b] = [make('Action', 'a'), make('Action', 'b')];
    seq.main.push(make('Label', 'x'), a, b);
    const out = applyOps(doc, surroundOps(seq, [a.id, b.id], 'While', make));
    expect(out.sequences[0].main.map((s) => s.type)).toEqual(['Label', 'While', 'Action', 'Action', 'End']);
    const select = applyOps(doc, surroundOps(seq, [a.id], 'Select', make));
    expect(select.sequences[0].main.map((s) => s.type)).toEqual(['Label', 'Select', 'Case', 'Action', 'End', 'End', 'Action']);
  });

  it('refuses split blocks and gaps', () => {
    const seq = newSequence('S');
    const [i, a, e, c] = [make('If'), make('Action', 'a'), make('End'), make('Action', 'c')];
    seq.main.push(i, a, e, c);
    expect(() => surroundOps(seq, [a.id, e.id], 'If', make)).toThrow(/whole block/);
    expect(() => surroundOps(seq, [i.id, c.id], 'If', make)).toThrow(/next to each other/);
  });
});
