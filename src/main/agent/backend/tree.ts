// How the backend shows documents to the model: the gateway's JSON shapes (Ops.cs Node, Vars, Outline, LimitText),
// computed from our PropertyObject trees so the add-on's tools, evals and prompt read the same fields.
import type { PropertyObject } from '../../../shared/model/property';
import { resolve } from '../../../shared/model/property';
import type { SequenceDoc, StepDoc, StepGroupName } from '../../../shared/model/doc';
import { STEP_GROUPS } from '../../../shared/model/doc';

export const MAX_NODES = 400;
export const MAX_OUTLINE_STEPS = 200;
export const MAX_FILE_STEPS = 600;

export const cap = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max) + '…');

/** A number as TestStand's G6 shows it (12, 0.05, 12.08), bigints exactly. */
export function fmt(v: number | bigint): string {
  if (typeof v === 'bigint') return v.toString();
  if (!Number.isFinite(v)) return String(v);
  return String(Number(v.toPrecision(6)));
}

/** JSON-safe scalar: bigints become numbers when exact, else text. */
export function jsonScalar(v: unknown): unknown {
  if (typeof v === 'bigint') return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  return v;
}

const KIND_NAMES: Record<string, string> = {
  Number: 'Number', String: 'String', Boolean: 'Boolean', Container: 'Container', Reference: 'Object Reference',
  Path: 'Path', Expression: 'Expression', Enum: 'Enum', Array: 'Array',
};

export function typeText(p: PropertyObject): string {
  if (p.kind === 'Array') return 'Array of ' + (p.elementType?.typeName || KIND_NAMES[p.elementType?.kind ?? ''] || 'Number');
  return p.typeName || KIND_NAMES[p.kind] || p.kind;
}

export type JsonNode = Record<string, unknown>;

/** Ops.cs Node(): name, type, value (scalars), elements (arrays), properties to `depth` or a subproperty count. */
export function node(p: PropertyObject, name: string, depth: number, count: { n: number } = { n: 0 }): JsonNode {
  count.n++;
  const o: JsonNode = { name, type: typeText(p) };
  if (p.kind === 'Array') {
    o.elements = p.elements?.length ?? 0;
    return o;
  }
  if (p.kind === 'Number') o.value = jsonScalar(p.value ?? 0);
  else if (p.kind === 'String' || p.kind === 'Path' || p.kind === 'Expression') o.value = cap(String(p.value ?? ''), 500);
  else if (p.kind === 'Boolean') o.value = Boolean(p.value);
  else if (p.kind === 'Enum') o.value = jsonScalar(p.value ?? null);
  if (p.comment) o.comment = cap(p.comment, 300);
  if (p.kind === 'Container') {
    const kids = p.fields ?? [];
    if (depth > 0 && count.n < MAX_NODES) {
      const props: JsonNode[] = [];
      for (const f of kids) {
        if (count.n >= MAX_NODES) break;
        props.push(node(f, f.name, depth - 1, count));
      }
      o.properties = props;
    } else if (kids.length > 0) o.subproperties = kids.length;
  }
  return o;
}

/** Ops.cs Vars(): the variables directly under a container, each with its value. */
export function vars(p: PropertyObject | undefined): JsonNode[] {
  if (!p) return [];
  return (p.fields ?? []).slice(0, 200).map((f) => node(f, f.name, 0));
}

const numAt = (root: PropertyObject, lookup: string): string | null => {
  try {
    const p = resolve(root, lookup);
    if (!p || p.kind !== 'Number' || p.value === null || p.value === undefined) return null;
    return fmt(p.value as number | bigint);
  } catch {
    return null;
  }
};
const textAt = (root: PropertyObject, lookup: string): string | null => {
  try {
    const p = resolve(root, lookup);
    return p && (p.kind === 'String' || p.kind === 'Expression' || p.kind === 'Enum') ? String(p.value ?? '') : null;
  } catch {
    return null;
  }
};

/**
 * A numeric limit as it applies, e.g. "x <= 0.05 A (LE)" (Gateway.cs LimitText). One-sided comparisons compare
 * against Limits.Low ONLY, so High is not shown for them. LOG has no limit.
 */
