// Tree-walking interpreter over PropertyObject trees. Never uses eval, Function or vm (Global Constraints).
import { field, offsetOf, type PropertyObject } from '../model/property';
import { hasFlag, PropFlags } from '../model/flags';
import { newElement } from '../model/arrays';
import type { Node, NodeOf } from './ast';
import { ExprError, type ExprEnv, type ExprValue } from './contracts';
import { parse } from './parser';
import { FUNCTIONS } from './functions';
import { Arg, type FnCtx } from './functions/types';
import { callPropertyMethod } from './methods';
import {
  arith, arrayItems, bitNot, compareValues, fail, isArrayProp, isEnumProp, isNumeric, isProp, negate, parseNumber,
  readProp, toInteger64, truthy, typeLabel, valuesEqual, valueToString,
} from './values';

const MAX_DEPTH = 32;

/** Turns any error into an ExprError carrying the span of the node that raised it (innermost wins). */
export function stamp(e: unknown, node: { start: number; end: number }): ExprError {
  if (e instanceof ExprError) {
    if (e.start === 0 && e.end === 0) return new ExprError(e.message, node.start, Math.max(node.end, node.start + 1));
    return e;
  }
  const msg = e instanceof Error ? e.message : String(e);
  return new ExprError(msg, node.start, Math.max(node.end, node.start + 1));
}

/** What a lookup resolves to: a property in the tree, or a computed value (array literal slices etc.). */
type Loc = { prop: PropertyObject; label: string } | { value: ExprValue; label: string };

/** Per-env state (Random's seeded sequence, the engine start time for Seconds()). */
interface EnvState { seed?: number; started: number }
const envStates = new WeakMap<object, EnvState>();
const NO_ENV: ExprEnv = {};
const MODULE_START = Date.now();

export class Evaluator {
  readonly state: EnvState;
  constructor(readonly ctx: PropertyObject, readonly env: ExprEnv = NO_ENV, readonly depth = 0) {
    let s = envStates.get(env);
    if (!s) { s = { started: env.engineStartTime?.().getTime() ?? MODULE_START }; envStates.set(env, s); }
    this.state = s;
  }

  run(source: string): ExprValue {
    if (this.depth > MAX_DEPTH) fail('Evaluate() is nested too deeply.');
    const { ast } = parse(source);
    return this.evalNode(ast);
  }

  evalNode(node: Node): ExprValue {
    try {
      return this.evalInner(node);
    } catch (e) {
      throw stamp(e, node);
    }
  }

  private evalInner(node: Node): ExprValue {
    switch (node.type) {
      case 'empty': return null;
      case 'num':
        if (node.suffix === 'i64' && typeof node.value === 'bigint' && node.value > 2n ** 63n - 1n) fail('Numeric constant is out of range for a 64-bit integer.');
        return node.value;
      case 'str': case 'bool': return node.value;
      case 'nothing': return null;
      case 'const': return node.value;
      case 'array': return node.elements.map((e) => this.evalNode(e));
      case 'seq': {
        let last: ExprValue = null;
        for (const e of node.exprs) last = this.evalNode(e);
        return last;
      }
      case 'ident': case 'member': case 'index': {
        const loc = this.locate(node);
        return 'prop' in loc ? readProp(loc.prop) : loc.value;
      }
      case 'call': return this.call(node);
      case 'method': return this.method(node);
      case 'directive':
        if (node.name.toLowerCase() !== 'novalidation') fail(`Unknown directive '#${node.name}'.`);
        // #NoValidation(expr) only affects checking; at run time it is its argument.
        return node.args.length ? this.evalNode(node.args[node.args.length - 1]) : null;
      case 'unary': return this.unary(node);
      case 'update': return this.update(node);
      case 'binary': return this.binary(node);
      case 'range': return fail('The range operator (..) is valid only inside array brackets.');
      case 'cond': return truthy(this.evalNode(node.test)) ? this.evalNode(node.then) : this.evalNode(node.else);
      case 'assign': return this.assign(node);
    }
  }

  // ---- operators --------------------------------------------------------------------------------

