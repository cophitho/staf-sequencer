// Enumerates what the tools look at in a sequence file: every step with its place, every expression with the
// property it lives in, and every file reference. One walker keeps the analyzer, the docs and the deployment
// analysis in agreement about what a "reference" is.
import type { PostAction, SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import { FLOW_PROPS } from '../../shared/steps/contracts';

export interface StepPlace { seq: SequenceDoc; group: StepGroupName; index: number; step: StepDoc }

export function groupSteps(seq: SequenceDoc, g: StepGroupName): StepDoc[] {
  return g === 'Setup' ? seq.setup : g === 'Main' ? seq.main : seq.cleanup;
}

export function* steps(doc: SequenceFileDoc): Generator<StepPlace> {
  for (const seq of doc.sequences) {
    for (const group of STEP_GROUPS) {
      const list = groupSteps(seq, group);
      for (let index = 0; index < list.length; index++) yield { seq, group, index, step: list[index] };
    }
  }
}

/** Where a finding points. Every field is optional; the more there are, the more precise the Go To. */
export interface Location {
  sequence?: string;
  group?: StepGroupName;
  stepId?: string;
  stepName?: string;
  /** Property path, e.g. "Precondition", "Module.Params[0]", "Limits.Low", "Locals.Count". */
  property?: string;
}

export type ExprRole = 'boolean' | 'value' | 'lookup' | 'statement';

export interface ExprRef { source: string; role: ExprRole; where: Location; place?: StepPlace }

/** Visits every property of a tree with its dotted path (containers and array elements included). */
export function walkProps(p: PropertyObject, prefix: string, fn: (p: PropertyObject, path: string) => void): void {
  fn(p, prefix);
  for (const f of p.fields ?? []) walkProps(f, prefix ? `${prefix}.${f.name}` : f.name, fn);
  (p.elements ?? []).forEach((e, i) => walkProps(e, `${prefix}[${i}]`, fn));
}

const FLOW_EXPR: Record<string, ExprRole> = {
  [FLOW_PROPS.condition]: 'boolean', [FLOW_PROPS.init]: 'statement', [FLOW_PROPS.increment]: 'statement',
  [FLOW_PROPS.arrayExpr]: 'value', [FLOW_PROPS.item]: 'value', [FLOW_PROPS.iterationVariable]: 'lookup',
  [FLOW_PROPS.offsetVariable]: 'lookup', [FLOW_PROPS.loopVariable]: 'lookup',
};

function postActionExprs(a: PostAction, name: string, out: [string, string, ExprRole][]): void {
  if (a.kind === 'customCondition') {
    out.push([a.condition, `${name}.Condition`, 'boolean']);
    postActionExprs(a.onTrue, `${name}.OnTrue`, out);
    postActionExprs(a.onFalse, `${name}.OnFalse`, out);
  }
}

/** Every expression a step holds, with its role (what the engine expects it to evaluate to). */
export function stepExpressions(place: StepPlace): ExprRef[] {
  const { seq, group, step } = place;
  const s = step.settings;
  const raw: [string, string, ExprRole][] = [
    [s.precondition, 'Precondition', 'boolean'],
    [s.preExpression, 'PreExpression', 'statement'],
    [s.postExpression, 'PostExpression', 'statement'],
    [s.statusExpression, 'StatusExpression', 'value'],
    [s.looping.initExpr ?? '', 'Looping.InitExpression', 'statement'],
    [s.looping.whileExpr ?? '', 'Looping.WhileExpression', 'boolean'],
    [s.looping.incrementExpr ?? '', 'Looping.IncrementExpression', 'statement'],
    [s.looping.statusExpr ?? '', 'Looping.StatusExpression', 'value'],
  ];
  postActionExprs(s.onPass, 'OnPass', raw);
  postActionExprs(s.onFail, 'OnFail', raw);
  s.additionalResults.forEach((r, i) => {
    raw.push([r.valueExpr, `AdditionalResults[${i}].Value`, 'value']);
    if (r.condition) raw.push([r.condition, `AdditionalResults[${i}].Condition`, 'boolean']);
  });
  const m = step.module;
  if (m) {
    m.params.forEach((p, i) => {
      if (p.useDefault) return;
      raw.push([p.valueExpr, `Module.Params[${i}] (${p.name})`, p.direction === 'in' ? 'value' : 'lookup']);
    });
    if (m.seqCall?.sequenceExpr) raw.push([m.seqCall.sequenceExpr, 'Module.SequenceExpression', 'value']);
    if (m.seqCall?.fileExpr) raw.push([m.seqCall.fileExpr, 'Module.FileExpression', 'value']);
  }
  walkProps(step.props, '', (p, path) => {
    const name = path.replace(/^Step\.?/, '');
    if (p.kind === 'Expression') raw.push([String(p.value ?? ''), name, 'value']);
    else if (p.kind === 'String' && FLOW_EXPR[p.name] && !name.includes('.')) raw.push([String(p.value ?? ''), name, FLOW_EXPR[p.name]]);
  });
  return raw
    .filter(([src]) => src.trim() !== '')
    .map(([source, property, role]) => ({
      source, role, place, where: { sequence: seq.name, group, stepId: step.id, stepName: step.name, property },
    }));
}

export function fileExpressions(doc: SequenceFileDoc): ExprRef[] {
  const out: ExprRef[] = [];
  for (const place of steps(doc)) out.push(...stepExpressions(place));
  return out;
}

export type FileRefKind = 'codeModule' | 'sequenceFile' | 'substep' | 'model' | 'dataFile' | 'sourceFile';

export interface FileRef {
  kind: FileRefKind;
  path: string;
  where: Location;
  adapter?: string;
  /** The reference is decided at run time (an expression or a dynamic load); deployment flags it. */
  dynamic?: boolean;
  /** The engine only reports an error at run time when the file is missing if this is true. */
  required: boolean;
}

/** Adapters whose module is a file on disk. */
export const FILE_ADAPTERS = new Set(['Python', 'DotNet', 'DLL', 'CVI', 'ActiveX', 'LabVIEW', 'LabVIEWNXG', 'HTBasic', 'LabFlow', 'Executable']);

/** Path-kind properties that steps use as data sources (Property Loader files, data stream files...). */
function dataFileRefs(place: StepPlace, out: FileRef[]): void {
  walkProps(place.step.props, '', (p, path) => {
    if (p.kind !== 'Path') return;
    const v = String(p.value ?? '').trim();
    if (!v) return;
    out.push({ kind: 'dataFile', path: v, required: false, where: { sequence: place.seq.name, group: place.group, stepId: place.step.id, stepName: place.step.name, property: path.replace(/^Step\.?/, '') } });
  });
}

export function fileRefs(doc: SequenceFileDoc): FileRef[] {
  const out: FileRef[] = [];
  for (const place of steps(doc)) {
    const { step, seq, group } = place;
    const where: Location = { sequence: seq.name, group, stepId: step.id, stepName: step.name, property: 'Module' };
    const m = step.module;
    if (m) {
      const isSeq = step.adapter === 'Sequence' || m.adapter === 'Sequence';
      const dynamic = m.loadOption === 'loadDynamically';
      if (isSeq) {
        if (m.seqCall?.fileExpr) out.push({ kind: 'sequenceFile', path: m.seqCall.fileExpr, where, dynamic: true, required: true, adapter: 'Sequence' });
        else if (m.path && !m.seqCall?.useCurrentFile) out.push({ kind: 'sequenceFile', path: m.path, where, dynamic, required: true, adapter: 'Sequence' });
      } else if (m.path && FILE_ADAPTERS.has(m.adapter)) {
        out.push({ kind: 'codeModule', path: m.path, where, dynamic, required: true, adapter: m.adapter });
      }
      const sources = m.extra?.sourceFiles;
      if (Array.isArray(sources)) for (const s of sources) if (typeof s === 'string') out.push({ kind: 'sourceFile', path: s, where, required: false });
    }
    dataFileRefs(place, out);
  }
  for (const t of doc.types) {
    for (const sub of t.stepType?.substeps ?? []) {
      if (sub.module.path && FILE_ADAPTERS.has(sub.module.adapter)) {
        out.push({ kind: 'substep', path: sub.module.path, adapter: sub.module.adapter, required: true, where: { property: `Types.${t.name}.Substeps.${sub.name}` } });
      }
    }
  }
  if (doc.modelOption.kind === 'file' && doc.modelOption.path) {
    out.push({ kind: 'model', path: doc.modelOption.path, required: true, where: { property: 'Model' } });
  }
  return out;
}

/** The literal sequence name a Sequence Call targets, or undefined when it is chosen by expression. */
export function calledSequence(step: StepDoc): { file?: string; sequence?: string; dynamic: boolean } | undefined {
  const m = step.module;
  if (!m || (step.adapter !== 'Sequence' && m.adapter !== 'Sequence')) return undefined;
  const dynamic = !!(m.seqCall?.sequenceExpr || m.seqCall?.fileExpr);
  const file = m.seqCall?.useCurrentFile || !m.path ? undefined : m.path;
  return { file, sequence: m.entry, dynamic };
}

export function locText(l: Location): string {
  const parts: string[] = [];
  if (l.sequence) parts.push(l.sequence);
  if (l.group) parts.push(l.group);
  if (l.stepName) parts.push(`"${l.stepName}"`);
  if (l.property) parts.push(l.property);
  return parts.join(' > ');
}
