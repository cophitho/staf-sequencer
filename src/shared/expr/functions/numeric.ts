// Numeric functions (NI "Numeric Expression Functions", NI docs: expr/<Name>.txt).
import { indexName, offsetToIndex } from '../../model/arrays';
import type { ExprValue } from '../contracts';
import { fail, isNumeric, numCompare, parseNumber, toFloat64, toInteger64, typeLabel, wrap64 } from '../values';
import { ANY, arrayValues, num, numeric, str, type Arg, type FnCtx, type FnDef } from './types';

const unary = (name: string, sig: string, notes: string, f: (x: number) => number): FnDef => ({
  name, group: 'Numeric', min: 1, max: 1, sig, notes,
  impl: (a, fx) => f(num(fx, a, 0)),
});

/** Seeded generator for Random(low, high, seed): same seed, same sequence (mulberry32). */
function nextSeeded(state: { seed?: number }): number {
  let t = (state.seed = ((state.seed ?? 0) + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function round(x: number, option: number): number {
  switch (option) {
    case 0: return Math.trunc(x);
    case 1: return x < 0 ? -Math.ceil(-x) : Math.ceil(x);
    case 2: return Math.ceil(x);
    case 3: return Math.floor(x);
    case 4: {
      // Banker's rounding: ties go to the even integer.
      const f = Math.floor(x);
      const d = x - f;
      if (d > 0.5) return f + 1;
      if (d < 0.5) return f;
      return f % 2 === 0 ? f : f + 1;
    }
  }
  return fail(`Round() option must be 0 to 4, found ${option}.`);
}

/** Max/Min share two forms: a list of numbers, or (array, [out] indexOrOffset). */
function extreme(a: Arg[], fx: FnCtx, sign: 1 | -1): ExprValue {
  const first = a[0].value();
  if (Array.isArray(first) || (typeof first === 'object' && first !== null && 'kind' in first && first.kind === 'Array')) {
    if (a.length > 2) fail(`${fx.fn}(array, indexOrOffset) takes at most 2 arguments.`);
    const { items, prop } = arrayValues(fx, a, 0);
    if (!items.length) fail(`${fx.fn}() needs a non-empty array.`);
    let best = 0;
    items.forEach((v, k) => {
      if (!isNumeric(v)) fail(`${fx.fn}() needs an array of numbers, found ${typeLabel(v)}.`);
      if (k && sign * numCompare(v, items[best] as number) > 0) best = k;
    });
    if (a[1]) {
      // The output's type picks the form: a string gets the index string, a number gets the offset.
      const out = a[1].prop();
      const wantsString = out ? out.kind === 'String' : typeof a[1].value() === 'string';
      a[1].set(wantsString ? (prop ? indexName(offsetToIndex(prop, best)) : `[${best}]`) : best);
    }
    return items[best];
  }
  let best: number | bigint | undefined;
  a.forEach((_, k) => {
    const v = numeric(fx, a, k);
    if (best === undefined || sign * numCompare(v, best) > 0) best = v;
  });
  return best!;
}

export const NUMERIC_FUNCTIONS: FnDef[] = [
  {
    name: 'Abs', group: 'Numeric', min: 1, max: 1, sig: 'Number Abs(Number number)',
    notes: 'Absolute value; 64-bit integers stay exact.',
    impl: (a, fx) => { const v = numeric(fx, a, 0); return typeof v === 'bigint' ? wrap64(v < 0n ? -v : v) : Math.abs(v); },
  },
  unary('ACos', 'Number ACos(Number number)', 'Arc cosine in radians; IND (NaN) outside [-1, 1].', Math.acos),
  {
    name: 'Asc', group: 'Numeric', min: 1, max: 1, sig: 'Number Asc(String string)',
    notes: 'Character code of the first character. An empty string is an error.',
    impl: (a, fx) => { const s = str(fx, a, 0); if (!s) fail('Asc() needs a non-empty string.'); return s.charCodeAt(0); },
  },
  unary('ASin', 'Number ASin(Number number)', 'Arc sine in radians; IND (NaN) outside [-1, 1].', Math.asin),
  unary('ATan', 'Number ATan(Number number)', 'Arc tangent in radians.', Math.atan),
  unary('Cos', 'Number Cos(Number number)', 'Cosine of an angle in radians.', Math.cos),
  unary('Exp', 'Number Exp(Number x)', 'e raised to the power x.', Math.exp),
  {
    name: 'Float64', group: 'Numeric', min: 1, max: 1, sig: 'Number Float64(AnyType value)',
    notes: 'Converts to a double. Strings are parsed; empty strings, containers and arrays are errors.',
    impl: (a) => toFloat64(a[0].value()),
  },
  {
    name: 'Int64', group: 'Numeric', min: 1, max: 1, sig: 'Number {Signed 64-bit Integer} Int64(AnyType value)',
    notes: 'Converts to a signed 64-bit integer (bigint). Doubles truncate toward zero; out of range is an error.',
    impl: (a) => toInteger64(a[0].value(), 'Int64'),
  },
  unary('Log', 'Number Log(Number number)', 'Natural logarithm. Zero gives -INF and negatives give IND, as in C.', Math.log),
  unary('Log10', 'Number Log10(Number number)', 'Base-10 logarithm. Zero gives -INF and negatives give IND.', Math.log10),
  {
    name: 'Max', group: 'Numeric', min: 1, max: ANY,
    sig: 'Number Max(Number number1, Number number2, etc.) | Max(Array array, [Out] [String/Number] indexOrOffset)',
    notes: 'Largest number. With an array, optionally writes the index string (to a String) or offset (to a Number).',
    impl: (a, fx) => extreme(a, fx, 1),
  },
  {
    name: 'Min', group: 'Numeric', min: 1, max: ANY,
    sig: 'Number Min(Number number1, Number number2, etc.) | Min(Array array, [Out] [String/Number] indexOrOffset)',
    notes: 'Smallest number. With an array, optionally writes the index string (to a String) or offset (to a Number).',
    impl: (a, fx) => extreme(a, fx, -1),
  },
  {
    name: 'Pow', group: 'Numeric', min: 2, max: 2, sig: 'Number Pow(Number base, Number exponent)',
    notes: 'base raised to exponent (a double).',
    impl: (a, fx) => Math.pow(num(fx, a, 0), num(fx, a, 1)),
  },
  {
    name: 'Random', group: 'Numeric', min: 2, max: 3, sig: 'Number Random(Number low, Number high, [Number seed])',
    notes: 'Uniform number in [low, high). A seed restarts a repeatable sequence; seed 0 seeds from the clock. Unseeded calls use env.random when given.',
    impl: (a, fx) => {
      const low = num(fx, a, 0);
      const high = num(fx, a, 1);
      if (a[2]) {
        const seed = num(fx, a, 2);
        fx.state.seed = seed === 0 ? (fx.env.now?.() ?? new Date()).getTime() | 0 : Math.trunc(seed) | 0;
      }
      const r = fx.state.seed !== undefined ? nextSeeded(fx.state) : fx.env.random ? fx.env.random() : Math.random();
      return low + r * (high - low);
    },
  },
  {
    name: 'Round', group: 'Numeric', min: 1, max: 2, sig: 'Number Round(Number number, Number option = 0)',
    notes: '0 toward zero (default), 1 away from zero, 2 toward +INF, 3 toward -INF, 4 nearest with ties to even.',
    impl: (a, fx) => {
      const v = numeric(fx, a, 0);
      if (typeof v === 'bigint') return v;
      return round(v, Math.trunc(num(fx, a, 1, 0)));
    },
  },
  unary('Sin', 'Number Sin(Number number)', 'Sine of an angle in radians.', Math.sin),
  unary('Sqrt', 'Number Sqrt(Number number)', 'Square root; negative numbers give IND (NaN).', Math.sqrt),
  unary('Tan', 'Number Tan(Number number)', 'Tangent of an angle in radians.', Math.tan),
  {
    name: 'UInt64', group: 'Numeric', min: 1, max: 1, sig: 'Number {Unsigned 64-bit Integer} UInt64(Any Type value)',
    notes: 'Converts to an unsigned 64-bit integer (bigint). Negative or too large values are an error.',
    impl: (a) => toInteger64(a[0].value(), 'UInt64'),
  },
  {
    name: 'Val', group: 'Numeric', min: 1, max: 2, out: [1], sig: 'Number Val(String string, [Out] [Boolean isValid])',
    notes: 'Parses decimal, exponent, hex (0x), binary (0b), INF and NAN. Returns 0 and isValid=False when invalid.',
    impl: (a, fx) => {
      const n = parseNumber(str(fx, a, 0));
      a[1]?.set(n !== undefined);
      return n === undefined ? 0 : Number(n);
    },
  },
];