  private unary(node: NodeOf<'unary'>): ExprValue {
    switch (node.op) {
      case '&': {
        // Get Reference: the property itself.
        const loc = this.locate(node.operand);
        if (!('prop' in loc)) fail('The & operator needs a property.');
        return (loc as { prop: PropertyObject }).prop;
      }
      case '*': {
        const loc = this.locate(node);
        return 'prop' in loc ? readProp(loc.prop) : loc.value;
      }
    }
    const v = this.evalNode(node.operand);
    switch (node.op) {
      case '-': return negate(v);
      case '+': if (!isNumeric(v)) fail(`Expected Number, found ${typeLabel(v)}.`); return v;
      case '!': case 'not':
        if (isEnumProp(v)) return Number(enumNumber(v, this.env)) === 0;
        return node.op === '!' ? !truthy(v) : bitNot(v);
      case '~':
        if (isEnumProp(v)) return withEnumValue(v, Number(bitNot(enumNumber(v, this.env))));
        return bitNot(v);
    }
    return fail(`Unknown operator '${node.op}'.`);
  }

  private binary(node: NodeOf<'binary'>): ExprValue {
    const { op } = node;
    if (op === '&&') return truthy(this.evalNode(node.left)) ? truthy(this.evalNode(node.right)) : false;
    if (op === '||') return truthy(this.evalNode(node.left)) ? true : truthy(this.evalNode(node.right));
    const a = this.evalNode(node.left);
    const b = this.evalNode(node.right);
    return this.applyBinary(op, a, b);
  }

  applyBinary(op: string, a: ExprValue, b: ExprValue): ExprValue {
    if (isEnumProp(a) || isEnumProp(b)) return this.enumBinary(op, a, b);
    switch (op) {
      case '==': return valuesEqual(a, b);
      case '!=': return !valuesEqual(a, b);
      case '<': return compareValues(a, b) < 0;
      case '>': return compareValues(a, b) > 0;
      case '<=': { const c = compareValues(a, b); return c <= 0; }
      case '>=': { const c = compareValues(a, b); return c >= 0; }
      default: return arith(op, a, b);
    }
  }

  /** Enumerations (NI "Enumerations in TestStand Expressions"): == != on the same type; & | ^ on flags. */
  private enumBinary(op: string, a: ExprValue, b: ExprValue): ExprValue {
    if (!isEnumProp(a) || !isEnumProp(b)) return fail(`Enumerations can be combined only with enumerations of the same type, found ${typeLabel(a)} and ${typeLabel(b)}.`);
    if ((a.enumType ?? '').toLowerCase() !== (b.enumType ?? '').toLowerCase()) fail(`Cannot combine enumeration ${a.enumType} with ${b.enumType}.`);
    const x = enumNumber(a, this.env);
    const y = enumNumber(b, this.env);
    switch (op) {
      case '==': return x === y;
      case '!=': return x !== y;
      case '&': return withEnumValue(a, x & y);
      case '|': return withEnumValue(a, x | y);
      case '^': return withEnumValue(a, x ^ y);
    }
    return fail(`The ${op} operator is not supported for enumerations. Convert the enumeration to a number first.`);
  }

  private update(node: NodeOf<'update'>): ExprValue {
    const loc = this.writable(node.target);
    const old = readProp(loc.prop);
    if (!isNumeric(old)) fail(`Expected Number, found ${typeLabel(old)}.`);
    const next = arith(node.op === '++' ? '+' : '-', old, 1);
    this.write(loc, next);
    return node.prefix ? readProp(loc.prop) : old;
  }

  private assign(node: NodeOf<'assign'>): ExprValue {
    if (node.op === '=' && node.target.type === 'index') {
      const base = this.objectOf(node.target.object);
      if (isProp(base.obj) && base.obj.kind === 'Container' && (!base.obj.typeName || base.obj.typeName === 'Dictionary')) {
        const idxNodes = node.target.indices;
        if (idxNodes.length !== 1 || idxNodes[0].type === 'range') {
          throw stamp(new Error('Container indexing takes a single key.'), node.target);
        }
        const key = valueToString(this.evalNode(idxNodes[0]));
        const value = this.evalNode(node.value);
        try {
          this.checkWritable(base.obj, base.label);
        } catch (e) {
          throw stamp(e, node.target);
        }
        const label = `${base.label}["${key}"]`;
        const fields = (base.obj.fields ??= []);
        const existing = field(base.obj, key);
        if (existing) {
          try {
            this.checkWritable(existing, label);
          } catch (e) {
            throw stamp(e, node.target);
          }
          const inferred = propFromExprValue(existing.name, value);
          if (base.obj.typeName === 'Dictionary' && existing.kind !== inferred.kind) {
            const idx = fields.indexOf(existing);
            if (idx >= 0) fields[idx] = inferred;
            return readProp(inferred);
          }
          assignInto(existing, value, label, this.env);
          return readProp(existing);
        }
        const created = propFromExprValue(key, value);
        fields.push(created);
        return readProp(created);
      }
    }
    const loc = this.writable(node.target);
    let value = this.evalNode(node.value);
    if (node.op !== '=') value = this.applyBinary(node.op.slice(0, -1), readProp(loc.prop), value);
    this.write(loc, value);
    return readProp(loc.prop);
  }

