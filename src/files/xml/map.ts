// The canonical property tree of a sequence file (the <Data> element, whatever grammar it came from) <->
// SequenceFileDoc. Typed slots (sequences, steps, step settings, variables) are lifted out of the tree; the
// rest stays in `props` with its file order recorded (xml.fieldOrder), so the writer puts everything back
// where it was. Member names: docs/format/xml-grammar.md sections 3-5.
import type { ModelOption, SequenceDoc, SequenceFileDoc, SequenceKind, StepDoc, StepGroupName, TypeDef, StepTypeSubstep } from '../../shared/model/doc';
import { ENGINE_CALLBACK_CATALOG } from '../../shared/model/process-model';
import { clone, container, type PropertyObject, type UnknownXml } from '../../shared/model/property';
import { get, getPath, make, num, setArrayElements, setScalar, text } from './props';
import { moduleFromTS, readTS, writeTS } from './step-codec';
import { versionFromHeader } from './grammar-teststand';

const GROUPS: { prop: StepGroupName; key: 'setup' | 'main' | 'cleanup' }[] = [
  { prop: 'Setup', key: 'setup' }, { prop: 'Main', key: 'main' }, { prop: 'Cleanup', key: 'cleanup' },
];
/** Sequence member order for a new sequence (golden.seq). */
const SEQ_ORDER = ['Parameters', 'Locals', 'Main', 'Setup', 'Cleanup', 'RecordResults', 'RTS', 'Requirements', 'FailureAction'];
/** SequenceFileData member order for a new file (golden.seq). */
const DATA_ORDER = ['Seq', 'FileGlobalDefaults', 'ModelFile', 'LoadOpt', 'UnloadOpt', 'Version', 'BatchSync', 'SFGlobalsScope', 'Type', 'ModelOption', 'Requirements'];

/** Authoritative NI TestStand TS_SeqType_* enum (tsapicvi.h):
 *  0 = Normal, 1 = Callback, 3 = ExeEntryPoint, 5 = CfgEntryPoint, 7 = ReservedCallback. */
const SEQ_KIND_BY_NUM: Record<number, SequenceKind> = {
  0: 'Normal',
  1: 'Callback',
  3: 'ExecutionEntryPoint',
  5: 'ConfigurationEntryPoint',
  7: 'Callback',
};
const ENGINE_CALLBACK_NAMES = new Set(ENGINE_CALLBACK_CATALOG.map((c) => c.name));
function seqKindToNum(kind: SequenceKind, seqName: string): number {
  switch (kind) {
    case 'Normal': return 0;
    case 'Callback': return ENGINE_CALLBACK_NAMES.has(seqName) ? 7 : 1;
    case 'ExecutionEntryPoint': return 3;
    case 'ConfigurationEntryPoint': return 5;
  }
}
/** Authoritative NI TestStand TS_ModelOption_* enum (tsapicvi.h):
 *  0 = UseStationModel, 1 = NoModel, 2 = RequireSpecificModel. */
const MODEL_KIND: ModelOption['kind'][] = ['station', 'none', 'file'];

/** An array member with its elements removed: keeps the attributes and holder bookkeeping. */
function shell(p: PropertyObject): PropertyObject {
  const s = clone({ ...p, elements: [] as PropertyObject[] });
  s.lowerBounds = [0];
  s.upperBounds = [-1];
  return s;
}

function lift(c: PropertyObject, names: string[]): Map<string, PropertyObject> {
  const out = new Map<string, PropertyObject>();
  c.xml = { ...(c.xml ?? {}), fieldOrder: (c.fields ?? []).map((f) => f.name) };
  c.fields = (c.fields ?? []).filter((f) => {
    if (names.includes(f.name) && !out.has(f.name)) { out.set(f.name, f); return false; }
    return true;
  });
  return out;
}

/** Re-inserts lifted members in file order; members new to the file go to their canonical place. */
function place(c: PropertyObject, lifted: PropertyObject[], canonical: string[]): void {
  const order = c.xml?.fieldOrder;
  const all = [...lifted, ...(c.fields ?? [])];
  if (!order) {
    const rank = (n: string) => { const i = canonical.indexOf(n); return i < 0 ? canonical.length : i; };
    c.fields = all.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.name) - rank(b.f.name) || a.i - b.i).map((x) => x.f);
    return;
  }
  const rank = (n: string): number => {
    const i = order.indexOf(n);
    if (i >= 0) return i;
    // New member: right after the closest canonical predecessor present in the file.
    const ci = canonical.indexOf(n);
    for (let k = ci - 1; ci >= 0 && k >= 0; k--) { const j = order.indexOf(canonical[k]); if (j >= 0) return j + 0.5; }
    return ci >= 0 ? -0.5 : order.length;
  };
  c.fields = all.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.name) - rank(b.f.name) || a.i - b.i).map((x) => x.f);
}

