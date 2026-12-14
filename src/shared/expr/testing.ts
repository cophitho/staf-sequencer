// Test support for the table-driven expression cases (src/shared/expr/cases/*.json): builds PropertyObject
// contexts and ExprEnv hooks from JSON, and normalizes results to JSON-comparable values.
import { array, bool, container, num, path, resolve, str, type PropertyObject, type TypeRef } from '../model/property';
import type { ExprEnv, ExprValue } from './contracts';
import { isProp, readProp } from './values';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function elementTypeOf(v: Json | undefined, hint?: { type?: string; numRep?: string }): TypeRef {
  if (hint?.type) return { kind: hint.type as TypeRef['kind'], ...(hint.numRep ? { numRep: hint.numRep as 'Int64' } : {}) };
  if (typeof v === 'string') return { kind: 'String' };
  if (typeof v === 'boolean') return { kind: 'Boolean' };
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if ('$i64' in v) return { kind: 'Number', numRep: 'Int64' };
    if ('$u64' in v) return { kind: 'Number', numRep: 'UInt64' };
    return { kind: 'Container' };
  }
  return { kind: 'Number' };
}

/** Builds one property from its JSON description. */
export function buildProp(name: string, v: Json): PropertyObject {
  if (v === null) return { name, kind: 'Reference', value: null, flags: 0 };
  if (typeof v === 'number') return num(name, v);
  if (typeof v === 'string') return str(name, v);
  if (typeof v === 'boolean') return bool(name, v);
  if (Array.isArray(v)) {
    const t = elementTypeOf(v[0]);
    return array(name, t, v.map((e, k) => buildProp(`[${k}]`, e)));
  }
  if ('$i64' in v) return num(name, BigInt(v.$i64 as string), 'Int64');
  if ('$u64' in v) return num(name, BigInt(v.$u64 as string), 'UInt64');
  if ('$path' in v) return path(name, v.$path as string);
  if ('$enum' in v) return { name, kind: 'Enum', enumType: v.$enum as string, value: v.value as number, flags: 0 };
  if ('$array' in v) {
    const items = v.$array as Json[];
    const t = elementTypeOf(items[0], { type: v.type as string | undefined, numRep: v.numRep as string | undefined });
    const a = array(name, t, items.map((e, k) => buildProp(`[${k}]`, e)));
    if (v.lower) a.lowerBounds = v.lower as number[];
    if (v.upper) a.upperBounds = v.upper as number[];
    if (v.names) (v.names as string[]).forEach((n, k) => { if (a.elements![k]) a.elements![k].name = n; });
    return a;
  }
  if ('$value' in v) {
    const p = buildProp(name, v.$value);
    if (typeof v.comment === 'string') p.comment = v.comment;
    if (typeof v.flags === 'number') p.flags = v.flags;
    if (typeof v.typeName === 'string') p.typeName = v.typeName;
    return p;
  }
  const fields = Object.entries(v).filter(([k]) => !k.startsWith('$')).map(([k, f]) => buildProp(k, f));
  const c = container(name, fields, typeof v.$typeName === 'string' ? v.$typeName : undefined);
  if (typeof v.$comment === 'string') c.comment = v.$comment;
  return c;
}

/** The root context: a container whose fields are the roots (Locals, Parameters, ...). `$ref` values link up. */
export function buildCtx(json: Json | undefined): PropertyObject {
  const root = buildProp('', (json ?? {}) as Json);
  root.name = 'ThisContext';
  const link = (p: PropertyObject, j: Json) => {
    if (!j || typeof j !== 'object' || Array.isArray(j)) return;
    if ('$ref' in j) { p.kind = 'Reference'; p.fields = undefined; p.value = resolve(root, j.$ref as string) as unknown as null; return; }
    for (const [k, v] of Object.entries(j)) {
      if (k.startsWith('$')) continue;
      const f = p.fields?.find((x) => x.name === k);
      if (f) link(f, v);
    }
  };
  link(root, (json ?? {}) as Json);
  return root;
}

export interface Recorder { calls: Json[] }

