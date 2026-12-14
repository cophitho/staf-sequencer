// Plain-language summaries of steps for documentation: what a step calls, its limits and its settings.
import type { PostAction, StepDoc } from '../../shared/model/doc';
import { field, type PropertyObject } from '../../shared/model/property';
import { FLOW_PROPS } from '../../shared/steps/contracts';
import { getStepType } from '../../shared/steps/registry';
import { flowKind } from '../common/flow';

const val = (p: PropertyObject | undefined): string => {
  if (!p) return '';
  if (typeof p.value === 'bigint') return p.value.toString();
  if (p.value === null || p.value === undefined) return '';
  return String(p.value);
};

export function moduleText(step: StepDoc): string {
  const m = step.module;
  if (!m) return '';
  const args = m.params.filter((x) => x.direction !== 'return').map((x) => x.valueExpr || x.name).join(', ');
  switch (m.adapter) {
    case 'Sequence': {
      const sc = m.seqCall;
      if (sc?.sequenceExpr || sc?.fileExpr) return `Call sequence by expression ${sc.sequenceExpr ?? ''} ${sc.fileExpr ? `in ${sc.fileExpr}` : ''}`.trim();
      return `Call ${m.entry ?? '?'}${m.path && !sc?.useCurrentFile ? ` in ${m.path}` : ''}${sc?.executionMode && sc.executionMode !== 'sameThread' ? ` (${sc.executionMode}${sc.remoteHost ? ` on ${sc.remoteHost}` : ''})` : ''}`;
    }
    case 'Python': return `${m.path ?? ''} > ${m.entry ?? '?'}(${args})`;
    case 'DotNet': return `${m.path ?? ''} > ${m.className ?? ''}.${m.member ?? m.entry ?? ''}(${args})`;
    case 'DLL': case 'CVI': return `${m.path ?? ''} > ${m.entry ?? '?'}(${args})`;
    case 'None': return '';
    default: return [m.path, m.entry ?? m.member].filter(Boolean).join(' > ');
  }
}

export function flowText(step: StepDoc): string {
  const k = flowKind(step);
  if (!k) return '';
  const p = (n: string) => val(field(step.props, n));
  switch (k) {
    case 'If': case 'ElseIf': case 'While': case 'DoWhile': return `${k} ${p(FLOW_PROPS.condition)}`.trim();
    case 'For': return field(step.props, FLOW_PROPS.useCustomLoop)?.value ? `For (${p(FLOW_PROPS.init)}; ${p(FLOW_PROPS.condition)}; ${p(FLOW_PROPS.increment)})` : `For ${p(FLOW_PROPS.numLoops)} iterations${p(FLOW_PROPS.loopVariable) ? ` into ${p(FLOW_PROPS.loopVariable)}` : ''}`;
    case 'ForEach': return `For each ${p(FLOW_PROPS.iterationVariable)} in ${p(FLOW_PROPS.arrayExpr)}`;
    case 'Select': return `Select ${p(FLOW_PROPS.item)}`;
    case 'Case': return field(step.props, FLOW_PROPS.isDefault)?.value ? 'Default case' : `Case ${p(FLOW_PROPS.item)}`;
    case 'Goto': return 'Goto';
    default: return k;
  }
}

export interface LimitRow { name: string; comp: string; low: string; high: string; nominal: string; units: string; text: string }

