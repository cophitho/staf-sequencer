// String functions (NI "String Expression Functions", NI docs: expr/<Name>.txt). Regular expressions
// follow the ECMAScript grammar, as NI's pages state, so JavaScript RegExp is the right engine.
import { isLValue } from '../ast';
import type { ExprValue } from '../contracts';
import { enumName, enumNumber } from '../evaluator';
import { formatValue, FormatError } from '../format';
import { lex } from '../lexer';
import { arrayItems, fail, isArrayProp, isEnumProp, isProp, typeLabel } from '../values';
import { bool, int, str, type Arg, type FnCtx, type FnDef } from './types';

const WHITESPACE = ' \t\r\n\v\f';

function decimalPoint(fx: FnCtx, option: number): string {
  switch (option) {
    case 3: return '.';
    case 4: return ',';
    case 1: case 2: return fx.env.decimalPoint?.(option === 2) ?? '.';
  }
  return fail(`decimalPointOption must be 1 to 4, found ${option}.`);
}

function regex(fx: FnCtx, pattern: string, flags: string): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch (e) {
    return fail(`${fx.fn}(): invalid regular expression: ${(e as Error).message}`);
  }
}

/** Updates the string argument in place when it names a property (Replace, SearchAndReplace). */
function writeBack(arg: Arg, value: string): void {
  if (isLValue(arg.node)) arg.set(value);
}

function trimWith(s: string, chars: string, start: boolean, end: boolean): string {
  let i = 0;
  let j = s.length;
  if (start) while (i < j && chars.includes(s[i])) i++;
  if (end) while (j > i && chars.includes(s[j - 1])) j--;
  return s.slice(i, j);
}

/** Match start positions for a plain substring search, forward or (from the end) in reverse. */
function occurrences(s: string, sub: string, start: number, ignoreCase: boolean, reverse: boolean, max: number): number[] {
  if (!sub) return [];
  const hay = ignoreCase ? s.toLowerCase() : s;
  const needle = ignoreCase ? sub.toLowerCase() : sub;
  const out: number[] = [];
  if (!reverse) {
    let p = hay.indexOf(needle, Math.max(0, start));
    while (p >= 0 && (max < 0 || out.length < max)) {
      out.push(p);
      p = hay.indexOf(needle, p + needle.length);
    }
  } else {
    // In reverse the start index counts from the last character; a match must end at or before it.
    let limit = hay.length - 1 - Math.max(0, start);
    while (max < 0 || out.length < max) {
      const from = limit - needle.length + 1;
      if (from < 0) break;
      const p = hay.lastIndexOf(needle, from);
      if (p < 0) break;
      out.push(p);
      limit = p - 1;
    }
  }
  return out;
}

function replaceAt(s: string, positions: number[], len: number, rep: string): string {
  const sorted = [...positions].sort((a, b) => b - a);
  let out = s;
  for (const p of sorted) out = out.slice(0, p) + rep + out.slice(p + len);
  return out;
}

/** ECMAScript replacement patterns: $$, $&, $`, $', $1..$99. */
function expand(rep: string, m: RegExpExecArray, input: string): string {
  return rep.replace(/\$(\$|&|`|'|\d{1,2})/g, (whole, t: string) => {
    if (t === '$') return '$';
    if (t === '&') return m[0];
    if (t === '`') return input.slice(0, m.index);
    if (t === "'") return input.slice(m.index + m[0].length);
    const k = Number(t);
    return k > 0 && k < m.length ? (m[k] ?? '') : whole;
  });
}

function caseConvert(fx: FnCtx, a: Arg[], upper: boolean): string {
  const s = str(fx, a, 0);
  const start = Math.max(0, int(fx, a, 1, 0));
  const n = int(fx, a, 2, -1);
  const reverse = bool(fx, a, 3, false);
  let from: number;
  let to: number;
  if (!reverse) { from = start; to = n < 0 ? s.length : Math.min(s.length, start + n); }
  else { to = Math.max(0, s.length - start); from = n < 0 ? 0 : Math.max(0, to - n); }
  if (from >= to) return s;
  const mid = s.slice(from, to);
  return s.slice(0, from) + (upper ? mid.toUpperCase() : mid.toLowerCase()) + s.slice(to);
}

