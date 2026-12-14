// Flow-control structure of a step group, shared by the analyzer, the documentation generator and the
// deployment analysis. The step type registry says which flow kind a type has; files from TestStand name the
// built-in flow types NI_Flow_*, so those names are known here too in case the registry does not list them.
import type { StepDoc } from '../../shared/model/doc';
import type { FlowKind } from '../../shared/steps/contracts';
import { getStepType } from '../../shared/steps/registry';

const BY_NAME: Record<string, FlowKind> = {
  if: 'If', elseif: 'ElseIf', else: 'Else', for: 'For', foreach: 'ForEach', while: 'While', dowhile: 'DoWhile',
  break: 'Break', continue: 'Continue', select: 'Select', case: 'Case', goto: 'Goto', end: 'End',
};

export function flowKind(step: StepDoc): FlowKind | undefined {
  const info = getStepType(step.type);
  if (info?.flow) return info.flow;
  const n = step.type.replace(/^NI_Flow_/i, '').replace(/[\s_]/g, '').toLowerCase();
  return BY_NAME[n];
}

export const OPENERS: FlowKind[] = ['If', 'For', 'ForEach', 'While', 'DoWhile', 'Select', 'Case'];
export const LOOPS: FlowKind[] = ['For', 'ForEach', 'While', 'DoWhile'];

export interface BlockProblem { stepId: string; stepName: string; message: string }

export interface BlockInfo {
  /** For each step id: the ids of the opener steps that enclose it, outermost first. */
  path: Map<string, string[]>;
  /** Display depth per step id (End and ElseIf/Else sit at their opener's depth). */
  depth: Map<string, number>;
  problems: BlockProblem[];
}

/** Walks a step group like the engine does and reports every block structure problem. */
export function blockStructure(steps: StepDoc[]): BlockInfo {
  const stack: { kind: FlowKind; step: StepDoc }[] = [];
  const path = new Map<string, string[]>();
  const depth = new Map<string, number>();
  const problems: BlockProblem[] = [];
  const bad = (s: StepDoc, message: string) => problems.push({ stepId: s.id, stepName: s.name, message });
  const top = () => stack[stack.length - 1];
  for (const s of steps) {
    const k = flowKind(s);
    if (k === 'End') {
      if (!stack.length) bad(s, `"${s.name}" is an End step with no matching block start.`);
      else stack.pop();
      path.set(s.id, stack.map((b) => b.step.id));
      depth.set(s.id, stack.length);
      continue;
    }
    if (k === 'ElseIf' || k === 'Else') {
      const t = top();
      if (!t || (t.kind !== 'If' && t.kind !== 'ElseIf')) {
        bad(s, `"${s.name}" (${k}) must follow an If or Else If block.`);
      } else {
        stack.pop();
        stack.push({ kind: k, step: s });
      }
      path.set(s.id, stack.slice(0, -1).map((b) => b.step.id));
      depth.set(s.id, Math.max(0, stack.length - 1));
      continue;
    }
    if (k === 'Case') {
      const t = top();
      if (!t || t.kind !== 'Select') bad(s, `"${s.name}" (Case) must be directly inside a Select block.`);
    } else if (top()?.kind === 'Select') {
      bad(s, `"${s.name}" is inside a Select block but outside any Case.`);
    }
    if (k === 'Break' || k === 'Continue') {
      if (!stack.some((b) => LOOPS.includes(b.kind))) bad(s, `"${s.name}" (${k}) must be inside a loop.`);
    }
    path.set(s.id, stack.map((b) => b.step.id));
    depth.set(s.id, stack.length);
    if (k && OPENERS.includes(k)) stack.push({ kind: k, step: s });
  }
  for (const b of stack) bad(b.step, `"${b.step.name}" (${b.kind}) has no matching End step.`);
  return { path, depth, problems };
}
