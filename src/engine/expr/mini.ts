// A small TestStand-expression evaluator the engine uses until src/shared/expr/index.ts lands (the expr lane
// writes the full language). It covers what the executor and models need: lookups into the context roots,
// literals, arithmetic, comparison, logic, assignment, comma lists and a few functions. Never eval/Function.
import {
  array, assign, clone, field, numElements, offsetOf, type PropertyObject, type Scalar,
} from '../../shared/model/property';
import { ExprError, type ExprApi, type ExprDiagnostic, type ExprEnv, type ExprValue } from '../../shared/expr/contracts';

type Tok = { t: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; pos: number };

const OPS = ['+=', '-=', '*=', '/=', '%=', '==', '!=', '<>', '<=', '>=', '&&', '||', '++', '--', '+', '-', '*', '/', '%',
  '<', '>', '=', '!', '(', ')', '[', ']', '{', '}', ',', ';', '.', '?', ':', '&', '|', '^', '~'];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(0x[0-9a-f]+|0b[01]+|[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?)/i.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0], pos: i }); i += m[0].length; continue;
    }
    if (c === '"') {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) {
          const e = src[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e; j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new ExprError('Unterminated string', i, j);
      out.push({ t: 'str', v: s, pos: i }); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0], pos: i }); i += m[0].length; continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExprError(`Unexpected character '${c}'`, i, i + 1);
    out.push({ t: 'op', v: op, pos: i }); i += op.length;
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

type Node =
  | { k: 'lit'; v: ExprValue }
  | { k: 'arr'; items: Node[] }
  | { k: 'path'; root: string; segs: ({ name: string } | { index: Node[] })[] }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'un'; op: string; e: Node }
  | { k: 'post'; op: string; e: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'tern'; c: Node; a: Node; b: Node }
  | { k: 'assign'; op: string; target: Node; e: Node }
  | { k: 'seq'; items: Node[] };

class Parser {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek() { return this.toks[this.i]; }
  next() { return this.toks[this.i++]; }
  isOp(v: string) { const t = this.peek(); return t.t === 'op' && t.v === v; }
  expect(v: string) {
    const t = this.next();
    if (t.t !== 'op' || t.v !== v) throw new ExprError(`Expected '${v}'`, t.pos, t.pos + 1);
  }
  parseAll(): Node {
    const items: Node[] = [];
    while (this.peek().t !== 'eof') {
      if (this.isOp(',') || this.isOp(';')) { this.next(); continue; }
      items.push(this.assign());
      if (!(this.isOp(',') || this.isOp(';') || this.peek().t === 'eof')) {
        const t = this.peek();
        throw new ExprError(`Unexpected '${t.v}'`, t.pos, t.pos + 1);
      }
    }
    return items.length === 1 ? items[0] : { k: 'seq', items };
  }
  assign(): Node {
    const left = this.ternary();
    const t = this.peek();
    if (t.t === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(t.v)) {
      this.next();
      return { k: 'assign', op: t.v, target: left, e: this.assign() };
    }
    return left;
  }
  ternary(): Node {
    const c = this.bin(0);
    if (this.isOp('?')) { this.next(); const a = this.assign(); this.expect(':'); const b = this.assign(); return { k: 'tern', c, a, b }; }
    return c;
  }
  static LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!=', '<>'], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
  bin(level: number): Node {
    if (level >= Parser.LEVELS.length) return this.unary();
    let a = this.bin(level + 1);
    for (;;) {
      const t = this.peek();
      const isWordOp = t.t === 'id' && level === 8 && /^mod$/i.test(t.v);
      if (!((t.t === 'op' && Parser.LEVELS[level].includes(t.v)) || isWordOp)) return a;
      this.next();
      a = { k: 'bin', op: isWordOp ? '%' : t.v, a, b: this.bin(level + 1) };
    }
  }
  unary(): Node {
    const t = this.peek();
    if (t.t === 'op' && ['!', '-', '~', '+', '++', '--'].includes(t.v)) { this.next(); return { k: 'un', op: t.v, e: this.unary() }; }
    const e = this.primary();
    if (this.isOp('++') || this.isOp('--')) return { k: 'post', op: this.next().v, e };
    return e;
  }
  primary(): Node {
    const t = this.next();
    if (t.t === 'num') {
      const v = /^0x/i.test(t.v) ? parseInt(t.v, 16) : /^0b/i.test(t.v) ? parseInt(t.v.slice(2), 2) : Number(t.v);
      return { k: 'lit', v };
    }
    if (t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = this.assign(); this.expect(')'); return e; }
    if (t.t === 'op' && t.v === '{') {
      const items: Node[] = [];
      while (!this.isOp('}')) { items.push(this.assign()); if (this.isOp(',')) this.next(); else break; }
      this.expect('}');
      return { k: 'arr', items };
    }
    if (t.t === 'id') {
      const low = t.v.toLowerCase();
      if (low === 'true') return { k: 'lit', v: true };
      if (low === 'false') return { k: 'lit', v: false };
      if (low === 'nothing') return { k: 'lit', v: null };
      if (this.isOp('(')) {
        this.next();
        const args: Node[] = [];
        while (!this.isOp(')')) { args.push(this.assign()); if (this.isOp(',')) this.next(); else break; }
        this.expect(')');
        return { k: 'call', name: t.v, args };
      }
      const segs: ({ name: string } | { index: Node[] })[] = [];
      for (;;) {
        if (this.isOp('.')) {
          this.next();
          const n = this.next();
          if (n.t !== 'id') throw new ExprError('Expected a property name', n.pos, n.pos + 1);
          segs.push({ name: n.v });
        } else if (this.isOp('[')) {
          this.next();
          const idx: Node[] = [this.assign()];
          while (this.isOp(',')) { this.next(); idx.push(this.assign()); }
          this.expect(']');
          segs.push({ index: idx });
        } else break;
      }
      return { k: 'path', root: t.v, segs };
    }
    throw new ExprError(`Unexpected '${t.v || 'end of expression'}'`, t.pos, t.pos + 1);
  }
}

