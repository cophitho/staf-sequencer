// Flow control step types (Task 15/18): If, Else If, Else, For, For Each, While, Do While, Break, Continue,
// Select, Case, Goto, End. Their properties use the FLOW_PROPS names (shared with the engine, files, editor
// and agent). The engine behaviours are in src/engine/steps/flow.ts. Sweep Loop belongs to the steps lane.
import { bool, expr, num, str, type PropertyObject } from '../../model/property';
import { FLOW_PROPS, type FlowKind, type StepTypeInfo } from '../contracts';
import { register } from '../catalog';
import { makeStep, setClassProps } from './core';
import { container } from '../../model/property';

interface FlowSpec {
  kind: FlowKind;
  displayName: string;
  opensBlock?: boolean;
  editTabs: string[];
  description: string;
  props: () => PropertyObject[];
}

const SPECS: FlowSpec[] = [
  { kind: 'If', displayName: 'If', opensBlock: true, editTabs: ['Conditions'], description: 'Runs the steps in its block when the condition is True.',
    props: () => [expr(FLOW_PROPS.condition, 'True')] },
  { kind: 'ElseIf', displayName: 'Else If', editTabs: ['Conditions'], description: 'Runs its steps when earlier conditions were False and this one is True.',
    props: () => [expr(FLOW_PROPS.condition, 'True')] },
  { kind: 'Else', displayName: 'Else', editTabs: [], description: 'Runs its steps when every earlier condition was False.', props: () => [] },
  { kind: 'For', displayName: 'For', opensBlock: true, editTabs: ['For Loop'], description: 'Repeats its block a fixed number of times or with a custom loop.',
    props: () => [
      bool(FLOW_PROPS.useCustomLoop, false), num(FLOW_PROPS.numLoops, 10), str(FLOW_PROPS.loopVariable, 'Locals.Loop'),
      expr(FLOW_PROPS.init, ''), expr(FLOW_PROPS.condition, ''), expr(FLOW_PROPS.increment, ''),
    ] },
  { kind: 'ForEach', displayName: 'For Each', opensBlock: true, editTabs: ['For Each Loop'], description: 'Repeats its block once for each element of an array.',
    props: () => [expr(FLOW_PROPS.arrayExpr, ''), str(FLOW_PROPS.iterationVariable, ''), str(FLOW_PROPS.offsetVariable, '')] },
  { kind: 'While', displayName: 'While', opensBlock: true, editTabs: ['Conditions'], description: 'Repeats its block while the condition is True.',
    props: () => [expr(FLOW_PROPS.condition, 'True')] },
  { kind: 'DoWhile', displayName: 'Do While', opensBlock: true, editTabs: ['Conditions'], description: 'Runs its block once, then repeats it while the condition is True.',
    props: () => [expr(FLOW_PROPS.condition, 'True')] },
  { kind: 'Break', displayName: 'Break', editTabs: [], description: 'Leaves the loop or Case it is in.', props: () => [] },
  { kind: 'Continue', displayName: 'Continue', editTabs: [], description: 'Starts the next iteration of the loop it is in.', props: () => [] },
  { kind: 'Select', displayName: 'Select', opensBlock: true, editTabs: ['Select'], description: 'Runs the first Case whose value matches the item.',
    props: () => [expr(FLOW_PROPS.item, '')] },
  { kind: 'Case', displayName: 'Case', opensBlock: true, editTabs: ['Case'], description: 'One branch of a Select.',
    props: () => [expr(FLOW_PROPS.item, ''), bool(FLOW_PROPS.isDefault, false)] },
  { kind: 'Goto', displayName: 'Goto', editTabs: ['Destination'], description: 'Jumps to another step in the same step group.',
    props: () => [str(FLOW_PROPS.target, '')] },
  { kind: 'End', displayName: 'End', editTabs: [], description: 'Closes the block an If, loop, Select or Case opened.', props: () => [] },
];

export const FLOW_TYPES: StepTypeInfo[] = SPECS.map((s) => ({
  type: s.kind,
  displayName: s.displayName,
  category: 'Flow Control',
  usesModule: false,
  flow: s.kind,
  opensBlock: s.opensBlock,
  editTabs: s.editTabs,
  description: s.description,
  // Flow control steps record no result by default, as in TestStand.
  create: (name = s.displayName) => makeStep(s.kind, name, s.props(), { recordResult: false }),
}));

for (const s of SPECS) setClassProps(s.kind, container('ClassProps', [str('FlowKind', s.kind)]));

register(...FLOW_TYPES);