/** Str(): any value to text; arrays concatenate their elements. */
function strOf(fx: FnCtx, v: ExprValue, fmt: string | undefined, dp: string, sep: string): string {
  try {
    if (Array.isArray(v) || isArrayProp(v)) return arrayItems(v).map((e) => strOf(fx, e, fmt, dp, sep)).join(sep);
    if (isEnumProp(v)) return fmt ? formatValue(enumNumber(v, fx.env), fmt, dp) : enumName(v, fx.env);
    if (isProp(v)) return fail(`Str() cannot format ${typeLabel(v)}.`);
    if (v === null) return '';
    if (typeof v === 'string') return fmt ? formatValue(v, fmt, dp) : v;
    if (typeof v === 'boolean' && !fmt) return v ? 'True' : 'False';
    if (typeof v === 'bigint' && !fmt) return v.toString();
    return formatValue(v, fmt ?? '%$.13g', dp);
  } catch (e) {
    if (e instanceof FormatError) return fail(`Str(): ${e.message}`);
    throw e;
  }
}

/** Rewrites number tokens and separators between standard and localized expression forms. */
function localize(src: string, dp: string): string {
  if (dp === '.') return src;
  const { tokens } = lex(src);
  let out = '';
  let last = 0;
  for (const t of tokens) {
    if (t.kind === 'num' && t.text.includes('.')) {
      out += src.slice(last, t.start) + t.text.replace('.', dp);
      last = t.end;
    } else if (t.kind === 'op' && t.text === ',' && dp === ',') {
      out += src.slice(last, t.start) + ';';
      last = t.end;
    }
  }
  return out + src.slice(last);
}

function delocalize(src: string, dp: string): string {
  if (dp === '.') return src;
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || (c === '@' && src[i + 1] === '"')) {
      // Copy string constants untouched.
      let j = c === '@' ? i + 2 : i + 1;
      while (j < src.length) {
        if (c !== '@' && src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"') { if (c === '@' && src[j + 1] === '"') { j += 2; continue; } break; }
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === dp && /\d/.test(src[i - 1] ?? '') && /\d/.test(src[i + 1] ?? '')) { out += '.'; i++; continue; }
    if (c === ';' && dp === ',') { out += ','; i++; continue; }
    out += c;
    i++;
  }
  return out;
}

function fullMatch(fx: FnCtx, s: string, pattern: string, ignoreCase: boolean): RegExpExecArray | null {
  return regex(fx, `^(?:${pattern})$`, ignoreCase ? 'iu' : 'u').exec(s);
}

