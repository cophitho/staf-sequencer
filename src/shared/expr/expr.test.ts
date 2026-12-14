import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PropFlags } from '../model/flags';
import { resolve, type PropertyObject } from '../model/property';
import { check, evaluate, evaluateBool, ExprError, functionNames } from './index';
import { buildCtx } from './testing';

const ctx = (): PropertyObject =>
  buildCtx({
    Locals: {
      x: 2, y: 0, s: 'Hello', b: true, arr: [1, 2, 3], strs: ['b', 'A', 'a'],
      big: { $i64: '9223372036854775806' }, u: { $u64: '0' }, i: { $i64: '0' },
      ro: { $value: 1, flags: PropFlags.ReadOnly },
      grid: { $array: [1, 2, 3, 4, 5, 6], lower: [0, 0], upper: [1, 2] },
      err: { Occurred: false, Code: 0, Msg: '' },
      other: { Occurred: true, Code: -17, Msg: 'boom' },
      partial: { Code: 5 },
      wrong: { Nope: 1 },
    },
    StationGlobals: { Count: 0 },
  });

const ev = (src: string, c = ctx()) => evaluate(src, c);
const get = (c: PropertyObject, lookup: string) => resolve(c, lookup)?.value;

function errorOf(fn: () => unknown): ExprError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ExprError);
    return e as ExprError;
  }
  throw new Error('expected an ExprError');
}

describe('precedence table', () => {
  // One row per boundary in NI's "Levels of Precedence in Operators" table; each row gives a different
  // answer if the two levels were swapped.
  const rows: [string, unknown][] = [
    ['2 + 3 * 4', 14], // multiplicative > additive
    ['10 - 4 - 3', 3], // left associative
    ['7 MOD 4 * 2', 6], // MOD is multiplicative
    ['1 << 2 + 1', 8], // additive > shift
    ['1 << 2 < 5', true], // shift > relational
    ['1 < 2 == 2 < 3', true], // relational > equality
    ['False & False == False', false], // equality > bitwise AND
    ['1 ^ 3 & 2', 3], // AND > XOR
    ['1 | 1 ^ 1', 1], // XOR > OR
    ['True | False && False', false], // bitwise OR > logical AND
    ['True || False && False', true], // && > ||
    ['False || True ? 1 : 2', 1], // || > conditional
    ['False ? 1 : True ? 2 : 3', 2], // conditional is right associative
    ['-2 * 3', -6], // unary > multiplicative
    ['!True == False', true], // unary binds before equality
    ['-Locals.arr[1]', -2], // postfix > unary
    ['"a" + "b" == "AB"', true], // additive > equality; strings compare case-insensitively
    ['5 AND 3', 1],
    ['5 OR 2', 7],
    ['5 XOR 1', 4],
    ['NOT True', false],
    ['~0', -1],
    ['1 <> 2', true],
    ['(1 + 2) * 3', 9],
    ['2 * 3 % 4', 2],
  ];
  it.each(rows)('%s', (src, want) => expect(ev(src)).toEqual(want));

  it('range sits between shift and relational', () => {
    expect(ev('Locals.arr[0 + 1 .. 2]')).toEqual([2, 3]);
    expect(ev('Locals.arr[1 >> 1 .. 1 << 1]')).toEqual([1, 2, 3]);
  });

  it('assignment is right associative and below the conditional', () => {
    const c = ctx();
    expect(ev('Locals.x = Locals.y = 7', c)).toBe(7);
    expect(get(c, 'Locals.x')).toBe(7);
    expect(get(c, 'Locals.y')).toBe(7);
    ev('Locals.x = True ? 5 : 6', c);
    expect(get(c, 'Locals.x')).toBe(5);
  });

  it('comma is the lowest level and returns the last value', () => {
    const c = ctx();
    expect(ev('Locals.x = 1, 2', c)).toBe(2);
    expect(get(c, 'Locals.x')).toBe(1);
    expect(ev('Locals.x = 4; Locals.x + 1;', c)).toBe(5);
  });

  it('&& and || short-circuit', () => {
    const c = ctx();
    expect(ev('False && (Locals.x = 9)', c)).toBe(false);
    expect(ev('True || (Locals.x = 9)', c)).toBe(true);
    expect(get(c, 'Locals.x')).toBe(2);
  });
});