// ---- read -----------------------------------------------------------------------------------------

export interface TreeInput {
  data: PropertyObject;
  header: [string, string][];
  types: TypeDef[];
  path: string | null;
  format: SequenceFileDoc['format'];
  headerUnknown?: UnknownXml[];
}

export function treeToDoc(t: TreeInput): SequenceFileDoc {
  const data = t.data;
  data.name = 'Data';
  const lifted = lift(data, ['Seq', 'FileGlobalDefaults']);
  const seqArr = lifted.get('Seq');
  const shells: Record<string, PropertyObject> = {};
  if (seqArr) shells.Seq = shell(seqArr);
  data.xml = { ...data.xml, wrapAttrs: t.header, shells };
  const fg = lifted.get('FileGlobalDefaults');
  const fileGlobals = fg ? { ...fg, name: 'FileGlobals' } : container('FileGlobals');
  const doc: SequenceFileDoc = {
    path: t.path,
    format: t.format,
    fileGlobals,
    sequences: (seqArr?.elements ?? []).map((s) => seqFromProp(s)),
    types: t.types,
    modelOption: modelOptionOf(data),
    props: data,
  };
  const v = versionFromHeader(t.header);
  if (v) doc.fileVersion = v;
  if (t.headerUnknown?.length) doc.unknown = t.headerUnknown;
  return doc;
}

function modelOptionOf(data: PropertyObject): ModelOption {
  const kind = MODEL_KIND[num(get(data, 'ModelOption')) ?? 0] ?? 'station';
  const path = text(get(data, 'ModelFile')) ?? '';
  return path ? { kind, path } : { kind };
}

export function seqKindOf(props: PropertyObject): SequenceKind {
  return SEQ_KIND_BY_NUM[num(getPath(props, ['RTS', 'Type'])) ?? 0] ?? 'Normal';
}

function seqFromProp(sp: PropertyObject): SequenceDoc {
  const props = clone(sp);
  const name = props.name;
  const comment = props.comment;
  delete props.comment;
  const lifted = lift(props, ['Parameters', 'Locals', 'Setup', 'Main', 'Cleanup']);
  const shells: Record<string, PropertyObject> = {};
  const steps = (g: StepGroupName): StepDoc[] => {
    const arr = lifted.get(g);
    if (!arr) return [];
    shells[g] = shell(arr);
    return (arr.elements ?? []).map(stepFromProp);
  };
  const seq: SequenceDoc = {
    name,
    kind: seqKindOf(props),
    parameters: lifted.get('Parameters') ?? container('Parameters'),
    locals: lifted.get('Locals') ?? container('Locals'),
    setup: steps('Setup'),
    main: steps('Main'),
    cleanup: steps('Cleanup'),
    props,
  };
  props.name = 'Sequence';
  props.xml = { ...props.xml, shells };
  if (comment !== undefined) seq.comment = comment;
  return seq;
}

export function stepFromProp(sp: PropertyObject): StepDoc {
  const props = clone(sp);
  const name = props.name;
  const comment = props.comment;
  delete props.comment;
  const ts = lift(props, ['TS']).get('TS');
  const parts = readTS(ts);
  const step: StepDoc = { id: parts.id, name, type: props.typeName ?? '', adapter: parts.adapter, props, settings: parts.settings };
  props.name = 'Step';
  if (parts.module) step.module = parts.module;
  if (comment !== undefined) step.comment = comment;
  return step;
}

// ---- write ----------------------------------------------------------------------------------------

/** A lifted member goes back when the file had it, when it now holds something, or when the parent is new. */
function keep(parent: PropertyObject, f: PropertyObject): boolean {
  const order = parent.xml?.fieldOrder;
  if (!order || order.includes(f.name)) return true;
  return (f.fields?.length ?? 0) > 0 || (f.elements?.length ?? 0) > 0;
}

export interface TreeOutput { data: PropertyObject; header: [string, string][] | undefined; types: TypeDef[]; headerUnknown?: UnknownXml[] }

