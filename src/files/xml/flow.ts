// Flow-control steps as files spell them. Their data lives in Step.<FLOW_PROPS name> (contracts.ts): the
// reader keeps those members verbatim in step.props, and never reads the importer's old guesses (`Expr`,
// `Iterations`), which TestStand does not write.
import type { StepDoc } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import { FLOW_PROPS, type FlowKind } from '../../shared/steps/contracts';
import { get } from './props';

/**
 * File step type name -> flow kind. NI_Flow_For and NI_Flow_End appear in our hand-written file-grammar
 * fixture; the other NI_Flow_* names follow the same pattern and are UNVERIFIED (Task 8). The bare names are
 * what the older Prop grammar fixtures use.
 */
export const FLOW_TYPES: Record<string, FlowKind> = {
  NI_Flow_If: 'If', NI_Flow_ElseIf: 'ElseIf', NI_Flow_Else: 'Else', NI_Flow_End: 'End',
  NI_Flow_For: 'For', NI_Flow_ForEach: 'ForEach', NI_Flow_While: 'While', NI_Flow_DoWhile: 'DoWhile',
  NI_Flow_Break: 'Break', NI_Flow_Continue: 'Continue', NI_Flow_Select: 'Select', NI_Flow_Case: 'Case',
  NI_Goto: 'Goto',
  If: 'If', ElseIf: 'ElseIf', Else: 'Else', End: 'End', For: 'For', ForEach: 'ForEach', While: 'While',
  DoWhile: 'DoWhile', Break: 'Break', Continue: 'Continue', Select: 'Select', Case: 'Case', Goto: 'Goto',
};

export const flowKindOf = (type: string): FlowKind | undefined => FLOW_TYPES[type];

export interface FlowData {
  kind: FlowKind;
  condition?: string;
  init?: string;
  increment?: string;
  useCustomLoop?: boolean;
  numLoops?: number | string;
  loopVariable?: string;
  arrayExpr?: string;
  iterationVariable?: string;
  offsetVariable?: string;
  item?: string;
  isDefault?: boolean;
  target?: string;
}

/** Typed view of a flow step's data, read from Step.<FLOW_PROPS name>. Undefined for other steps. */
export function flowData(step: StepDoc): FlowData | undefined {
  const kind = flowKindOf(step.type);
  if (!kind) return undefined;
  const out: FlowData = { kind };
  const p = step.props;
  const s = (name: string) => { const v = get(p, name)?.value; return v === undefined || v === null ? undefined : String(v); };
  const set = <K extends keyof FlowData>(k: K, v: FlowData[K] | undefined) => { if (v !== undefined) out[k] = v; };
  set('condition', s(FLOW_PROPS.condition));
  set('init', s(FLOW_PROPS.init));
  set('increment', s(FLOW_PROPS.increment));
  const custom = get(p, FLOW_PROPS.useCustomLoop)?.value;
  if (custom !== undefined && custom !== null) out.useCustomLoop = Boolean(custom);
  const nl: PropertyObject | undefined = get(p, FLOW_PROPS.numLoops);
  if (nl) out.numLoops = nl.kind === 'Number' ? Number(nl.value) : String(nl.value ?? '');
  set('loopVariable', s(FLOW_PROPS.loopVariable));
  set('arrayExpr', s(FLOW_PROPS.arrayExpr));
  set('iterationVariable', s(FLOW_PROPS.iterationVariable));
  set('offsetVariable', s(FLOW_PROPS.offsetVariable));
  set('item', s(FLOW_PROPS.item));
  const d = get(p, FLOW_PROPS.isDefault)?.value;
  if (d !== undefined && d !== null) out.isDefault = Boolean(d);
  set('target', s(FLOW_PROPS.target));
  return out;
}
