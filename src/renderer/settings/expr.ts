// Guarded access to the expression API (src/shared/expr/index.ts, written by the expr lane in parallel).
// import.meta.glob returns {} while that file does not exist, so the editor builds and runs either way;
// the fallback checks brackets and quotes and knows NI's 84 function names (plan Task 7).
import type { ExprApi, ExprDiagnostic } from '../../shared/expr/contracts';
import type { PropertyObject } from '../../shared/model/property';

const mods = import.meta.glob('../../shared/expr/index.ts', { eager: true }) as Record<string, Partial<ExprApi>>;
const real: Partial<ExprApi> | undefined = Object.values(mods)[0];

/** NI's 84 expression functions, grouped as NI's docs group them (`NI docs: expression_functions.txt`). */
export const FUNCTION_GROUPS: Record<string, string[]> = {
  Array: ['Contains', 'FindIndex', 'FindOffset', 'GetArrayBounds', 'GetNumElements', 'IndexToOffset', 'InsertElements', 'OffsetToIndex', 'RemoveElements', 'SetArrayBounds', 'SetElements', 'SetNumElements', 'Sort'],
  Numeric: ['Abs', 'ACos', 'Asc', 'ASin', 'ATan', 'Cos', 'Exp', 'Float64', 'Int64', 'Log', 'Log10', 'Max', 'Min', 'Pow', 'Random', 'Round', 'Sin', 'Sqrt', 'Tan', 'UInt64', 'Val'],
  Other: ['AllOf', 'AnyOf', 'CheckLimits', 'ConvertColor', 'CurrentUserHasPrivilege', 'Enum', 'Evaluate', 'FindFile', 'GetEngine', 'NoValidation', 'OutputMessage', 'RGB', 'TargetName'],
  Property: ['CommentOf', 'FindStep', 'NameOf', 'PropertyExists', 'TypeOf'],
  String: ['CheckStrLimit', 'Chr', 'DelocalizeExpression', 'Find', 'FindPattern', 'Left', 'Len', 'LocalizedDecimalPoint', 'LocalizeExpression', 'MatchPattern', 'Mid', 'Replace', 'ResStr', 'Right', 'SearchAndReplace', 'SearchPatternAndReplace', 'Split', 'Str', 'StrComp', 'ToLower', 'ToUpper', 'Trim', 'TrimEnd', 'TrimStart'],
  Switching: ['SwitchConnect', 'SwitchConnectDisconnect', 'SwitchDisconnect', 'SwitchDisconnectAll', 'SwitchFindRoute'],
  Time: ['Date', 'Seconds', 'Time'],
};

/** Operator groups from NI's Expression Operators page. */
export const OPERATOR_GROUPS: Record<string, string[]> = {
  Arithmetic: ['+', '-', '*', '/', 'MOD', '%', '++', '--'],
  Assignment: ['=', '+=', '-=', '*=', '/=', '%=', '^=', '&=', '|='],
  Bitwise: ['AND', 'OR', 'NOT', 'XOR', '&', '|', '~', '^', '>>', '<<'],
  Comparison: ['==', '!=', '<>', '>', '>=', '<', '<='],
  Logical: ['&&', '||', '!'],
  Other: ['( )', '.', '..', '[ ]', ',', '? :', '{ }', '//', '/* */', '&x (reference)', '*x (dereference)', '->'],
};

export const hasRealExpressions = (): boolean => typeof real?.check === 'function';

export function functionNames(): Record<string, string[]> {
  if (typeof real?.functionNames === 'function') {
    try { return real.functionNames(); } catch { /* fall through */ }
  }
  return FUNCTION_GROUPS;
}

const ALL_FUNCTIONS = new Set(Object.values(FUNCTION_GROUPS).flat().map((f) => f.toLowerCase()));

/** Live diagnostics for an expression control. Never throws. */
export function checkExpression(source: string, ctx?: PropertyObject): ExprDiagnostic[] {
  if (!source.trim()) return [];
  if (typeof real?.check === 'function') {
    try { return real.check(source, ctx); } catch (e) { return [{ message: (e as Error).message, start: 0, end: source.length, severity: 'error' }]; }
  }
  return fallbackCheck(source);
}

/** Bracket, quote and function-name check, used until the expression lane lands. */
export function fallbackCheck(source: string): ExprDiagnostic[] {
  const out: ExprDiagnostic[] = [];
  const stack: { ch: string; at: number }[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"') {
      const start = i;
      i++;
      while (i < source.length && source[i] !== '"') i += source[i] === '\\' ? 2 : 1;
      if (i >= source.length) { out.push({ message: 'Missing closing quote.', start, end: source.length, severity: 'error' }); return out; }
      i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') break;
    if (c === '(' || c === '[' || c === '{') stack.push({ ch: c, at: i });
    else if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop();
      if (!top || top.ch !== pairs[c]) { out.push({ message: `Unexpected "${c}".`, start: i, end: i + 1, severity: 'error' }); return out; }
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j++;
      const word = source.slice(i, j);
      let k = j;
      while (source[k] === ' ') k++;
      const prev = source[i - 1];
      if (source[k] === '(' && prev !== '.' && !ALL_FUNCTIONS.has(word.toLowerCase()))
        out.push({ message: `Unknown function "${word}".`, start: i, end: j, severity: 'error' });
      i = j;
      continue;
    }
    i++;
  }
  for (const s of stack) out.push({ message: `Missing closing bracket for "${s.ch}".`, start: s.at, end: s.at + 1, severity: 'error' });
  return out;
}