const isProp = (v: unknown): v is PropertyObject => typeof v === 'object' && v !== null && !Array.isArray(v) && 'kind' in v && 'flags' in v;

function scalarOf(v: ExprValue): ExprValue {
  if (isProp(v)) return v.kind === 'Container' || v.kind === 'Array' ? v : (v.value ?? null);
  return v;
}
const toNum = (v: ExprValue): number => {
  const s = scalarOf(v);
  if (typeof s === 'bigint') return Number(s);
  if (typeof s === 'boolean') return s ? 1 : 0;
  if (typeof s === 'string') { const n = Number(s); return Number.isNaN(n) ? 0 : n; }
  if (typeof s === 'number') return s;
  return 0;
};
export const toBool = (v: ExprValue): boolean => {
  const s = scalarOf(v);
  if (typeof s === 'string') return s.length > 0 && s.toLowerCase() !== 'false';
  if (s === null) return false;
  if (isProp(s) || Array.isArray(s)) return true;
  return Boolean(s);
};
const toStr = (v: ExprValue): string => {
  const s = scalarOf(v);
  if (s === null) return '';
  if (typeof s === 'boolean') return s ? 'True' : 'False';
  if (isProp(s)) return s.name;
  if (Array.isArray(s)) return s.map((x) => toStr(x)).join(',');
  return String(s);
};

class Evaluator {
  constructor(private ctx: PropertyObject, private env: ExprEnv) {}

  eval(n: Node): ExprValue {
    switch (n.k) {
      case 'lit': return n.v;
      case 'arr': return n.items.map((x) => scalarOf(this.eval(x)));
      case 'seq': { let v: ExprValue = null; for (const x of n.items) v = this.eval(x); return v; }
      case 'path': {
        const p = this.ref(n);
        return scalarOf(p);
      }
      case 'call': return this.call(n.name, n.args);
      case 'un': {
        if (n.op === '++' || n.op === '--') {
          const p = this.ref(n.e);
          assign(p, toNum(p) + (n.op === '++' ? 1 : -1));
          return scalarOf(p);
        }
        const v = this.eval(n.e);
        if (n.op === '!') return !toBool(v);
        if (n.op === '-') return -toNum(v);
        if (n.op === '~') return ~toNum(v);
        return toNum(v);
      }
      case 'post': {
        const p = this.ref(n.e);
        const old = toNum(p);
        assign(p, old + (n.op === '++' ? 1 : -1));
        return old;
      }
      case 'tern': return toBool(this.eval(n.c)) ? this.eval(n.a) : this.eval(n.b);
      case 'bin': return this.bin(n.op, n.a, n.b);
      case 'assign': {
        const p = this.ref(n.target);
        let v = this.eval(n.e);
        if (n.op !== '=') v = this.arith(n.op[0], scalarOf(p) as ExprValue, v);
        this.store(p, v);
        return scalarOf(p);
      }
    }
  }

