// Result Filtering Expression (Report Options > Contents, Database Options). A small, safe evaluator for
// the expressions report filters use: `Result.Status == "Failed" || Result.Status == "Error"`, `True`,
// comparisons over Result.* fields, &&, ||, !, parentheses. Never eval (Global Constraints).
import type { ResultRecord } from '../engine/contracts';

export const PREDEFINED_FILTERS = {
  all: 'True',
  failed: 'Result.Status == "Failed" || Result.Status == "Error"',
  passed: 'Result.Status == "Passed" || Result.Status == "Done"',
} as const;

type Tok = { k: 'num' | 'str' | 'id' | 'op' | 'end'; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '"') { if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; } else s += src[j++]; }
      if (j >= src.length) throw new Error('Unterminated string in filter expression.');
      out.push({ k: 'str', v: s }); i = j + 1; continue;
    }
    if (/[0-9.]/.test(c) && /[0-9]/.test(src.slice(i, i + 2).replace('.', ''))) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/.exec(src.slice(i));
      if (m) { out.push({ k: 'num', v: m[0] }); i += m[0].length; continue; }
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0] }); i += m[0].length; continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ k: 'op', v: two }); i += 2; continue; }
    if ('<>!()'.includes(c)) { out.push({ k: 'op', v: c }); i++; continue; }
    throw new Error(`Unexpected "${c}" in filter expression.`);
  }
  out.push({ k: 'end', v: '' });
  return out;
}

type Val = string | number | boolean | undefined;

/** Values a filter can read: the record seen through the Step.Result names reports use. */
export function resultField(rec: ResultRecord, path: string): Val {
  const p = path.replace(/^Step\.Result\./, 'Result.').replace(/^Result\./, '');
  const m0 = rec.measurements?.[0];
  switch (p) {
    case 'Status': return rec.status;
    case 'PassFail': return rec.passFail;
    case 'Numeric': return typeof m0?.value === 'number' ? m0.value : undefined;
    case 'String': return typeof m0?.value === 'string' ? m0.value : undefined;
    case 'ReportText': return rec.reportText ?? '';
    case 'Error.Occurred': return !!rec.error;
    case 'Error.Code': return rec.error?.code ?? 0;
    case 'Error.Msg': return rec.error?.msg ?? '';
    case 'TS.StepName': return rec.stepName;
    case 'TS.StepType': return rec.stepType;
    case 'TS.StepId': return rec.stepId;
    case 'TS.TotalTime': return rec.durationMs / 1000;
    case 'TS.ModuleTime': return (rec.moduleTimeMs ?? 0) / 1000;
    case 'TS.StepGroup': return rec.group;
    case 'Simulated': return rec.simulated;
    default: {
      const a = rec.additional?.find((x) => x.name === p);
      const v = a?.value;
      return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : undefined;
    }
  }
}

export type ResultFilter = (rec: ResultRecord) => boolean;

/** Compiles a filter. Throws with a plain message when the expression is not understood. */
export function compileFilter(src: string): ResultFilter {
  const text = (src ?? '').trim();
  if (text === '' || /^true$/i.test(text)) return () => true;
  const toks = lex(text);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (v?: string) => {
    const t = toks[pos];
    if (v !== undefined && t.v !== v) throw new Error(`Expected "${v}" in filter expression.`);
    pos++;
    return t;
  };
  type Node = (r: ResultRecord) => Val;
  const primary = (): Node => {
    const t = eat();
    if (t.k === 'num') { const n = Number(t.v); return () => n; }
    if (t.k === 'str') return () => t.v;
    if (t.k === 'id') {
      if (/^true$/i.test(t.v)) return () => true;
      if (/^false$/i.test(t.v)) return () => false;
      return (r) => resultField(r, t.v);
    }
    if (t.v === '(') { const e = or(); eat(')'); return e; }
    if (t.v === '!') { const e = primary(); return (r) => !e(r); }
    throw new Error('Filter expression is incomplete.');
  };
  const cmp = (): Node => {
    const a = primary();
    const op = peek();
    if (op.k === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(op.v)) {
      eat();
      const b = primary();
      return (r) => {
        const x = a(r), y = b(r);
        switch (op.v) {
          case '==': return x === y;
          case '!=': return x !== y;
          case '<': return (x as number) < (y as number);
          case '>': return (x as number) > (y as number);
          case '<=': return (x as number) <= (y as number);
          default: return (x as number) >= (y as number);
        }
      };
    }
    return a;
  };
  const and = (): Node => {
    let a = cmp();
    while (peek().v === '&&' || /^and$/i.test(peek().v)) { eat(); const l = a, b = cmp(); a = (r) => !!l(r) && !!b(r); }
    return a;
  };
  const or = (): Node => {
    let a = and();
    while (peek().v === '||' || /^or$/i.test(peek().v)) { eat(); const l = a, b = and(); a = (r) => !!l(r) || !!b(r); }
    return a;
  };
  const root = or();
  if (peek().k !== 'end') throw new Error(`Unexpected "${peek().v}" in filter expression.`);
  return (r) => !!root(r);
}
