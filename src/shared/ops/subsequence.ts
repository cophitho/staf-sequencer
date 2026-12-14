// "Create sequence from selected steps" (plan Tasks 29 and 42, and the agent): moves contiguous steps into a
// new sequence and puts a Sequence Call to it where they were. Returns ops, so the store applies them as one
// undo entry and the agent's change card can show and revert them together.
import type { SequenceFileDoc, StepDoc } from '../model/doc';
import { newSequence, newStep } from '../model/factory';
import { getStepType } from '../steps/registry';
import { OpError, locateStep, stepsOf } from './apply';
import { blockStructure, type FlowLookup } from './blocks';
import type { SeqEditOp } from './seq-edit-op';

export function createSubsequenceFromSteps(
  doc: SequenceFileDoc, stepIds: string[], newName: string, lookup: FlowLookup = getStepType,
): SeqEditOp[] {
  if (stepIds.length === 0) throw new OpError('Select the steps to move into a new sequence.');
  if (!newName.trim()) throw new OpError('The new sequence needs a name.');
  if (doc.sequences.some((s) => s.name === newName)) throw new OpError(`A sequence named "${newName}" already exists.`);

  const locs = stepIds.map((id) => {
    const l = locateStep(doc, id);
    if (!l) throw new OpError('A selected step no longer exists.');
    return l;
  });
  const { seq, group } = locs[0];
  if (locs.some((l) => l.seq !== seq || l.group !== group))
    throw new OpError('Select steps from one step group of one sequence.');
  const indices = [...new Set(locs.map((l) => l.index))].sort((a, b) => a - b);
  if (indices.length !== stepIds.length) throw new OpError('A step is selected twice.');
  if (indices[indices.length - 1] - indices[0] + 1 !== indices.length)
    throw new OpError('Select steps that are next to each other.');

  const steps = stepsOf(seq, group);
  const { blocks } = blockStructure(steps, lookup);
  const inSel = new Set(indices);
  for (const i of indices) {
    const b = blocks[i];
    if ((b.end !== undefined && !inSel.has(b.end)) || (b.opener !== undefined && !inSel.has(b.opener)))
      throw new OpError(`"${steps[i].name}" belongs to a block that is only partly selected. Select the whole block.`);
  }

  const ordered = indices.map((i) => steps[i].id);
  return [
    { op: 'addSequence', sequence: newSequence(newName) },
    { op: 'moveSteps', stepIds: ordered, seq: newName, group: 'Main', index: 0 },
    { op: 'insertSteps', seq: seq.name, group, index: indices[0], steps: [sequenceCallStep(newName)] },
  ];
}

/** A Sequence Call step to a sequence in the same file. Uses the registered type's defaults when present. */
export function sequenceCallStep(sequenceName: string): StepDoc {
  const base = getStepType('SequenceCall')?.create(sequenceName) ?? newStep('SequenceCall', sequenceName);
  return {
    ...base,
    name: sequenceName,
    type: 'SequenceCall',
    adapter: 'Sequence',
    module: { ...base.module, adapter: 'Sequence', entry: sequenceName, params: base.module?.params ?? [], seqCall: { ...base.module?.seqCall, useCurrentFile: true } },
  };
}

/**
 * Locals and Parameters the given steps refer to by name. Moving steps into a new sequence does not move
 * variables, so the editor and the agent warn about these before the user confirms.
 */
export function stepVariableRefs(steps: StepDoc[]): { locals: string[]; parameters: string[] } {
  const text = JSON.stringify(steps, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  const grab = (root: string) =>
    [...new Set([...text.matchAll(new RegExp(`\\b${root}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'gi'))].map((m) => m[1]))].sort();
  return { locals: grab('Locals'), parameters: grab('Parameters') };
}
