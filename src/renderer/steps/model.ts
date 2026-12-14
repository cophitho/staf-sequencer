// Pure logic behind the Steps grid (Task 42): rows with groups, comments and block indentation, the
// DESCRIPTION and SETTINGS columns, drop targets, clipboard clones, Surround Selection, unique names.
// No React and no window here, so vitest covers it directly.
import type { SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { newId } from '../../shared/model/factory';
import { field, type PropertyObject } from '../../shared/model/property';
import { blockStructure, flowOf } from '../../shared/ops/blocks';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { FLOW_PROPS, type FlowKind } from '../../shared/steps/contracts';
import { getStepType } from '../../shared/steps/registry';

export const groupSteps = (seq: SequenceDoc, g: StepGroupName): StepDoc[] =>
  g === 'Setup' ? seq.setup : g === 'Main' ? seq.main : seq.cleanup;

export type Row =
  | { kind: 'group'; key: string; group: StepGroupName; count: number; expanded: boolean }
  | { kind: 'comment'; key: string; group: StepGroupName; stepId: string; index: number; depth: number; text: string }
  | { kind: 'step'; key: string; group: StepGroupName; step: StepDoc; index: number; depth: number; flow?: FlowKind; error?: string }
  | { kind: 'endGroup'; key: string; group: StepGroupName }
  | { kind: 'insertHere'; key: string; group: StepGroupName };

/** Groups start expanded when they hold steps; Main always does (key/01: Setup (0) and Cleanup (0) closed). */
export function isExpanded(seq: SequenceDoc, g: StepGroupName, toggles: Partial<Record<StepGroupName, boolean>>): boolean {
  return toggles[g] ?? (g === 'Main' || groupSteps(seq, g).length > 0);
}

export function buildRows(seq: SequenceDoc, toggles: Partial<Record<StepGroupName, boolean>> = {}): Row[] {
  const rows: Row[] = [];
  for (const g of STEP_GROUPS) {
    const steps = groupSteps(seq, g);
    const expanded = isExpanded(seq, g, toggles);
    rows.push({ kind: 'group', key: `g:${g}`, group: g, count: steps.length, expanded });
    if (!expanded) continue;
    if (steps.length === 0) rows.push({ kind: 'insertHere', key: `i:${g}`, group: g });
    const { blocks, errors } = blockStructure(steps);
    const errorBy = new Map(errors.map((e) => [e.index, e.message]));
    steps.forEach((step, index) => {
      const depth = blocks[index]?.depth ?? 0;
      if (step.comment)
        step.comment.split(/\r?\n/).forEach((line, k) =>
          rows.push({ kind: 'comment', key: `c:${step.id}:${k}`, group: g, stepId: step.id, index, depth, text: line }));
      rows.push({ kind: 'step', key: `s:${step.id}`, group: g, step, index, depth, flow: blocks[index]?.flow, error: errorBy.get(index) });
    });
    rows.push({ kind: 'endGroup', key: `e:${g}`, group: g });
  }
  return rows;
}

/** Where a drop on a row inserts: the group and the index in it. */
export function dropTarget(row: Row, upperHalf: boolean, seq: SequenceDoc): { group: StepGroupName; index: number } {
  switch (row.kind) {
    case 'group': return { group: row.group, index: upperHalf ? 0 : 0 };
    case 'comment': return { group: row.group, index: row.index };
    case 'step': return { group: row.group, index: upperHalf ? row.index : row.index + 1 };
    case 'endGroup':
    case 'insertHere': return { group: row.group, index: groupSteps(seq, row.group).length };
  }
}

// ---- columns ----

const str = (p: PropertyObject | undefined): string => (p && p.value !== undefined && p.value !== null ? String(p.value) : '');
const prop = (step: StepDoc, path: string): PropertyObject | undefined => {
  let cur: PropertyObject | undefined = step.props;
  for (const seg of path.split('.')) cur = cur ? field(cur, seg) : undefined;
  return cur;
};
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

const COMPARISONS: Record<string, (lo: string, hi: string) => string> = {
  EQ: (lo) => `x == ${lo}`, NE: (lo) => `x != ${lo}`, GT: (lo) => `x > ${lo}`, GE: (lo) => `x >= ${lo}`,
  LT: (lo) => `x < ${lo}`, LE: (lo) => `x <= ${lo}`,
  GTLT: (lo, hi) => `${lo} < x < ${hi}`, GELE: (lo, hi) => `${lo} <= x <= ${hi}`, GELT: (lo, hi) => `${lo} <= x < ${hi}`,
  GTLE: (lo, hi) => `${lo} < x <= ${hi}`, LTGT: (lo, hi) => `x < ${lo} or x > ${hi}`, LEGE: (lo, hi) => `x <= ${lo} or x >= ${hi}`,
  LEGT: (lo, hi) => `x <= ${lo} or x > ${hi}`, LTGE: (lo, hi) => `x < ${lo} or x >= ${hi}`, LOG: () => 'No Comparison',
};

/** The module part of a description: the file, and the function or class when there is one. */
export function moduleSummary(step: StepDoc): string {
  const m = step.module;
  if (!m) return '';
  if (m.adapter === 'Sequence' || step.type === 'SequenceCall') {
    const where = m.seqCall?.useCurrentFile !== false && !m.path ? '<Current File>' : base(m.path ?? m.seqCall?.fileExpr ?? '');
    return `Call ${m.entry || m.seqCall?.sequenceExpr || '<None>'} in ${where}`;
  }
  const file = m.path ? base(m.path) : '';
  const member = [m.className, m.entry ?? m.member].filter(Boolean).join('.');
  if (file && member) return `${file} > ${member}`;
  return file || member;
}

/** The DESCRIPTION column (key/01: "Numeric Limit Test, 0 < x < 10, microseconds, Video Test.vi"). */
export function describeStep(step: StepDoc): string {
  const info = getStepType(step.type);
  const { flow } = flowOf(step);
  switch (flow) {
    case 'If': case 'ElseIf': case 'While': case 'DoWhile':
      return str(prop(step, FLOW_PROPS.condition));
    case 'For': {
      if (prop(step, FLOW_PROPS.useCustomLoop)?.value === true)
        return [prop(step, FLOW_PROPS.init), prop(step, FLOW_PROPS.condition), prop(step, FLOW_PROPS.increment)].map(str).join('; ');
      const n = str(prop(step, FLOW_PROPS.numLoops));
      const v = str(prop(step, FLOW_PROPS.loopVariable));
      return n ? `${n} iterations${v ? `, ${v}` : ''}` : '';
    }
    case 'ForEach': return str(prop(step, FLOW_PROPS.arrayExpr));
    case 'Select': return str(prop(step, FLOW_PROPS.item));
    case 'Case': return prop(step, FLOW_PROPS.isDefault)?.value === true ? 'Default' : str(prop(step, FLOW_PROPS.item));
    case 'Goto': return str(prop(step, FLOW_PROPS.target)) ? 'Goto step' : '';
    case 'Else': case 'End': case 'Break': case 'Continue': return '';
    default: break;
  }
  if (step.type === 'Statement') return step.settings.postExpression;
  if (step.type === 'SequenceCall') return moduleSummary(step);
  const parts = [info?.displayName ?? step.type];
  const comp = str(prop(step, 'Comp'));
  if (step.type === 'NumericLimitTest' && comp) {
    const f = COMPARISONS[comp];
    if (f) parts.push(f(str(prop(step, 'Limits.Low')), str(prop(step, 'Limits.High'))));
    const units = str(prop(step, 'Result.Units'));
    if (units) parts.push(units);
  }
  if (step.type === 'StringValueTest') {
    const s = str(prop(step, 'Limits.String'));
    if (s) parts.push(`"${s}"`);
  }
  const mod = moduleSummary(step);
  if (mod) parts.push(mod);
  return parts.join(',  ');
}

/** The SETTINGS column: every setting that differs from the step's defaults (key/06). */
export function settingsSummary(step: StepDoc): string {
  const s = step.settings;
  const out: string[] = [];
  if (s.runMode !== 'Normal') out.push(s.runMode === 'ForcePass' ? 'Force Pass' : s.runMode === 'ForceFail' ? 'Force Fail' : 'Skip');
  if (s.precondition) out.push('Precondition');
  if (s.preExpression) out.push('Pre Expression');
  if (s.postExpression && step.type !== 'Statement') out.push('Post Expression');
  if (s.statusExpression) out.push('Status Expression');
  if (s.looping.type !== 'None') out.push('Loop');
  if (s.onPass.kind !== 'next' || s.onFail.kind !== 'next') out.push('Post Action');
  if (s.ignoreRunTimeErrors) out.push('Ignore Run-Time Errors');
  if (s.lock && s.lock.lockType !== 'none') out.push('Lock');
  if (s.batchSync && s.batchSync !== 'none') out.push('Batch Synchronization');
  if (s.switching && s.switching.routes.length) out.push('Switching');
  if (s.requirements.length) out.push('Requirements');
  if (s.additionalResults.length) out.push('Additional Results');
  const m = step.module;
  if (m?.loadOption && m.loadOption !== 'preload') out.push('Load Option');
  if (m?.unloadOption && m.unloadOption !== 'withSequenceFile') out.push('Unload Option');
  const mode = m?.seqCall?.executionMode;
  if (mode === 'newThread') out.push('New Thread');
  if (mode === 'newExecution') out.push('New Execution');
  if (mode === 'remote') out.push('Remote Execution');
  return out.join(', ');
}

// ---- clipboard ----

/** Deep copies of steps with new unique ids; Goto targets inside the copied set follow their steps. */
export function cloneSteps(steps: StepDoc[]): StepDoc[] {
  const ids = new Map<string, string>();
  const copies = steps.map((s) => {
    const c = structuredClone(s);
    const id = newId();
    ids.set(s.id, id);
    c.id = id;
    return c;
  });
  for (const c of copies) {
    const t = field(c.props, FLOW_PROPS.target);
    if (t && typeof t.value === 'string' && ids.has(t.value)) t.value = ids.get(t.value)!;
    for (const pa of [c.settings.onPass, c.settings.onFail])
      if (pa.kind === 'goto' && ids.has(pa.stepId)) pa.stepId = ids.get(pa.stepId)!;
  }
  return copies;
}

const CLIP_PREFIX = 'TestSequencer.Steps:';
/** System clipboard text for steps (bigint tagged, since JSON has none). */
export function stepsToText(steps: StepDoc[]): string {
  return CLIP_PREFIX + JSON.stringify(steps, (_k, v) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v));
}
export function stepsFromText(text: string): StepDoc[] | null {
  if (!text.startsWith(CLIP_PREFIX)) return null;
  try {
    const v = JSON.parse(text.slice(CLIP_PREFIX.length), (_k, x) =>
      x && typeof x === 'object' && typeof x.$bigint === 'string' && Object.keys(x).length === 1 ? BigInt(x.$bigint) : x);
    return Array.isArray(v) && v.every((s) => s && typeof s.id === 'string' && typeof s.type === 'string') ? (v as StepDoc[]) : null;
  } catch {
    return null;
  }
}

