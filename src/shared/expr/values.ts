// Value semantics: type names, conversions, comparison and arithmetic, as NI's Expression Operators page
// describes them (NI docs: expr/Expression_Operators.txt):
// - string vs number comparisons convert the string to a number; string vs string is case-insensitive;
// - non-zero floating point comparisons use 14 significant digits; NAN and IND compare equal;
// - 32-bit integer constants are doubles; Int64/UInt64 are bigint and stay exact.
import type { PropertyObject } from '../model/property';
import type { ExprValue } from './contracts';
import { ExprError } from './contracts';
import { formatValue } from './format';

const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;
const U64_MAX = 2n ** 64n - 1n;

export type Numeric = number | bigint;

/** An error without a position yet; the evaluator stamps the span of the node that raised it. */
export function fail(msg: string): never {
  throw new ExprError(msg);
}

export function isProp(v: unknown): v is PropertyObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'kind' in v && 'flags' in v;
}

export const isNumeric = (v: unknown): v is Numeric => typeof v === 'number' || typeof v === 'bigint';
export const isArrayProp = (v: unknown): v is PropertyObject => isProp(v) && v.kind === 'Array';
export const isEnumProp = (v: unknown): v is PropertyObject => isProp(v) && v.kind === 'Enum';

/** TestStand-style type name for messages. */
export function typeLabel(v: ExprValue | undefined): string {
  if (v === undefined) return 'nothing';
  if (v === null) return 'Object Reference';
  if (Array.isArray(v)) return 'Array';
  switch (typeof v) {
    case 'number': return 'Number';
    case 'bigint': return 'Number (64-bit Integer)';
    case 'string': return 'String';
    case 'boolean': return 'Boolean';
  }
  if (isProp(v)) {
    if (v.kind === 'Enum') return `Enumeration${v.enumType ? ` ${v.enumType}` : ''}`;
    return v.typeName ?? v.kind;
  }
  return 'unknown';
}

/** The value an expression sees when it reads a property: scalars unwrap, the rest stays a reference. */
export function readProp(p: PropertyObject): ExprValue {
  switch (p.kind) {
    case 'Number': case 'String': case 'Boolean': case 'Path': case 'Expression':
      return (p.value ?? defaultScalar(p)) as ExprValue;
    case 'Reference':
      // A reference may hold an object (stored as a PropertyObject) or Nothing.
      return (p.value ?? null) as unknown as ExprValue;
    default:
      return p;
  }
}

function defaultScalar(p: PropertyObject): ExprValue {
  if (p.kind === 'Number') return p.numRep && p.numRep !== 'Double' ? 0n : 0;
  if (p.kind === 'Boolean') return false;
  return '';
}

/** Elements of an array value as expression values. */
export function arrayItems(v: ExprValue): ExprValue[] {
  if (Array.isArray(v)) return v;
  if (isArrayProp(v)) return (v.elements ?? []).map(readProp);
  return fail(`Expected Array, found ${typeLabel(v)}.`);
}

// ---- numbers ------------------------------------------------------------------------------------

/** Parses a numeric string the way expressions write numbers. Returns undefined when it is not one. */
export function parseNumber(s: string): Numeric | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const lower = t.toLowerCase();
  const sign = lower.startsWith('-') ? -1 : 1;
  const body = lower.replace(/^[+-]/, '');
  if (body === 'inf') return sign * Infinity;
  if (body === 'nan' || body === 'ind') return NaN;
  if (/^0x[0-9a-f]+$/.test(body)) return sign * Number(BigInt(body));
  if (/^0b[01]+$/.test(body)) return sign * Number(BigInt(body));
  const m = /^(\d+)(i64|ui64)$/.exec(body);
  if (m) return sign < 0 ? -BigInt(m[1]) : BigInt(m[1]);
  if (/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(body)) return Number(t);
  return undefined;
}

export function toNumeric(v: ExprValue, what = 'Number'): Numeric {
  if (isNumeric(v)) return v;
  return fail(`Expected ${what}, found ${typeLabel(v)}.`);
}

export const toDouble = (v: ExprValue, what = 'Number'): number => Number(toNumeric(v, what));

/** Integer-valued doubles combine with bigint exactly; anything else falls back to double arithmetic. */
const exactInt = (n: number) => Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;

