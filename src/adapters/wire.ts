// The value encoding every adapter host speaks (plain JSON, so Python, C# and Node hosts read it without a library).
// TestStand values carry things JSON lacks: 64-bit integers, ordered containers, object references and the
// sequence context. Each gets a one-key tagged object:
//   {"$i64":"-5"} {"$u64":"18446744073709551615"} {"$f":"NaN"} {"$c":{name:value,...}} {"$tuple":[...]}
//   {"$ref":"pyobj:s1:7"} {"$ctx":"token"} {"$b64":"..."}
// Arrays are JSON arrays; null is null. Hosts decode tags into native values and encode results the same way.
import type { ExprValue } from '../shared/expr/contracts';
import { container, type PropertyObject } from '../shared/model/property';

export type Wire =
  | null | boolean | number | string | Wire[]
  | { $i64: string } | { $u64: string } | { $f: 'NaN' | 'Infinity' | '-Infinity' }
  | { $c: { [name: string]: Wire } } | { $tuple: Wire[] } | { $ref: string } | { $ctx: string } | { $b64: string };

export function isPropertyObject(v: unknown): v is PropertyObject {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as PropertyObject).kind === 'string'
    && typeof (v as PropertyObject).flags === 'number';
}

function numToWire(n: number): Wire {
  if (Number.isFinite(n)) return n;
  return { $f: Number.isNaN(n) ? 'NaN' : n > 0 ? 'Infinity' : '-Infinity' };
}

/** Encodes an evaluated expression value (or a property) for a host. */
export function toWire(v: ExprValue | PropertyObject | undefined): Wire {
  if (v === undefined || v === null) return null;
  if (typeof v === 'bigint') return { $i64: v.toString() };
  if (typeof v === 'number') return numToWire(v);
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map((x) => toWire(x));
  return propToWire(v);
}

export function propToWire(p: PropertyObject): Wire {
  switch (p.kind) {
    case 'Container':
      return { $c: Object.fromEntries((p.fields ?? []).map((f) => [f.name, propToWire(f)])) };
    case 'Array':
      return arrayToWire(p);
    case 'Number': {
      const v = p.value;
      if (p.numRep === 'UInt64') return { $u64: String(v ?? 0) };
      if (p.numRep === 'Int64') return { $i64: String(v ?? 0) };
      return numToWire(typeof v === 'bigint' ? Number(v) : Number(v ?? 0));
    }
    case 'Boolean': return Boolean(p.value);
    case 'Reference': return p.value === null || p.value === undefined || p.value === '' ? null : { $ref: String(p.value) };
    case 'Enum': return typeof p.value === 'bigint' ? { $i64: p.value.toString() } : (p.value as Wire) ?? 0;
    default: return p.value === null || p.value === undefined ? '' : String(p.value);
  }
}

/** Multi-dimensional arrays go as nested lists (row-major), which is how Python and C# see them. */
function arrayToWire(p: PropertyObject): Wire {
  const els = (p.elements ?? []).map(propToWire);
  const lo = p.lowerBounds ?? [0];
  const hi = p.upperBounds ?? [els.length - 1];
  if (lo.length <= 1) return els;
  const dims = lo.map((l, d) => Math.max(0, hi[d] - l + 1));
  const build = (d: number, off: number): Wire[] => {
    const size = dims[d];
    const stride = dims.slice(d + 1).reduce((a, b) => a * b, 1);
    const out: Wire[] = [];
    for (let i = 0; i < size; i++) out.push(d === dims.length - 1 ? els[off + i] : build(d + 1, off + i * stride));
    return out;
  };
  return build(0, 0);
}

export class Tuple {
  constructor(public items: ExprValue[]) {}
}
export class Handle {
  constructor(public id: string, public expanded?: PropertyObject) {}
}

/** Decodes a host result into an ExprValue. Containers become Container properties; refs become Handle objects. */
export function fromWire(w: unknown, name = 'Value'): ExprValue | Tuple | Handle {
  if (w === null || w === undefined) return null;
  if (typeof w === 'number' || typeof w === 'string' || typeof w === 'boolean') return w;
  if (Array.isArray(w)) return w.map((x) => fromWire(x) as ExprValue);
  if (typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if ('$i64' in o) return BigInt(String(o.$i64));
    if ('$u64' in o) return BigInt(String(o.$u64));
    if ('$f' in o) return o.$f === 'NaN' ? NaN : o.$f === 'Infinity' ? Infinity : -Infinity;
    if ('$ref' in o) {
      const expanded = '$c' in o && o.$c && typeof o.$c === 'object' && !Array.isArray(o.$c)
        ? wireContainer(name, o.$c as Record<string, unknown>)
        : undefined;
      return new Handle(String(o.$ref), expanded);
    }
    if ('$tuple' in o) return new Tuple((o.$tuple as unknown[]).map((x) => fromWire(x) as ExprValue));
    if ('$b64' in o) return Buffer.from(String(o.$b64), 'base64').toString('latin1');
    if ('$c' in o) return wireContainer(name, o.$c as Record<string, unknown>);
    // A plain object from a host that does not tag containers.
    return wireContainer(name, o);
  }
  return null;
}

function wireContainer(name: string, fields: Record<string, unknown>): PropertyObject {
  return container(name, Object.entries(fields).map(([k, v]) => valueToProp(k, fromWire(v, k))));
}

/** Builds a property holding a decoded value, inferring its kind. */
export function valueToProp(name: string, v: ExprValue | Tuple | Handle): PropertyObject {
  if (v instanceof Handle) return { name, kind: 'Reference', value: v.id, flags: 0 };
  if (v instanceof Tuple) return container(name, v.items.map((x, i) => valueToProp(`Item${i}`, x)));
  if (v === null) return { name, kind: 'Reference', value: null, flags: 0 };
  if (typeof v === 'number') return { name, kind: 'Number', value: v, flags: 0 };
  if (typeof v === 'bigint') return { name, kind: 'Number', numRep: 'Int64', value: v, flags: 0 };
  if (typeof v === 'string') return { name, kind: 'String', value: v, flags: 0 };
  if (typeof v === 'boolean') return { name, kind: 'Boolean', value: v, flags: 0 };
  if (Array.isArray(v)) {
    const els = v.map((x, i) => valueToProp(`[${i}]`, x));
    const first = els[0];
    return {
      name, kind: 'Array', flags: 0, elements: els, lowerBounds: [0], upperBounds: [els.length - 1],
      elementType: first ? { kind: first.kind, ...(first.numRep ? { numRep: first.numRep } : {}) } : { kind: 'Number' },
    };
  }
  return { ...v, name };
}

/** The ExprValue form adapters return in AdapterCallResult.outputs (Handle -> handle string, Tuple -> container). */
export function toExprValue(v: ExprValue | Tuple | Handle, name = 'Value'): ExprValue {
  if (v instanceof Handle) return { name, kind: 'Reference', value: v.id, flags: 0 };
  if (v instanceof Tuple) return { ...valueToProp(name, v), typeName: '$tuple' };
  return v;
}
