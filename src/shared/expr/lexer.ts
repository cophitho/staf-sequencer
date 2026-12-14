// Tokenizer for TestStand expressions. Syntax follows NI's public docs saved in
// NI docs: expr/ (Expression_Operators, Special_Constant_Values, Special_String_Characters).
import { ExprError } from './contracts';

export type TokKind = 'num' | 'str' | 'ident' | 'op' | 'directive' | 'eof';

export interface Token {
  kind: TokKind;
  /** Operator text, identifier name, directive name (without '#'), or raw source for literals. */
  text: string;
  /** Literal value for num/str tokens. */
  value?: number | bigint | string;
  /** Integer suffix of a numeric constant. */
  suffix?: 'i64' | 'ui64';
  start: number;
  end: number;
}

// Longest operators first so that `<<=` wins over `<<` and `<`.
const OPERATORS = [
  '<<=', '>>=',
  '->', '..', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|=', '==', '!=', '<>', '<=', '>=', '&&', '||', '<<', '>>',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=', '?', ':', ',', ';', '.', '(', ')', '[', ']', '{', '}',
];

const isDigit = (c: string) => c >= '0' && c <= '9';
const isIdStart = (c: string) => /[A-Za-z_]/.test(c);
const isIdChar = (c: string) => /[A-Za-z0-9_]/.test(c);
const isHex = (c: string) => /[0-9A-Fa-f]/.test(c);

const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;
const U64_MAX = 2n ** 64n - 1n;

export interface LexResult {
  tokens: Token[];
  /** Position of a bare `#NoValidation` (no parameter list): checking is off from here on. */
  noValidationFrom?: number;
}

export function lex(src: string): LexResult {
  const tokens: Token[] = [];
  let noValidationFrom: number | undefined;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    // Comments: C++ line, Basic line (apostrophe) and C block.
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === "'") { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      if (close < 0) throw new ExprError('Unterminated comment.', i, n);
      i = close + 2;
      continue;
    }
    const start = i;
    if (c === '"' || (c === '@' && src[i + 1] === '"')) {
      const { value, end } = c === '@' ? readRawString(src, i) : readString(src, i);
      tokens.push({ kind: 'str', text: src.slice(start, end), value, start, end });
      i = end;
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      const tok = readNumber(src, i);
      tokens.push(tok);
      i = tok.end;
      continue;
    }
    if (isIdStart(c)) {
      while (i < n && isIdChar(src[i])) i++;
      tokens.push({ kind: 'ident', text: src.slice(start, i), start, end: i });
      continue;
    }
    if (c === '#') {
      i++;
      while (i < n && isIdChar(src[i])) i++;
      const name = src.slice(start + 1, i);
      if (!name) throw new ExprError("Expected a directive name after '#'.", start, i);
      if (name.toLowerCase() === 'novalidation' && nextNonSpace(src, i) !== '(') {
        // A bare #NoValidation turns checking off for the rest of the expression; it is not an operand.
        noValidationFrom ??= start;
        continue;
      }
      tokens.push({ kind: 'directive', text: name, start, end: i });
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExprError(`Unexpected character '${c}'.`, i, i + 1);
    tokens.push({ kind: 'op', text: op, start, end: i + op.length });
    i += op.length;
  }
  tokens.push({ kind: 'eof', text: '', start: n, end: n });
  return { tokens, noValidationFrom };
}

function nextNonSpace(src: string, i: number): string {
  while (i < src.length && /\s/.test(src[i])) i++;
  return src[i] ?? '';
}

function readString(src: string, i: number): { value: string; end: number } {
  const start = i;
  i++; // opening quote
  let out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '"') return { value: out, end: i + 1 };
    if (c === '\\') {
      const e = src[i + 1];
      if (e === undefined) break;
      switch (e) {
        case '\\': out += '\\'; i += 2; continue;
        case 'n': out += '\n'; i += 2; continue;
        case 'r': out += '\r'; i += 2; continue;
        case 't': out += '\t'; i += 2; continue;
        case '"': out += '"'; i += 2; continue;
        case 'x': case 'X': {
          const h = src.slice(i + 2, i + 4);
          if (h.length === 2 && isHex(h[0]) && isHex(h[1])) { out += String.fromCharCode(parseInt(h, 16)); i += 4; continue; }
          throw new ExprError('Expected two hexadecimal digits after \\x.', i, Math.min(i + 4, src.length));
        }
        default: {
          // LabVIEW-style \NN hexadecimal code.
          const h = src.slice(i + 1, i + 3);
          if (h.length === 2 && isHex(h[0]) && isHex(h[1])) { out += String.fromCharCode(parseInt(h, 16)); i += 3; continue; }
          // Unknown escapes keep the escaped character, as C compilers do.
          out += e;
          i += 2;
          continue;
        }
      }
    }
    out += c;
    i++;
  }
  throw new ExprError('Unterminated string constant.', start, src.length);
}

