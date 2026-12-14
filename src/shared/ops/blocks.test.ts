import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { StepDoc } from '../model/doc';
import { newSequence, newSequenceFile, newStep } from '../model/factory';
import type { StepTypeInfo } from '../steps/contracts';
import { register } from '../steps/catalog';
import { OpError, applyOpDraft, findSequence, locateStep } from './apply';
import { blockStructure } from './blocks';
import { createSubsequenceFromSteps, sequenceCallStep, stepVariableRefs } from './subsequence';

// Fake flow types registered locally, so the test does not depend on the steps lane.
const fake = (type: string, flow: StepTypeInfo['flow'], opensBlock = false): StepTypeInfo => ({
  type, displayName: type, category: 'Flow Control', usesModule: false, flow, opensBlock, editTabs: [], description: '',
  create: (name) => newStep(type, name ?? type),
});
register(
  fake('TIf', 'If', true), fake('TElseIf', 'ElseIf'), fake('TElse', 'Else'), fake('TEnd', 'End'),
  fake('TFor', 'For', true), fake('TSelect', 'Select', true), fake('TCase', 'Case', true), fake('TBreak', 'Break'),
);

let n = 0;
const st = (type: string, name = `${type}${++n}`): StepDoc => newStep(type, name, { id: name });
const depths = (steps: StepDoc[]) => blockStructure(steps).blocks.map((b) => b.depth);

describe('blockStructure', () => {
  it('nests If / ElseIf / Else / End and For with matching ends', () => {
    const steps = [st('TIf', 'if'), st('Action', 'a1'), st('TElseIf', 'elif'), st('TFor', 'for'), st('Action', 'a2'), st('TEnd', 'endFor'), st('TElse', 'else'), st('Action', 'a3'), st('TEnd', 'endIf'), st('Action', 'after')];
    const { blocks, errors } = blockStructure(steps);
    expect(errors).toEqual([]);
    expect(blocks.map((b) => b.depth)).toEqual([0, 1, 0, 1, 2, 1, 0, 1, 0, 0]);
    expect(blocks[0].end).toBe(8);
    expect(blocks[3].end).toBe(5);
    expect(blocks[8].opener).toBe(0);
    expect(blocks[2].opener).toBe(0);
    expect(blocks[6].opener).toBe(0);
  });
  it('Select with Case blocks, each Case closed by its own End', () => {
    const steps = [st('TSelect'), st('TCase'), st('TBreak'), st('TEnd'), st('TCase'), st('Action'), st('TEnd'), st('TEnd')];
    const { blocks, errors } = blockStructure(steps);
    expect(errors).toEqual([]);
    expect(blocks.map((b) => b.depth)).toEqual([0, 1, 2, 1, 1, 2, 1, 0]);
    expect(blocks[0].end).toBe(7);
  });
  it('reports unmatched End, unclosed blocks, stray Else, Else after Else, Case outside Select, Break outside a loop', () => {
    const { errors } = blockStructure([st('TEnd', 'e0'), st('TElse', 'stray'), st('TBreak', 'brk'), st('TCase', 'case'), st('TEnd', 'e1'), st('TIf', 'if'), st('TElse', 'el1'), st('TElseIf', 'el2')]);
    expect(errors.map((e) => e.stepId)).toEqual(['e0', 'stray', 'brk', 'case', 'el2', 'if']);
    expect(errors[errors.length - 1].message).toBe('"if" has no matching End.');
  });
  it('falls back to TestStand file type names when the registry has no entry', () => {
    expect(depths([st('NI_Flow_While'), st('Action'), st('NI_Flow_End')])).toEqual([0, 1, 0]);
  });
  it('a custom lookup overrides the registry', () => {
    const steps = [st('X'), st('Y'), st('Z')];
    const lookup = (t: string) => (t === 'X' ? { flow: 'If' as const, opensBlock: true } : t === 'Z' ? { flow: 'End' as const } : undefined);
    expect(blockStructure(steps, lookup).blocks.map((b) => b.depth)).toEqual([0, 1, 0]);
  });
});

describe('createSubsequenceFromSteps', () => {
  function doc() {
    const main = [st('Action', 's0'), st('TIf', 'if'), st('Action', 's2'), st('TEnd', 'end'), st('Action', 's4')];
    main[2].settings.precondition = 'Locals.Count > Parameters.Limit';
    return newSequenceFile({ sequences: [newSequence('MainSequence', { main })] });
  }
  const apply = (d: ReturnType<typeof doc>, ops: ReturnType<typeof createSubsequenceFromSteps>) =>
    produce(d, (x) => { for (const op of ops) applyOpDraft(x, op); });

  it('moves the steps into a new sequence and calls it from where they were', () => {
    const d = doc();
    const out = apply(d, createSubsequenceFromSteps(d, ['end', 'if', 's2'], 'Extracted'));
    const main = findSequence(out, 'MainSequence').main;
    expect(main.map((s) => s.name)).toEqual(['s0', 'Extracted', 's4']);
    expect(main[1]).toMatchObject({ type: 'SequenceCall', adapter: 'Sequence', module: { adapter: 'Sequence', entry: 'Extracted', seqCall: { useCurrentFile: true } } });
    expect(findSequence(out, 'Extracted').main.map((s) => s.id)).toEqual(['if', 's2', 'end']);
    expect(locateStep(out, 'if')?.seq.name).toBe('Extracted');
  });
  it('refuses a partial block, a gap, steps from two groups, an existing name or nothing selected', () => {
    const d = doc();
    expect(() => createSubsequenceFromSteps(d, ['if', 's2'], 'X')).toThrow(/whole block/);
    expect(() => createSubsequenceFromSteps(d, ['s0', 's2'], 'X')).toThrow(/next to each other/);
    expect(() => createSubsequenceFromSteps(d, ['s0'], 'MainSequence')).toThrow(/already exists/);
    expect(() => createSubsequenceFromSteps(d, [], 'X')).toThrow(OpError);
    expect(() => createSubsequenceFromSteps(d, ['zz'], 'X')).toThrow(/no longer exists/);
    const two = produce(d, (x) => { x.sequences[0].setup.push(st('Action', 'set')); });
    expect(() => createSubsequenceFromSteps(two, ['set', 's0'], 'X')).toThrow(/one step group/);
  });
  it('lists the variables the moved steps refer to', () => {
    const d = doc();
    expect(stepVariableRefs([locateStep(d, 's2')!.step])).toEqual({ locals: ['Count'], parameters: ['Limit'] });
  });
  it('sequenceCallStep targets a sequence in the same file', () => {
    expect(sequenceCallStep('Sub')).toMatchObject({ name: 'Sub', type: 'SequenceCall', adapter: 'Sequence', module: { entry: 'Sub', params: [] } });
  });
});