export function limitText(comp: string | null | undefined, low: string | null, high: string | null, units: string | null | undefined): string | null {
  if (low === null && high === null) return null;
  const c = String(comp ?? '').trim().toUpperCase();
  const L = low ?? '?';
  const H = high ?? '?';
  const u = units ? ' ' + units : '';
  let expr: string;
  switch (c) {
    case 'EQ': expr = `x == ${L}`; break;
    case 'NE': case 'NEQ': expr = `x != ${L}`; break;
    case 'GT': expr = `x > ${L}`; break;
    case 'GE': expr = `x >= ${L}`; break;
    case 'LT': expr = `x < ${L}`; break;
    case 'LE': expr = `x <= ${L}`; break;
    case 'GTLT': expr = `${L} < x < ${H}`; break;
    case 'GELE': expr = `${L} <= x <= ${H}`; break;
    case 'GELT': expr = `${L} <= x < ${H}`; break;
    case 'GTLE': expr = `${L} < x <= ${H}`; break;
    case 'LTGT': expr = `x < ${L} or x > ${H}`; break;
    case 'LEGE': expr = `x <= ${L} or x >= ${H}`; break;
    case 'LEGT': expr = `x <= ${L} or x > ${H}`; break;
    case 'LTGE': expr = `x < ${L} or x >= ${H}`; break;
    case 'LOG': return 'no limit (LOG: the value is only recorded)';
    default: return (c.length > 0 ? c + ' ' : '') + 'low ' + L + ' high ' + H + u;
  }
  return expr + u + ' (' + c + ')';
}

/** The limits a step applies, from its own properties (Comp, Limits.Low/High, Result.Units). */
export function stepLimits(step: StepDoc): string | null {
  return limitText(textAt(step.props, 'Comp'), numAt(step.props, 'Limits.Low'), numAt(step.props, 'Limits.High'), textAt(step.props, 'Result.Units'));
}

/**
 * The step type name TestStand files and the add-on show: flow control as NI_Flow_*, Wait as NI_Wait. Our catalog
 * may register the plain kind ("If"); the model and the shared evals read TestStand's names.
 */
const FLOW_KINDS = new Set(['If', 'ElseIf', 'Else', 'For', 'ForEach', 'While', 'DoWhile', 'Break', 'Continue', 'Select', 'Case', 'End']);
export function tsTypeName(type: string): string {
  if (FLOW_KINDS.has(type)) return 'NI_Flow_' + type;
  if (type === 'Wait') return 'NI_Wait';
  return type;
}

export const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';
export const stepsIn = (seq: SequenceDoc, g: StepGroupName): StepDoc[] => seq[groupKey(g)];

/** One step as the outline lists it. */
export function outlineStep(step: StepDoc, g: StepGroupName): JsonNode {
  const s: JsonNode = { group: g, name: step.name, type: tsTypeName(step.type) };
  const limits = stepLimits(step);
  if (limits) s.limits = limits;
  if (step.settings.postExpression && step.settings.postExpression.trim()) s.expression = cap(step.settings.postExpression, 160);
  if (step.adapter === 'Sequence' && step.module?.entry) s.calls = step.module.entry;
  if (step.settings.requirements?.length) s.requirements = [...step.settings.requirements];
  if (step.comment && step.comment.trim()) s.comment = cap(step.comment, 160);
  if (step.settings.runMode && step.settings.runMode !== 'Normal') s.runMode = step.settings.runMode;
  return s;
}

/** Gateway.cs Outline(): the sequence, step by step, Setup then Main then Cleanup. */
export function outline(seq: SequenceDoc | undefined, max = MAX_OUTLINE_STEPS): JsonNode[] {
  const out: JsonNode[] = [];
  if (!seq) return out;
  for (const g of STEP_GROUPS) {
    for (const st of stepsIn(seq, g)) {
      if (out.length >= max) return out;
      out.push(outlineStep(st, g));
    }
  }
  return out;
}

/** Ops.cs StepApi(): a step's settings that are not lookup strings. */
export function stepApi(step: StepDoc): JsonNode {
  const o: JsonNode = {};
  const add = (k: string, v: unknown) => {
    if (typeof v === 'string' ? v.length > 0 : v !== undefined && v !== null) o[k] = typeof v === 'string' ? cap(v, 300) : v;
  };
  const s = step.settings;
  add('type', tsTypeName(step.type));
  add('adapter', step.adapter);
  add('precondition', s.precondition);
  add('preExpression', s.preExpression);
  add('postExpression', s.postExpression);
  add('statusExpression', s.statusExpression);
  add('runMode', s.runMode);
  add('loopType', s.looping?.type !== 'None' ? s.looping?.type : undefined);
  add('loopInitExpression', s.looping?.initExpr);
  add('loopIncExpression', s.looping?.incrementExpr);
  add('loopWhileExpression', s.looping?.whileExpr);
  add('loopStatusExpression', s.looping?.statusExpr);
  add('recordResult', s.recordResult === false ? false : undefined);
  if (s.requirements?.length) o.requirements = [...s.requirements];
  add('comment', step.comment);
  return o;
}
