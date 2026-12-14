// TestStand's own XML grammar (the `<teststandfileheader>` files the Sequence Editor saves as "XML"):
// a property is an element named after it with a `classname`, an object's members sit in `<subprops>`, an
// array's items are the `<value>` children of `<value lbound ubound>`, and an array item carries its name in
// a `name` attribute with the item's class as its tag (`<Step typename name>`). Facts and their sources:
// docs/format/xml-grammar.md. This file maps elements to PropertyObjects and back, nothing more; what a
// property MEANS (steps, sequences) lives in map.ts and step-codec.ts.
import type { NumRep, PropKind, PropertyObject, Scalar, UnknownXml, XmlMeta } from '../../shared/model/property';
import { attr, el, elements, parseFragment, serialize, textOf, type XEl, type XNode } from './dom';

interface ClassInfo { kind: PropKind; numRep?: NumRep; elem?: PropKind; elemRep?: NumRep }

/** classname -> kind. Observed in golden.seq: Str Num Bool ExprValue PathValue Obj Objs Nums Strs. Others UNVERIFIED (Task 8). */
const CLASS_KIND: Record<string, ClassInfo> = {
  Str: { kind: 'String' },
  Num: { kind: 'Number' },
  Bool: { kind: 'Boolean' },
  ExprValue: { kind: 'Expression' },
  PathValue: { kind: 'Path' },
  Ref: { kind: 'Reference' },
  Obj: { kind: 'Container' },
  I64: { kind: 'Number', numRep: 'Int64' },
  U64: { kind: 'Number', numRep: 'UInt64' },
  Enum: { kind: 'Enum' },
  Objs: { kind: 'Array', elem: 'Container' },
  Nums: { kind: 'Array', elem: 'Number' },
  Strs: { kind: 'Array', elem: 'String' },
  Bools: { kind: 'Array', elem: 'Boolean' },
  Refs: { kind: 'Array', elem: 'Reference' },
  ExprValues: { kind: 'Array', elem: 'Expression' },
  PathValues: { kind: 'Array', elem: 'Path' },
  I64s: { kind: 'Array', elem: 'Number', elemRep: 'Int64' },
  U64s: { kind: 'Array', elem: 'Number', elemRep: 'UInt64' },
  Enums: { kind: 'Array', elem: 'Enum' },
};

/** Any other classname (SequenceFileData, StepType, CPythonModule, TEResult...) is a named object class. */
export function kindOfClass(cls: string): ClassInfo {
  return CLASS_KIND[cls] ?? { kind: 'Container' };
}

function scalarClass(kind: PropKind, numRep?: NumRep): string {
  switch (kind) {
    case 'Number': return numRep === 'Int64' ? 'I64' : numRep === 'UInt64' ? 'U64' : 'Num';
    case 'String': return 'Str';
    case 'Boolean': return 'Bool';
    case 'Expression': return 'ExprValue';
    case 'Path': return 'PathValue';
    case 'Reference': return 'Ref';
    case 'Enum': return 'Enum';
    default: return 'Obj';
  }
}

/** The classname to write: the one read when it still fits the property's kind, else the canonical one. */
export function classFor(p: PropertyObject): string {
  const orig = p.xml?.attrs?.find(([k]) => k === 'classname')?.[1] ?? (p.xml?.tag && p.xml.tag !== '_NAME_IN_ATTRIBUTE_' ? p.xml.tag : undefined);
  if (orig) {
    const info = kindOfClass(orig);
    const fits = info.kind === p.kind && (p.kind !== 'Array' || info.elem === p.elementType?.kind)
      && (p.kind !== 'Number' || (info.numRep ?? 'Double') === (p.numRep ?? 'Double'));
    if (fits) return orig;
  }
  if (p.kind === 'Array') {
    const e = p.elementType?.kind ?? 'Container';
    return e === 'Container' ? 'Objs' : `${scalarClass(e, p.elementType?.numRep)}s`;
  }
  return scalarClass(p.kind, p.numRep);
}

// ---- bounds ---------------------------------------------------------------------------------------

/** "[0][3]" -> [0, 3]; "[]" -> []. */
export function parseBounds(s: string | undefined): number[] {
  if (!s) return [];
  return [...s.matchAll(/\[\s*(-?\d+)\s*\]/g)].map((m) => Number(m[1]));
}
const fmtBounds = (b: number[]) => b.map((n) => `[${n}]`).join('');

// ---- scalars --------------------------------------------------------------------------------------