function bothBig(a: Numeric, b: Numeric): [bigint, bigint] | undefined {
  if (typeof a === 'bigint' && typeof b === 'bigint') return [a, b];
  if (typeof a === 'bigint' && exactInt(b as number)) return [a, BigInt(b)];
  if (typeof b === 'bigint' && exactInt(a as number)) return [BigInt(a), b];
  return undefined;
}

/** Keeps 64-bit results in range by two's-complement wrapping, as C does. */
export function wrap64(b: bigint): bigint {
  if (b >= I64_MIN && b <= U64_MAX) return b;
  return b < 0n ? BigInt.asIntN(64, b) : BigInt.asUintN(64, b);
}

function toBigTrunc(n: Numeric): bigint {
  if (typeof n === 'bigint') return n;
  if (!Number.isFinite(n)) return fail('Bitwise operators need a finite number.');
  return BigInt(Math.trunc(n));
}

export function arith(op: string, a: ExprValue, b: ExprValue): ExprValue {
  if (op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
  if (op === '&' || op === '|' || op === '^') {
    if (typeof a === 'boolean' && typeof b === 'boolean') {
      return op === '&' ? a && b : op === '|' ? a || b : a !== b;
    }
  }
  if (op === '+' && (typeof a === 'string' || typeof b === 'string')) {
    return fail(`Expected String, found ${typeLabel(typeof a === 'string' ? b : a)}. Use Str() to convert a number to a string.`);
  }
  const x = toNumeric(a);
  const y = toNumeric(b);
  switch (op) {
    case '&': case '|': case '^': case '<<': case '>>': {
      const big = typeof x === 'bigint' || typeof y === 'bigint';
      const p = toBigTrunc(x);
      const q = toBigTrunc(y);
      let r: bigint;
      if (op === '&') r = p & q;
      else if (op === '|') r = p | q;
      else if (op === '^') r = p ^ q;
      else {
        if (q < 0n || q > 64n) return fail(`Shift count ${q} is out of range.`);
        r = op === '<<' ? p << q : p >> q;
      }
      return big ? wrap64(r) : Number(r);
    }
  }
  const bb = bothBig(x, y);
  if (bb) {
    const [p, q] = bb;
    switch (op) {
      case '+': return wrap64(p + q);
      case '-': return wrap64(p - q);
      case '*': return wrap64(p * q);
      case '/': if (q === 0n) fail('Division by zero.'); return wrap64(p / q);
      case '%': if (q === 0n) fail('Division by zero.'); return p % q;
    }
  }
  const p = Number(x);
  const q = Number(y);
  switch (op) {
    case '+': return p + q;
    case '-': return p - q;
    case '*': return p * q;
    case '/': return p / q;
    case '%': return p % q;
  }
  return fail(`Unknown operator '${op}'.`);
}

export function negate(v: ExprValue): ExprValue {
  const n = toNumeric(v);
  return typeof n === 'bigint' ? wrap64(-n) : -n;
}

export function bitNot(v: ExprValue): ExprValue {
  if (typeof v === 'boolean') return !v;
  const n = toNumeric(v);
  if (typeof n === 'bigint') return n > I64_MAX ? BigInt.asUintN(64, ~n) : ~n;
  return Number(~toBigTrunc(n));
}

/** Conditions: Booleans, or numbers (non-zero is True). */
export function truthy(v: ExprValue): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'bigint') return v !== 0n;
  if (v === null) return false;
  return fail(`Expected Boolean, found ${typeLabel(v)}.`);
}

// ---- comparison ---------------------------------------------------------------------------------

