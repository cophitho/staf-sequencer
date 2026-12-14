import { describe, expect, it } from 'vitest';
import {
  getElement, indexToOffset, insertElements, offsetToIndex, parseBoundsString, removeElements, setBounds,
  setNumElements,
} from './arrays';
import { LookupError, array, num, type PropertyObject } from './property';

const vals = (a: PropertyObject) => a.elements!.map((e) => e.value);
const names = (a: PropertyObject) => a.elements!.map((e) => e.name);
const oneD = (...v: number[]) => array('a', { kind: 'Number' }, v.map((x) => num('', x)));
function grid(): PropertyObject {
  // [0..1][0..2] = 0 1 2 / 10 11 12
  return { name: 'g', kind: 'Array', flags: 0, elementType: { kind: 'Number' }, lowerBounds: [0, 0], upperBounds: [1, 2],
    elements: [0, 1, 2, 10, 11, 12].map((v) => num('', v)) };
}

describe('array helpers', () => {
  it('getElement, indexToOffset and offsetToIndex agree', () => {
    const g = grid();
    expect(getElement(g, [1, 2]).value).toBe(12);
    expect(indexToOffset(g, [1, 0])).toBe(3);
    expect(offsetToIndex(g, 4)).toEqual([1, 1]);
    expect(() => getElement(g, [2, 0])).toThrow(LookupError);
    expect(() => indexToOffset(g, [1])).toThrow(LookupError);
    expect(() => offsetToIndex(g, 6)).toThrow(LookupError);
  });
  it('setBounds keeps elements whose index survives and defaults the rest', () => {
    const g = grid();
    setBounds(g, [0, 0], [2, 1]);
    expect(vals(g)).toEqual([0, 1, 10, 11, 0, 0]);
    expect(names(g)).toEqual(['[0][0]', '[0][1]', '[1][0]', '[1][1]', '[2][0]', '[2][1]']);
    expect(g.upperBounds).toEqual([2, 1]);
  });
  it('setBounds with non-zero lower bounds and to empty', () => {
    const a = oneD(1, 2, 3);
    setBounds(a, [1], [3]);
    expect(vals(a)).toEqual([2, 3, 0]);
    setBounds(a, [0], [-1]);
    expect(a.elements).toEqual([]);
    expect(() => setBounds(a, [0], [-2])).toThrow(LookupError);
    expect(() => setBounds(a, [0, 0], [1])).toThrow(LookupError);
  });
  it('setNumElements keeps typed defaults', () => {
    const a = array('i', { kind: 'Number', numRep: 'Int64' }, []);
    setNumElements(a, 2);
    expect(vals(a)).toEqual([0n, 0n]);
  });
  it('insertElements and removeElements on 1-D arrays', () => {
    const a = oneD(1, 2, 3);
    insertElements(a, [1], 2);
    expect(vals(a)).toEqual([1, 0, 0, 2, 3]);
    expect(names(a)).toEqual(['[0]', '[1]', '[2]', '[3]', '[4]']);
    insertElements(a, 5, 1); // append at upper + 1
    expect(a.upperBounds).toEqual([5]);
    removeElements(a, 1, 2);
    expect(vals(a)).toEqual([1, 2, 3, 0]);
    expect(() => removeElements(a, 3, 2)).toThrow(LookupError);
    expect(() => insertElements(a, 9, 1)).toThrow(LookupError);
  });
  it('insert and remove slices along the first dimension of a 2-D array', () => {
    const g = grid();
    insertElements(g, [1, 0], 1, (idx) => num('', 100 + idx[1]));
    expect(vals(g)).toEqual([0, 1, 2, 100, 101, 102, 10, 11, 12]);
    expect(g.upperBounds).toEqual([2, 2]);
    removeElements(g, [0, 0], 1);
    expect(vals(g)).toEqual([100, 101, 102, 10, 11, 12]);
    expect(g.upperBounds).toEqual([1, 2]);
  });
  it('parses bounds strings', () => {
    expect(parseBoundsString('[0][2]')).toEqual([0, 2]);
    expect(parseBoundsString('[1, -2]')).toEqual([1, -2]);
    expect(() => parseBoundsString('0,2')).toThrow(LookupError);
  });
});