export const STRING_FUNCTIONS: FnDef[] = [
  {
    name: 'CheckStrLimit', group: 'String', min: 3, max: 4,
    sig: 'String CheckStrLimit(String stringA, String stringB, String comparisonType, Number maxChars = -1)',
    notes: 'Returns "Passed" or "Failed". Types: LOG, IgnoreCase, CaseSensitive, RegularExpressionIgnoreCase, RegularExpressionCaseSensitive (whole-string match). maxChars limits the characters compared.',
    impl: (a, fx) => {
      let x = str(fx, a, 0);
      let y = str(fx, a, 1);
      const type = str(fx, a, 2).toLowerCase();
      const max = int(fx, a, 3, -1);
      if (max >= 0) x = x.slice(0, max);
      let ok: boolean;
      switch (type) {
        case 'log': ok = true; break;
        case 'ignorecase': if (max >= 0) y = y.slice(0, max); ok = x.toLowerCase() === y.toLowerCase(); break;
        case 'casesensitive': if (max >= 0) y = y.slice(0, max); ok = x === y; break;
        case 'regularexpressionignorecase': ok = !!fullMatch(fx, x, y, true); break;
        case 'regularexpressioncasesensitive': ok = !!fullMatch(fx, x, y, false); break;
        default: return fail(`CheckStrLimit(): unknown comparison type "${str(fx, a, 2)}".`);
      }
      return ok ? 'Passed' : 'Failed';
    },
  },
  {
    name: 'Chr', group: 'String', min: 1, max: 1, sig: 'String Chr(Number number)',
    notes: 'One-character string with the given character code.',
    impl: (a, fx) => String.fromCharCode(int(fx, a, 0)),
  },
  {
    name: 'DelocalizeExpression', group: 'String', min: 1, max: 2,
    sig: 'String DelocalizeExpression(String localizedExpressionString, Number decimalPointOption = 1)',
    notes: 'Localized decimal points become periods; with a comma decimal point, semicolon separators become commas. String constants are untouched.',
    impl: (a, fx) => delocalize(str(fx, a, 0), decimalPoint(fx, int(fx, a, 1, 1))),
  },
  {
    name: 'Find', group: 'String', min: 2, max: 5,
    sig: 'Number Find(String string, String stringToSearchFor, Number indexToSearchFrom = 0, Boolean ignoreCase = False, Boolean searchInReverse = False)',
    notes: 'Zero-based index of the substring, or -1. In reverse the start index counts from the last character; the result is still counted from the start.',
    impl: (a, fx) => occurrences(str(fx, a, 0), str(fx, a, 1), int(fx, a, 2, 0), bool(fx, a, 3, false), bool(fx, a, 4, false), 1)[0] ?? -1,
  },
  {
    name: 'FindPattern', group: 'String', min: 2, max: 5, out: [4],
    sig: 'Number FindPattern(String string, String stringPatternToSearchFor, [Number indexToSearchFrom = 0], [Boolean ignoreCase = False], [Out] [Number patternLength])',
    notes: 'Start index of the first regular-expression match, or -1; patternLength receives the match length (0 when not found).',
    impl: (a, fx) => {
      const re = regex(fx, str(fx, a, 1), bool(fx, a, 3, false) ? 'giu' : 'gu');
      re.lastIndex = Math.max(0, int(fx, a, 2, 0));
      const m = re.exec(str(fx, a, 0));
      a[4]?.set(m ? m[0].length : 0);
      return m ? m.index : -1;
    },
  },
  {
    name: 'Left', group: 'String', min: 2, max: 2, sig: 'String Left(String string, Number numberOfCharacters)',
    notes: 'The first n characters, or the whole string when n is larger.',
    impl: (a, fx) => str(fx, a, 0).slice(0, Math.max(0, int(fx, a, 1))),
  },
  {
    name: 'Len', group: 'String', min: 1, max: 1, sig: 'Number Len(String string)',
    notes: 'Number of characters.',
    impl: (a, fx) => str(fx, a, 0).length,
  },
  {
    name: 'LocalizedDecimalPoint', group: 'String', min: 0, max: 1,
    sig: 'String LocalizedDecimalPoint(Number decimalPointOption = 1)',
    notes: 'Options 1 and 2 ask the host (env.decimalPoint, default "."); 3 is "."; 4 is ",".',
    impl: (a, fx) => decimalPoint(fx, int(fx, a, 0, 1)),
  },
  {
    name: 'LocalizeExpression', group: 'String', min: 1, max: 2,
    sig: 'String LocalizeExpression(String expressionString, Number decimalPointOption = 1)',
    notes: 'Decimal points in numbers become the localized character; with a comma decimal point, comma separators become semicolons. Field dots and strings are untouched.',
    impl: (a, fx) => localize(str(fx, a, 0), decimalPoint(fx, int(fx, a, 1, 1))),
  },
  {
    name: 'MatchPattern', group: 'String', min: 2, max: 4, out: [3],
    sig: 'Boolean MatchPattern(String string, String stringPatternToMatchFor, [Boolean ignoreCase = False], [Out] [Array of String subPatterns])',
    notes: 'True when the whole string matches the regular expression. subPatterns receives the capture groups (1..n).',
    impl: (a, fx) => {
      const m = fullMatch(fx, str(fx, a, 0), str(fx, a, 1), bool(fx, a, 2, false));
      if (a[3]) a[3].set(m ? m.slice(1).map((g) => g ?? '') : []);
      return !!m;
    },
  },
  {
    name: 'Mid', group: 'String', min: 2, max: 3, sig: 'String Mid(String string, Number startIndex, [Number numberOfCharacters])',
    notes: 'Substring from a zero-based start; without a count, to the end.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const start = Math.max(0, int(fx, a, 1));
      return a[2] ? s.substr(start, Math.max(0, int(fx, a, 2))) : s.slice(start);
    },
  },
  {
    name: 'Replace', group: 'String', min: 4, max: 4,
    sig: 'Number Replace(String string, Number startIndex, Number numCharsToReplace, String replacementString)',
    notes: 'Replaces characters at an index. Updates the string property passed as the first argument; returns 0.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const start = int(fx, a, 1);
      const n = int(fx, a, 2);
      if (start < 0 || start > s.length || n < 0) fail(`Replace(): index ${start} or count ${n} is out of range.`);
      writeBack(a[0], s.slice(0, start) + str(fx, a, 3) + s.slice(start + n));
      return 0;
    },
  },
  {
    name: 'ResStr', group: 'String', min: 2, max: 4, out: [3], aliases: ['GetResourceString'],
    sig: 'String ResStr(String category, String tag, [String defaultString], [Out] [Boolean found])',
    notes: 'Reads a string resource through env.resStr (Task 53). Also callable as GetResourceString().',
    impl: (a, fx) => {
      const category = str(fx, a, 0);
      const tag = str(fx, a, 1);
      const def = a[2] ? str(fx, a, 2) : undefined;
      const v = fx.hook('resStr')(category, tag, def) as string | undefined;
      a[3]?.set(v !== undefined);
      return v ?? def ?? '';
    },
  },
  {
    name: 'Right', group: 'String', min: 2, max: 2, sig: 'String Right(String string, Number numberOfCharacters)',
    notes: 'The last n characters, or the whole string when n is larger.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const n = Math.max(0, int(fx, a, 1));
      return n >= s.length ? s : s.slice(s.length - n);
    },
  },
  {
    name: 'SearchAndReplace', group: 'String', min: 3, max: 8, out: [7],
    sig: 'String SearchAndReplace(String string, String searchString, String replacementString, Number startIndex = 0, Boolean ignoreCase = False, Number maxReplacements = -1, Boolean searchInReverse = False, [Out] [Number numReplacements])',
    notes: 'Replaces substrings (all by default) and returns the result; a string property passed first is updated too.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const search = str(fx, a, 1);
      const pos = occurrences(s, search, int(fx, a, 3, 0), bool(fx, a, 4, false), bool(fx, a, 6, false), int(fx, a, 5, -1));
      const out = replaceAt(s, pos, search.length, str(fx, a, 2));
      a[7]?.set(pos.length);
      writeBack(a[0], out);
      return out;
    },
  },
  {
    name: 'SearchPatternAndReplace', group: 'String', min: 3, max: 7, out: [6],
    sig: 'String SearchPatternAndReplace(String string, String searchPattern, String replacementString, [Number startIndex = 0], [Boolean ignoreCase = False], [Number maxReplacements = -1], [Out] [Number numReplacements])',
    notes: 'Regular-expression replace from startIndex; $1, $& and friends work in the replacement.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const re = regex(fx, str(fx, a, 1), bool(fx, a, 4, false) ? 'giu' : 'gu');
      const rep = str(fx, a, 2);
      const max = int(fx, a, 5, -1);
      let pos = Math.max(0, int(fx, a, 3, 0));
      let out = s.slice(0, pos);
      let count = 0;
      re.lastIndex = pos;
      let m: RegExpExecArray | null;
      while ((max < 0 || count < max) && (m = re.exec(s))) {
        out += s.slice(pos, m.index) + expand(rep, m, s);
        pos = m.index + m[0].length;
        count++;
        if (m[0].length === 0) {
          if (pos < s.length) out += s[pos];
          pos++;
          re.lastIndex = pos;
        }
      }
      out += s.slice(Math.min(pos, s.length));
      a[6]?.set(count);
      return out;
    },
  },
  {
    name: 'Split', group: 'String', min: 2, max: 2, sig: 'Array Split(String string, String/Array delimiters)',
    notes: 'A string delimiter list splits on each of its characters; an array splits on each of its strings. Empty tokens are kept.',
    impl: (a, fx) => {
      const s = str(fx, a, 0);
      const d = a[1].value();
      let delims: string[];
      if (typeof d === 'string') delims = [...d];
      else if (Array.isArray(d) || isArrayProp(d)) {
        delims = arrayItems(d).map((v) => (typeof v === 'string' ? v : fail('Split(): delimiters must be strings.')));
      } else return fail(`Split() parameter 2: expected String or Array, found ${typeLabel(d)}.`);
      delims = delims.filter((x) => x.length > 0).sort((x, y) => y.length - x.length);
      if (!delims.length) return [s];
      const out: string[] = [];
      let cur = '';
      let i = 0;
      while (i < s.length) {
        const hit = delims.find((x) => s.startsWith(x, i));
        if (hit) { out.push(cur); cur = ''; i += hit.length; } else { cur += s[i]; i++; }
      }
      out.push(cur);
      return out;
    },
  },
  {
    name: 'Str', group: 'String', min: 1, max: 5,
    sig: 'String Str(AnyType value, [String formatString], Number decimalPointOption = 1, Boolean useValueFormatIfDefined = False, [String separator])',
    notes: 'printf-style formatting; default "%$.13g" for numbers ($ drops trailing zeros, %b is binary, %s needs a string). Booleans give True/False; arrays concatenate their elements with the separator (default ""). useValueFormatIfDefined is accepted; per-property numeric formats are not modelled yet.',
    impl: (a, fx) => {
      const v = a[0].value();
      const fmt = a[1] ? str(fx, a, 1) : undefined;
      const dp = decimalPoint(fx, int(fx, a, 2, 1));
      bool(fx, a, 3, false);
      const sep = a[4] ? str(fx, a, 4) : '';
      return strOf(fx, v, fmt || undefined, dp, sep);
    },
  },
  {
    name: 'StrComp', group: 'String', min: 2, max: 4,
    sig: 'Number StrComp(String stringA, String stringB, Number compareOption = 0, Number maxChars = -1)',
    notes: 'Returns -1, 0 or 1. compareOption 0 is case-sensitive, 1 ignores case; maxChars limits the comparison.',
    impl: (a, fx) => {
      let x = str(fx, a, 0);
      let y = str(fx, a, 1);
      const opt = int(fx, a, 2, 0);
      const max = int(fx, a, 3, -1);
      if (max >= 0) { x = x.slice(0, max); y = y.slice(0, max); }
      if (opt === 1) { x = x.toLowerCase(); y = y.toLowerCase(); }
      return x === y ? 0 : x < y ? -1 : 1;
    },
  },
  {
    name: 'ToLower', group: 'String', min: 1, max: 4,
    sig: 'String ToLower(String string, Number startIndex = 0, Number numCharacters = -1, Boolean reverse = False)',
    notes: 'Lowercases all or part of the string; in reverse the start index counts from the end.',
    impl: (a, fx) => caseConvert(fx, a, false),
  },
  {
    name: 'ToUpper', group: 'String', min: 1, max: 4,
    sig: 'String ToUpper(String string, Number startIndex = 0, Number numCharacters = -1, Boolean reverse = False)',
    notes: 'Uppercases all or part of the string; in reverse the start index counts from the end.',
    impl: (a, fx) => caseConvert(fx, a, true),
  },
  {
    name: 'Trim', group: 'String', min: 1, max: 2, sig: 'String Trim(String untrimmedString, [String charsToTrim])',
    notes: 'Removes leading and trailing whitespace, or the given characters.',
    impl: (a, fx) => trimWith(str(fx, a, 0), a[1] ? str(fx, a, 1) : WHITESPACE, true, true),
  },
  {
    name: 'TrimEnd', group: 'String', min: 1, max: 2, sig: 'String TrimEnd(String untrimmedString, [String charsToTrim])',
    notes: 'Removes trailing whitespace, or the given characters.',
    impl: (a, fx) => trimWith(str(fx, a, 0), a[1] ? str(fx, a, 1) : WHITESPACE, false, true),
  },
  {
    name: 'TrimStart', group: 'String', min: 1, max: 2, sig: 'String TrimStart(String untrimmedString, [String charsToTrim])',
    notes: 'Removes leading whitespace, or the given characters.',
    impl: (a, fx) => trimWith(str(fx, a, 0), a[1] ? str(fx, a, 1) : WHITESPACE, true, false),
  },
];

