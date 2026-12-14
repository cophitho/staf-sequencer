// Block structure of a step group: nesting depth and If/For/While/Select/Case ... End matching. Derived,
// never stored (StepDoc note). The editor grid indents with it, the engine jumps with it, the analyzer and
// subsequence extraction validate with it.
import type { StepDoc } from '../model/doc';
import type { FlowKind, StepTypeInfo } from '../steps/contracts';
import { getStepType } from '../steps/registry';

export type FlowLookup = (type: string) => Pick<StepTypeInfo, 'flow' | 'opensBlock'> | undefined;

/**
 * TestStand's flow-control step type names as they appear in files, used when the registry has no entry
 * for a step's type (a file opened before the steps lane registers them, or a test).
 * TODO(Task 8): confirm the names against probe files.
 */
const FILE_FLOW_TYPES: Record<string, { flow: FlowKind; opensBlock?: boolean }> = {
  NI_Flow_If: { flow: 'If', opensBlock: true },
  NI_Flow_ElseIf: { flow: 'ElseIf' },
  NI_Flow_Else: { flow: 'Else' },
  NI_Flow_For: { flow: 'For', opensBlock: true },
  NI_Flow_ForEach: { flow: 'ForEach', opensBlock: true },
  NI_Flow_While: { flow: 'While', opensBlock: true },
  NI_Flow_DoWhile: { flow: 'DoWhile', opensBlock: true },
  NI_Flow_Break: { flow: 'Break' },
  NI_Flow_Continue: { flow: 'Continue' },
  NI_Flow_Select: { flow: 'Select', opensBlock: true },
  NI_Flow_Case: { flow: 'Case', opensBlock: true },
  NI_Flow_Goto: { flow: 'Goto' },
  NI_Flow_End: { flow: 'End' },
};

export function flowOf(step: StepDoc, lookup: FlowLookup = getStepType): { flow?: FlowKind; opensBlock: boolean } {
  const info = lookup(step.type) ?? FILE_FLOW_TYPES[step.type];
  return { flow: info?.flow, opensBlock: !!info?.opensBlock };
}

export interface BlockInfo {
  /** Indent level in the grid: 0 at the top of the group. */
  depth: number;
  flow?: FlowKind;
  /** For an opener (If, For, Case...): index of its End. */
  end?: number;
  /** For ElseIf, Else and End: index of the step that opened the block. */
  opener?: number;
}

export interface BlockError { index: number; stepId: string; message: string }

export interface BlockStructure { blocks: BlockInfo[]; errors: BlockError[] }

const LOOPS: FlowKind[] = ['For', 'ForEach', 'While', 'DoWhile'];

/** Computes nesting and matching for one step group. Never throws; problems come back in `errors`. */
export function blockStructure(steps: StepDoc[], lookup: FlowLookup = getStepType): BlockStructure {
  const blocks: BlockInfo[] = [];
  const errors: BlockError[] = [];
  const stack: number[] = [];
  const elseSeen = new Set<number>();
  const err = (i: number, message: string) => errors.push({ index: i, stepId: steps[i].id, message });
  const flows = steps.map((s) => flowOf(s, lookup));

  steps.forEach((step, i) => {
    const { flow, opensBlock } = flows[i];
    const top = stack.length ? stack[stack.length - 1] : undefined;
    if (flow === 'End') {
      if (top === undefined) {
        err(i, `"${step.name}" has no block to end.`);
        blocks.push({ depth: 0, flow });
        return;
      }
      stack.pop();
      blocks[top].end = i;
      blocks.push({ depth: blocks[top].depth, flow, opener: top });
      return;
    }
    if (flow === 'ElseIf' || flow === 'Else') {
      if (top === undefined || flows[top].flow !== 'If') {
        err(i, `"${step.name}" must be inside an If block.`);
        blocks.push({ depth: stack.length, flow });
        return;
      }
      if (elseSeen.has(top)) err(i, `"${step.name}" comes after the Else of its If block.`);
      if (flow === 'Else') elseSeen.add(top);
      blocks.push({ depth: blocks[top].depth, flow, opener: top });
      return;
    }
    if (flow === 'Case' && (top === undefined || flows[top].flow !== 'Select'))
      err(i, `"${step.name}" must be directly inside a Select block.`);
    if (flow === 'Break' || flow === 'Continue') {
      const inside = stack.map((k) => flows[k].flow);
      const ok = flow === 'Break'
        ? inside.some((f) => LOOPS.includes(f!) || f === 'Case')
        : inside.some((f) => LOOPS.includes(f!));
      if (!ok) err(i, `"${step.name}" must be inside a loop${flow === 'Break' ? ' or a Case' : ''}.`);
    }
    blocks.push({ depth: stack.length, flow });
    if (opensBlock) stack.push(i);
  });
  for (const k of stack) err(k, `"${steps[k].name}" has no matching End.`);
  return { blocks, errors };
}
