// Pure builders for the Variables pane and the Station Globals window: new variables of any type, unique
// names, and the SeqEditOps for insert, delete, rename, flags, numeric format and array bounds.
import { produce } from 'immer';
import { setBounds } from '../../shared/model/arrays';
import type { SequenceFileDoc, StationDoc, TypeDef } from '../../shared/model/doc';
import type { NumRep, PropertyObject, TypeRef } from '../../shared/model/property';
import { clone, container, parseLookup, resolve, str } from '../../shared/model/property';
import { elementMaker, instantiate, TypeRegistry } from '../../shared/model/types';
import { applyOpDraft } from '../../shared/ops/apply';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';

export type RootKey = 'Locals' | 'Parameters' | 'FileGlobals' | 'StationGlobals';

/** The op target for a root. StationGlobals has none: it lives in the station document. */
export function targetFor(root: RootKey, seq: string | undefined): PropTarget | null {
  switch (root) {
    case 'Locals': return seq ? { tree: 'locals', seq } : null;
    case 'Parameters': return seq ? { tree: 'parameters', seq } : null;
    case 'FileGlobals': return { tree: 'fileGlobals' };
    default: return null;
  }
}

/** What "Insert <kind>" creates. `array` adds bounds; `typeName` makes an instance of a named type. */
export interface NewVarSpec {
  kind: 'Number' | 'String' | 'Boolean' | 'Reference' | 'Container' | 'Dictionary' | 'Enum' | 'Path' | 'Expression' | 'Named';
  numRep?: NumRep;
  typeName?: string;
  array?: { lower: number[]; upper: number[] };
}

export const BASE_NAMES: Record<NewVarSpec['kind'], string> = {
  Number: 'Number', String: 'String', Boolean: 'Boolean', Reference: 'Reference', Container: 'Container', Dictionary: 'Dictionary',
  Enum: 'Enum', Path: 'Path', Expression: 'Expression', Named: 'Variable',
};

/** First free name like NI's defaults: Number, Number_1, Number_2... (case-insensitive). */
export function uniqueName(base: string, taken: string[]): string {
  const t = new Set(taken.map((x) => x.toLowerCase()));
  if (!t.has(base.toLowerCase())) return base;
  for (let i = 1; ; i++) if (!t.has(`${base}_${i}`.toLowerCase())) return `${base}_${i}`;
}

export function isValidName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

function scalarFor(spec: NewVarSpec, name: string, types: TypeDef[]): PropertyObject {
  switch (spec.kind) {
    case 'Number': return spec.numRep && spec.numRep !== 'Double' ? { name, kind: 'Number', numRep: spec.numRep, value: 0n, flags: 0 } : { name, kind: 'Number', value: 0, flags: 0 };
    case 'String': return str(name, '');
    case 'Boolean': return { name, kind: 'Boolean', value: false, flags: 0 };
    case 'Reference': return { name, kind: 'Reference', value: null, flags: 0 };
    case 'Container': return container(name);
    case 'Dictionary': return container(name, [], 'Dictionary');
    case 'Path': return { name, kind: 'Path', value: '', flags: 0 };
    case 'Expression': return { name, kind: 'Expression', value: '', flags: 0 };
    case 'Enum': case 'Named': {
      if (!spec.typeName) throw new Error('Choose a type.');
      return instantiate(TypeRegistry.withStandardTypes(types), spec.typeName, name);
    }
  }
}

function elementRef(spec: NewVarSpec): TypeRef {
  if (spec.kind === 'Named' || spec.kind === 'Enum') return { kind: spec.kind === 'Enum' ? 'Enum' : 'Container', typeName: spec.typeName };
  if (spec.kind === 'Dictionary') return { kind: 'Container', typeName: 'Dictionary' };
  return { kind: spec.kind, ...(spec.numRep && spec.numRep !== 'Double' ? { numRep: spec.numRep } : {}) };
}

/** A new variable for the spec. Arrays get default elements for their bounds. */
export function newVariable(spec: NewVarSpec, name: string, types: TypeDef[] = []): PropertyObject {
  if (!spec.array) return scalarFor(spec, name, types);
  let elementType = elementRef(spec);
  if (spec.kind === 'Named' && spec.typeName) elementType = { kind: scalarFor(spec, 'x', types).kind, typeName: spec.typeName };
  const arr: PropertyObject = { name, kind: 'Array', elementType, flags: 0, elements: [], lowerBounds: [0], upperBounds: [-1] };
  setBounds(arr, spec.array.lower, spec.array.upper, elementMaker(TypeRegistry.withStandardTypes(types)));
  return arr;
}

/** Where an insert goes: into the row when it is a container, else beside it in its parent. */
export function insertParent(root: PropertyObject, path: string): string {
  if (!path) return '';
  const p = resolve(root, path);
  if (p?.kind === 'Container' && (!p.typeName || p.typeName === 'Dictionary')) return path;
  const segs = parseLookup(path);
  const parent = segs.slice(0, -1);
  return parent.map((s) => ('name' in s ? s.name : '')).filter(Boolean).join('.');
}