export function docToTree(doc: SequenceFileDoc): TreeOutput {
  const data = clone(doc.props);
  data.name = 'Data';
  data.kind = 'Container';
  if (!data.xml?.attrs) data.xml = { ...data.xml, attrs: [['classname', 'SequenceFileData']] };
  const shells = data.xml.shells ?? {};
  const seqArr = shells.Seq ? clone(shells.Seq) : make('Seq', 'Array');
  seqArr.name = 'Seq';
  seqArr.elementType = { kind: 'Container' };
  setArrayElements(seqArr, doc.sequences.map(seqToProp));
  const fg = clone(doc.fileGlobals);
  fg.name = 'FileGlobalDefaults';
  fg.kind = 'Container';
  // Model option: rewrite only when it no longer says what the file says.
  if (JSON.stringify(modelOptionOf(data)) !== JSON.stringify(doc.modelOption.path ? doc.modelOption : { kind: doc.modelOption.kind })) {
    setScalar(data, 'ModelOption', 'Number', Math.max(0, MODEL_KIND.indexOf(doc.modelOption.kind)), DATA_ORDER);
    const mf = get(data, 'ModelFile');
    if (mf) mf.value = doc.modelOption.path ?? '';
    else if (doc.modelOption.path) {
      const p = make('ModelFile', 'Path', doc.modelOption.path, 'PathValue', 'Path');
      data.fields = data.fields ?? [];
      data.fields.push(p);
    }
  }
  place(data, [seqArr, fg].filter((f) => keep(data, f)), DATA_ORDER);
  const header = data.xml.wrapAttrs;
  data.xml = { ...data.xml };
  delete data.xml.wrapAttrs;
  delete data.xml.shells;
  delete data.xml.fieldOrder;
  return { data, header, types: doc.types, headerUnknown: doc.unknown };
}

function seqToProp(seq: SequenceDoc): PropertyObject {
  const p = clone(seq.props);
  p.name = seq.name;
  p.kind = 'Container';
  if (seq.comment !== undefined) p.comment = seq.comment; else delete p.comment;
  const shells = p.xml?.shells ?? {};
  p.xml = { ...(p.xml ?? {}), tag: p.xml?.tag ?? 'Sequence' };
  delete p.xml.shells;
  const params = { ...clone(seq.parameters), name: 'Parameters' };
  const locals = { ...clone(seq.locals), name: 'Locals' };
  const groups = GROUPS.map(({ prop, key }) => {
    const arr = shells[prop] ? clone(shells[prop]) : make(prop, 'Array');
    arr.name = prop;
    arr.elementType = { kind: 'Container' };
    setArrayElements(arr, seq[key].map(stepToProp));
    return arr;
  });
  if (seqKindOf(p) !== seq.kind) {
    const rts = get(p, 'RTS') ?? (() => { const r = make('RTS', 'Container'); (p.fields ??= []).push(r); return r; })();
    setScalar(rts, 'Type', 'Number', seqKindToNum(seq.kind, seq.name));
  }
  place(p, [params, locals, ...groups].filter((f) => keep(p, f)), SEQ_ORDER);
  delete p.xml.fieldOrder;
  return p;
}

export function stepToProp(step: StepDoc): PropertyObject {
  const p = clone(step.props);
  p.name = step.name;
  p.kind = 'Container';
  p.typeName = step.type;
  if (step.comment !== undefined) p.comment = step.comment; else delete p.comment;
  p.xml = { ...(p.xml ?? {}), tag: p.xml?.tag ?? 'Step' };
  const ts = writeTS(step);
  place(p, [ts], ['TS']);
  delete p.xml.fieldOrder;
  return p;
}

// ---- types ----------------------------------------------------------------------------------------

const SUBSTEP_KIND: Record<string, StepTypeSubstep['kind']> = { EditSubstep: 'Edit', PreStepSubstep: 'PreStep', PostStepSubstep: 'PostStep' };

/** A typedef's root property to a TypeDef. Step types also get a read-only summary in `stepType`. */
export function typeFromRoot(root: PropertyObject, sourceFile: string): TypeDef {
  const cls = root.xml?.attrs?.find(([k]) => k === 'classname')?.[1];
  const version = root.xml?.attrs?.find(([k]) => k === 'typeversion')?.[1] ?? '';
  const t: TypeDef = { name: root.name, version, kind: cls === 'StepType' ? 'StepType' : 'DataType', root, sourceFile };
  if (t.kind === 'StepType') {
    const substeps = (get(root, 'Substeps')?.elements ?? []).map((s): StepTypeSubstep => {
      const m = moduleFromTS(get(s, 'TS'));
      return { kind: SUBSTEP_KIND[s.typeName ?? ''] ?? 'Custom', name: s.name, module: m.module ?? { adapter: m.adapter, params: [] } };
    });
    t.stepType = { substeps, codeTemplates: [] };
    const menu = text(getPath(root, ['Menu', 'ItemName']));
    if (menu) t.stepType.menuName = menu;
  }
  return t;
}