// ---- names ----

/** "Numeric Limit Test", then "Numeric Limit Test 1", "... 2" when the name is taken in the sequence. */
export function uniqueName(baseName: string, taken: Iterable<string>): string {
  const set = new Set([...taken].map((n) => n.toLowerCase()));
  if (!set.has(baseName.toLowerCase())) return baseName;
  for (let i = 1; ; i++) if (!set.has(`${baseName} ${i}`.toLowerCase())) return `${baseName} ${i}`;
}

export function stepNames(seq: SequenceDoc): string[] {
  return [...seq.setup, ...seq.main, ...seq.cleanup].map((s) => s.name);
}

export function uniqueSequenceName(doc: SequenceFileDoc, baseName: string): string {
  const set = new Set(doc.sequences.map((s) => s.name));
  if (!set.has(baseName)) return baseName;
  for (let i = 1; ; i++) if (!set.has(`${baseName}${i}`)) return `${baseName}${i}`;
}

// ---- selection ----

/** Selected steps in grid order, with the group they share (or null when they span groups). */
export function orderedSelection(seq: SequenceDoc, ids: string[]): { steps: StepDoc[]; group: StepGroupName | null; indices: number[] } {
  const want = new Set(ids);
  const steps: StepDoc[] = [];
  const indices: number[] = [];
  const groups = new Set<StepGroupName>();
  for (const g of STEP_GROUPS)
    groupSteps(seq, g).forEach((s, i) => { if (want.has(s.id)) { steps.push(s); indices.push(i); groups.add(g); } });
  return { steps, group: groups.size === 1 ? [...groups][0] : null, indices };
}