function parseScalar(kind: PropKind, numRep: NumRep | undefined, text: string): { value: Scalar; raw?: string } {
  switch (kind) {
    case 'Number': {
      const t = text.trim();
      if (numRep === 'Int64' || numRep === 'UInt64') {
        try { const v = BigInt(t || '0'); return v.toString() === text ? { value: v } : { value: v, raw: text }; }
        catch { return { value: 0n, raw: text }; }
      }
      const v = t === '' ? 0 : Number(t);
      return String(v) === text ? { value: v } : { value: v, raw: text };
    }
    case 'Boolean': {
      const v = text.trim().toLowerCase() === 'true';
      return String(v) === text ? { value: v } : { value: v, raw: text };
    }
    case 'Reference': return text ? { value: null, raw: text } : { value: null };
    default: return { value: text };
  }
}

function scalarText(p: PropertyObject): string {
  const raw = p.xml?.rawText;
  if (raw !== undefined) {
    const again = parseScalar(p.kind, p.numRep, raw).value;
    if (Object.is(again, p.value ?? null) || (typeof again === 'bigint' && again === p.value)) return raw;
    if (p.kind === 'Reference') return raw;
  }
  const v = p.value;
  if (v === null || v === undefined) return '';
  return typeof v === 'bigint' ? v.toString() : String(v);
}

function defaultScalar(kind: PropKind, numRep?: NumRep): Scalar {
  if (kind === 'Number') return numRep && numRep !== 'Double' ? 0n : 0;
  if (kind === 'Boolean') return false;
  if (kind === 'Reference') return null;
  return '';
}

const isDefault = (p: PropertyObject) => {
  const d = defaultScalar(p.kind, p.numRep);
  return p.value === undefined || p.value === d || (p.value === null && d === null);
};

// ---- read -----------------------------------------------------------------------------------------

const fragment = (x: XEl): string => serialize(x, { eol: '\n' });

/**
 * One element to a PropertyObject. `inArray` is true for an array item, whose tag is its class and whose
 * name is in a `name` attribute.
 */
export function propFromEl(x: XEl, inArray = false): PropertyObject {
  const meta: XmlMeta = {};
  if (x.attrs.length) meta.attrs = x.attrs.map(([k, v]) => [k, v] as [string, string]);
  const nameAttr = attr(x, 'name');
  let name = x.tag;
  if (nameAttr !== undefined || inArray) { name = nameAttr ?? ''; meta.tag = x.tag; }
  const kids = elements(x);
  const cls = attr(x, 'classname') ?? (inArray && x.tag !== '_NAME_IN_ATTRIBUTE_' ? x.tag : undefined);
  const hasSub = kids.some((k) => k.tag === 'subprops');
  const info: ClassInfo = cls ? kindOfClass(cls) : { kind: hasSub || !kids.some((k) => k.tag === 'value') ? 'Container' : 'String' };
  const p: PropertyObject = { name, kind: info.kind, flags: 0 };
  if (info.numRep) p.numRep = info.numRep;
  const tn = attr(x, 'typename');
  if (tn) p.typeName = tn;
  const vf = attr(x, 'valueflags');
  if (vf !== undefined && /^-?\d+$/.test(vf)) p.flags = Number(vf);
  if (info.kind === 'Container') p.fields = [];
  if (info.kind === 'Array') {
    p.elementType = info.elemRep ? { kind: info.elem!, numRep: info.elemRep } : { kind: info.elem! };
    p.elements = [];
    p.lowerBounds = [0];
    p.upperBounds = [-1];
  }

  const order: string[] = [];
  let seenValue = false, seenSub = false, seenComment = false;
  let prev: string | undefined;
  for (const k of kids) {
    order.push(k.tag);
    if (k.tag === 'value' && !seenValue && info.kind !== 'Container') {
      seenValue = true;
      if (info.kind === 'Array') readHolder(p, k, meta);
      else {
        const { value, raw } = parseScalar(info.kind, info.numRep, textOf(k));
        p.value = value;
        if (raw !== undefined) meta.rawText = raw;
      }
    } else if (k.tag === 'subprops' && !seenSub && info.kind === 'Container') {
      seenSub = true;
      p.fields = elements(k).map((f) => propFromEl(f, false));
    } else if (k.tag === 'comment' && !seenComment) {
      seenComment = true;
      p.comment = textOf(k);
    } else {
      (p.unknown ??= []).push(prev === undefined ? { xml: fragment(k) } : { xml: fragment(k), after: prev });
    }
    prev = k.tag;
  }
  if (info.kind !== 'Container' && info.kind !== 'Array' && !seenValue) p.value = defaultScalar(info.kind, info.numRep);
  meta.children = order;
  p.xml = meta;
  return p;
}