function readRawString(src: string, i: number): { value: string; end: number } {
  const start = i;
  i += 2; // @"
  let out = '';
  while (i < src.length) {
    if (src[i] === '"') {
      if (src[i + 1] === '"') { out += '"'; i += 2; continue; } // "" is a quote inside @"..."
      return { value: out, end: i + 1 };
    }
    out += src[i++];
  }
  throw new ExprError('Unterminated string constant.', start, src.length);
}

function readSuffix(src: string, i: number): { suffix: '' | 'i64' | 'ui64'; end: number } {
  const rest = src.slice(i, i + 4).toLowerCase();
  if (rest.startsWith('ui64') && !isIdChar(src[i + 4] ?? '')) return { suffix: 'ui64', end: i + 4 };
  if (rest.startsWith('i64') && !isIdChar(src[i + 3] ?? '')) return { suffix: 'i64', end: i + 3 };
  return { suffix: '', end: i };
}

function readNumber(src: string, i: number): Token {
  const start = i;
  const lower = src.slice(i, i + 2).toLowerCase();
  if (lower === '0x' || lower === '0b') {
    const hex = lower === '0x';
    let j = i + 2;
    while (j < src.length && (hex ? isHex(src[j]) : src[j] === '0' || src[j] === '1')) j++;
    if (j === i + 2) throw new ExprError(`Expected ${hex ? 'hexadecimal' : 'binary'} digits.`, start, j);
    const digits = src.slice(i + 2, j);
    const big = BigInt((hex ? '0x' : '0b') + digits);
    const { suffix, end } = readSuffix(src, j);
    if (isIdChar(src[end] ?? '')) throw new ExprError('Invalid numeric constant.', start, end + 1);
    if (big > U64_MAX) throw new ExprError('Numeric constant is out of range.', start, end);
    let value: number | bigint;
    // i64 hex/binary: a set high bit makes the constant negative (Special Constant Values).
    if (suffix === 'i64') value = BigInt.asIntN(64, big);
    else if (suffix === 'ui64') value = big;
    else {
      // Plain hex/binary constants are unsigned 32-bit values held as doubles.
      if (big > 0xffffffffn) throw new ExprError('Numeric constant is out of range for a 32-bit integer; use the i64 or ui64 suffix.', start, end);
      value = Number(big);
    }
    return { kind: 'num', text: src.slice(start, end), value, start, end, ...(suffix ? { suffix } : {}) };
  }
  let j = i;
  while (j < src.length && isDigit(src[j])) j++;
  let isFloat = false;
  // A '.' is a decimal point unless it starts the range operator `..` or a field name.
  if (src[j] === '.' && src[j + 1] !== '.' && !isIdStart(src[j + 1] ?? '')) {
    isFloat = true;
    j++;
    while (j < src.length && isDigit(src[j])) j++;
  }
  if ((src[j] === 'e' || src[j] === 'E') && (isDigit(src[j + 1] ?? '') || ((src[j + 1] === '+' || src[j + 1] === '-') && isDigit(src[j + 2] ?? '')))) {
    isFloat = true;
    j += 2;
    while (j < src.length && isDigit(src[j])) j++;
  }
  const body = src.slice(i, j);
  const { suffix, end } = isFloat ? { suffix: '' as const, end: j } : readSuffix(src, j);
  if (isIdChar(src[end] ?? '')) throw new ExprError('Invalid numeric constant.', start, end + 1);
  let value: number | bigint;
  if (suffix) {
    const big = BigInt(body);
    if (suffix === 'i64' && big > I64_MAX + 1n) throw new ExprError('Numeric constant is out of range for a 64-bit integer.', start, end);
    if (suffix === 'ui64' && big > U64_MAX) throw new ExprError('Numeric constant is out of range for an unsigned 64-bit integer.', start, end);
    // 9223372036854775808i64 is only valid under a unary minus; the parser folds it.
    value = big;
  } else value = Number(body);
  return { kind: 'num', text: src.slice(start, end), value, start, end, ...(suffix ? { suffix } : {}) };
}

export { I64_MIN, I64_MAX, U64_MAX };