describe('assignment only to writable properties', () => {
  it('writes into the tree, with conversion', () => {
    const c = ctx();
    ev('Locals.s = 3.5, Locals.x = "0x10", Locals.b = 0, Locals.i = 9007199254740993i64', c);
    expect(get(c, 'Locals.s')).toBe('3.5');
    expect(get(c, 'Locals.x')).toBe(16);
    expect(get(c, 'Locals.b')).toBe(false);
    expect(get(c, 'Locals.i')).toBe(9007199254740993n);
  });

  it('compound assignment and increments', () => {
    const c = ctx();
    expect(ev('Locals.x += 3', c)).toBe(5);
    expect(ev('Locals.x <<= 1', c)).toBe(10);
    expect(ev('Locals.x++', c)).toBe(10);
    expect(ev('++Locals.x', c)).toBe(12);
    expect(ev('Locals.s += " world"', c)).toBe('Hello world');
    expect(ev('StationGlobals.Count -= 1', c)).toBe(-1);
  });

  it('rejects targets that are not properties', () => {
    expect(errorOf(() => ev('3 = 4')).message).toMatch(/left side of an assignment/);
    expect(errorOf(() => ev('Left("a", 1) = "b"')).message).toMatch(/left side/);
    expect(errorOf(() => ev('(Locals.x + 1) += 2')).message).toMatch(/left side/);
    expect(errorOf(() => ev('PI = 3')).message).toMatch(/left side/);
    const d = check('Locals.x + 1 = 3');
    expect(d[0]).toMatchObject({ severity: 'error', start: 0, end: 12 });
  });

  it('rejects read-only properties and host-protected ones', () => {
    const e = errorOf(() => ev('Locals.y = 1, Locals.ro = 2'));
    expect(e.message).toMatch(/read-only/);
    expect([e.start, e.end]).toEqual([14, 23]);
    const c = ctx();
    expect(() => evaluate('Locals.x = 3', c, { isWritable: (_p, l) => l !== 'Locals.x' })).toThrow(/read-only/);
    expect(get(c, 'Locals.x')).toBe(2);
    expect(() => evaluate('Locals.y++', c, { isWritable: () => false })).toThrow(/read-only/);
  });

  it('rejects unknown properties and bad conversions', () => {
    expect(errorOf(() => ev('Locals.nope = 1')).message).toMatch(/Unknown property 'nope'/);
    expect(errorOf(() => ev('Locals.x = "abc"')).message).toMatch(/Cannot convert "abc"/);
    expect(errorOf(() => ev('Locals.u = -1')).message).toMatch(/out of range for UInt64/);
    expect(errorOf(() => ev('Locals.arr = 5')).message).toMatch(/Cannot assign Number to the array/);
  });

  it('containers need matching subproperties; arrays resize', () => {
    const c = ctx();
    ev('Locals.err = Locals.other', c);
    expect(get(c, 'Locals.err.Code')).toBe(-17);
    expect(get(c, 'Locals.err.Msg')).toBe('boom');
    ev('Locals.err = Locals.partial', c);
    expect(get(c, 'Locals.err.Code')).toBe(5);
    expect(() => ev('Locals.err = Locals.wrong', c)).toThrow(/no subproperty 'Nope'/);
    ev('Locals.arr = {9, 8, 7, 6}', c);
    expect(evaluate('GetNumElements(Locals.arr)', c)).toBe(4);
    ev('Locals.grid = {{1, 2}, {3, 4}}', c);
    expect(evaluate('Locals.grid[1][0]', c)).toBe(3);
    expect(evaluate('Locals.grid[1, 1]', c)).toBe(4);
  });
});