export function insertOps(root: PropertyObject, target: PropTarget, atPath: string, spec: NewVarSpec, types: TypeDef[] = [], name?: string): { ops: SeqEditOp[]; name: string; path: string } {
  const parentPath = insertParent(root, atPath);
  const parent = parentPath ? resolve(root, parentPath) : root;
  if (!parent || parent.kind !== 'Container') throw new Error('Variables can only be inserted into containers.');
  const base = spec.kind === 'Named' || spec.kind === 'Enum' ? (spec.typeName ?? 'Variable') : BASE_NAMES[spec.kind];
  const nm = name ?? uniqueName(base, (parent.fields ?? []).map((f) => f.name));
  const prop = newVariable(spec, nm, types);
  return { ops: [{ op: 'insertProperty', target, parentPath, prop }], name: nm, path: parentPath ? `${parentPath}.${nm}` : nm };
}

/** Replaces a property with a changed copy (flags, format, bounds, comment): one undoable op. */
export function replaceOp(target: PropTarget, path: string, prop: PropertyObject): SeqEditOp {
  return { op: 'replaceProperty', target, path, prop };
}

export function withFlags(p: PropertyObject, flags: number): PropertyObject {
  return { ...clone(p), flags: flags >>> 0 };
}

/** TestStand keeps a property's display format in its NumericFormat attribute; '' removes it. */
export function numericFormatOf(p: PropertyObject): string {
  const f = p.attributes?.fields?.find((x) => x.name === 'NumericFormat');
  return typeof f?.value === 'string' ? f.value : '';
}

export function withNumericFormat(p: PropertyObject, format: string): PropertyObject {
  const c = clone(p);
  const others = (c.attributes?.fields ?? []).filter((x) => x.name !== 'NumericFormat');
  const fields = format ? [...others, str('NumericFormat', format)] : others;
  c.attributes = fields.length ? { ...(c.attributes ?? container('Attributes')), fields } : undefined;
  return c;
}

export function withBounds(p: PropertyObject, lower: number[], upper: number[], types: TypeDef[] = []): PropertyObject {
  const c = clone(p);
  setBounds(c, lower, upper, elementMaker(TypeRegistry.withStandardTypes(types)));
  return c;
}

export function withComment(p: PropertyObject, comment: string): PropertyObject {
  return { ...clone(p), comment: comment || undefined };
}

/**
 * Applies property ops to the station's StationGlobals by treating it as a file's FileGlobals: the same
 * op semantics (unique names, containers only, bounds) without a second implementation.
 */
export function applyToStationGlobals(station: StationDoc, ops: SeqEditOp[]): StationDoc {
  const fake = { fileGlobals: station.stationGlobals, sequences: [], types: [] } as unknown as SequenceFileDoc;
  const next = produce(fake, (draft) => {
    for (const op of ops) applyOpDraft(draft as SequenceFileDoc, retarget(op));
  });
  return { ...station, stationGlobals: next.fileGlobals };
}

function retarget(op: SeqEditOp): SeqEditOp {
  return 'target' in op ? ({ ...op, target: { tree: 'fileGlobals' } } as SeqEditOp) : op;
}

/** Numeric format builder (Numeric Format dialog). */
export interface FormatSpec { type: 'default' | 'decimal' | 'hex' | 'octal' | 'binary' | 'real' | 'exponent' | 'auto'; width?: number; precision?: number; prefix?: boolean; int64?: boolean }

export function buildFormat(s: FormatSpec): string {
  if (s.type === 'default') return '';
  const conv = { decimal: 'd', hex: 'x', octal: 'o', binary: 'b', real: 'f', exponent: 'e', auto: 'g' }[s.type];
  const integer = ['decimal', 'hex', 'octal', 'binary'].includes(s.type);
  return `%${s.prefix && integer && s.type !== 'decimal' ? '#' : ''}${s.width ? s.width : ''}${!integer && s.precision !== undefined ? `.${s.precision}` : ''}${s.int64 && integer ? 'I64' : ''}${conv}`;
}

export function parseFormat(f: string): FormatSpec {
  const m = /^%(#)?(\d+)?(?:\.(\d+))?(I64)?([dxXobfeEgG])$/.exec(f.trim());
  if (!m) return { type: 'default' };
  const type = ({ d: 'decimal', x: 'hex', X: 'hex', o: 'octal', b: 'binary', f: 'real', e: 'exponent', E: 'exponent', g: 'auto', G: 'auto' } as const)[m[5] as 'd'];
  return { type, prefix: !!m[1], width: m[2] ? Number(m[2]) : undefined, precision: m[3] ? Number(m[3]) : undefined, int64: !!m[4] };
}
