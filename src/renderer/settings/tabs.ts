// Which tabs Step Settings shows for a step: Module (when the type calls code), the type's edit tabs from
// the step registry, then Properties. When the steps lane has not registered a type, a fallback table
// keyed by the TestStand type name keeps the pane useful.
import type { StepDoc } from '../../shared/model/doc';
import type { FlowKind, StepTypeInfo } from '../../shared/steps/contracts';
import { getStepType } from '../../shared/steps/registry';

export type EditorKind =
  | 'numericLimits' | 'multiLimits' | 'stringLimits' | 'dataSource' | 'messagePopup' | 'callExecutable'
  | 'flow' | 'label' | 'statement' | 'can' | 'uds' | 'xcp' | 'featureCall' | 'generic';

export interface EditTab { id: string; label: string; editor: EditorKind }

const FALLBACK: Record<string, string[]> = {
  NumericLimitTest: ['Limits', 'Data Source'],
  MultiNumericLimitTest: ['Limits', 'Data Source'],
  MultipleNumericLimitTest: ['Limits', 'Data Source'],
  StringValueTest: ['Limits', 'Data Source'],
  PassFailTest: ['Data Source'],
  MessagePopup: ['Text and Buttons', 'Options', 'Layout'],
  CallExecutable: ['Call Settings', 'Wait Options', 'Standard Input', 'Standard Output/Error'],
  Label: ['Label'],
  Statement: ['Expression'],
};

const MODULE_TYPES = new Set(['Action', 'NumericLimitTest', 'MultiNumericLimitTest', 'MultipleNumericLimitTest', 'StringValueTest', 'PassFailTest', 'SequenceCall']);

/** Flow kind of a step, from the registry or the TestStand type name (NI_Flow_If -> If). */
export function flowKindOf(step: StepDoc, info?: StepTypeInfo): FlowKind | undefined {
  if (info?.flow) return info.flow;
  const t = step.type.replace(/^NI_Flow_/, '').replace(/^NI_/, '');
  const kinds: FlowKind[] = ['If', 'ElseIf', 'Else', 'For', 'ForEach', 'While', 'DoWhile', 'Break', 'Continue', 'Select', 'Case', 'Goto', 'End'];
  return kinds.find((k) => k.toLowerCase() === t.toLowerCase());
}

const FLOW_TAB: Partial<Record<FlowKind, string>> = {
  If: 'If Condition', ElseIf: 'Else If Condition', For: 'For Loop', ForEach: 'For Each Loop', While: 'While Loop',
  DoWhile: 'Do While Loop', Select: 'Select', Case: 'Case', Goto: 'Destination',
};

function editorFor(step: StepDoc, tab: string, flow: FlowKind | undefined): EditorKind {
  const t = tab.toLowerCase();
  const type = step.type.toLowerCase();
  if (flow && (FLOW_TAB[flow]?.toLowerCase() === t || t.includes('condition') || t.includes('loop') || t === 'select' || t === 'case' || t === 'destination')) return 'flow';
  if (t === 'limits') return type.includes('multi') ? 'multiLimits' : type.includes('string') ? 'stringLimits' : 'numericLimits';
  if (t === 'data source') return 'dataSource';
  if (type === 'messagepopup' || ['text and buttons', 'options', 'layout'].includes(t)) return 'messagePopup';
  if (type === 'callexecutable' || ['call settings', 'wait options'].includes(t) || t.startsWith('standard ')) return 'callExecutable';
  if (t === 'label') return 'label';
  if (t === 'expression' && type === 'statement') return 'statement';
  if (t === 'can settings') return 'can';
  if (t === 'uds settings') return 'uds';
  if (t === 'xcp settings') return 'xcp';
  if (t === 'feature call') return 'featureCall';
  return 'generic';
}

export interface StepTabs { module: boolean; edit: EditTab[]; info?: StepTypeInfo; flow?: FlowKind }

export function tabsFor(step: StepDoc): StepTabs {
  const info = getStepType(step.type);
  const flow = flowKindOf(step, info);
  let names = info?.editTabs ?? FALLBACK[step.type] ?? [];
  if (!info && flow && FLOW_TAB[flow]) names = [FLOW_TAB[flow]!];
  names = names.filter((n) => !/^(module|properties)$/i.test(n));
  const module = info ? info.usesModule : MODULE_TYPES.has(step.type) || (step.adapter !== 'None' && !flow);
  return {
    module,
    info,
    flow,
    edit: names.map((n) => ({ id: `edit:${n}`, label: n, editor: editorFor(step, n, flow) })),
  };
}