function readHolder(p: PropertyObject, holder: XEl, meta: XmlMeta) {
  if (holder.attrs.length) meta.holderAttrs = holder.attrs.map(([k, v]) => [k, v] as [string, string]);
  const lo = parseBounds(attr(holder, 'lbound'));
  const hi = parseBounds(attr(holder, 'ubound'));
  p.lowerBounds = lo.length ? lo : [0];
  p.upperBounds = hi.length ? hi : p.lowerBounds.map((l) => l - 1);
  const elemKind = p.elementType!.kind;
  let itemsSeen = false;
  for (const k of elements(holder)) {
    if (k.tag !== 'value') {
      (meta.holderExtra ??= []).push(itemsSeen ? { xml: fragment(k), after: 'items' } : { xml: fragment(k) });
      continue;
    }
    itemsSeen = true;
    const inner = elements(k)[0];
    if (inner) p.elements!.push(propFromEl(inner, true));
    else {
      // A scalar item is <value arrayindex='[i]'>text</value> (golden.seq, Strs).
      const { value, raw } = parseScalar(elemKind, p.elementType!.numRep, textOf(k));
      const e: PropertyObject = { name: '', kind: elemKind, value, flags: 0 };
      if (p.elementType!.numRep) e.numRep = p.elementType!.numRep;
      if (raw !== undefined || k.attrs.length) {
        e.xml = {};
        if (raw !== undefined) e.xml.rawText = raw;
        if (k.attrs.length) e.xml.attrs = k.attrs.map(([a, v]) => [a, v] as [string, string]);
      }
      p.elements!.push(e);
    }
  }
}

// ---- write ----------------------------------------------------------------------------------------

const MANAGED = ['typename', 'xsi:type', 'name', 'classname', 'valueflags'] as const;

/** A PropertyObject back to its element. Inverse of propFromEl for anything propFromEl produced. */
export function propToEl(p: PropertyObject, inArray = false): XEl {
  const meta = p.xml ?? {};
  const cls = classFor(p);
  const tag = meta.tag ?? (inArray ? cls : p.name);
  const orig = meta.attrs;
  const had = (k: string) => !!orig?.some(([a]) => a === k);

  const want = new Map<string, string>();
  if (p.typeName) {
    want.set('typename', p.typeName);
    if (!orig || had('xsi:type') || !had('typename')) want.set('xsi:type', p.typeName);
  }
  if (tag !== p.name || had('name')) want.set('name', p.name);
  // An array item's tag is its class (<Step>, <Sequence>), so it carries no classname; everything else does.
  // A property read without one keeps it that way.
  const classIsTag = inArray && tag === cls;
  if (had('classname') || (!orig && !classIsTag)) want.set('classname', cls);
  if (p.flags !== 0 || had('valueflags')) want.set('valueflags', String(p.flags));

  const attrs: [string, string][] = [];
  for (const [k, v] of orig ?? []) {
    if ((MANAGED as readonly string[]).includes(k)) {
      if (want.has(k)) { attrs.push([k, want.get(k)!]); want.delete(k); }
    } else attrs.push([k, v]);
  }
  for (const k of MANAGED) if (want.has(k)) attrs.push([k, want.get(k)!]);

  const children: XNode[] = [];
  const unknown = [...(p.unknown ?? [])].map((u) => ({ u, el: parseFragment(u.xml) }));
  const done = new Set<string>();
  const emit = (what: string) => {
    if (done.has(what)) return;
    if (what === 'value') {
      done.add(what);
      if (p.kind === 'Array') children.push(writeHolder(p));
      else if (p.kind !== 'Container') {
        const t = scalarText(p);
        children.push(el('value', [], t === '' ? [] : [{ t: 'text', text: t }]));
      }
    } else if (what === 'subprops') {
      done.add(what);
      if (p.kind === 'Container') children.push(el('subprops', [], (p.fields ?? []).map((f) => propToEl(f, false))));
    } else if (what === 'comment') {
      done.add(what);
      if (p.comment !== undefined) children.push(el('comment', [], p.comment ? [{ t: 'text', text: p.comment }] : []));
    } else {
      const i = unknown.findIndex((x) => x.el.tag === what);
      if (i >= 0) children.push(unknown.splice(i, 1)[0].el);
    }
  };
  const order = meta.children;
  for (const t of order ?? []) emit(t);
  const scalar = p.kind !== 'Container' && p.kind !== 'Array';
  if (!done.has('value') && (p.kind === 'Array' || (scalar && (!order || !isDefault(p))))) emit('value');
  if (!done.has('subprops') && p.kind === 'Container' && (p.fields?.length ?? 0) > 0) emit('subprops');
  if (!done.has('comment') && p.comment !== undefined) emit('comment');
  for (const x of unknown) children.push(x.el);
  return el(tag, attrs, children);
}

