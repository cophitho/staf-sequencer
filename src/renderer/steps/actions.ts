// Edits the Steps grid and the Sequences pane make. Everything goes through window.sq.doc.apply with
// SeqEditOps (one undo entry per action). Shared by the grid, its context menu, the palette and commands.
import { create } from 'zustand';
import type { RunMode, SequenceDoc, SequenceKind, StepDoc, StepGroupName } from '../../shared/model/doc';
import { newSequence, newStep } from '../../shared/model/factory';
import { createSubsequenceFromSteps, stepVariableRefs } from '../../shared/ops/subsequence';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { getStepType } from '../../shared/steps/registry';
import { notify } from '../shell/store';
import { promptText } from '../shell/overlays';
import { useDocs } from '../store/docs';
import {
  cloneSteps, groupSteps, orderedSelection, stepNames, stepsFromText, stepsToText, surroundOps, uniqueName, uniqueSequenceName,
  type SurroundKind,
} from './model';

/** Grid UI state that commands also touch: inline rename and group expanders. */
interface StepsUi {
  renaming: string | null;
  /** Expanded/collapsed per `${docId}/${sequence}`. */
  toggles: Record<string, Partial<Record<StepGroupName, boolean>>>;
  anchor: string | null;
}
export const useStepsUi = create<StepsUi>(() => ({ renaming: null, toggles: {}, anchor: null }));

export async function applyOps(docId: string, ops: SeqEditOp[], label: string): Promise<boolean> {
  if (!ops.length) return true;
  const r = await window.sq.doc.apply(docId, ops, label);
  if (!r.ok) notify(r.error ?? `${label} failed.`);
  return r.ok;
}

export function current() {
  const s = useDocs.getState();
  const docId = s.selection.docId;
  const doc = docId ? s.docs[docId] : undefined;
  const seq = doc?.sequences.find((q) => q.name === s.selection.sequence) ?? doc?.sequences[0];
  return { docId, doc, seq, selection: s.selection };
}

/** Where a new step goes: above (or below) the current step, else at the end of the current group. */
export function insertionPoint(where: 'above' | 'below' = 'below'): { group: StepGroupName; index: number } | null {
  const { seq, selection } = current();
  if (!seq) return null;
  const { group, indices } = orderedSelection(seq, selection.stepIds);
  if (group && indices.length) return { group, index: where === 'above' ? indices[0] : indices[indices.length - 1] + 1 };
  const g = selection.group ?? 'Main';
  return { group: g, index: groupSteps(seq, g).length };
}

export async function insertSteps(steps: StepDoc[], group: StepGroupName, index: number, label = 'Insert Step'): Promise<void> {
  const { docId, seq } = current();
  if (!docId || !seq || !steps.length) return;
  if (await applyOps(docId, [{ op: 'insertSteps', seq: seq.name, group, index, steps }], label)) {
    useDocs.getState().select({ group, stepIds: steps.map((s) => s.id) });
    expandGroup(docId, seq.name, group);
  }
}

export function expandGroup(docId: string, seqName: string, group: StepGroupName): void {
  const key = `${docId}/${seqName}`;
  useStepsUi.setState((s) => ({ toggles: { ...s.toggles, [key]: { ...s.toggles[key], [group]: true } } }));
}

// ---- clipboard ----

let clip: StepDoc[] | null = null;

export function selectedSteps(): StepDoc[] {
  const { seq, selection } = current();
  return seq ? orderedSelection(seq, selection.stepIds).steps : [];
}

export function copySteps(): void {
  const steps = selectedSteps();
  if (!steps.length) return;
  clip = structuredClone(steps);
  void navigator.clipboard?.writeText(stepsToText(steps)).catch(() => undefined);
}

export async function cutSteps(): Promise<void> {
  copySteps();
  await deleteSteps('Cut');
}

export async function pasteSteps(): Promise<void> {
  let source = clip;
  if (!source) {
    const text = await navigator.clipboard?.readText().catch(() => '');
    source = text ? stepsFromText(text) : null;
  }
  const { seq } = current();
  const at = insertionPoint('below');
  if (!source || !seq || !at) return;
  const copies = cloneSteps(source);
  const names = stepNames(seq);
  for (const c of copies) { c.name = uniqueName(c.name, names); names.push(c.name); }
  await insertSteps(copies, at.group, at.index, 'Paste');
}

export function canPaste(): true | string {
  if (!current().seq) return 'No sequence is open.';
  return clip ? true : 'The clipboard holds no steps.';
}

export async function deleteSteps(label = 'Delete'): Promise<void> {
  const { docId, selection } = current();
  if (!docId || !selection.stepIds.length) return;
  if (await applyOps(docId, [{ op: 'deleteSteps', stepIds: selection.stepIds }], label))
    useDocs.getState().select({ stepIds: [] });
}

export function selectAll(): void {
  const { seq, selection } = current();
  if (!seq) return;
  const g = selection.group ?? 'Main';
  useDocs.getState().select({ group: g, stepIds: groupSteps(seq, g).map((s) => s.id) });
}

export async function renameStep(stepId: string, name: string): Promise<void> {
  const { docId } = current();
  const n = name.trim();
  if (!docId || !n) return;
  await applyOps(docId, [{ op: 'renameStep', stepId, name: n }], 'Rename Step');
}