  // ---- lookups ----------------------------------------------------------------------------------

  /** Resolves a node that names a property (or a computed array value). */
  locate(node: Node): Loc {
    try {
      return this.locateInner(node);
    } catch (e) {
      throw stamp(e, node);
    }
  }

  private locateInner(node: Node): Loc {
    switch (node.type) {
      case 'ident': {
        const p = field(this.ctx, node.name);
        if (!p) return fail(`Unknown variable or property name '${node.name}'.`);
        return { prop: p, label: p.name };
      }
      case 'member': {
        const enumConst = this.enumsKeyword(node);
        if (enumConst) return { value: enumConst, label: node.name };
        const base = this.objectOf(node.object);
        if (!isProp(base.obj)) return fail(`'${base.label}' is ${typeLabel(base.obj)}, not a container.`);
        const obj = base.obj;
        let p = field(obj, node.name);
        if (!p && node.name.toLowerCase() === 'attributes' && obj.attributes) p = obj.attributes;
        if (!p) return fail(`Unknown property '${node.name}' in '${base.label}'.`);
        return { prop: p, label: `${base.label}.${p.name}` };
      }
      case 'index': return this.index(node);
      case 'unary':
        if (node.op === '*') {
          const v = this.evalNode(node.operand);
          if (v === null) fail('Cannot dereference Nothing.');
          if (!isProp(v)) fail(`Cannot dereference ${typeLabel(v)}.`);
          return { prop: v as PropertyObject, label: (v as PropertyObject).name };
        }
        break;
    }
    const v = this.evalNode(node);
    return { value: v, label: 'value' };
  }

  /** The object a member access or index applies to: references are followed; values pass through. */
  private objectOf(node: Node): { obj: ExprValue; label: string } {
    const loc = this.locate(node);
    if ('value' in loc) return { obj: loc.value, label: loc.label };
    const p = loc.prop;
    if (p.kind === 'Reference') {
      const target = p.value as unknown;
      if (target === null || target === undefined) fail(`'${loc.label}' is Nothing.`);
      return { obj: target as ExprValue, label: loc.label };
    }
    return { obj: p, label: loc.label };
  }

  private index(node: NodeOf<'index'>): Loc {
    const base = this.objectOf(node.object);
    const idx = node.indices.map((n) => (n.type === 'range' ? { lo: this.evalNode(n.lo), hi: this.evalNode(n.hi) } : this.evalNode(n)));
    const hasRange = idx.some((v) => typeof v === 'object' && v !== null && 'lo' in (v as object) && !isProp(v) && !Array.isArray(v));
    const label = `${base.label}[${idx.map((v) => (typeof v === 'object' && v !== null && 'lo' in (v as object) ? '..' : String(v))).join('][')}]`;
    const obj = base.obj;
    if (isArrayProp(obj)) {
      if (!hasRange && idx.length === 1 && typeof idx[0] === 'string') {
        // Arrays of steps and sequences take an element name.
        const name = (idx[0] as string).toLowerCase();
        const el = obj.elements?.find((e) => e.name.toLowerCase() === name);
        if (!el) return fail(`'${base.label}' has no element named "${idx[0]}".`);
        return { prop: el, label: `${base.label}["${el.name}"]` };
      }
      if (!hasRange) {
        const nums = idx.map((v) => indexNumber(v as ExprValue));
        const off = offsetOf(obj, nums);
        const el = obj.elements?.[off];
        if (!el) return fail(`Index ${label} is out of bounds.`);
        return { prop: el, label };
      }
      return { value: sliceProp(obj, idx), label };
    }
    if (Array.isArray(obj)) {
      if (hasRange) return { value: sliceJs(obj, idx), label };
      let cur: ExprValue = obj;
      for (const v of idx) {
        if (!Array.isArray(cur)) return fail(`Too many indices for ${base.label}.`);
        const k = indexNumber(v as ExprValue);
        if (k < 0 || k >= cur.length) return fail(`Index ${k} is out of bounds.`);
        cur = cur[k];
      }
      return { value: cur, label };
    }
    if (isProp(obj) && obj.kind === 'Container') {
      if (hasRange || idx.length < 1) return fail('Container indexing takes a single key.');
      return this.indexContainer(obj, base.label, idx);
    }
    return fail(`'${base.label}' is ${typeLabel(obj)}, not an array.`);
  }

