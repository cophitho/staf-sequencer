// PropertyObject: the one data model (plan A7). Sequence files, variables, step properties, results and
// station settings are trees of these, in the same shape TestStand files serialize.
// Plain objects only (immer and structured-clone friendly). Int64/UInt64 values are bigint.

export type NumRep = 'Double' | 'Int64' | 'UInt64';
export type PropKind =
  | 'Number' | 'String' | 'Boolean' | 'Reference' | 'Container' | 'Enum' | 'Array' | 'Path' | 'Expression';

export type Scalar = number | bigint | string | boolean | null;

/** Anything a reader did not model, kept verbatim and re-emitted on save (Review Focus 1). */
export interface UnknownXml { xml: string; after?: string }

export interface TypeRef { kind: PropKind; typeName?: string; numRep?: NumRep }

/**
 * File-format bookkeeping the files lane keeps so an unchanged save reproduces the file (Review Focus 1).
 * Other lanes never need to read or set it; copying a property copies it along, which is harmless.
 */
export interface XmlMeta {
  /** Element tag when it is not the property name (array items: "Step", "Sequence", "_NAME_IN_ATTRIBUTE_"). */
  tag?: string;
  /** Every attribute as read, in file order. The writer refreshes the ones it models. */
  attrs?: [string, string][];
  /** Child element tags in file order (value, subprops, comment, and unknown ones). */
  children?: string[];
  /** Container member names in file order, including members the reader lifted into typed slots. */
  fieldOrder?: string[];
  /** Scalar text exactly as read, kept when the parsed value would print differently ("1.50", "NAN"). */
  rawText?: string;
  /** Attributes of a wrapping element (typedef, teststandfileheader). */
  wrapAttrs?: [string, string][];
  /** Array holder (<value lbound ubound>) attributes, and holder children that are not items (elemproto). */
  holderAttrs?: [string, string][];
  holderExtra?: UnknownXml[];
  /** Shells of members lifted into typed slots (step group arrays), so their attributes survive. */
  shells?: Record<string, PropertyObject>;
}

export interface PropertyObject {
  name: string;
  kind: PropKind;
  /** Named type this property is an instance of, e.g. "Error", "Path", a custom data type, a step type. */
  typeName?: string;
  numRep?: NumRep;
  enumType?: string;
  value?: Scalar;
  /** TestStand property flags, bit-exact (see flags.ts). */
  flags: number;
  comment?: string;
  /** Ordered container members. */
  fields?: PropertyObject[];
  /** Arrays: element type, per-dimension bounds, elements in row-major order. */
  elementType?: TypeRef;
  lowerBounds?: number[];
  upperBounds?: number[];
  elements?: PropertyObject[];
  /** Per-property attributes (a Container). */
  attributes?: PropertyObject;
  unknown?: UnknownXml[];
  /** Files lane bookkeeping for lossless save (optional; see XmlMeta). */
  xml?: XmlMeta;
}

// ---- constructors -------------------------------------------------------------------------------

/** A Number property. Int64/UInt64 values are bigint; pass a bigint to keep values above 2^53 exact. */
export const num = (name: string, value: number | bigint = 0, numRep: NumRep = 'Double'): PropertyObject =>
  numRep === 'Double'
    ? { name, kind: 'Number', value: Number(value), flags: 0 }
    : { name, kind: 'Number', numRep, value: toInt64(value, numRep, name), flags: 0 };
export const str = (name: string, value = ''): PropertyObject => ({ name, kind: 'String', value, flags: 0 });
export const bool = (name: string, value = false): PropertyObject => ({ name, kind: 'Boolean', value, flags: 0 });
export const ref = (name: string): PropertyObject => ({ name, kind: 'Reference', value: null, flags: 0 });
export const path = (name: string, value = ''): PropertyObject => ({ name, kind: 'Path', value, flags: 0 });
export const expr = (name: string, value = ''): PropertyObject => ({ name, kind: 'Expression', value, flags: 0 });
export const container = (name: string, fields: PropertyObject[] = [], typeName?: string): PropertyObject =>
  typeName ? { name, kind: 'Container', typeName, fields, flags: 0 } : { name, kind: 'Container', fields, flags: 0 };
