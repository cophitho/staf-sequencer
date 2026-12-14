// Array functions (NI "Array Expression Functions", NI docs: expr/<Name>.txt). Array shape changes go
// through the model lane's helpers (src/shared/model/arrays.ts) so array semantics live in one place.
import {
  bounds, indexName, indexToOffset, insertElements, offsetToIndex, parseBoundsString, removeElements, setBounds,
  setNumElements,
} from '../../model/arrays';
import { clone, numElements, type PropertyObject } from '../../model/property';
import type { ExprValue } from '../contracts';
import { assignInto } from '../evaluator';
import { compareValues, fail, isNumeric, isProp, numEqual, valuesEqual } from '../values';
import { arrayProp, arrayValues, bool, int, str, type Arg, type FnCtx, type FnDef } from './types';

/** Element match used by Contains, FindIndex and FindOffset; strings honour caseSensitive. */
function matches(el: ExprValue, want: ExprValue, caseSensitive: boolean): boolean {
  if (typeof el === 'string' && typeof want === 'string') return caseSensitive ? el === want : el.toLowerCase() === want.toLowerCase();
  if (isNumeric(el) && isNumeric(want)) return numEqual(el, want);
  if (typeof el === 'boolean' && typeof want === 'boolean') return el === want;
  if (isProp(el) || isProp(want) || el === null || want === null) {
    try { return valuesEqual(el, want); } catch { return false; }
  }
  return false;
}

function findOffset(fx: FnCtx, a: Arg[]): { offset: number; prop?: PropertyObject } {
  const { items, prop } = arrayValues(fx, a, 0);
  const want = a[1].value();
  const cs = bool(fx, a, 2, true);
  return { offset: items.findIndex((el) => matches(el, want, cs)), prop };
}

function indexString(prop: PropertyObject | undefined, offset: number): string {
  return prop ? indexName(offsetToIndex(prop, offset)) : `[${offset}]`;
}

/** "[0..2]" or "[0..1][3]" for SetElements: a list of index tuples. */
function rangeTuples(arr: PropertyObject, range: string): number[][] {
  const parts = [...range.matchAll(/\[\s*(-?\d+)\s*(?:\.\.\s*(-?\d+)\s*)?\]/g)];
  if (!parts.length || parts.map((m) => m[0]).join('').replace(/\s/g, '') !== range.replace(/\s/g, '')) {
    fail(`"${range}" is not a valid index range.`);
  }
  const dims = bounds(arr).lower.length;
  if (parts.length !== dims) fail(`The range "${range}" has ${parts.length} dimension(s); the array has ${dims}.`);
  let tuples: number[][] = [[]];
  for (const m of parts) {
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    const next: number[][] = [];
    for (const t of tuples) for (let k = lo; k <= hi; k++) next.push([...t, k]);
    tuples = next;
  }
  return tuples;
}

function sortItems(items: ExprValue[], caseSensitive: boolean): ExprValue[] {
  const kinds = new Set(items.map((v) => (typeof v === 'bigint' ? 'number' : typeof v)));
  if (kinds.size > 1 || [...kinds].some((k) => k !== 'number' && k !== 'string' && k !== 'boolean')) {
    fail(`Sort() supports arrays of numbers, strings or Booleans, found ${[...kinds].join(', ')}.`);
  }
  const cmp = (x: ExprValue, y: ExprValue): number => {
    if (typeof x === 'string' && typeof y === 'string') {
      // Case-sensitive: plain code order, so capitals sort before lowercase letters (NI Sort page).
      const p = caseSensitive ? x : x.toLowerCase();
      const q = caseSensitive ? y : y.toLowerCase();
      return p === q ? 0 : p < q ? -1 : 1;
    }
    if (typeof x === 'boolean' && typeof y === 'boolean') return Number(x) - Number(y);
    const c = compareValues(x, y);
    // NaN sorts last.
    return Number.isNaN(c) ? (Number.isNaN(Number(x)) ? (Number.isNaN(Number(y)) ? 0 : 1) : -1) : c;
  };
  // Array.prototype.sort is stable, which satisfies both stable=True and stable=False.
  return [...items].sort(cmp);
}

function writable(fx: FnCtx, p: PropertyObject): void {
  fx.ev.checkWritable(p, p.name);
}

