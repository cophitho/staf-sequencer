// Block structure of a step group (Task 18): which End closes which If/loop/Select/Case, the Else If / Else
// chain of each If, block levels (TS.BlockLevel), and the analyzer checks: unbalanced End, missing End,
// Else without If, Case outside Select, and Goto into a block. A file with any of these still loads and
// runs (the steps behave as written); the diagnostics flag them.
import type { StepDoc } from '../shared/model/doc';
import { field } from '../shared/model/property';
import { FLOW_PROPS } from '../shared/steps/contracts';
import { getStepType } from '../shared/steps/catalog';

export interface BlockDiagnostic { stepId: string; index: number; message: string; severity: 'error' | 'warning' }

export interface BlockInfo {
  /** Opener index -> matching End index (-1 when the block has no End). */
  endOf: number[];
  /** End index -> opener index (-1 for an unbalanced End). */
  openerOf: number[];
  /** If / Else If index -> index of the next Else If, Else or End in its chain. */
  nextBranch: number[];
  /** Branch (Else If / Else / End of an If) -> the If that heads its chain. */
  chainHead: number[];
  /** Innermost enclosing opener of each step (-1 at the top level). */
  parent: number[];
  /** Block nesting level of each step (TS.BlockLevel). */
  level: number[];
  /** Select index -> its Case indices in order. */
  cases: Map<number, number[]>;
  diagnostics: BlockDiagnostic[];
}

const BUILTIN_OPENERS = new Set(['If', 'For', 'ForEach', 'While', 'DoWhile', 'Select', 'Case']);
export const LOOP_TYPES = new Set(['For', 'ForEach', 'While', 'DoWhile']);

/** True when the step type opens a block closed by End (built-ins and any registered type with opensBlock). */
export function opensBlock(type: string): boolean {
  return BUILTIN_OPENERS.has(type) || !!getStepType(type)?.opensBlock;
}

/** True for block types that loop back from their End (built-in loops plus registered loop types). */
export function isLoopType(type: string): boolean {
  if (LOOP_TYPES.has(type)) return true;
  // Block types of other lanes declare that they loop (StepTypeInfo.loops; their behaviour has .loop).
  return !!getStepType(type)?.loops;
}

const cache = new WeakMap<StepDoc[], BlockInfo>();

export function analyzeBlocks(steps: StepDoc[]): BlockInfo {
  const hit = cache.get(steps);
  if (hit) return hit;
  const n = steps.length;
  const info: BlockInfo = {
    endOf: new Array(n).fill(-1), openerOf: new Array(n).fill(-1), nextBranch: new Array(n).fill(-1),
    chainHead: new Array(n).fill(-1), parent: new Array(n).fill(-1), level: new Array(n).fill(0),
    cases: new Map(), diagnostics: [],
  };
  const stack: number[] = [];
  const lastBranch = new Map<number, number>();
  const diag = (i: number, message: string, severity: 'error' | 'warning' = 'error') =>
    info.diagnostics.push({ stepId: steps[i].id, index: i, message, severity });

  for (let i = 0; i < n; i++) {
    const t = steps[i].type;
    const top = stack.length ? stack[stack.length - 1] : -1;
    if (t === 'ElseIf' || t === 'Else') {
      info.parent[i] = top;
      info.level[i] = Math.max(0, stack.length - 1);
      if (top < 0 || steps[top].type !== 'If') { diag(i, `${t === 'Else' ? 'Else' : 'Else If'} step has no matching If.`); continue; }
      const prev = lastBranch.get(top) ?? top;
      if (prev !== top && steps[prev].type === 'Else') diag(i, `${t === 'Else' ? 'Else' : 'Else If'} step follows an Else.`);
      info.nextBranch[prev] = i;
      info.chainHead[i] = top;
      lastBranch.set(top, i);
      continue;
    }
    if (t === 'End') {
      if (top < 0) {
        info.parent[i] = -1;
        info.level[i] = 0;
        diag(i, 'End step has no matching block.');
        continue;
      }
      stack.pop();
      info.openerOf[i] = top;
      info.endOf[top] = i;
      info.parent[i] = top;
      info.level[i] = stack.length;
      if (steps[top].type === 'If') {
        info.nextBranch[lastBranch.get(top) ?? top] = i;
        info.chainHead[i] = top;
      }
      continue;
    }
    info.parent[i] = top;
    info.level[i] = stack.length;
    if (opensBlock(t)) {
      if (t === 'Case') {
        if (top < 0 || steps[top].type !== 'Select') diag(i, 'Case step is not directly inside a Select.');
        else info.cases.set(top, [...(info.cases.get(top) ?? []), i]);
      }
      stack.push(i);
    }
  }
  for (const o of stack) diag(o, `${steps[o].type} step has no matching End.`);
  cache.set(steps, info);
  return info;
}

/** True when opener `o`'s block contains index `i` (an unterminated block runs to the end of the group). */
function contains(info: BlockInfo, o: number, i: number, n: number): boolean {
  const end = info.endOf[o] >= 0 ? info.endOf[o] : n;
  return i > o && i < end;
}

function targetOf(step: StepDoc): string | undefined {
  const t = field(step.props, FLOW_PROPS.target)?.value;
  return typeof t === 'string' && t ? t : undefined;
}

/**
 * Analyzer checks for one step group: the block diagnostics plus Goto targets (Goto steps and Goto post
 * actions). Jumping into a block skips its head (the If test, the loop initialisation), so it is an error.
 */
export function validateBlocks(steps: StepDoc[]): BlockDiagnostic[] {
  const info = analyzeBlocks(steps);
  const out = [...info.diagnostics];
  const n = steps.length;
  const check = (from: number, targetId: string, what: string) => {
    const to = steps.findIndex((s) => s.id === targetId);
    if (to < 0) { out.push({ stepId: steps[from].id, index: from, message: `${what} target is not in this step group.`, severity: 'error' }); return; }
    for (let o = 0; o < n; o++) {
      if (!opensBlock(steps[o].type)) continue;
      if (contains(info, o, to, n) && !contains(info, o, from, n) && o !== from) {
        out.push({ stepId: steps[from].id, index: from, message: `${what} jumps into the ${steps[o].type} block that starts at "${steps[o].name}".`, severity: 'error' });
        return;
      }
    }
  };
  steps.forEach((s, i) => {
    if (s.type === 'Goto') {
      const t = targetOf(s);
      if (!t) out.push({ stepId: s.id, index: i, message: 'Goto step has no destination.', severity: 'error' });
      else check(i, t, 'Goto');
    }
    for (const pa of [s.settings.onPass, s.settings.onFail]) if (pa.kind === 'goto') check(i, pa.stepId, 'Post action Goto');
  });
  return out;
}

/** What flow-control behaviours get through StepExec.flow. */
export interface FlowContext {
  index: number;
  steps: StepDoc[];
  blocks: BlockInfo;
  /** Per-invocation, per-group state keyed by step index (loop counters, chosen branches). */
  state: Map<number, unknown>;
  /** True when the step was reached from its block's End or a Continue (loop re-entry). */
  reentry: boolean;
  /** Sets the index of the next step to run. Past the last step ends the group. */
  jump(next: number): void;
  /** Tells a loop head it is being re-entered from its End or a Continue. */
  markReentry(index: number): void;
}
