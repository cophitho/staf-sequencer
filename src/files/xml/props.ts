// Small PropertyObject helpers the files lane uses to read and patch trees built from files.
import type { PropKind, PropertyObject, Scalar } from '../../shared/model/property';

export const get = (c: PropertyObject | undefined, name: string): PropertyObject | undefined =>
  c?.fields?.find((f) => f.name === name);

export function getPath(c: PropertyObject | undefined, path: string[]): PropertyObject | undefined {
  let cur = c;
  for (const n of path) cur = get(cur, n);
  return cur;
}

export const text = (p: PropertyObject | undefined): string | undefined =>
  p === undefined || p.value === undefined || p.value === null ? undefined : String(p.value);
export const num = (p: PropertyObject | undefined): number | undefined =>
  p === undefined || p.value === undefined || p.value === null ? undefined : Number(p.value);
export const bool = (p: PropertyObject | undefined): boolean | undefined =>
  p === undefined || p.value === undefined || p.value === null ? undefined : Boolean(p.value);

/** A new property with no file bookkeeping; the writer gives it the canonical classname. */
export function make(name: string, kind: PropKind, value?: Scalar, cls?: string, typeName?: string): PropertyObject {
  const p: PropertyObject = { name, kind, flags: 0 };
  if (kind === 'Container') p.fields = [];
  else if (kind === 'Array') { p.elements = []; p.elementType = { kind: 'Container' }; p.lowerBounds = [0]; p.upperBounds = [-1]; }
  else p.value = value ?? (kind === 'Number' ? 0 : kind === 'Boolean' ? false : kind === 'Reference' ? null : '');
  if (typeName) p.typeName = typeName;
  if (cls || typeName) {
    const attrs: [string, string][] = [];
    if (typeName) attrs.push(['typename', typeName], ['xsi:type', typeName]);
    if (cls) attrs.push(['classname', cls]);
    p.xml = { attrs };
  }
  return p;
}

/**
 * Inserts or returns a member. `order` is the canonical member order: a new member goes before the first
 * existing member that comes after it there, so patched files keep TestStand's layout.
 */
export function ensure(c: PropertyObject, name: string, create: () => PropertyObject, order?: readonly string[]): PropertyObject {
  const found = get(c, name);
  if (found) return found;
  const p = create();
  p.name = name;
  const fields = (c.fields ??= []);
  const rank = order ? order.indexOf(name) : -1;
  let at = fields.length;
  if (rank >= 0) {
    const i = fields.findIndex((f) => { const r = order!.indexOf(f.name); return r > rank; });
    if (i >= 0) at = i;
  }
  fields.splice(at, 0, p);
  return p;
}

/** Sets a scalar member, creating it with `kind` when missing. */
export function setScalar(c: PropertyObject, name: string, kind: PropKind, value: Scalar, order?: readonly string[], cls?: string): void {
  const p = ensure(c, name, () => make(name, kind, value, cls), order);
  if (p.kind === 'Number' && p.numRep && p.numRep !== 'Double' && typeof value === 'number') p.value = BigInt(Math.trunc(value));
  else p.value = value;
}

export function setArrayElements(arr: PropertyObject, elements: PropertyObject[]): void {
  arr.elements = elements;
  arr.lowerBounds = [0];
  arr.upperBounds = [elements.length - 1];
}

/** Deep equality for plain data, ignoring keys whose value is undefined. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => same(x, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Drops undefined keys so typed objects built from files compare cleanly. */
export function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o)) if ((o as Record<string, unknown>)[k] === undefined) delete (o as Record<string, unknown>)[k];
  return o;
}

/** A copy without files-lane bookkeeping: what a person or another lane means by "the same tree". */
export function stripMeta<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripMeta) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'xml' && x !== undefined) out[k] = stripMeta(x);
    return out as T;
  }
  return v;
}
