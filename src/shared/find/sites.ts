// Text sites: every string a user can see in a sequence file (names, comments, values, expressions,
// module fields), each with an address that turns an edited text back into SeqEditOps. Find, Replace,
// Smart Rename, Edit Paths and Use Unique IDs are all built on this one walk.
import type { ModuleCall, SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../model/doc';
import { STEP_GROUPS } from '../model/doc';
import type { PropertyObject } from '../model/property';
import type { PropTarget, SeqEditOp } from '../ops/seq-edit-op';

export type SiteKind = 'name' | 'comment' | 'expression' | 'string' | 'number' | 'boolean' | 'path' | 'typeName';

/** Which object family a site belongs to (the Filter tab of Find/Replace in Files). */
export type SiteObject = 'locals' | 'parameters' | 'fileGlobals' | 'stepCustom' | 'stepModule' | 'stepBuiltIn' | 'types' | 'sequence' | 'file';

export type SiteRef =
  | { o: 'prop'; target: PropTarget; path: string; field: 'value' | 'name' | 'comment' }
  | { o: 'setting'; stepId: string; key: string }
  | { o: 'module'; stepId: string; key: string }
  | { o: 'stepName'; stepId: string }
  | { o: 'stepComment'; stepId: string }
  | { o: 'seqName'; seq: string }
  | { o: 'seqComment'; seq: string };

export interface TextSite {
  kind: SiteKind;
  object: SiteObject;
  text: string;
  /** Display location, a TestStand-style lookup: `MainSequence.Main["Step 1"].Limits.Low`. */
  location: string;
  seq?: string;
  group?: StepGroupName;
  stepId?: string;
  /** Name of the type when the site is inside a type definition. */
  typeName?: string;
  ref: SiteRef;
  /** The property, for prop sites (Find shows its value). */
  prop?: PropertyObject;
  /** Shown by Find but never replaced (type names change through the Types window). */
  readOnly?: true;
}

const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';
export const stepsOfGroup = (seq: SequenceDoc, g: StepGroupName): StepDoc[] => seq[groupKey(g)];

/** True for String properties TestStand treats as expressions (Step.ConditionExpr, Limits.LowExpr...). */
export function isExpressionString(p: PropertyObject): boolean {
  return p.kind === 'Expression' || (p.kind === 'String' && /Expr$/.test(p.name));
}

function valueKind(p: PropertyObject): SiteKind | null {
  if (isExpressionString(p)) return 'expression';
  switch (p.kind) {
    case 'String': case 'Enum': return 'string';
    case 'Path': return 'path';
    case 'Number': return 'number';
    case 'Boolean': return 'boolean';
    default: return null;
  }
}

function scalarText(p: PropertyObject): string {
  if (p.kind === 'Boolean') return p.value ? 'True' : 'False';
  return p.value === null || p.value === undefined ? '' : String(p.value);
}

function walkProp(out: TextSite[], p: PropertyObject, path: string, base: Omit<TextSite, 'kind' | 'text' | 'location' | 'ref' | 'prop'>, target: PropTarget, loc: string, root: boolean): void {
  const here = loc;
  if (!root) {
    out.push({ ...base, kind: 'name', text: p.name, location: here, ref: { o: 'prop', target, path, field: 'name' }, prop: p });
    if (p.comment) out.push({ ...base, kind: 'comment', text: p.comment, location: here, ref: { o: 'prop', target, path, field: 'comment' }, prop: p });
    if (p.typeName) out.push({ ...base, kind: 'typeName', text: p.typeName, location: here, ref: { o: 'prop', target, path, field: 'name' }, prop: p, readOnly: true });
    const vk = valueKind(p);
    if (vk) out.push({ ...base, kind: vk, text: scalarText(p), location: here, ref: { o: 'prop', target, path, field: 'value' }, prop: p });
  }
  for (const f of p.fields ?? []) {
    const fp = path ? `${path}.${f.name}` : f.name;
    walkProp(out, f, fp, base, target, `${loc}.${f.name}`, false);
  }
  (p.elements ?? []).forEach((e, i) => {
    const fp = `${path}[${i}]`;
    walkProp(out, e, fp, base, target, `${loc}[${i}]`, false);
  });
}

function postActionSites(out: TextSite[], base: Omit<TextSite, 'kind' | 'text' | 'location' | 'ref'>, stepId: string, key: 'onPass' | 'onFail', pa: StepDoc['settings']['onPass'], loc: string, prefix = key): void {
  if (pa.kind === 'customCondition') {
    out.push({ ...base, kind: 'expression', text: pa.condition, location: `${loc}.${key}.Condition`, ref: { o: 'setting', stepId, key: `${prefix}.condition` } });
    postActionSites(out, base, stepId, key, pa.onTrue, loc, `${prefix}.onTrue` as 'onPass');
    postActionSites(out, base, stepId, key, pa.onFalse, loc, `${prefix}.onFalse` as 'onPass');
  }
  if (pa.kind === 'callback') out.push({ ...base, kind: 'string', text: pa.sequence, location: `${loc}.${key}.Sequence`, ref: { o: 'setting', stepId, key: `${prefix}.sequence` } });
}

function moduleSites(out: TextSite[], base: Omit<TextSite, 'kind' | 'text' | 'location' | 'ref'>, step: StepDoc, m: ModuleCall, loc: string): void {
  const b = { ...base, object: 'stepModule' as const };
  const add = (kind: SiteKind, key: string, text: string | undefined, label: string) => {
    if (text !== undefined && text !== '') out.push({ ...b, kind, text, location: `${loc}.TS.SData.${label}`, ref: { o: 'module', stepId: step.id, key } });
  };
  add('path', 'path', m.path, 'Path');
  add('string', 'entry', m.entry, 'Entry');
  add('string', 'className', m.className, 'Class');
  add('string', 'member', m.member, 'Member');
  m.params.forEach((p, i) => {
    add('name', `params.${i}.name`, p.name, `Parameters[${i}].Name`);
    add('expression', `params.${i}.valueExpr`, p.valueExpr, `Parameters[${i}].Value`);
  });
  add('expression', 'seqCall.fileExpr', m.seqCall?.fileExpr, 'FileExpr');
  add('expression', 'seqCall.sequenceExpr', m.seqCall?.sequenceExpr, 'SequenceExpr');
  add('string', 'seqCall.remoteHost', m.seqCall?.remoteHost, 'RemoteHost');
}

function stepSites(out: TextSite[], seq: SequenceDoc, group: StepGroupName, step: StepDoc): void {
  const loc = `${seq.name}.${group}["${step.name}"]`;
  const base = { object: 'stepBuiltIn' as SiteObject, seq: seq.name, group, stepId: step.id };
  out.push({ ...base, kind: 'name', text: step.name, location: loc, ref: { o: 'stepName', stepId: step.id } });
  out.push({ ...base, kind: 'typeName', text: step.type, location: loc, ref: { o: 'stepName', stepId: step.id }, readOnly: true });
  if (step.comment) out.push({ ...base, kind: 'comment', text: step.comment, location: loc, ref: { o: 'stepComment', stepId: step.id } });
  const s = step.settings;
  const exprs: [string, string | undefined, string][] = [
    ['precondition', s.precondition, 'Precondition'],
    ['preExpression', s.preExpression, 'PreExpression'],
    ['postExpression', s.postExpression, 'PostExpression'],
    ['statusExpression', s.statusExpression, 'StatusExpression'],
    ['looping.initExpr', s.looping.initExpr, 'LoopInitExpression'],
    ['looping.whileExpr', s.looping.whileExpr, 'LoopWhileExpression'],
    ['looping.incrementExpr', s.looping.incrementExpr, 'LoopIncExpression'],
    ['looping.statusExpr', s.looping.statusExpr, 'LoopStatusExpression'],
  ];
  if (s.lock && s.lock.lockType === 'useLockName') exprs.push(['lock.name', s.lock.name, 'LockName']);
  for (const [key, text, label] of exprs)
    if (text) out.push({ ...base, kind: 'expression', text, location: `${loc}.TS.${label}`, ref: { o: 'setting', stepId: step.id, key } });
  postActionSites(out, base, step.id, 'onPass', s.onPass, loc);
  postActionSites(out, base, step.id, 'onFail', s.onFail, loc);
  s.additionalResults.forEach((r, i) => {
    out.push({ ...base, kind: 'string', text: r.name, location: `${loc}.TS.AdditionalResults[${i}].Name`, ref: { o: 'setting', stepId: step.id, key: `additionalResults.${i}.name` } });
    if (r.valueExpr) out.push({ ...base, kind: 'expression', text: r.valueExpr, location: `${loc}.TS.AdditionalResults[${i}].Value`, ref: { o: 'setting', stepId: step.id, key: `additionalResults.${i}.valueExpr` } });
    if (r.condition) out.push({ ...base, kind: 'expression', text: r.condition, location: `${loc}.TS.AdditionalResults[${i}].Condition`, ref: { o: 'setting', stepId: step.id, key: `additionalResults.${i}.condition` } });
  });
  s.requirements.forEach((r, i) => out.push({ ...base, kind: 'string', text: r, location: `${loc}.TS.Requirements[${i}]`, ref: { o: 'setting', stepId: step.id, key: `requirements.${i}` } }));
  s.switching?.routes.forEach((r, i) => out.push({ ...base, kind: 'string', text: r, location: `${loc}.TS.Switching.Routes[${i}]`, ref: { o: 'setting', stepId: step.id, key: `switching.routes.${i}` } }));
  if (step.module) moduleSites(out, base, step, step.module, loc);
  walkProp(out, step.props, '', { ...base, object: 'stepCustom' }, { tree: 'step', stepId: step.id }, loc, true);
}

/** Every text site in a sequence file, in document order. */
export function collectSites(doc: SequenceFileDoc): TextSite[] {
  const out: TextSite[] = [];
  walkProp(out, doc.fileGlobals, '', { object: 'fileGlobals' }, { tree: 'fileGlobals' }, 'FileGlobals', true);
  for (const seq of doc.sequences) {
    out.push({ object: 'sequence', seq: seq.name, kind: 'name', text: seq.name, location: seq.name, ref: { o: 'seqName', seq: seq.name } });
    if (seq.comment) out.push({ object: 'sequence', seq: seq.name, kind: 'comment', text: seq.comment, location: seq.name, ref: { o: 'seqComment', seq: seq.name } });
    walkProp(out, seq.parameters, '', { object: 'parameters', seq: seq.name }, { tree: 'parameters', seq: seq.name }, `${seq.name}.Parameters`, true);
    walkProp(out, seq.locals, '', { object: 'locals', seq: seq.name }, { tree: 'locals', seq: seq.name }, `${seq.name}.Locals`, true);
    for (const g of STEP_GROUPS) for (const st of stepsOfGroup(seq, g)) stepSites(out, seq, g, st);
  }
  for (const t of doc.types)
    walkProp(out, t.root, '', { object: 'types', typeName: t.name }, { tree: 'type', typeName: t.name }, `Types["${t.name}"]`, true);
  walkProp(out, doc.props, '', { object: 'file' }, { tree: 'fileProps' }, 'SequenceFile', true);
  return out;
}

// ---- writing edited site texts back --------------------------------------------------------------

export interface SiteEdit { site: TextSite; text: string }

function setByKey(obj: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] === undefined || cur[k] === null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function findStep(doc: SequenceFileDoc, id: string): StepDoc | undefined {
  for (const seq of doc.sequences) for (const g of STEP_GROUPS) { const s = stepsOfGroup(seq, g).find((x) => x.id === id); if (s) return s; }
  return undefined;
}

const depth = (path: string) => path.split(/[.[]/).length;

/**
 * Turns edited site texts into ops. Settings and module edits for one step merge into one op each.
 * Property renames run after value edits, deepest first, and sequence renames run last, so earlier
 * ops never address a name that has already changed.
 */
export function editSites(doc: SequenceFileDoc, edits: SiteEdit[]): SeqEditOp[] {
  const settings = new Map<string, Record<string, unknown>>();
  const modules = new Map<string, ModuleCall>();
  const first: SeqEditOp[] = [];
  const renames: { path: string; op: SeqEditOp }[] = [];
  const last: SeqEditOp[] = [];
  for (const { site, text } of edits) {
    if (site.readOnly) continue;
    const r = site.ref;
    switch (r.o) {
      case 'setting': {
        const step = findStep(doc, r.stepId);
        if (!step) break;
        const s = settings.get(r.stepId) ?? (structuredClone(step.settings) as unknown as Record<string, unknown>);
        setByKey(s, r.key, text);
        settings.set(r.stepId, s);
        break;
      }
      case 'module': {
        const step = findStep(doc, r.stepId);
        if (!step?.module) break;
        const m = modules.get(r.stepId) ?? structuredClone(step.module);
        setByKey(m as unknown as Record<string, unknown>, r.key, text);
        modules.set(r.stepId, m);
        break;
      }
      case 'prop': {
        if (r.field === 'name') { renames.push({ path: r.path, op: { op: 'renameProperty', target: r.target, path: r.path, newName: text } }); break; }
        if (r.field === 'comment') { if (site.prop) first.push({ op: 'replaceProperty', target: r.target, path: r.path, prop: { ...structuredClone(site.prop), comment: text } }); break; }
        const p = site.prop;
        const value = p?.kind === 'Number' ? (p.numRep && p.numRep !== 'Double' ? BigInt(text) : Number(text)) : p?.kind === 'Boolean' ? /^true$/i.test(text) : text;
        first.push({ op: 'setValue', target: r.target, path: r.path, value });
        break;
      }
      case 'stepName': first.push({ op: 'renameStep', stepId: r.stepId, name: text }); break;
      case 'stepComment': first.push({ op: 'setStepComment', stepId: r.stepId, comment: text }); break;
      case 'seqComment': first.push({ op: 'setSequenceComment', name: r.seq, comment: text }); break;
      case 'seqName': last.push({ op: 'renameSequence', name: r.seq, newName: text }); break;
    }
  }
  const ops: SeqEditOp[] = [];
  for (const [stepId, s] of settings) ops.push({ op: 'setStepSettings', stepId, settings: s as unknown as StepDoc['settings'] });
  for (const [stepId, m] of modules) ops.push({ op: 'setModule', stepId, adapter: m.adapter, module: m });
  ops.push(...first);
  renames.sort((a, b) => depth(b.path) - depth(a.path));
  ops.push(...renames.map((r) => r.op), ...last);
  return ops;
}
