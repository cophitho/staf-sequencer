// Lexical scan of TestStand expressions for the tools: variable references and string-literal escapes.
// This never evaluates anything; the expression lane's check() does parsing and typing. The scan exists so
// unused/undefined variable rules and dependency analysis work on text alone.

export interface VarRef {
  /** Root as written: Locals, Parameters, FileGlobals, StationGlobals (case kept). */
  root: string;
  /** Normalised root name. */
  scope: 'Locals' | 'Parameters' | 'FileGlobals' | 'StationGlobals';
  /** Name segments after the root, stopping at the first array index or computed member. */
  names: string[];
  start: number;
  end: number;
}

const ROOTS: Record<string, VarRef['scope']> = {
  locals: 'Locals', parameters: 'Parameters', fileglobals: 'FileGlobals', stationglobals: 'StationGlobals',
};

/** Ranges of string literals ("..." with backslash escapes) so scans skip them. */
export function stringLiterals(src: string): { start: number; end: number; body: string }[] {
  const out: { start: number; end: number; body: string }[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const q = c;
      const start = i;
      i++;
      while (i < src.length && src[i] !== q) i += src[i] === '\\' ? 2 : 1;
      out.push({ start, end: Math.min(i + 1, src.length), body: src.slice(start + 1, Math.min(i, src.length)) });
      i++;
      continue;
    }
    i++;
  }
  return out;
}

/** Variable references written as Root.Name.Sub or Root["Name"]. */
export function varRefs(src: string): VarRef[] {
  const lits = stringLiterals(src);
  const inLit = (k: number) => lits.some((l) => k > l.start && k < l.end);
  const out: VarRef[] = [];
  const re = /\b(Locals|Parameters|FileGlobals|StationGlobals)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (inLit(m.index)) continue;
    const before = src.slice(0, m.index).trimEnd();
    // RunState.Caller.Locals.x is someone else's frame; ThisContext.Locals is ours.
    if (before.endsWith('.') && !/ThisContext\s*\.$/i.test(before)) continue;
    const names: string[] = [];
    let j = m.index + m[0].length;
    for (;;) {
      const rest = src.slice(j);
      const dot = /^\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
      if (dot) { names.push(dot[1]); j += dot[0].length; continue; }
      const quoted = /^\s*\[\s*"([^"\\]*)"\s*\]/.exec(rest);
      if (quoted) { names.push(quoted[1]); j += quoted[0].length; continue; }
      break;
    }
    out.push({ root: m[1], scope: ROOTS[m[1].toLowerCase()], names, start: m.index, end: j });
  }
  return out;
}

/** Escapes TestStand string literals accept. */
const ESC_OK = /^(\\[\\"'nrtfbav0]|\\x[0-9A-Fa-f]{1,2}|\\[0-7]{1,3})/;

/** Invalid escape sequences inside string literals, e.g. "C:\Temp" has "\T". */
export function badEscapes(src: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  for (const lit of stringLiterals(src)) {
    const body = lit.body;
    for (let k = 0; k < body.length; k++) {
      if (body[k] !== '\\') continue;
      const m = ESC_OK.exec(body.slice(k));
      if (!m) out.push({ text: body.slice(k, k + 2), at: lit.start + 1 + k });
      k += m ? m[0].length - 1 : 1;
    }
  }
  return out;
}

export const NO_VALIDATION = /#NoValidation\b/i;

/** The literal value of an expression that is just one string literal, else undefined. */
export function literalString(src: string): string | undefined {
  const t = src.trim();
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(t);
  if (!m) return undefined;
  return m[1].replace(/\\(.)/g, (_s, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c));
}
