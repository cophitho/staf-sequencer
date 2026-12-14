// The older "Prop" XML grammar: `<Prop Name="X" Type="Obj|Array|String|Number|Boolean" TypeName="...">` wrapping
// a `<Value>`, inside a `<TS:File>` root. Our TestFlow importer has read it since 2026 (its fixtures are in
// _ours/lib/import/__fixtures__); whether a shipping TestStand still writes it is UNVERIFIED (Task 8).
// This module rewrites it into the canonical tree the TestStand grammar produces (Data > Seq > Sequence >
// Main > Step > TS), so one mapper serves both grammars. Saving always writes the TestStand grammar.
import type { PropKind, PropertyObject } from '../../shared/model/property';
import { attr, elements, textOf, type XEl } from './dom';
import { get, make } from './props';
import { moduleFromPropGrammar, setModule } from './step-codec';

const TYPE_KIND: Record<string, PropKind> = {
  String: 'String', Number: 'Number', Boolean: 'Boolean', Obj: 'Container', Array: 'Array',
  Reference: 'Reference', Path: 'Path', Expression: 'Expression', Enum: 'Enum', Int64: 'Number', UInt64: 'Number',
};

function propFromPropEl(x: XEl, warnings: string[]): PropertyObject {
  const type = attr(x, 'Type') ?? '';
  const valueEl = elements(x).find((c) => c.tag === 'Value');
  const children = valueEl ? elements(valueEl).filter((c) => c.tag === 'Prop') : [];
  let kind = TYPE_KIND[type];
  if (!kind) {
    kind = children.length ? 'Container' : 'String';
    if (type) warnings.push(`Unknown Prop type "${type}" read as ${kind}.`);
  }
  const p: PropertyObject = { name: attr(x, 'Name') ?? '', kind, flags: 0 };
  if (type === 'Int64' || type === 'UInt64') p.numRep = type;
  const tn = attr(x, 'TypeName');
  if (tn) p.typeName = tn;
  const fl = attr(x, 'Flags');
  if (fl && /^-?\d+$/.test(fl)) p.flags = Number(fl);
  const cm = attr(x, 'Comment');
  if (cm !== undefined) p.comment = cm;
  if (kind === 'Container') p.fields = children.map((c) => propFromPropEl(c, warnings));
  else if (kind === 'Array') {
    p.elements = children.map((c) => propFromPropEl(c, warnings));
    const et = TYPE_KIND[attr(x, 'ElementType') ?? 'Obj'] ?? 'Container';
    p.elementType = { kind: et };
    p.lowerBounds = [0];
    p.upperBounds = [p.elements.length - 1];
  } else {
    const t = valueEl ? textOf(valueEl) : '';
    if (kind === 'Number') p.value = p.numRep ? BigInt(t.trim() || '0') : t.trim() === '' ? 0 : Number(t);
    else if (kind === 'Boolean') p.value = t.trim().toLowerCase() === 'true';
    else if (kind === 'Reference') p.value = null;
    else p.value = t;
  }
  return p;
}

const strOf = (p: PropertyObject | undefined) => (p?.value === undefined || p.value === null ? undefined : String(p.value));

function canonicalStep(raw: PropertyObject): PropertyObject {
  const fields = raw.fields ?? [];
  const nameProp = get(raw, 'Name');
  const ts = get(raw, 'TS') ?? make('TS', 'Container');
  const typeProp = get(ts, 'StepType');
  const mod = get(raw, 'Module');
  ts.fields = (ts.fields ?? []).filter((f) => f !== typeProp);
  if (mod) {
    const { adapter, module } = moduleFromPropGrammar(mod);
    setModule(ts, adapter, module);
  }
  const rest = fields.filter((f) => f !== nameProp && f.name !== 'TS' && f !== mod);
  const step: PropertyObject = { name: strOf(nameProp) ?? raw.name, kind: 'Container', flags: raw.flags, fields: [ts, ...rest], xml: { tag: 'Step' } };
  const type = strOf(typeProp) ?? (raw.typeName && raw.typeName !== 'Step' ? raw.typeName : undefined);
  if (type) step.typeName = type;
  if (raw.comment !== undefined) step.comment = raw.comment;
  return step;
}

const GROUPS = ['Setup', 'Main', 'Cleanup'];

function canonicalSequence(raw: PropertyObject): PropertyObject {
  const kids = raw.kind === 'Array' ? raw.elements ?? [] : raw.fields ?? [];
  const nameProp = kids.find((f) => f.name === 'Name' && f.kind === 'String');
  const fields = kids.filter((f) => f !== nameProp).map((f) => {
    if (!GROUPS.includes(f.name)) return f;
    const items = f.elements ?? f.fields ?? [];
    const arr = make(f.name, 'Array');
    arr.elements = items.map(canonicalStep);
    arr.upperBounds = [arr.elements.length - 1];
    return arr;
  });
  const seq: PropertyObject = { name: strOf(nameProp) ?? raw.name, kind: 'Container', flags: 0, fields, xml: { tag: 'Sequence' } };
  if (raw.comment !== undefined) seq.comment = raw.comment;
  return seq;
}

const looksLikeSequence = (p: PropertyObject) =>
  p.typeName === 'Sequence' || (p.fields ?? p.elements ?? []).some((f) => f.name === 'Name' || GROUPS.includes(f.name));

/** Reads a Prop-grammar document into the canonical Data tree. */
export function readPropGrammar(root: XEl, warnings: string[]): PropertyObject {
  const top = elements(root).filter((c) => c.tag === 'Prop').map((c) => propFromPropEl(c, warnings));
  const dataRaw = top.find((p) => p.name === 'Data' && p.kind === 'Container');
  const members = dataRaw ? dataRaw.fields ?? [] : top;
  const sequences: PropertyObject[] = [];
  const rest: PropertyObject[] = [];
  for (const m of members) {
    if (m.name === 'Seq') {
      // Our fixtures write one <Prop Name="Seq"> per sequence holding its members directly; a true array
      // of Sequence objects is read too.
      const kids = m.elements ?? m.fields ?? [];
      if (kids.some((k) => k.kind === 'Container' && looksLikeSequence(k)) && !kids.some((k) => k.name === 'Name')) sequences.push(...kids.map(canonicalSequence));
      else sequences.push(canonicalSequence(m));
    } else if (m.name === 'FileGlobals') rest.push({ ...m, name: 'FileGlobalDefaults' });
    else rest.push(m);
  }
  const seqArr = make('Seq', 'Array');
  seqArr.elements = sequences;
  seqArr.upperBounds = [sequences.length - 1];
  warnings.push('This file uses the older Prop XML layout. Saving writes TestStand\'s current XML layout.');
  return { name: 'Data', kind: 'Container', flags: 0, fields: [seqArr, ...rest], xml: { attrs: [['classname', 'SequenceFileData']] } };
}