export function array(name: string, elementType: TypeRef, elements: PropertyObject[] = [], upper?: number[]): PropertyObject {
  const n = elements.length;
  return {
    name, kind: 'Array', elementType, flags: 0, elements,
    lowerBounds: upper ? upper.map(() => 0) : [0],
    upperBounds: upper ?? [n - 1],
  };
}

/** The standard Error container every step result carries. */
export const errorContainer = (name = 'Error'): PropertyObject =>
  container(name, [bool('Occurred'), num('Code', 0, 'Int64'), str('Msg')], 'Error');

// ---- lookup strings -----------------------------------------------------------------------------

export type PathSeg = { name: string } | { index: number[] };

/** Parses a TestStand lookup string: `Locals.arr[2].x`, `Step.Result.Numeric`, `Locals["a b"]`, `arr[1][2]`, `arr[1,2]`. */
export function parseLookup(lookup: string): PathSeg[] {
  const segs: PathSeg[] = [];
  let i = 0;
  const s = lookup.trim();
  while (i < s.length) {
    const c = s[i];
    if (c === '.') { i++; continue; }
    if (c === '[') {
      // A quoted name may itself contain ']' or '.', so find the closing quote first.
      const q = s[i + 1] === '"' ? s.indexOf('"', i + 2) : i;
      if (q < 0) throw new LookupError(`Unclosed " in "${lookup}"`);
      const end = s.indexOf(']', q);
      if (end < 0) throw new LookupError(`Unclosed [ in "${lookup}"`);
      const inner = s.slice(i + 1, end).trim();
      if (/^".*"$/.test(inner)) segs.push({ name: inner.slice(1, -1) });
      else {
        const idx = inner.split(',').map((t) => Number(t.trim()));
        if (idx.some((n) => !Number.isInteger(n))) throw new LookupError(`Bad index [${inner}] in "${lookup}"`);
        segs.push({ index: idx });
      }
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < s.length && s[j] !== '.' && s[j] !== '[') j++;
    const name = s.slice(i, j).trim();
    if (!name) throw new LookupError(`Empty name in "${lookup}"`);
    segs.push({ name });
    i = j;
  }
  return segs;
}

export class LookupError extends Error {}

export function field(p: PropertyObject, name: string): PropertyObject | undefined {
  const lower = name.toLowerCase();
  // TestStand lookups are case-insensitive.
  return p.fields?.find((f) => f.name === name) ?? p.fields?.find((f) => f.name.toLowerCase() === lower);
}

/** Row-major offset of an index tuple in an array property. */
export function offsetOf(arr: PropertyObject, index: number[]): number {
  const lo = arr.lowerBounds ?? [0];
  const hi = arr.upperBounds ?? [(arr.elements?.length ?? 0) - 1];
  if (index.length !== lo.length) {
    if (index.length === 1 && lo.length > 1) return index[0]; // flat offset
    throw new LookupError(`Array ${arr.name} has ${lo.length} dimension(s), index has ${index.length}`);
  }
  let off = 0;
  for (let d = 0; d < lo.length; d++) {
    const size = hi[d] - lo[d] + 1;
    const k = index[d] - lo[d];
    if (k < 0 || k >= size) throw new LookupError(`Index ${index[d]} out of bounds for ${arr.name} [${lo[d]}..${hi[d]}]`);
    off = off * size + k;
  }
  return off;
}

/** Resolves a lookup string from a root container. Returns undefined when any segment is missing. */
export function resolve(root: PropertyObject, lookup: string | PathSeg[]): PropertyObject | undefined {
  const segs = typeof lookup === 'string' ? parseLookup(lookup) : lookup;
  let cur: PropertyObject | undefined = root;
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    if (!cur) return undefined;
    if ('name' in seg) cur = field(cur, seg.name);
    else {
      if (cur.kind !== 'Array') return undefined;
      // `arr[1][2]` parses as two index segments; a 2-D array takes them together as one tuple.
      const dims = (cur.lowerBounds ?? [0]).length;
      const index = [...seg.index];
      while (index.length < dims && k + 1 < segs.length && 'index' in segs[k + 1]) {
        index.push(...(segs[++k] as { index: number[] }).index);
      }
      const off = offsetOf(cur, index);
      cur = cur.elements?.[off];
    }
  }
  return cur;
}

export function exists(root: PropertyObject, lookup: string): boolean {
  try { return resolve(root, lookup) !== undefined; } catch { return false; }
}