/** Number equality with 14 significant digits (NI: "Floating-point comparisons use 14 digits of precision"). */
export function numEqual(a: Numeric, b: Numeric): boolean {
  const bb = bothBig(a, b);
  if (bb) return bb[0] === bb[1];
  const x = Number(a);
  const y = Number(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) && Number.isNaN(y);
  if (x === y) return true;
  if (x === 0 || y === 0 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Number(x.toPrecision(14)) === Number(y.toPrecision(14));
}

/** -1, 0, 1, or NaN when unordered. */
export function numCompare(a: Numeric, b: Numeric): number {
  if (numEqual(a, b)) return 0;
  const bb = bothBig(a, b);
  if (bb) return bb[0] < bb[1] ? -1 : 1;
  const x = Number(a);
  const y = Number(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  return x < y ? -1 : 1;
}

function stringToNumberForCompare(s: string): Numeric {
  const n = parseNumber(s);
  if (n === undefined) return fail(`Cannot convert "${s}" to a number for comparison.`);
  return n;
}

/** Ordering for scalars; returns NaN when the operands are unordered (NaN). */
export function compareValues(a: ExprValue, b: ExprValue): number {
  if (typeof a === 'string' && typeof b === 'string') {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x === y ? 0 : x < y ? -1 : 1;
  }
  if (typeof a === 'string' && (isNumeric(b) || typeof b === 'boolean')) return compareValues(stringToNumberForCompare(a), b);
  if (typeof b === 'string' && (isNumeric(a) || typeof a === 'boolean')) return compareValues(a, stringToNumberForCompare(b));
  const na = typeof a === 'boolean' ? (a ? 1 : 0) : a;
  const nb = typeof b === 'boolean' ? (b ? 1 : 0) : b;
  if (isNumeric(na) && isNumeric(nb)) return numCompare(na, nb);
  return fail(`Cannot compare ${typeLabel(a)} with ${typeLabel(b)}.`);
}

export function valuesEqual(a: ExprValue, b: ExprValue): boolean {
  if (a === null || b === null || (isProp(a) && !isEnumProp(a)) || (isProp(b) && !isEnumProp(b))) {
    if ((Array.isArray(a) || isArrayProp(a)) && (Array.isArray(b) || isArrayProp(b))) {
      const x = arrayItems(a);
      const y = arrayItems(b);
      return x.length === y.length && x.every((v, k) => valuesEqual(v, y[k]));
    }
    // References compare by identity; Nothing equals only Nothing.
    return a === b;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = arrayItems(a);
    const y = arrayItems(b);
    return x.length === y.length && x.every((v, k) => valuesEqual(v, y[k]));
  }
  return compareValues(a, b) === 0;
}

// ---- conversions --------------------------------------------------------------------------------

/** Default number to string conversion: `%$.13g` (the Str() default). */
export function valueToString(v: ExprValue): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return formatValue(v, '%$.13g');
  if (v === null) return '';
  return fail(`Cannot convert ${typeLabel(v)} to a string.`);
}

/** Float64(): any scalar to a double. Empty strings are an error (NI Float64 page). */
export function toFloat64(v: ExprValue): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    if (v.trim() === '') return fail('Cannot convert an empty string to a number.');
    const n = parseNumber(v);
    if (n === undefined) return fail(`Cannot convert "${v}" to a number.`);
    return Number(n);
  }
  if (isEnumProp(v) && isNumeric(v.value)) return Number(v.value);
  return fail(`Cannot convert ${typeLabel(v)} to a number.`);
}

/** Int64()/UInt64(): truncates doubles; strings of digits stay exact; out of range is an error. */
export function toInteger64(v: ExprValue, rep: 'Int64' | 'UInt64'): bigint {
  let b: bigint;
  if (typeof v === 'bigint') b = v;
  else if (typeof v === 'boolean') b = v ? 1n : 0n;
  else if (typeof v === 'number') {
    if (!Number.isFinite(v)) return fail(`Cannot convert ${formatValue(v, '%g')} to ${rep}.`);
    b = BigInt(Math.trunc(v));
  } else if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return fail('Cannot convert an empty string to a number.');
    if (/^[+-]?\d+$/.test(t)) b = BigInt(t);
    else {
      const n = parseNumber(t);
      if (n === undefined) return fail(`Cannot convert "${v}" to a number.`);
      return toInteger64(n, rep);
    }
  } else if (isEnumProp(v) && isNumeric(v.value)) b = BigInt(v.value);
  else return fail(`Cannot convert ${typeLabel(v)} to a number.`);
  const [lo, hi] = rep === 'Int64' ? [I64_MIN, I64_MAX] : [0n, U64_MAX];
  if (b < lo || b > hi) return fail(`${b} is out of range for ${rep}.`);
  return b;
}

export { I64_MIN, I64_MAX, U64_MAX };
