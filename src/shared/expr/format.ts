// C printf-style formatting for Str(). NI additions (Str page, NI docs: expr/Str.txt):
// - `$` after `%` removes trailing zeros after the decimal point;
// - `%b` formats a number in binary;
// - `%s` takes a string value;
// - the default numeric format is "%$.13g".
// NaN and infinities print as TestStand displays them: NAN, INF, -INF.

type Scalar = number | bigint | string | boolean | null;

interface Spec { flags: string; width?: number; precision?: number; conv: string }

const SPEC_RE = /%([-+ #0$]*)(\d+)?(?:\.(\d*))?(?:hh|h|ll|l|L|I64|I32|z|j|t)?([diuoxXeEfFgGsScb%]|expr)/g;

export class FormatError extends Error {}

export function formatValue(value: Scalar, fmt: string, decimalPoint = '.'): string {
  return fmt.replace(SPEC_RE, (_m, flags: string, width?: string, precision?: string, conv?: string) => {
    if (conv === '%') return '%';
    const spec: Spec = {
      flags,
      width: width ? Number(width) : undefined,
      precision: precision === undefined ? undefined : precision === '' ? 0 : Number(precision),
      conv: conv!,
    };
    return formatOne(value, spec, decimalPoint);
  });
}

function pad(s: string, spec: Spec, numeric: boolean): string {
  const w = spec.width ?? 0;
  if (s.length >= w) return s;
  if (spec.flags.includes('-')) return s + ' '.repeat(w - s.length);
  if (numeric && spec.flags.includes('0') && /^[+\- ]?(0[xXbB])?[0-9a-fA-F]/.test(s)) {
    const m = /^([+\- ]?(?:0[xXbB])?)(.*)$/.exec(s)!;
    return m[1] + '0'.repeat(w - s.length) + m[2];
  }
  return ' '.repeat(w - s.length) + s;
}

function signed(s: string, negative: boolean, flags: string): string {
  if (negative) return '-' + s;
  if (flags.includes('+')) return '+' + s;
  if (flags.includes(' ')) return ' ' + s;
  return s;
}

function special(n: number, spec: Spec): string | undefined {
  if (Number.isNaN(n)) return pad('NAN', spec, false);
  if (n === Infinity) return pad(signed('INF', false, spec.flags), spec, false);
  if (n === -Infinity) return pad('-INF', spec, false);
  return undefined;
}

function stripZeros(s: string): string {
  // Only the mantissa: keep any exponent part.
  const m = /^([^eE]*)([eE].*)?$/.exec(s)!;
  let mant = m[1];
  if (mant.includes('.')) mant = mant.replace(/0+$/, '').replace(/\.$/, '');
  return mant + (m[2] ?? '');
}

function expForm(abs: number, prec: number, upper: boolean): string {
  const [mant, exp] = abs.toExponential(prec).split('e');
  const e = Number(exp);
  const digits = String(Math.abs(e)).padStart(2, '0');
  return `${mant}${upper ? 'E' : 'e'}${e < 0 ? '-' : '+'}${digits}`;
}

function fixedForm(abs: number, prec: number): string {
  if (abs < 1e21) return abs.toFixed(prec);
  // toFixed switches to exponent form above 1e21; expand through BigInt for the integer part.
  const int = BigInt(Math.round(abs)).toString();
  return prec > 0 ? `${int}.${'0'.repeat(prec)}` : int;
}

function gForm(abs: number, precIn: number, upper: boolean, alt: boolean): string {
  const prec = precIn === 0 ? 1 : precIn;
  if (abs === 0) return alt ? `0.${'0'.repeat(prec - 1)}` : '0';
  const x = Number(abs.toExponential(prec - 1).split('e')[1]);
  let s = x < -4 || x >= prec ? expForm(abs, prec - 1, upper) : fixedForm(abs, prec - 1 - x);
  if (!alt) s = stripZeros(s);
  return s;
}

function toBig(v: Scalar): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'boolean') return v ? 1n : 0n;
  if (typeof v === 'number') return Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n;
  throw new FormatError(`Expected a number for this format, found ${v === null ? 'Nothing' : typeof v}.`);
}

function formatOne(value: Scalar, spec: Spec, dp: string): string {
  const { conv, flags } = spec;
  if (conv === 's' || conv === 'S') {
    if (typeof value !== 'string') throw new FormatError('A %s format needs a string value.');
    const s = spec.precision !== undefined ? value.slice(0, spec.precision) : value;
    return pad(s, spec, false);
  }
  if (conv === 'expr') {
    if (typeof value !== 'string') throw new FormatError('A %expr format needs a string value.');
    return value;
  }
  if (typeof value === 'string') throw new FormatError('A numeric format needs a number; use %s for strings.');
  if (conv === 'c') return pad(String.fromCharCode(Number(toBig(value))), spec, false);
  if ('diuoxXb'.includes(conv)) {
    let b = toBig(value);
    if (conv === 'u' && b < 0n) b = BigInt.asUintN(typeof value === 'bigint' ? 64 : 32, b);
    if ('oxXb'.includes(conv) && b < 0n) b = BigInt.asUintN(typeof value === 'bigint' ? 64 : 32, b);
    const neg = b < 0n;
    const abs = neg ? -b : b;
    const radix = conv === 'o' ? 8 : conv === 'x' || conv === 'X' ? 16 : conv === 'b' ? 2 : 10;
    let digits = abs.toString(radix);
    if (conv === 'X') digits = digits.toUpperCase();
    if (spec.precision !== undefined) digits = digits.padStart(spec.precision, '0');
    if (flags.includes('#') && abs !== 0n) {
      if (conv === 'x') digits = '0x' + digits;
      else if (conv === 'X') digits = '0X' + digits;
      else if (conv === 'o') digits = '0' + digits;
      else if (conv === 'b') digits = '0b' + digits;
    }
    return pad('diu'.includes(conv) ? signed(digits, neg, flags) : digits, spec, true);
  }
  const n = typeof value === 'bigint' ? Number(value) : typeof value === 'boolean' ? (value ? 1 : 0) : value === null ? 0 : value;
  const sp = special(n, spec);
  if (sp !== undefined) return sp;
  const neg = n < 0;
  const abs = Math.abs(n);
  const prec = spec.precision ?? 6;
  const upper = conv === conv.toUpperCase();
  let body: string;
  switch (conv.toLowerCase()) {
    case 'f': body = fixedForm(abs, prec); break;
    case 'e': body = expForm(abs, prec, upper); break;
    default: body = gForm(abs, prec, upper, flags.includes('#')); break;
  }
  if (flags.includes('$')) body = stripZeros(body);
  if (dp !== '.') body = body.replace('.', dp);
  return pad(signed(body, neg, flags), spec, true);
}
