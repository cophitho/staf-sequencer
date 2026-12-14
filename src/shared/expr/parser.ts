// Recursive-descent parser. The precedence levels are NI's "Levels of Precedence in Operators" table
// (NI docs: expr/Levels_of_Precedence_in_Operators.txt), lowest first:
//   comma, assignment (right), conditional ?: (right), ||, &&, | OR, ^ XOR, & AND, == != <>,
//   < > <= >=, .. (range), << >>, + -, * / % MOD, unary (++ -- + - ~ ! NOT & *), postfix ([] () . ->), primary.
// Keywords and constants are case-insensitive (Special Constant Values).
import type { Node } from './ast';
import { ExprError } from './contracts';
import { lex, I64_MAX, type Token } from './lexer';

export interface ParseResult { ast: Node; noValidationFrom?: number }

/** Colour constants (little-endian 0x00BBGGRR, as RGB() builds them). */
export const COLOR_CONSTANTS: Record<string, number> = {
  tsblack: 0x000000, tswhite: 0xffffff, tsred: 0x0000ff, tsgreen: 0x00ff00, tsblue: 0xff0000,
  tsyellow: 0x00ffff, tscyan: 0xffff00, tsmagenta: 0xff00ff, tsgray: 0x808080, tsltgray: 0xc0c0c0,
  tsdkgray: 0x404040, tsdkred: 0x000080, tsdkgreen: 0x008000, tsdkblue: 0x800000, tsdkyellow: 0x008080,
  tsdkcyan: 0x808000, tsdkmagenta: 0x800080, tsoffwhite: 0xf0f0f0, tstransparent: 0x1000000,
};

const NUMERIC_CONSTANTS: Record<string, number> = { pi: Math.PI, nan: NaN, ind: NaN, inf: Infinity, ...COLOR_CONSTANTS };

/** Binary levels, lowest precedence first. Words are matched case-insensitively. */
const BINARY_LEVELS: string[][] = [
  ['||'],
  ['&&'],
  ['|', 'or'],
  ['^', 'xor'],
  ['&', 'and'],
  ['==', '!=', '<>'],
  ['<', '>', '<=', '>='],
  ['..'],
  ['<<', '>>'],
  ['+', '-'],
  ['*', '/', '%', 'mod'],
];
const RANGE_LEVEL = 7;

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|=', '<<=', '>>=']);
const WORD_OPS = new Set(['and', 'or', 'xor', 'mod', 'not']);

export function parse(src: string): ParseResult {
  const { tokens, noValidationFrom } = lex(src);
  const p = new Parser(tokens);
  const ast = p.parseTop();
  return { ast, noValidationFrom };
}

class Parser {
  private i = 0;
  constructor(private toks: Token[]) {}

  private get tok(): Token { return this.toks[this.i]; }
  private atEnd(): boolean { return this.tok.kind === 'eof'; }
  private peek(k = 1): Token { return this.toks[Math.min(this.i + k, this.toks.length - 1)]; }
  private next(): Token { return this.toks[this.i++]; }

  private isOp(text: string, t = this.tok): boolean { return t.kind === 'op' && t.text === text; }
  private isWord(word: string, t = this.tok): boolean { return t.kind === 'ident' && t.text.toLowerCase() === word; }
  /** Binary operator text at the cursor (word operators lower-cased), or undefined. */
  private opText(t = this.tok): string | undefined {
    if (t.kind === 'op') return t.text;
    if (t.kind === 'ident' && WORD_OPS.has(t.text.toLowerCase())) return t.text.toLowerCase();
    return undefined;
  }

  private expect(text: string): Token {
    if (!this.isOp(text)) throw this.error(`Expected '${text}'${this.found()}.`);
    return this.next();
  }
  private found(): string { return this.tok.kind === 'eof' ? ' but found the end of the expression' : ` but found '${this.tok.text}'`; }
  private error(msg: string, t = this.tok): ExprError { return new ExprError(msg, t.start, Math.max(t.end, t.start + 1)); }