/** Limits of a test step: single numeric, string, or each measurement of a multiple numeric limit step. */
export function limits(step: StepDoc): LimitRow[] {
  const rows: LimitRow[] = [];
  const one = (name: string, c: PropertyObject): void => {
    const lim = field(c, 'Limits');
    const comp = val(field(c, 'Comp') ?? field(c, 'ComparisonType'));
    if (!lim && !comp) return;
    const low = val(lim && (field(lim, 'Low') ?? field(lim, 'LowExpr')));
    const high = val(lim && (field(lim, 'High') ?? field(lim, 'HighExpr')));
    const nominal = val(lim && field(lim, 'Nominal'));
    const s = val(lim && field(lim, 'String'));
    const units = val(field(c, 'Units') ?? (field(c, 'Result') && field(field(c, 'Result')!, 'Units')));
    const text = s ? `${comp || 'EQ'} "${s}"` : rangeText(comp, low, high, nominal);
    rows.push({ name, comp, low, high, nominal, units, text });
  };
  one(step.name, step.props);
  const result = field(step.props, 'Result');
  const meas = field(step.props, 'Measurement') ?? (result && field(result, 'Measurement')) ?? field(step.props, 'Measurements');
  for (const [i, e] of (meas?.elements ?? []).entries()) one(e.name && !/^\[?\d+\]?$/.test(e.name) ? e.name : `Measurement ${i}`, e);
  return rows;
}

function rangeText(comp: string, low: string, high: string, nominal: string): string {
  const c = comp.toUpperCase();
  const ops: Record<string, string> = { GE: '>=', GT: '>', LE: '<=', LT: '<', EQ: '==', NE: '!=' };
  if (c.length === 4 && ops[c.slice(0, 2)] && ops[c.slice(2)]) return `${low} ${ops[c.slice(0, 2)] === '>=' ? '<=' : '<'} x ${ops[c.slice(2)] === '<=' ? '<=' : '<'} ${high}`;
  if (c === 'EQ' || c === 'NE') return `x ${ops[c]} ${nominal || low}`;
  if (c === 'GE' || c === 'GT') return `x ${ops[c]} ${low}`;
  if (c === 'LE' || c === 'LT') return `x ${ops[c]} ${high || low}`;
  if (c === 'LOG') return 'Log only';
  return [low, high].filter(Boolean).join(' .. ');
}

function actionText(a: PostAction): string {
  switch (a.kind) {
    case 'next': return '';
    case 'goto': return `goto step ${a.stepId}`;
    case 'terminate': return 'terminate';
    case 'break': return 'break';
    case 'callback': return `call ${a.sequence}`;
    case 'customCondition': return `if ${a.condition}: ${actionText(a.onTrue) || 'next'}, else ${actionText(a.onFalse) || 'next'}`;
  }
}

/** The settings a reader needs to know, only those that differ from the defaults. */
export function settingsText(step: StepDoc): string[] {
  const s = step.settings;
  const out: string[] = [];
  if (s.precondition) out.push(`Precondition: ${s.precondition}`);
  if (s.runMode !== 'Normal') out.push(`Run mode: ${s.runMode}`);
  if (s.preExpression) out.push(`Pre-expression: ${s.preExpression}`);
  if (s.postExpression) out.push(`Post-expression: ${s.postExpression}`);
  if (s.statusExpression) out.push(`Status expression: ${s.statusExpression}`);
  if (s.looping.type === 'FixedIterations') out.push(`Loop ${s.looping.iterations ?? 0} times`);
  else if (s.looping.type === 'PassFailCount') out.push(`Loop until ${s.looping.passCount ?? 0} pass or ${s.looping.failCount ?? 0} fail`);
  else if (s.looping.type === 'Custom') out.push(`Loop while ${s.looping.whileExpr ?? ''}`);
  const onPass = actionText(s.onPass);
  const onFail = actionText(s.onFail);
  if (onPass) out.push(`On pass: ${onPass}`);
  if (onFail) out.push(`On fail: ${onFail}`);
  if (!s.recordResult) out.push('Results not recorded');
  if (s.ignoreRunTimeErrors) out.push('Ignores run-time errors');
  if (!s.stepFailureCausesSequenceFailure) out.push('Failure does not fail the sequence');
  if (s.requirements.length) out.push(`Requirements: ${s.requirements.join(', ')}`);
  for (const r of s.additionalResults) out.push(`Additional result ${r.name} = ${r.valueExpr}`);
  return out;
}

export function typeName(step: StepDoc): string {
  return getStepType(step.type)?.displayName ?? step.type;
}
