import { describe, expect, it } from 'vitest';
import {
  LookupError, array, assign, bool, clone, container, errorContainer, exists, num, numElements, parseLookup,
  resolve, setField, setValue, str, toPlain, type PropertyObject,
} from './property';
import { newId } from './factory';

function ctx(): PropertyObject {
  const rec = (i: number) => container(`[${i}]`, [str('name', `n${i}`), num('v', i)]);
  const grid: PropertyObject = {
    name: 'grid', kind: 'Array', flags: 0, elementType: { kind: 'Number' },
    lowerBounds: [0, 0], upperBounds: [1, 2],
    elements: [0, 1, 2, 10, 11, 12].map((v, k) => num(`e${k}`, v)),
  };
  return container('ctx', [
    container('Locals', [num('x', 3), str('s', 'hi'), container('a b', [num('q', 7)])]),
    container('Step', [container('Result', [num('Numeric', 4.5), errorContainer()])]),
    container('FileGlobals', [array('arr', { kind: 'Container' }, [rec(0), rec(1), rec(2)]), grid]),
  ]);
}

describe('lookup strings resolve', () => {
  it('Locals.x, Step.Result.Numeric, FileGlobals.arr[2].name', () => {
    const c = ctx();
    expect(resolve(c, 'Locals.x')?.value).toBe(3);
    expect(resolve(c, 'Step.Result.Numeric')?.value).toBe(4.5);
    expect(resolve(c, 'FileGlobals.arr[2].name')?.value).toBe('n2');
  });
  it('is case-insensitive and prefers an exact match', () => {
    const c = ctx();
    expect(resolve(c, 'locals.X')?.value).toBe(3);
    expect(resolve(c, 'STEP.result.numeric')?.value).toBe(4.5);
    const both = container('r', [num('a', 1), num('A', 2)]);
    expect(resolve(both, 'A')?.value).toBe(2);
    expect(resolve(both, 'a')?.value).toBe(1);
  });
  it('multi-dimensional index as [1][2] and [1,2]', () => {
    const c = ctx();
    expect(resolve(c, 'FileGlobals.grid[1][2]')?.value).toBe(12);
    expect(resolve(c, 'FileGlobals.grid[1,2]')?.value).toBe(12);
    expect(resolve(c, 'FileGlobals.grid[0, 1]')?.value).toBe(1);
    expect(parseLookup('a[1][2]')).toEqual([{ name: 'a' }, { index: [1] }, { index: [2] }]);
  });
  it('quoted names, including brackets and dots inside quotes', () => {
    const c = ctx();
    expect(resolve(c, 'Locals["a b"].q')?.value).toBe(7);
    expect(parseLookup('X["a]b.c"]')).toEqual([{ name: 'X' }, { name: 'a]b.c' }]);
  });
  it('missing names resolve undefined; bad syntax and out-of-bounds throw', () => {
    const c = ctx();
    expect(resolve(c, 'Locals.nope')).toBeUndefined();
    expect(exists(c, 'Locals.nope')).toBe(false);
    expect(exists(c, 'FileGlobals.arr[9]')).toBe(false);
    expect(() => resolve(c, 'FileGlobals.arr[9]')).toThrow(LookupError);
    expect(() => parseLookup('Locals.arr[1')).toThrow(LookupError);
    expect(() => parseLookup('Locals.arr[x]')).toThrow(LookupError);
    expect(() => resolve(c, 'FileGlobals.grid[1,2,3]')).toThrow(LookupError);
    expect(resolve(c, 'FileGlobals.grid[1][2][3]')).toBeUndefined(); // [3] indexes a Number
  });
  it('setValue and setField write through lookups', () => {
    const c = ctx();
    setValue(c, 'FileGlobals.arr[1].name', 'renamed');
    expect(resolve(c, 'FileGlobals.arr[1].name')?.value).toBe('renamed');
    setField(c, 'Locals.New.Deep', num('ignored', 9));
    expect(resolve(c, 'Locals.New.Deep')?.value).toBe(9);
    expect(() => setValue(c, 'Locals.missing', 1)).toThrow(LookupError);
  });
});