  parseTop(): Node {
    const exprs: Node[] = [];
    const start = this.tok.start;
    while (this.tok.kind !== 'eof') {
      // `,` and `;` both separate and may terminate expressions (`;` is the localized separator).
      if (this.isOp(',') || this.isOp(';')) { this.next(); continue; }
      exprs.push(this.parseAssign());
      if (!this.atEnd() && !this.isOp(',') && !this.isOp(';')) throw this.error(`Unexpected '${this.tok.text}'.`);
    }
    if (exprs.length === 0) return { type: 'empty', start, end: start };
    if (exprs.length === 1) return exprs[0];
    return { type: 'seq', exprs, start: exprs[0].start, end: exprs[exprs.length - 1].end };
  }

  private parseAssign(): Node {
    const left = this.parseCond();
    if (this.tok.kind === 'op' && ASSIGN_OPS.has(this.tok.text)) {
      const op = this.next().text;
      const value = this.parseAssign();
      return { type: 'assign', op, target: left, value, start: left.start, end: value.end };
    }
    return left;
  }

  private parseCond(): Node {
    const test = this.parseBinary(0);
    if (!this.isOp('?')) return test;
    this.next();
    const then = this.parseAssign();
    this.expect(':');
    const els = this.parseAssign();
    return { type: 'cond', test, then, else: els, start: test.start, end: els.end };
  }

  private parseBinary(level: number): Node {
    if (level >= BINARY_LEVELS.length) return this.parseUnary();
    let left = this.parseBinary(level + 1);
    for (;;) {
      const op = this.opText();
      if (!op || !BINARY_LEVELS[level].includes(op)) return left;
      this.next();
      const right = this.parseBinary(level + 1);
      left = level === RANGE_LEVEL
        ? { type: 'range', lo: left, hi: right, start: left.start, end: right.end }
        : { type: 'binary', op: normalizeOp(op), left, right, start: left.start, end: right.end };
    }
  }