/** Steps between two ids in grid order (Shift+click). */
export function rangeIds(rows: Row[], fromId: string, toId: string): string[] {
  const ids = rows.filter((r): r is Extract<Row, { kind: 'step' }> => r.kind === 'step').map((r) => r.step.id);
  const a = ids.indexOf(fromId);
  const b = ids.indexOf(toId);
  if (a < 0 || b < 0) return [toId];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// ---- Surround Selection With ----

export type SurroundKind = 'If' | 'For' | 'ForEach' | 'While' | 'DoWhile' | 'Select' | 'Case';

/** Makes a flow step from the registry, with a fallback for files opened before the steps lane registers. */
export type MakeStep = (type: string) => StepDoc;

/**
 * Ops that wrap contiguous selected steps in a block: opener before, End after (Select also adds a Case).
 * The End goes in first so the opener's index is still right.
 */
export function surroundOps(seq: SequenceDoc, stepIds: string[], kind: SurroundKind, make: MakeStep): SeqEditOp[] {
  const { group, indices } = orderedSelection(seq, stepIds);
  if (!group || indices.length === 0) throw new Error('Select steps from one step group.');
  const first = indices[0];
  const last = indices[indices.length - 1];
  if (last - first + 1 !== indices.length) throw new Error('Select steps that are next to each other.');
  const steps = groupSteps(seq, group);
  const { blocks } = blockStructure(steps);
  for (let i = first; i <= last; i++) {
    const b = blocks[i];
    if ((b.end !== undefined && (b.end < first || b.end > last)) || (b.opener !== undefined && (b.opener < first || b.opener > last)))
      throw new Error(`"${steps[i].name}" belongs to a block that is only partly selected. Select the whole block.`);
  }
  const openers = kind === 'Select' ? [make('Select'), make('Case')] : [make(kind)];
  const ends = openers.map(() => make('End'));
  return [
    { op: 'insertSteps', seq: seq.name, group, index: last + 1, steps: ends },
    { op: 'insertSteps', seq: seq.name, group, index: first, steps: openers },
  ];
}