/** Sets the scalar value of an existing property. Throws when the property is missing or not a scalar. */
export function setValue(root: PropertyObject, lookup: string, value: Scalar): void {
  const p = resolve(root, lookup);
  if (!p) throw new LookupError(`Unknown property "${lookup}"`);
  assign(p, value);
}

/** Assigns a scalar to a property, converting to its kind and numeric representation. */
export function assign(p: PropertyObject, value: Scalar): void {
  switch (p.kind) {
    case 'Number':
      if (p.numRep && p.numRep !== 'Double') p.value = toInt64(value, p.numRep, p.name);
      else p.value = typeof value === 'bigint' ? Number(value) : Number(value);
      return;
    case 'Boolean': p.value = Boolean(value); return;
    case 'String': case 'Path': case 'Expression': p.value = value === null ? '' : String(value); return;
    case 'Enum': p.value = value; return;
    case 'Reference': p.value = value; return;
    default: throw new LookupError(`Cannot assign a scalar to ${p.kind} property "${p.name}"`);
  }
}

const INT_RANGE: Record<'Int64' | 'UInt64', [bigint, bigint]> = {
  Int64: [-(2n ** 63n), 2n ** 63n - 1n],
  UInt64: [0n, 2n ** 64n - 1n],
};

/**
 * Converts a scalar to a 64-bit integer value without ever passing through a double when it does not have
 * to (bigint and integer strings stay exact). Out-of-range values throw instead of wrapping: silently
 * wrapping a measured value would put a wrong number in a report.
 */
export function toInt64(value: Scalar, rep: 'Int64' | 'UInt64', name = ''): bigint {
  let b: bigint;
  try {
    if (typeof value === 'bigint') b = value;
    else if (typeof value === 'string' && /^\s*[+-]?\d+\s*$/.test(value)) b = BigInt(value.trim());
    else if (typeof value === 'string' && /^\s*0x[0-9a-f]+\s*$/i.test(value)) b = BigInt(value.trim());
    else if (typeof value === 'boolean') b = value ? 1n : 0n;
    else if (value === null) b = 0n;
    else b = BigInt(Math.trunc(Number(value)));
  } catch {
    throw new LookupError(`"${String(value)}" is not a valid ${rep} value${name ? ` for "${name}"` : ''}.`);
  }
  const [lo, hi] = INT_RANGE[rep];
  if (b < lo || b > hi) throw new LookupError(`${b} is out of range for ${rep}${name ? ` property "${name}"` : ''}.`);
  return b;
}

/** Inserts or replaces a direct child, creating intermediate containers. */
export function setField(root: PropertyObject, lookup: string, prop: PropertyObject): void {
  const segs = parseLookup(lookup);
  let cur = root;
  for (let k = 0; k < segs.length - 1; k++) {
    const seg = segs[k];
    if (!('name' in seg)) throw new LookupError('setField supports names only');
    let next = field(cur, seg.name);
    if (!next) { next = container(seg.name); (cur.fields ??= []).push(next); }
    cur = next;
  }
  const last = segs[segs.length - 1];
  if (!('name' in last)) throw new LookupError('setField supports names only');
  const named = { ...prop, name: last.name };
  const fields = (cur.fields ??= []);
  const i = fields.findIndex((f) => f.name.toLowerCase() === last.name.toLowerCase());
  if (i >= 0) fields[i] = named; else fields.push(named);
}

export function clone<T>(v: T): T {
  return structuredClone(v);
}

/** Scalar value as JS, or the property itself for containers and arrays. */
export function valueOf(p: PropertyObject): Scalar | PropertyObject {
  return p.kind === 'Container' || p.kind === 'Array' ? p : (p.value ?? null);
}

/** Total element count of an array property. */
export function numElements(arr: PropertyObject): number {
  const lo = arr.lowerBounds ?? [0];
  const hi = arr.upperBounds ?? [-1];
  return lo.reduce((n, l, d) => n * Math.max(0, hi[d] - l + 1), 1);
}

/** JSON-safe plain view (bigint as string) for reports, logs and the agent. */
export function toPlain(p: PropertyObject): unknown {
  if (p.kind === 'Container') return Object.fromEntries((p.fields ?? []).map((f) => [f.name, toPlain(f)]));
  if (p.kind === 'Array') return (p.elements ?? []).map(toPlain);
  return typeof p.value === 'bigint' ? p.value.toString() : (p.value ?? null);
}