  private store(p: PropertyObject, v: ExprValue) {
    if (p.kind === 'Array') {
      const items = Array.isArray(v) ? v : isProp(v) && v.kind === 'Array' ? (v.elements ?? []).map((e) => e.value ?? null) : null;
      if (!items) throw new ExprError(`Cannot assign a scalar to array "${p.name}"`);
      const et = p.elementType ?? { kind: 'Number' as const };
      const made = array(p.name, et, items.map((x, i) => {
        const e: PropertyObject = { name: `[${i}]`, kind: et.kind, flags: 0, ...(et.numRep ? { numRep: et.numRep } : {}) };
        if (isProp(x)) return { ...clone(x), name: `[${i}]` };
        assign(e, x as Scalar);
        return e;
      }));
      p.elements = made.elements; p.lowerBounds = made.lowerBounds; p.upperBounds = made.upperBounds;
      return;
    }
    if (p.kind === 'Container') {
      if (!isProp(v) || v.kind !== 'Container') throw new ExprError(`Cannot assign a scalar to container "${p.name}"`);
      p.fields = clone(v.fields ?? []);
      return;
    }
    if (isProp(v)) { assign(p, (v.value ?? null) as Scalar); return; }
    if (Array.isArray(v)) throw new ExprError(`Cannot assign an array to "${p.name}"`);
    if (p.kind === 'Number' && typeof v === 'string') { assign(p, Number(v)); return; }
    assign(p, v as Scalar);
  }

  /** Resolves a path node to the PropertyObject it names (an lvalue). */
  ref(n: Node): PropertyObject {
    if (n.k !== 'path') throw new ExprError('Expected a property');
    const first = field(this.ctx, n.root);
    if (!first) throw new ExprError(`Unknown variable or property "${n.root}"`);
    let cur: PropertyObject = first;
    let pathStr = n.root;
    for (const seg of n.segs) {
      if ('name' in seg) {
        const next: PropertyObject | undefined = cur.kind === 'Container' ? field(cur, seg.name) : undefined;
        pathStr += `.${seg.name}`;
        if (!next) throw new ExprError(`Unknown variable or property "${pathStr}"`);
        cur = next;
      } else {
        if (cur.kind !== 'Array') throw new ExprError(`"${pathStr}" is not an array`);
        const idx = seg.index.map((x) => toNum(this.eval(x)));
        pathStr += `[${idx.join(',')}]`;
        let off: number;
        try { off = offsetOf(cur, idx); } catch (e) { throw new ExprError((e as Error).message); }
        const el = cur.elements?.[off];
        if (!el) throw new ExprError(`Index out of range "${pathStr}"`);
        cur = el;
      }
    }
    return cur;
  }

  private arith(op: string, a: ExprValue, b: ExprValue): ExprValue {
    const sa = scalarOf(a); const sb = scalarOf(b);
    switch (op) {
      case '+': return typeof sa === 'string' || typeof sb === 'string' ? toStr(sa) + toStr(sb) : toNum(sa) + toNum(sb);
      case '-': return toNum(sa) - toNum(sb);
      case '*': return toNum(sa) * toNum(sb);
      case '/': return toNum(sa) / toNum(sb);
      case '%': return toNum(sa) % toNum(sb);
    }
    throw new ExprError(`Unknown operator ${op}`);
  }

  private bin(op: string, an: Node, bn: Node): ExprValue {
    if (op === '&&') return toBool(this.eval(an)) && toBool(this.eval(bn));
    if (op === '||') return toBool(this.eval(an)) || toBool(this.eval(bn));
    const a = scalarOf(this.eval(an)); const b = scalarOf(this.eval(bn));
    switch (op) {
      case '+': case '-': case '*': case '/': case '%': return this.arith(op, a, b);
      case '==': return eq(a, b);
      case '!=': case '<>': return !eq(a, b);
      case '<': return cmp(a, b) < 0;
      case '>': return cmp(a, b) > 0;
      case '<=': return cmp(a, b) <= 0;
      case '>=': return cmp(a, b) >= 0;
      case '&': return toNum(a) & toNum(b);
      case '|': return toNum(a) | toNum(b);
      case '^': return toNum(a) ^ toNum(b);
    }
    throw new ExprError(`Unknown operator ${op}`);
  }