  /** Indexes a Container/Dictionary by key, applying any remaining bracket indices (e.g. Dict["0x22"][1]). */
  private indexContainer(obj: PropertyObject, label: string, idx: IndexSpec[]): Loc {
    const key = valueToString(idx[0] as ExprValue);
    const hit = field(obj, key);
    if (!hit) return fail(`Key "${key}" not found in '${label}'.`);
    const nextLabel = `${label}["${hit.name}"]`;
    if (idx.length === 1) return { prop: hit, label: nextLabel };
    const rest = idx.slice(1);
    const hasRange = rest.some(isRange);
    const target = hit.kind === 'Reference' && isProp(hit.value) ? (hit.value as PropertyObject) : hit;
    if (target.kind === 'Container') {
      if (hasRange) return fail('Container indexing takes a single key.');
      return this.indexContainer(target, nextLabel, rest);
    }
    if (isArrayProp(target)) {
      if (!hasRange && rest.length === 1 && typeof rest[0] === 'string') {
        const name = (rest[0] as string).toLowerCase();
        const el = target.elements?.find((e) => e.name.toLowerCase() === name);
        if (!el) return fail(`'${nextLabel}' has no element named "${rest[0]}".`);
        return { prop: el, label: `${nextLabel}["${el.name}"]` };
      }
      if (!hasRange) {
        const nums = rest.map((v) => indexNumber(v as ExprValue));
        const off = offsetOf(target, nums);
        const el = target.elements?.[off];
        if (!el) return fail(`Index ${nextLabel} is out of bounds.`);
        return { prop: el, label: `${nextLabel}[${nums.join('][')}]` };
      }
      return { value: sliceProp(target, rest), label: nextLabel };
    }
    return fail(`'${nextLabel}' is ${typeLabel(target)}, not an array.`);
  }

  /** `Enums.<Type>.<Enumerator>` when no root named Enums exists. */
  private enumsKeyword(node: NodeOf<'member'>): PropertyObject | undefined {
    const typeNode = node.object;
    if (typeNode.type !== 'member' || typeNode.object.type !== 'ident') return undefined;
    if (typeNode.object.name.toLowerCase() !== 'enums' || field(this.ctx, 'Enums')) return undefined;
    return makeEnum(typeNode.name, node.name, this.env);
  }

  // ---- writing ----------------------------------------------------------------------------------

  /** Resolves an assignment target; only properties in the tree are writable. */
  writable(node: Node): { prop: PropertyObject; label: string } {
    if (!(node.type === 'ident' || node.type === 'member' || node.type === 'index' || (node.type === 'unary' && node.op === '*'))) {
      throw new ExprError('The left side of an assignment must be a variable or property.', node.start, node.end);
    }
    const loc = this.locate(node);
    if (!('prop' in loc)) throw new ExprError('The left side of an assignment must be a variable or property.', node.start, node.end);
    try {
      this.checkWritable(loc.prop, loc.label);
    } catch (e) {
      throw stamp(e, node);
    }
    return loc;
  }

  checkWritable(p: PropertyObject, label: string): void {
    if (hasFlag(p.flags, PropFlags.ReadOnly)) fail(`'${label}' is read-only.`);
    if (this.env.isWritable && !this.env.isWritable(p, label)) fail(`'${label}' is read-only.`);
  }

  write(loc: { prop: PropertyObject; label: string }, value: ExprValue): void {
    assignInto(loc.prop, value, loc.label, this.env);
  }

  // ---- calls ------------------------------------------------------------------------------------

  private call(node: NodeOf<'call'>): ExprValue {
    const def = FUNCTIONS.get(node.name.toLowerCase());
    if (!def) return fail(`Unknown function '${node.name}'.`);
    const n = node.args.length;
    if (n < def.min || n > def.max) fail(arityMessage(def.name, def.min, def.max, n));
    const args = node.args.map((a) => new Arg(this, a));
    return def.impl(args, this.fnCtx(def.name));
  }