describe('int64 and uint64 keep full precision as bigint', () => {
  it('constructs and assigns without passing through a double', () => {
    const big = 9223372036854775807n;
    const p = num('i', big, 'Int64');
    expect(p.value).toBe(big);
    const u = num('u', 18446744073709551615n, 'UInt64');
    expect(u.value).toBe(18446744073709551615n);
    assign(p, '9007199254740993'); // 2^53 + 1: a double would round it
    expect(p.value).toBe(9007199254740993n);
    assign(u, 18446744073709551614n);
    expect(u.value).toBe(18446744073709551614n);
    assign(p, 3.9);
    expect(p.value).toBe(3n);
  });
  it('survives clone and prints exact in toPlain', () => {
    const c = container('c', [num('i', -9223372036854775808n, 'Int64')]);
    const k = clone(c);
    expect(k.fields![0].value).toBe(-9223372036854775808n);
    expect(toPlain(k)).toEqual({ i: '-9223372036854775808' });
  });
  it('refuses out-of-range values instead of wrapping', () => {
    expect(() => num('u', -1, 'UInt64')).toThrow(LookupError);
    const p = num('i', 0, 'Int64');
    expect(() => assign(p, 2n ** 63n)).toThrow(/out of range/);
    expect(() => assign(p, 'abc')).toThrow(LookupError);
    expect(p.value).toBe(0n);
  });
  it('doubles stay numbers even when given a bigint', () => {
    const d = num('d', 5n);
    expect(d.value).toBe(5);
    assign(d, 7n);
    expect(d.value).toBe(7);
  });
});

describe('multi-dimensional arrays keep bounds', () => {
  it('bounds, element count and clone', () => {
    const a: PropertyObject = {
      name: 'm', kind: 'Array', flags: 0, elementType: { kind: 'Number', numRep: 'Int64' },
      lowerBounds: [1, -1], upperBounds: [2, 1], elements: [1, 2, 3, 4, 5, 6].map((v) => num('', v, 'Int64')),
    };
    expect(numElements(a)).toBe(6);
    expect(resolve(container('r', [a]), 'm[2][-1]')?.value).toBe(4n);
    const k = clone(a);
    expect(k.lowerBounds).toEqual([1, -1]);
    expect(k.upperBounds).toEqual([2, 1]);
    expect(k.elementType).toEqual({ kind: 'Number', numRep: 'Int64' });
  });
  it('array() with explicit dims', () => {
    const a = array('g', { kind: 'Boolean' }, [bool('a'), bool('b'), bool('c'), bool('d')], [1, 1]);
    expect(a.lowerBounds).toEqual([0, 0]);
    expect(a.upperBounds).toEqual([1, 1]);
    expect(numElements(a)).toBe(4);
  });
});

describe('unknown children survive clone', () => {
  it('keeps unknown xml, attributes, comments and type names', () => {
    const p: PropertyObject = {
      ...container('X', [str('a', 'v')], 'MyType'),
      unknown: [{ xml: '<Mystery foo="1"><b/></Mystery>', after: 'a' }],
      attributes: container('Attributes', [str('Units', 'V')]),
      comment: 'kept',
    };
    p.fields![0].unknown = [{ xml: '<x/>' }];
    const k = clone(p);
    expect(k).toEqual(p);
    expect(k).not.toBe(p);
    expect(k.unknown![0]).not.toBe(p.unknown![0]);
    expect(k.fields![0].unknown).toEqual([{ xml: '<x/>' }]);
  });
});

describe('ids', () => {
  it('newId is ID#: plus 22 base64url chars and unique', () => {
    const ids = new Set(Array.from({ length: 200 }, newId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^ID#:[A-Za-z0-9_-]{22}$/);
  });
});