export function buildEnv(json: Record<string, Json> | undefined, rec: Recorder): ExprEnv {
  const j = json ?? {};
  const env: ExprEnv = {
    outputMessage: (msg, category, severity, extra) => { rec.calls.push(['OutputMessage', msg, category ?? '', severity ?? '', (extra ?? {}) as Json]); },
  };
  if (typeof j.now === 'string') env.now = () => new Date(j.now as string);
  if (typeof j.start === 'string') env.engineStartTime = () => new Date(j.start as string);
  if (j.random !== undefined) {
    const seq = Array.isArray(j.random) ? (j.random as number[]) : [j.random as number];
    let k = 0;
    env.random = () => seq[k++ % seq.length];
  }
  if (Array.isArray(j.privileges)) {
    const privs = (j.privileges as string[]).map((p) => p.toLowerCase());
    env.currentUserHasPrivilege = (p) => (p === '*' ? privs.length > 0 : privs.includes(p.toLowerCase()) || privs.includes('grantall'));
  }
  if (j.files && typeof j.files === 'object') {
    const files = j.files as Record<string, string>;
    env.findFile = (name) => files[name];
  }
  if (j.resources && typeof j.resources === 'object') {
    const res = j.resources as Record<string, Record<string, string>>;
    env.resStr = (cat, tag) => res[cat]?.[tag] as string;
  }
  if (j.enums && typeof j.enums === 'object') {
    const enums = j.enums as Record<string, { name: string; value: number }[]>;
    env.enumValues = (t) => Object.entries(enums).find(([k]) => k.toLowerCase() === t.toLowerCase())?.[1];
  }
  if (j.engine !== undefined) {
    const eng = buildProp('Engine', j.engine);
    env.getEngine = () => eng;
  }
  if (typeof j.decimalPoint === 'string') env.decimalPoint = () => j.decimalPoint as string;
  if (Array.isArray(j.readOnly)) {
    const ro = (j.readOnly as string[]).map((s) => s.toLowerCase());
    env.isWritable = (_p, lookup) => !ro.includes(lookup.toLowerCase());
  }
  if (j.switching && typeof j.switching === 'object') {
    const routes = ((j.switching as Record<string, Json>).routes ?? {}) as Record<string, string>;
    env.switching = {
      connect: (route, op, opts) => { rec.calls.push(['connect', route, op ?? '', (opts ?? {}) as Json]); },
      disconnect: (route, opts) => { rec.calls.push(['disconnect', route, (opts ?? {}) as Json]); },
      disconnectAll: (opts) => { rec.calls.push(['disconnectAll', (opts ?? {}) as Json]); },
      findRoute: (from, to) => routes[`${from}->${to}`] ?? '',
    };
  }
  // `omit` removes hooks so cases can check the "host did not provide" errors.
  for (const k of (Array.isArray(j.omit) ? j.omit : []) as string[]) delete (env as Record<string, unknown>)[k];
  return env;
}

/** JSON view of a result: bigint as {"$bigint"}, NaN/INF as {"$num"}, arrays and containers as plain JSON. */
export function normalize(v: ExprValue | undefined): Json {
  if (v === undefined) return { $undefined: true };
  if (typeof v === 'bigint') return { $bigint: v.toString() };
  if (typeof v === 'number') return Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : { $num: String(v) };
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map(normalize);
  if (isProp(v)) {
    if (v.kind === 'Array') return (v.elements ?? []).map((e) => normalize(readProp(e)));
    if (v.kind === 'Container') return Object.fromEntries((v.fields ?? []).map((f) => [f.name, normalize(readProp(f))]));
    if (v.kind === 'Enum') return { $enum: v.enumType ?? '', value: v.value as number };
    return normalize(readProp(v));
  }
  return { $unknown: String(v) };
}

/** Deep comparison with optional relative tolerance for numbers. */
export function same(a: Json, b: Json, approx = false): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!approx) return a === b;
    return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, k) => same(x, b[k], approx));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => same((a as Record<string, Json>)[k], (b as Record<string, Json>)[k], approx));
  }
  return a === b;
}