  fnCtx(fn: string): FnCtx {
    return {
      fn,
      ctx: this.ctx,
      env: this.env,
      ev: this,
      evaluate: (src: string) => new Evaluator(this.ctx, this.env, this.depth + 1).run(src),
      hook: <K extends keyof ExprEnv>(name: K): NonNullable<ExprEnv[K]> => {
        const h = this.env[name];
        if (!h) return fail(`${fn}() is not available here: the host did not provide '${String(name)}'.`);
        return (typeof h === 'function' ? (h as (...a: unknown[]) => unknown).bind(this.env) : h) as NonNullable<ExprEnv[K]>;
      },
      state: this.state,
    };
  }

  private method(node: NodeOf<'method'>): ExprValue {
    const base = this.objectOf(node.object);
    const args = node.args.map((a) => new Arg(this, a));
    if (isProp(base.obj)) {
      const r = callPropertyMethod(base.obj, node.name, args, this);
      if (r.handled) return r.value;
    }
    if (this.env.callMethod) return this.env.callMethod(base.obj, node.name, args.map((a) => a.value()));
    return fail(`Method '${node.name}' is not supported on ${typeLabel(base.obj)}.`);
  }
}

export function arityMessage(name: string, min: number, max: number, n: number): string {
  const want = min === max ? `${min}` : max === Infinity ? `at least ${min}` : `${min} to ${max}`;
  return `${name}() takes ${want} argument${want === '1' ? '' : 's'}, found ${n}.`;
}

function indexNumber(v: ExprValue): number {
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail('Array index must be a finite number.');
    return Math.trunc(v);
  }
  if (typeof v === 'string') {
    const n = parseNumber(v);
    if (n !== undefined) return Math.trunc(Number(n));
  }
  return fail(`Array index must be a number, found ${typeLabel(v)}.`);
}

type IndexSpec = ExprValue | { lo: ExprValue; hi: ExprValue };
const isRange = (v: IndexSpec): v is { lo: ExprValue; hi: ExprValue } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !isProp(v) && 'lo' in v;

function rangeList(v: IndexSpec): number[] | number {
  if (!isRange(v)) return indexNumber(v);
  const lo = indexNumber(v.lo);
  const hi = indexNumber(v.hi);
  const out: number[] = [];
  for (let k = lo; k <= hi; k++) out.push(k);
  return out;
}

/** `arr[1..3][2]`: elements at [1][2], [2][2], [3][2] as a new array (NI Expression Operators). */
function sliceProp(arr: PropertyObject, idx: IndexSpec[]): ExprValue {
  const dims = (arr.lowerBounds ?? [0]).length;
  if (idx.length !== dims) fail(`Array ${arr.name} has ${dims} dimension(s); a range index needs one index per dimension.`);
  const lists = idx.map(rangeList);
  const build = (d: number, prefix: number[]): ExprValue => {
    if (d === lists.length) {
      const el = arr.elements?.[offsetOf(arr, prefix)];
      return el ? readProp(el) : fail('Index out of bounds.');
    }
    const l = lists[d];
    if (typeof l === 'number') return build(d + 1, [...prefix, l]);
    return l.map((k) => build(d + 1, [...prefix, k]));
  };
  return build(0, []);
}

function sliceJs(arr: ExprValue[], idx: IndexSpec[]): ExprValue {
  const lists = idx.map(rangeList);
  const build = (d: number, cur: ExprValue): ExprValue => {
    if (d === lists.length) return cur;
    if (!Array.isArray(cur)) return fail('Too many indices.');
    const l = lists[d];
    const at = (k: number) => (k >= 0 && k < (cur as ExprValue[]).length ? (cur as ExprValue[])[k] : fail(`Index ${k} is out of bounds.`));
    if (typeof l === 'number') return build(d + 1, at(l));
    return l.map((k) => build(d + 1, at(k)));
  };
  return build(0, arr);
}

// ---- enums --------------------------------------------------------------------------------------

export function enumNumber(p: PropertyObject, env: ExprEnv): number {
  const v = p.value;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string') {
    const vals = p.enumType ? env.enumValues?.(p.enumType) : undefined;
    const hit = vals?.find((e) => e.name.toLowerCase() === v.toLowerCase());
    if (hit) return hit.value;
    const n = parseNumber(v);
    if (n !== undefined) return Number(n);
    return fail(`Unknown enumerator "${v}"${p.enumType ? ` in ${p.enumType}` : ''}.`);
  }
  return 0;
}