export async function setRunMode(mode: RunMode): Promise<void> {
  const { docId, selection } = current();
  if (!docId || !selection.stepIds.length) return;
  await applyOps(docId, selection.stepIds.map((stepId) => ({ op: 'setStepSettings', stepId, settings: { runMode: mode } })), 'Run Mode');
}

export async function editComment(): Promise<void> {
  const steps = selectedSteps();
  const { docId } = current();
  if (!docId || steps.length !== 1) return;
  const text = await promptText('Edit Comment', 'Comment', steps[0].comment ?? '');
  if (text === undefined) return;
  await applyOps(docId, [{ op: 'setStepComment', stepId: steps[0].id, comment: text }], 'Edit Comment');
}

// ---- blocks and subsequences ----

/** A flow step from the registry, or a bare step of that type when the steps lane has not registered it. */
export function makeFlowStep(type: string): StepDoc {
  return getStepType(type)?.create() ?? newStep(type, type === 'DoWhile' ? 'Do While' : type === 'ForEach' ? 'For Each' : type, { settings: { ...newStep(type, type).settings, recordResult: false } });
}

export async function surround(kind: SurroundKind): Promise<void> {
  const { docId, seq, selection } = current();
  if (!docId || !seq) return;
  try {
    await applyOps(docId, surroundOps(seq, selection.stepIds, kind, makeFlowStep), `Surround with ${kind}`);
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}

export async function newSubsequenceFromSelection(): Promise<void> {
  const { docId, doc, selection } = current();
  if (!docId || !doc || !selection.stepIds.length) return;
  const name = await promptText('New Subsequence from Steps', 'Sequence name', uniqueSequenceName(doc, 'Subsequence'),
    (v) => (doc.sequences.some((s) => s.name === v) ? `A sequence named "${v}" already exists.` : undefined));
  if (!name) return;
  try {
    const ops = createSubsequenceFromSteps(doc, selection.stepIds, name);
    const refs = stepVariableRefs(selectedSteps());
    if (await applyOps(docId, ops, 'New Subsequence from Steps')) {
      const call = ops.find((o): o is Extract<SeqEditOp, { op: 'insertSteps' }> => o.op === 'insertSteps');
      useDocs.getState().select({ stepIds: call ? call.steps.map((s) => s.id) : [] });
      const vars = [...refs.locals.map((l) => `Locals.${l}`), ...refs.parameters.map((p) => `Parameters.${p}`)];
      if (vars.length) notify(`The new sequence refers to ${vars.join(', ')}. Add them to it as parameters or locals.`);
    }
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}

// ---- sequences ----

export async function newSequenceInFile(kind: SequenceKind = 'Normal'): Promise<void> {
  const { docId, doc } = current();
  if (!docId || !doc) return;
  const baseName = kind === 'ExecutionEntryPoint' ? 'ExecutionEntryPoint' : kind === 'ConfigurationEntryPoint' ? 'ConfigureEntryPoint' : 'Sequence';
  const title = kind === 'ExecutionEntryPoint' ? 'New Execution Entry Point' : kind === 'ConfigurationEntryPoint' ? 'New Configuration Entry Point' : 'New Sequence';
  const name = await promptText(title, 'Name', uniqueSequenceName(doc, baseName),
    (v) => (doc.sequences.some((s) => s.name === v) ? `A sequence named "${v}" already exists.` : undefined));
  if (!name) return;
  const kinds: SequenceKind[] = ['Normal', 'Callback', 'ExecutionEntryPoint', 'ConfigurationEntryPoint'];
  const seq = newSequence(name, { kind });
  if (kind !== 'Normal') {
    seq.props.fields = [...(seq.props.fields ?? []), { name: 'RTS', kind: 'Container', flags: 0, fields: [{ name: 'Type', kind: 'Number', flags: 0, value: kinds.indexOf(kind) }] }];
  }
  if (await applyOps(docId, [{ op: 'addSequence', sequence: seq }], title))
    useDocs.getState().select({ docId, sequence: name, stepIds: [] });
}

export async function addSequenceCopy(seq: SequenceDoc): Promise<void> {
  const { docId } = current();
  if (!docId) return;
  if (await applyOps(docId, [{ op: 'addSequence', sequence: seq }], 'Insert Sequence'))
    useDocs.getState().select({ sequence: seq.name, stepIds: [] });
}

export async function renameSequence(name: string): Promise<void> {
  const { docId, doc } = current();
  if (!docId || !doc) return;
  const newName = await promptText('Rename Sequence', 'Name', name,
    (v) => (v !== name && doc.sequences.some((s) => s.name === v) ? `A sequence named "${v}" already exists.` : undefined));
  if (!newName || newName === name) return;
  if (await applyOps(docId, [{ op: 'renameSequence', name, newName }], 'Rename Sequence'))
    if (useDocs.getState().selection.sequence === name) useDocs.getState().select({ sequence: newName });
}

export async function deleteSequence(name: string): Promise<void> {
  const { docId, doc } = current();
  if (!docId || !doc) return;
  if (doc.sequences.length <= 1) { notify('A sequence file keeps at least one sequence.'); return; }
  if (await applyOps(docId, [{ op: 'deleteSequence', name }], 'Delete Sequence')) {
    const next = useDocs.getState().docs[docId]?.sequences[0]?.name ?? null;
    if (useDocs.getState().selection.sequence === name) useDocs.getState().select({ sequence: next, stepIds: [] });
  }
}

export { stepsToText };