export const ARRAY_FUNCTIONS: FnDef[] = [
  {
    name: 'Contains', group: 'Array', min: 2, max: 3,
    sig: 'Boolean Contains(Array array, PropertyObject object, Boolean caseSensitive = True)',
    notes: 'True when the value is an element of the array. Accepts array properties and array constants.',
    impl: (a, fx) => findOffset(fx, a).offset >= 0,
  },
  {
    name: 'FindIndex', group: 'Array', min: 2, max: 3,
    sig: 'String FindIndex(Array array, PropertyObject object, Boolean caseSensitive = True)',
    notes: 'Index string "[i][j]" of the first match (with the array\'s lower bounds), or "" when not found.',
    impl: (a, fx) => {
      const { offset, prop } = findOffset(fx, a);
      return offset < 0 ? '' : indexString(prop, offset);
    },
  },
  {
    name: 'FindOffset', group: 'Array', min: 2, max: 3,
    sig: 'Number FindOffset(Array array, PropertyObject object, Boolean caseSensitive = True)',
    notes: 'Row-major offset of the first match, or -1.',
    impl: (a, fx) => findOffset(fx, a).offset,
  },
  {
    name: 'GetArrayBounds', group: 'Array', min: 3, max: 3, out: [1, 2],
    sig: 'Number GetArrayBounds(Array array, [Out] String lowerBounds, [Out] String upperBounds)',
    notes: 'Writes "[i][j]" bound strings to the two output properties; returns 0. An empty 1-D array has upper "[-1]".',
    impl: (a, fx) => {
      const { lower, upper } = bounds(arrayProp(fx, a, 0));
      a[1].set(indexName(lower));
      a[2].set(indexName(upper));
      return 0;
    },
  },
  {
    name: 'GetNumElements', group: 'Array', min: 1, max: 1,
    sig: 'Number GetNumElements(Array array)',
    notes: 'Total number of elements across all dimensions.',
    impl: (a, fx) => {
      const { items, prop } = arrayValues(fx, a, 0);
      return prop ? numElements(prop) : items.length;
    },
  },
  {
    name: 'IndexToOffset', group: 'Array', min: 2, max: 2,
    sig: 'Number IndexToOffset(Array array, String index)',
    notes: 'Row-major offset of an index string such as "[1][2]".',
    impl: (a, fx) => indexToOffset(arrayProp(fx, a, 0), parseBoundsString(str(fx, a, 1))),
  },
  {
    name: 'InsertElements', group: 'Array', min: 3, max: 3, out: [0],
    sig: 'InsertElements(Array array, String index, Number numElements)',
    notes: 'Inserts default-valued elements (False, 0, "", Nothing, empty container) at "[x]"; returns 0.',
    impl: (a, fx) => {
      const arr = arrayProp(fx, a, 0);
      writable(fx, arr);
      insertElements(arr, parseBoundsString(str(fx, a, 1)), int(fx, a, 2));
      return 0;
    },
  },
  {
    name: 'OffsetToIndex', group: 'Array', min: 2, max: 2,
    sig: 'String OffsetToIndex(Array array, Number offset)',
    notes: 'Index string "[i][j]" of a row-major offset.',
    impl: (a, fx) => indexName(offsetToIndex(arrayProp(fx, a, 0), int(fx, a, 1))),
  },
  {
    name: 'RemoveElements', group: 'Array', min: 3, max: 3, out: [0],
    sig: 'RemoveElements(Array array, String index, Number numElements)',
    notes: 'Removes numElements elements starting at "[x]", including that element; returns 0.',
    impl: (a, fx) => {
      const arr = arrayProp(fx, a, 0);
      writable(fx, arr);
      removeElements(arr, parseBoundsString(str(fx, a, 1)), int(fx, a, 2));
      return 0;
    },
  },
  {
    name: 'SetArrayBounds', group: 'Array', min: 3, max: 3, out: [0],
    sig: 'Number SetArrayBounds(Array array, String lowerBounds, String upperBounds)',
    notes: 'Redimensions the array; may change the number of dimensions. New elements get default values. Returns 0.',
    impl: (a, fx) => {
      const arr = arrayProp(fx, a, 0);
      writable(fx, arr);
      setBounds(arr, parseBoundsString(str(fx, a, 1)), parseBoundsString(str(fx, a, 2)));
      return 0;
    },
  },
  {
    name: 'SetElements', group: 'Array', min: 2, max: 3, out: [0],
    sig: 'SetElements(Array array, PropertyObject value, [String range])',
    notes: 'Assigns the value to every element, or to the elements in a range such as "[0..2]". Returns 0.',
    impl: (a, fx) => {
      const arr = arrayProp(fx, a, 0);
      writable(fx, arr);
      const value = a[1].value();
      const targets = a[2]
        ? rangeTuples(arr, str(fx, a, 2)).map((t) => arr.elements![indexToOffset(arr, t)])
        : arr.elements ?? [];
      for (const el of targets) assignInto(el, value, `${arr.name}${el.name}`, fx.env);
      return 0;
    },
  },
  {
    name: 'SetNumElements', group: 'Array', min: 2, max: 2, out: [0],
    sig: 'Number SetNumElements(Array array, Number numElements)',
    notes: 'Resizes a one-dimensional array, keeping the lower bound and the elements that fit. Returns 0.',
    impl: (a, fx) => {
      const arr = arrayProp(fx, a, 0);
      writable(fx, arr);
      setNumElements(arr, int(fx, a, 1));
      return 0;
    },
  },
  {
    name: 'Sort', group: 'Array', min: 2, max: 4,
    sig: 'Array Sort(Array array, Boolean inPlace, Boolean stable = False, Boolean caseSensitive = True)',
    notes: 'Sorts numbers, strings or Booleans ascending. inPlace=True changes and returns the array; otherwise returns a sorted copy. The sort is always stable.',
    impl: (a, fx) => {
      const { items, prop } = arrayValues(fx, a, 0);
      const inPlace = bool(fx, a, 1);
      bool(fx, a, 2, false);
      const sorted = sortItems(items, bool(fx, a, 3, true));
      if (!prop) return sorted;
      if (inPlace) writable(fx, prop);
      const target = inPlace ? prop : clone(prop);
      (target.elements ?? []).forEach((el, k) => assignInto(el, sorted[k], el.name, fx.env));
      return target;
    },
  },
];