function withEnumValue(p: PropertyObject, value: number): PropertyObject {
  return { name: '', kind: 'Enum', enumType: p.enumType, value, flags: 0 };
}

export function makeEnum(typeName: string, value: ExprValue | undefined, env: ExprEnv): PropertyObject {
  const vals = env.enumValues?.(typeName);
  if (!vals) return fail(`Unknown enumeration type '${typeName}'.`);
  if (value === undefined) {
    return { name: '', kind: 'Enum', enumType: typeName, value: vals[0]?.value ?? 0, flags: 0 };
  }
  if (typeof value === 'string') {
    const hit = vals.find((e) => e.name.toLowerCase() === value.toLowerCase());
    if (!hit) return fail(`'${value}' is not an enumerator of ${typeName}.`);
    return { name: '', kind: 'Enum', enumType: typeName, value: hit.value, flags: 0 };
  }
  if (isNumeric(value)) {
    const n = Number(value);
    // Strict enumerations reject values that no enumerator has.
    if (!vals.some((e) => e.value === n)) fail(`${n} is out of range for enumeration ${typeName}.`);
    return { name: '', kind: 'Enum', enumType: typeName, value: n, flags: 0 };
  }
  return fail(`Expected String or Number for an enumeration value, found ${typeLabel(value)}.`);
}

export function enumName(p: PropertyObject, env: ExprEnv): string {
  if (typeof p.value === 'string') return p.value;
  const n = enumNumber(p, env);
  const hit = p.enumType ? env.enumValues?.(p.enumType)?.find((e) => e.value === n) : undefined;
  return hit ? hit.name : String(n);
}

// ---- assignment with conversion -----------------------------------------------------------------

/**
 * Assigns a value to a property, converting between types where TestStand does (numeric to string and
 * back). Containers need matching subproperty names; arrays are resized to the source.
 */
export function assignInto(p: PropertyObject, value: ExprValue, label: string, env: ExprEnv): void {
  if (isProp(value) && value === p) return;
  switch (p.kind) {
    case 'Number': {
      let v: ExprValue = value;
      if (typeof v === 'string') {
        const n = parseNumber(v);
        if (n === undefined) fail(`Cannot convert "${v}" to a number for '${label}'.`);
        v = n as number | bigint;
      } else if (typeof v === 'boolean') v = v ? 1 : 0;
      else if (isEnumProp(v)) v = enumNumber(v, env);
      if (!isNumeric(v)) fail(`Cannot assign ${typeLabel(value)} to Number '${label}'.`);
      if (p.numRep === 'Int64' || p.numRep === 'UInt64') p.value = toInteger64(v as number | bigint, p.numRep);
      else p.value = Number(v);
      return;
    }
    case 'String': case 'Path': case 'Expression': {
      if (isEnumProp(value)) { p.value = enumName(value, env); return; }
      if (value === null || isProp(value) || Array.isArray(value)) fail(`Cannot assign ${typeLabel(value)} to String '${label}'.`);
      p.value = valueToString(value);
      return;
    }
    case 'Boolean': {
      if (typeof value === 'boolean') { p.value = value; return; }
      if (isNumeric(value)) { p.value = typeof value === 'bigint' ? value !== 0n : value !== 0; return; }
      if (typeof value === 'string' && /^(true|false)$/i.test(value.trim())) { p.value = value.trim().toLowerCase() === 'true'; return; }
      return fail(`Cannot assign ${typeLabel(value)} to Boolean '${label}'.`);
    }
    case 'Reference': {
      if (value === null || isProp(value)) { p.value = value as unknown as null; return; }
      return fail(`Cannot assign ${typeLabel(value)} to the object reference '${label}'.`);
    }
    case 'Enum': {
      if (!isEnumProp(value)) return fail(`Enumerations can be assigned only from an enumeration of the same type; found ${typeLabel(value)}.`);
      if (p.enumType && value.enumType && p.enumType.toLowerCase() !== value.enumType.toLowerCase()) {
        fail(`Cannot assign enumeration ${value.enumType} to ${p.enumType} '${label}'.`);
      }
      p.value = value.value;
      return;
    }
    case 'Array': {
      if (!Array.isArray(value) && !isArrayProp(value)) return fail(`Cannot assign ${typeLabel(value)} to the array '${label}'.`);
      assignArray(p, value, label, env);
      return;
    }
    case 'Container': {
      if (!isProp(value) || value.kind !== 'Container') return fail(`Cannot assign ${typeLabel(value)} to the container '${label}'.`);
      const isDynamic = p.typeName === 'Dictionary' || (!p.typeName && !(p.fields?.length));
      if (isDynamic) {
        const fields = (p.fields ??= []);
        for (const src of value.fields ?? []) {
          const dst = field(p, src.name);
          if (dst) {
            if (p.typeName === 'Dictionary' && dst.kind !== src.kind) {
              const idx = fields.indexOf(dst);
              if (idx >= 0) fields[idx] = structuredClone(src);
            } else {
              assignInto(dst, readProp(src), `${label}.${src.name}`, env);
            }
          } else {
            fields.push(structuredClone(src));
          }
        }
        return;
      }
      for (const src of value.fields ?? []) {
        const dst = field(p, src.name);
        if (!dst) fail(`'${label}' has no subproperty '${src.name}'; container assignment needs matching subproperties.`);
        assignInto(dst!, readProp(src), `${label}.${src.name}`, env);
      }
      return;
    }
  }
}