  private call(name: string, args: Node[]): ExprValue {
    const v = () => args.map((a) => this.eval(a));
    switch (name.toLowerCase()) {
      case 'str': return toStr(v()[0] ?? '');
      case 'val': return toNum(v()[0] ?? 0);
      case 'len': return toStr(v()[0] ?? '').length;
      case 'abs': return Math.abs(toNum(v()[0]));
      case 'round': return Math.round(toNum(v()[0]));
      case 'floor': return Math.floor(toNum(v()[0]));
      case 'ceiling': return Math.ceil(toNum(v()[0]));
      case 'min': return Math.min(...v().map(toNum));
      case 'max': return Math.max(...v().map(toNum));
      case 'random': return this.env.random ? this.env.random() : 0.5;
      case 'getnumelements': {
        const p = this.ref(args[0]);
        return p.kind === 'Array' ? numElements(p) : 0;
      }
      case 'evaluate': return evaluate(toStr(v()[0]), this.ctx, this.env);
      case 'propertyexists': {
        try { new Evaluator(this.ctx, this.env).ref(new Parser(lex(toStr(v()[0]))).parseAll()); return true; } catch { return false; }
      }
      case 'left': { const [s, n] = v(); return toStr(s).slice(0, toNum(n)); }
      case 'right': { const [s, n] = v(); const str = toStr(s); return str.slice(Math.max(0, str.length - toNum(n))); }
      case 'mid': { const [s, st, n] = v(); return toStr(s).substr(toNum(st), n === undefined ? undefined : toNum(n)); }
      case 'toupper': return toStr(v()[0]).toUpperCase();
      case 'tolower': return toStr(v()[0]).toLowerCase();
      case 'find': { const [s, f] = v(); return toStr(s).indexOf(toStr(f)); }
      case 'iif': { const [c, a, b] = v(); return toBool(c) ? a : b; }
      case 'seconds': return (this.env.now ? this.env.now() : new Date()).getTime() / 1000;
      case 'currentuserhasprivilege': {
        const p = toStr(v()[0]);
        if (!this.env.currentUserHasPrivilege) throw new ExprError('CurrentUserHasPrivilege is not available here');
        return this.env.currentUserHasPrivilege(p);
      }
    }
    throw new ExprError(`Unknown function "${name}"`);
  }
}

function eq(a: ExprValue, b: ExprValue): boolean {
  if (typeof a === 'string' || typeof b === 'string') return toStr(a) === toStr(b);
  if (typeof a === 'boolean' || typeof b === 'boolean') return toBool(a) === toBool(b);
  if (a === null || b === null) return a === b;
  return toNum(a) === toNum(b);
}
function cmp(a: ExprValue, b: ExprValue): number {
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return toNum(a) - toNum(b);
}

const cache = new Map<string, Node>();
function parse(src: string): Node {
  let n = cache.get(src);
  if (!n) {
    n = new Parser(lex(src)).parseAll();
    if (cache.size > 2000) cache.clear();
    cache.set(src, n);
  }
  return n;
}

export function evaluate(source: string, ctx: PropertyObject, env: ExprEnv = {}): ExprValue {
  if (!source.trim()) return null;
  try {
    return new Evaluator(ctx, env).eval(parse(source));
  } catch (e) {
    if (e instanceof ExprError) throw e;
    throw new ExprError((e as Error).message);
  }
}

export const miniExpr: ExprApi = {
  check(source: string): ExprDiagnostic[] {
    try { parse(source); return []; } catch (e) {
      const x = e as ExprError;
      return [{ message: x.message, start: x.start ?? 0, end: x.end ?? source.length, severity: 'error' }];
    }
  },
  evaluate,
  evaluateBool(source, ctx, env) {
    if (!source.trim()) return true;
    return toBool(evaluate(source, ctx, env));
  },
  functionNames: () => ({ Other: ['Evaluate', 'PropertyExists', 'Iif'], String: ['Str', 'Len', 'Left', 'Right', 'Mid', 'Find', 'ToUpper', 'ToLower'], Numeric: ['Val', 'Abs', 'Round', 'Floor', 'Ceiling', 'Min', 'Max', 'Random'], Array: ['GetNumElements'], Time: ['Seconds'] }),
};