describe('never touches globalThis', () => {
  it('source has no eval, Function, vm or global access', () => {
    const dir = __dirname;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) files.push(join(d, e.name));
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(10);
    const banned = [/(^|[^.\w])eval\s*\(/, /\bnew\s+Function\b/, /\bFunction\s*\(/, /\bglobalThis\b/, /\bwindow\./, /['"](node:)?vm['"]/, /\bprocess\./, /\brequire\s*\(/];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const re of banned) expect(re.test(src), `${f} matches ${re}`).toBe(false);
    }
  });

  it('JavaScript names are not reachable from expressions', () => {
    for (const src of ['globalThis', 'constructor', 'Locals.constructor', 'Locals.__proto__', 'Locals.toString', 'Locals["constructor"]', 'process']) {
      expect(() => ev(src)).toThrow(ExprError);
    }
    expect(() => ev('Locals.s.constructor("1")')).toThrow(/not supported/);
  });
});

describe('bigint precision', () => {
  it('64-bit constants and arithmetic stay exact', () => {
    expect(ev('9007199254740993i64')).toBe(9007199254740993n);
    expect(ev('9007199254740993i64 == 9007199254740992i64')).toBe(false);
    expect(ev('Locals.big + 1i64')).toBe(9223372036854775807n);
    expect(ev('Locals.big + 1')).toBe(9223372036854775807n);
    expect(ev('18446744073709551615ui64')).toBe(18446744073709551615n);
    expect(ev('0xFFFFFFFFFFFFFFFFi64')).toBe(-1n);
    expect(ev('0x8000000000000000ui64')).toBe(9223372036854775808n);
    expect(ev('-9223372036854775808i64')).toBe(-9223372036854775808n);
    expect(ev('Int64("9223372036854775807")')).toBe(9223372036854775807n);
    expect(ev('Str(Locals.big)')).toBe('9223372036854775806');
    expect(ev('Locals.big / 2i64')).toBe(4611686018427387903n);
    expect(ev('Locals.big % 10i64')).toBe(6n);
  });

  it('rejects 64-bit constants that do not fit', () => {
    expect(() => ev('9223372036854775808i64')).toThrow(/out of range/);
    expect(() => ev('18446744073709551616ui64')).toThrow(/out of range/);
    expect(() => ev('0x1FFFFFFFF')).toThrow(/32-bit/);
    expect(() => ev('UInt64(-1)')).toThrow(/out of range/);
  });

  it('plain integer constants are doubles; hex and binary are unsigned 32-bit', () => {
    expect(ev('0xFFFFFFFF')).toBe(4294967295);
    expect(ev('0b1011')).toBe(11);
    expect(ev('7 / 2')).toBe(3.5);
    expect(ev('1.5e3')).toBe(1500);
    expect(ev('.5')).toBe(0.5);
  });

  it('floating comparisons use 14 significant digits; NAN equals IND', () => {
    expect(ev('0.1 + 0.2 == 0.3')).toBe(true);
    expect(ev('1.0000000000001 == 1')).toBe(false);
    expect(ev('1.00000000000001 == 1')).toBe(true);
    expect(ev('NAN == IND')).toBe(true);
    expect(ev('NAN < 1')).toBe(false);
    expect(ev('INF > 1e308')).toBe(true);
    expect(ev('"10" > 9')).toBe(true);
  });
});

describe('string escapes', () => {
  const rows: [string, string][] = [
    [String.raw`"a\nb"`, 'a\nb'],
    [String.raw`"a\tb\r"`, 'a\tb\r'],
    [String.raw`"C:\\temp"`, 'C:\\temp'],
    [String.raw`"say \"hi\""`, 'say "hi"'],
    [String.raw`"\x41\x62"`, 'Ab'],
    [String.raw`"\41"`, 'A'],
    [String.raw`@"C:\Windows\temp"`, 'C:\\Windows\\temp'],
    [String.raw`@"a""b"`, 'a"b'],
    ['"// not a comment"', '// not a comment'],
    ['"it\'s"', "it's"],
  ];
  it.each(rows)('%s', (src, want) => expect(ev(src)).toBe(want));

  it('comments are ignored', () => {
    expect(ev('1 + /* two */ 2 // three')).toBe(3);
    expect(ev("4 ' basic comment")).toBe(4);
  });

  it('unterminated strings report where they start', () => {
    const d = check('Locals.s + "abc');
    expect(d).toEqual([{ message: 'Unterminated string constant.', start: 11, end: 15, severity: 'error' }]);
  });
});

describe('error positions', () => {
  it('run-time errors point at the innermost failing node', () => {
    let e = errorOf(() => ev('Locals.x + Foo(1)'));
    expect([e.start, e.end, e.message]).toEqual([11, 17, "Unknown function 'Foo'."]);
    e = errorOf(() => ev('1 + Locals.nope'));
    expect([e.start, e.end]).toEqual([4, 15]);
    e = errorOf(() => ev('Locals.x * (1 + "a")'));
    expect([e.start, e.end]).toEqual([11, 20]);
    e = errorOf(() => ev('Len(Locals.x)'));
    expect([e.start, e.end]).toEqual([0, 13]);
    expect(e.message).toMatch(/Len\(\) parameter 1: expected String, found Number/);
    e = errorOf(() => ev('Locals.arr[7]'));
    expect(e.message).toMatch(/out of bounds/);
  });

  it('syntax errors point at the offending token', () => {
    let e = errorOf(() => ev('(1 + 2'));
    expect([e.start, e.message]).toEqual([6, "Expected ')' but found the end of the expression."]);
    e = errorOf(() => ev('1 + / 2'));
    expect([e.start, e.message]).toEqual([4, "Expected an operand but found '/'."]);
    e = errorOf(() => ev('Locals.x $ 2'));
    expect([e.start, e.end]).toEqual([9, 10]);
  });

  it('check reports unknown functions, arity, outputs and roots with positions', () => {
    const c = ctx();
    expect(check('Locals.x + Lcals.y', c)).toEqual([
      { message: "Unknown variable or property name 'Lcals'.", start: 11, end: 16, severity: 'error' },
    ]);
    expect(check('Frob(1)')).toEqual([{ message: "Unknown function 'Frob'.", start: 0, end: 4, severity: 'error' }]);
    expect(check('Left("a")')[0]).toMatchObject({ message: 'Left() takes 2 arguments, found 1.', start: 0, end: 9 });
    expect(check('Val("1", True)')[0]).toMatchObject({ message: expect.stringMatching(/output/), start: 9, end: 13 });
    expect(check('Locals.x + Locals.nope', c)[0]).toMatchObject({ severity: 'warning', start: 18, end: 22 });
    expect(check('Locals.arr[0..1] + (1..2)')[0]).toMatchObject({ message: expect.stringMatching(/range/), start: 19, end: 25 });
    expect(check('Locals.x = Left("abc", 2)', c)).toEqual([]);
  });

  it('#NoValidation suppresses checking but not syntax errors', () => {
    const c = ctx();
    expect(check('#NoValidation(Lcals.y) + Locals.x', c)).toEqual([]);
    expect(check('Locals.x, #NoValidation Lcals.y = 1', c)).toEqual([]);
    expect(check('#NoValidation(Locals.x +)', c)[0].severity).toBe('error');
    expect(ev('#NoValidation(Locals.x + 1)')).toBe(3);
  });
});

describe('lookups, arrays and literals', () => {
  it('lookups are case-insensitive and follow references', () => {
    const c = buildCtx({ Locals: { Target: { V: 4 }, R: { $ref: 'Locals.Target' } } });
    expect(evaluate('locals.target.v', c)).toBe(4);
    expect(evaluate('Locals.R.V + Locals.R->V', c)).toBe(8);
    expect(evaluate('(*Locals.R).V', c)).toBe(4);
    expect(evaluate('Locals.R == Nothing', c)).toBe(false);
    evaluate('Locals.R = Nothing', c);
    expect(evaluate('Locals.R == Nothing', c)).toBe(true);
    evaluate('Locals.R = &Locals.Target', c);
    expect(evaluate('Locals.R.V', c)).toBe(4);
  });

  it('arrays index by number, name, tuple and range', () => {
    const c = buildCtx({ RunState: { Sequence: { Main: { $array: [{ X: 1 }, { X: 2 }], names: ['Init', 'MyGoto'] } } } });
    expect(evaluate('RunState.Sequence.Main["MyGoto"].X', c)).toBe(2);
    expect(evaluate('NameOf(RunState.Sequence.Main[0])', c)).toBe('Init');
    expect(ev('Locals.grid[1][2]')).toBe(6);
    expect(ev('Locals.grid[0..1][2]')).toEqual([3, 6]);
    expect(ev('Locals.grid[1][0..1]')).toEqual([4, 5]);
    expect(ev('{1, {2, 3}}[1][0]')).toBe(2);
    expect(ev('{"a", "b"}[0..1]')).toEqual(['a', 'b']);
  });

  it('constants are case-insensitive', () => {
    expect(ev('true')).toBe(true);
    expect(ev('FALSE')).toBe(false);
    expect(ev('pi')).toBeCloseTo(Math.PI);
    expect(ev('nothing')).toBe(null);
    expect(ev('tsRed')).toBe(0x0000ff);
    expect(ev('Inf')).toBe(Infinity);
  });

  it('enumerations', () => {
    const env = { enumValues: (t: string) => (t === 'Color' ? [{ name: 'Red', value: 1 }, { name: 'Green', value: 2 }, { name: 'Scarlet', value: 1 }] : undefined) };
    const c = buildCtx({ Locals: { c: { $enum: 'Color', value: 2 } } });
    expect(evaluate('Locals.c == Enums.Color.Green', c, env)).toBe(true);
    expect(evaluate('Enums.Color.Red == Enums.Color.Scarlet', c, env)).toBe(true);
    evaluate('Locals.c = Enum("Color", "Red")', c, env);
    expect(evaluate('Str(Locals.c)', c, env)).toBe('Red');
    expect(() => evaluate('Locals.c + 1', c, env)).toThrow(/same type/);
    expect(() => evaluate('Locals.c = 1', c, env)).toThrow(/enumeration/);
  });

  it('PropertyObject API methods', () => {
    const c = ctx();
    expect(evaluate('Locals.Exists("x", 0)', c)).toBe(true);
    expect(evaluate('Locals.Exists("zz", 0)', c)).toBe(false);
    expect(evaluate('Locals.GetValNumber("x", 0)', c)).toBe(2);
    evaluate('Locals.SetValString("s", 0, "set")', c);
    expect(get(c, 'Locals.s')).toBe('set');
    expect(() => evaluate('Locals.Frobnicate()', c)).toThrow(/not supported/);
    expect(evaluate('Locals.Frobnicate(1)', c, { callMethod: (_t, m, a) => `${m}:${a[0]}` })).toBe('Frobnicate:1');
  });

  it('evaluateBool: empty is True, numbers work, strings fail with a position', () => {
    expect(evaluateBool('', ctx())).toBe(true);
    expect(evaluateBool('  ', ctx())).toBe(true);
    expect(evaluateBool('Locals.x > 1', ctx())).toBe(true);
    expect(evaluateBool('Locals.y', ctx())).toBe(false);
    expect(() => evaluateBool('Locals.s', ctx())).toThrow(/Expected Boolean, found String/);
  });

  it('string plus number needs Str()', () => {
    expect(() => ev('"a" + 1')).toThrow(/Str\(\)/);
    expect(ev('"n=" + Str(Locals.x)')).toBe('n=2');
  });

  it('Evaluate re-enters the parser in the same context, with a depth limit', () => {
    const c = ctx();
    expect(evaluate('Evaluate("Locals.x * 10")', c)).toBe(20);
    evaluate('Evaluate("Locals.x = 7")', c);
    expect(get(c, 'Locals.x')).toBe(7);
    c.fields!.find((f) => f.name === 'Locals')!.fields!.push({ name: 'loop', kind: 'String', value: 'Evaluate(Locals.loop)', flags: 0 });
    expect(() => evaluate('Evaluate(Locals.loop)', c)).toThrow(/nested too deeply/);
  });

  it('functionNames lists all 84 functions in NI groups', () => {
    const names = functionNames();
    expect(Object.keys(names)).toEqual(['Array', 'Numeric', 'Other', 'Property', 'String', 'Switching', 'Time']);
    expect(Object.values(names).map((v) => v.length)).toEqual([13, 21, 13, 5, 24, 5, 3]);
    // NI's list lives next to the repo (clean-room docs); skip the cross-check where it is absent.
    const listPath = join(__dirname, '../../../../NI docs: expression_functions.txt');
    if (!existsSync(listPath)) return;
    const ni = readFileSync(listPath, 'utf8');
    const want = ni.trim().split('\n').flatMap((l) => l.split(':')[1].split(',').map((s) => s.trim()));
    expect(Object.values(names).flat().sort()).toEqual(want.sort());
  });
});