  private parseUnary(): Node {
    const t = this.tok;
    if (this.isOp('++') || this.isOp('--')) {
      this.next();
      const target = this.parseUnary();
      return { type: 'update', op: t.text as '++' | '--', prefix: true, target, start: t.start, end: target.end };
    }
    if (this.isOp('-') || this.isOp('+') || this.isOp('~') || this.isOp('!') || this.isOp('&') || this.isOp('*') || this.isWord('not')) {
      this.next();
      const operand = this.parseUnary();
      const op = t.kind === 'ident' ? '!' : t.text;
      // Fold -9223372036854775808i64, which is only representable negated.
      if (op === '-' && operand.type === 'num' && typeof operand.value === 'bigint') {
        return { ...operand, value: -operand.value, start: t.start };
      }
      return { type: 'unary', op: t.kind === 'ident' ? 'not' : op, operand, start: t.start, end: operand.end };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Node {
    let node = this.parsePrimary();
    for (;;) {
      const t = this.tok;
      if (this.isOp('.') || this.isOp('->')) {
        this.next();
        const nameTok = this.tok;
        if (nameTok.kind !== 'ident') throw this.error(`Expected a property name after '${t.text}'${this.found()}.`);
        this.next();
        if (this.isOp('(')) {
          const args = this.parseArgs();
          node = { type: 'method', object: node, name: nameTok.text, nameStart: nameTok.start, args, start: node.start, end: this.toks[this.i - 1].end };
        } else {
          node = { type: 'member', object: node, name: nameTok.text, nameStart: nameTok.start, arrow: t.text === '->', start: node.start, end: nameTok.end };
        }
        continue;
      }
      if (this.isOp('[')) {
        const indices: Node[] = [];
        let end = t.end;
        while (this.isOp('[')) {
          this.next();
          for (;;) {
            indices.push(this.parseIndexExpr());
            if (this.isOp(',') || this.isOp(';')) { this.next(); continue; }
            break;
          }
          end = this.expect(']').end;
        }
        node = { type: 'index', object: node, indices, start: node.start, end };
        continue;
      }
      if (this.isOp('++') || this.isOp('--')) {
        this.next();
        node = { type: 'update', op: t.text as '++' | '--', prefix: false, target: node, start: node.start, end: t.end };
        continue;
      }
      return node;
    }
  }

  /** An index may be a range; parse the conditional level so `..` (inside it) is allowed. */
  private parseIndexExpr(): Node {
    if (this.isOp(']')) throw this.error('Expected an array index.');
    return this.parseCond();
  }

  private parseArgs(): Node[] {
    this.expect('(');
    const args: Node[] = [];
    if (this.isOp(')')) { this.next(); return args; }
    for (;;) {
      args.push(this.parseAssign());
      if (this.isOp(',') || this.isOp(';')) { this.next(); continue; }
      this.expect(')');
      return args;
    }
  }

  private parsePrimary(): Node {
    const t = this.tok;
    switch (t.kind) {
      case 'num': {
        this.next();
        // 9223372036854775808i64 is valid only directly under a unary minus.
        if (t.suffix === 'i64' && typeof t.value === 'bigint' && t.value > I64_MAX) {
          const prev = this.toks[this.i - 2];
          const negated = !!prev && prev.kind === 'op' && prev.text === '-' && !this.prevIsOperand(this.i - 3);
          if (!negated) throw new ExprError('Numeric constant is out of range for a 64-bit integer.', t.start, t.end);
        }
        return { type: 'num', value: t.value as number | bigint, ...(t.suffix ? { suffix: t.suffix } : {}), start: t.start, end: t.end };
      }
      case 'str':
        this.next();
        return { type: 'str', value: t.value as string, start: t.start, end: t.end };
      case 'directive': {
        this.next();
        const args = this.isOp('(') ? this.parseArgs() : [];
        return { type: 'directive', name: t.text, args, start: t.start, end: this.toks[this.i - 1].end };
      }
      case 'ident': {
        const lower = t.text.toLowerCase();
        if (lower === 'true' || lower === 'false') { this.next(); return { type: 'bool', value: lower === 'true', start: t.start, end: t.end }; }
        if (lower === 'nothing') { this.next(); return { type: 'nothing', start: t.start, end: t.end }; }
        if (WORD_OPS.has(lower)) throw this.error(`Unexpected '${t.text}'.`);
        this.next();
        if (this.isOp('(')) {
          const args = this.parseArgs();
          return { type: 'call', name: t.text, nameEnd: t.end, args, start: t.start, end: this.toks[this.i - 1].end };
        }
        // Constants only when not followed by a field access (a root named like a constant wins).
        if (Object.hasOwn(NUMERIC_CONSTANTS, lower) && !this.isOp('.') && !this.isOp('[') && !this.isOp('->')) {
          return { type: 'const', name: t.text, value: NUMERIC_CONSTANTS[lower], start: t.start, end: t.end };
        }
        return { type: 'ident', name: t.text, start: t.start, end: t.end };
      }
      case 'op': {
        if (t.text === '(') {
          this.next();
          const inner = this.parseSeqUntil(')');
          const end = this.expect(')').end;
          return { ...inner, start: t.start, end };
        }
        if (t.text === '{') {
          this.next();
          const elements: Node[] = [];
          while (!this.isOp('}')) {
            elements.push(this.parseAssign());
            if (this.isOp(',') || this.isOp(';')) { this.next(); continue; }
            if (!this.isOp('}')) throw this.error(`Expected ',' or '}'${this.found()}.`);
          }
          const end = this.next().end;
          return { type: 'array', elements, start: t.start, end };
        }
        throw this.error(t.text === ')' ? "Unexpected ')'." : `Expected an operand${this.found()}.`);
      }
      case 'eof':
        throw this.error('Unexpected end of expression.');
    }
    throw this.error('Unexpected token.');
  }

  /** Inside parentheses commas sequence expressions, as in C. */
  private parseSeqUntil(close: string): Node {
    const first = this.parseAssign();
    if (!this.isOp(',') && !this.isOp(';')) return first;
    const exprs = [first];
    while (this.isOp(',') || this.isOp(';')) {
      this.next();
      if (this.isOp(close)) break;
      exprs.push(this.parseAssign());
    }
    return { type: 'seq', exprs, start: first.start, end: exprs[exprs.length - 1].end };
  }

  /** True when token k ends an operand, which makes a following '-' binary rather than unary. */
  private prevIsOperand(k: number): boolean {
    const t = this.toks[k];
    if (!t) return false;
    return t.kind === 'num' || t.kind === 'str' || (t.kind === 'ident' && !WORD_OPS.has(t.text.toLowerCase())) ||
      (t.kind === 'op' && (t.text === ')' || t.text === ']' || t.text === '}' || t.text === '++' || t.text === '--'));
  }
}

function normalizeOp(op: string): string {
  switch (op) {
    case 'or': return '|';
    case 'xor': return '^';
    case 'and': return '&';
    case 'mod': return '%';
    case '<>': return '!=';
    default: return op;
  }
}