function assignArray(p: PropertyObject, value: ExprValue[] | PropertyObject, label: string, env: ExprEnv): void {
  let lower: number[];
  let upper: number[];
  let items: ExprValue[];
  if (Array.isArray(value)) {
    // Nested literals {{1,2},{3,4}} are two-dimensional.
    const shape: number[] = [];
    let cur: ExprValue = value;
    while (Array.isArray(cur)) { shape.push(cur.length); cur = cur[0]; }
    const dims = (p.lowerBounds ?? [0]).length;
    const useDims = shape.length >= dims && dims > 1 ? dims : 1;
    const flatten = (v: ExprValue, d: number): ExprValue[] =>
      d < useDims && Array.isArray(v) ? v.flatMap((x) => flatten(x, d + 1)) : [v];
    items = useDims === 1 ? value : flatten(value, 0);
    lower = Array.from({ length: useDims }, () => 0);
    upper = shape.slice(0, useDims).map((n) => n - 1);
  } else {
    lower = [...(value.lowerBounds ?? [0])];
    upper = [...(value.upperBounds ?? [(value.elements?.length ?? 0) - 1])];
    items = (value.elements ?? []).map(readProp);
  }
  const old = p.elements ?? [];
  const next: PropertyObject[] = [];
  for (let k = 0; k < items.length; k++) {
    const el = old[k] ?? newElement(p.elementType ?? guessType(items[k]), `[${k}]`);
    assignInto(el, items[k], `${label}[${k}]`, env);
    next.push(el);
  }
  p.elements = next;
  p.lowerBounds = lower;
  p.upperBounds = upper;
  if (!p.elementType && items.length) p.elementType = guessType(items[0]);
}

function guessType(v: ExprValue): { kind: 'Number' | 'String' | 'Boolean' | 'Reference' | 'Container'; numRep?: 'Int64' } {
  if (typeof v === 'string') return { kind: 'String' };
  if (typeof v === 'boolean') return { kind: 'Boolean' };
  if (typeof v === 'bigint') return { kind: 'Number', numRep: 'Int64' };
  if (typeof v === 'number') return { kind: 'Number' };
  if (isProp(v) && v.kind === 'Container') return { kind: 'Container' };
  return { kind: 'Reference' };
}

export function propFromExprValue(name: string, v: ExprValue): PropertyObject {
  if (isProp(v)) return { ...structuredClone(v), name };
  if (typeof v === 'number') return { name, kind: 'Number', value: v, flags: 0 };
  if (typeof v === 'bigint') return { name, kind: 'Number', numRep: 'Int64', value: v, flags: 0 };
  if (typeof v === 'boolean') return { name, kind: 'Boolean', value: v, flags: 0 };
  if (typeof v === 'string') return { name, kind: 'String', value: v, flags: 0 };
  if (v === null || v === undefined) return { name, kind: 'Reference', value: null, flags: 0 };
  const els = v.map((x, i) => propFromExprValue(`[${i}]`, x));
  const first = els[0];
  return {
    name, kind: 'Array', flags: 0, elements: els, lowerBounds: [0], upperBounds: [els.length - 1],
    elementType: first ? { kind: first.kind, ...(first.numRep ? { numRep: first.numRep } : {}) } : { kind: 'Number' },
  };
}

export { arrayItems };