function writeHolder(p: PropertyObject): XEl {
  const meta = p.xml ?? {};
  const lo = p.lowerBounds ?? [0];
  const n = p.elements?.length ?? 0;
  const hi = p.upperBounds ?? [n - 1];
  const empty = n === 0;
  const want: Record<string, string> = { lbound: fmtBounds(lo), ubound: empty ? '[]' : fmtBounds(hi) };
  const attrs: [string, string][] = [];
  const orig = meta.holderAttrs;
  for (const [k, v] of orig ?? []) {
    if (k === 'lbound' || k === 'ubound') {
      const same = k === 'lbound' ? sameBounds(parseBounds(v), lo) : (empty ? parseBounds(v).length === 0 || sameBounds(parseBounds(v), hi) : sameBounds(parseBounds(v), hi));
      attrs.push([k, same ? v : want[k]]);
      delete want[k];
    } else attrs.push([k, v]);
  }
  for (const k of ['lbound', 'ubound']) if (k in want) attrs.push([k, want[k]]);
  const children: XNode[] = [];
  const extra = meta.holderExtra ?? [];
  for (const u of extra) if (u.after !== 'items') children.push(parseFragment(u.xml));
  const els = p.elements ?? [];
  els.forEach((e, i) => {
    if (e.kind === 'Container' || e.kind === 'Array') { children.push(el('value', [], [propToEl(e, true)])); return; }
    const t = scalarText(e);
    const index = fmtBounds(indexOf(i, lo, hi));
    const attrs: [string, string][] = e.xml?.attrs
      ? e.xml.attrs.map(([k, v]) => [k, k === 'arrayindex' ? index : v] as [string, string])
      : [['arrayindex', index]];
    children.push(el('value', attrs, t === '' ? [] : [{ t: 'text', text: t }]));
  });
  for (const u of extra) if (u.after === 'items') children.push(parseFragment(u.xml));
  return el('value', attrs, children);
}

/** Row-major offset -> index tuple. */
function indexOf(offset: number, lo: number[], hi: number[]): number[] {
  const out: number[] = [];
  let rest = offset;
  for (let d = lo.length - 1; d >= 0; d--) {
    const size = Math.max(1, (hi[d] ?? lo[d]) - lo[d] + 1);
    out.unshift(lo[d] + (rest % size));
    rest = Math.floor(rest / size);
  }
  return out;
}

const sameBounds = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---- the file header ------------------------------------------------------------------------------

/**
 * The header Test Sequencer writes for a new file. productname, type, the xsi namespace and the namespace
 * pattern are observed (golden.seq, TestStand 2019 format); the 2026 version numbers are UNVERIFIED (Task 8).
 */
export const HEADER_2026: [string, string][] = [
  ['type', 'SequenceFile'],
  ['fileversion', '1100'],
  ['productname', 'TestStand'],
  ['productversion', '2026 Q3 (26.3.0.0)'],
  ['compatibleversion', '26.0.0.0'],
  ['buildversion', '26.3.0.0'],
  ['xmlns:xsi', 'http://www.w3.org/2001/XMLSchema-instance'],
  ['xmlns', 'http://www.ni.com/TestStand/26.0.0/SequenceFile'],
];

export function headerFor(type: string, base: [string, string][] = HEADER_2026): [string, string][] {
  return base.map(([k, v]) => [k, k === 'type' ? type : v] as [string, string]);
}

/** "2019 (19.0.0.170)" -> "19.0.0.170". */
export function versionFromHeader(attrs: [string, string][]): string | undefined {
  const pv = attrs.find(([k]) => k === 'productversion')?.[1];
  const m = pv ? /\(([\d.]+)\)/.exec(pv) : null;
  return m?.[1] ?? attrs.find(([k]) => k === 'buildversion')?.[1];
}

export type { UnknownXml };
