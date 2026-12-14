// Array helpers over PropertyObject arrays. The expression lane's array functions (SetArrayBounds,
// InsertElements, RemoveElements, GetNumElements, IndexToOffset, OffsetToIndex, ...) and the Variables pane
// call these, so array semantics live in one place.
//
// Layout: `elements` is row-major; `lowerBounds[d]..upperBounds[d]` per dimension (inclusive). An empty
// 1-D array has upper = lower - 1. Elements are named by their index, "[i]" or "[i][j]", as the
// Variables pane shows them.
import type { PropertyObject, TypeRef } from './property';
import { LookupError, numElements, offsetOf } from './property';

export type ElementMaker = (index: number[], elementType: TypeRef | undefined) => PropertyObject;

export function dimensions(arr: PropertyObject): number {
  return (arr.lowerBounds ?? [0]).length;
}

export function bounds(arr: PropertyObject): { lower: number[]; upper: number[] } {
  const lower = [...(arr.lowerBounds ?? [0])];
  const upper = [...(arr.upperBounds ?? [(arr.elements?.length ?? 0) - 1 + lower[0]])];
  return { lower, upper };
}

const sizes = (lower: number[], upper: number[]) => lower.map((l, d) => Math.max(0, upper[d] - l + 1));

/** "[1][2]" style name for an index tuple. */
export const indexName = (index: number[]) => index.map((i) => `[${i}]`).join('');

/** Parses a bounds string as SetArrayBounds takes it: "[0][2]" or "[0,2]". */
export function parseBoundsString(s: string): number[] {
  const t = s.replace(/\s+/g, '');
  if (!/^(\[[-+]?\d+(,[-+]?\d+)*\])+$/.test(t)) throw new LookupError(`"${s}" is not a valid array bounds string.`);
  return t.slice(1, -1).split(/\]\[|,/).map(Number);
}

/** Row-major flat offset of an index tuple (IndexToOffset). Throws when out of bounds. */
export function indexToOffset(arr: PropertyObject, index: number[]): number {
  if (index.length !== dimensions(arr))
    throw new LookupError(`Array ${arr.name} has ${dimensions(arr)} dimension(s), index has ${index.length}.`);
  return offsetOf(arr, index);
}

/** Index tuple of a flat offset (OffsetToIndex). */
export function offsetToIndex(arr: PropertyObject, offset: number): number[] {
  const { lower, upper } = bounds(arr);
  const sz = sizes(lower, upper);
  const total = sz.reduce((a, b) => a * b, 1);
  if (!Number.isInteger(offset) || offset < 0 || offset >= total)
    throw new LookupError(`Offset ${offset} is out of bounds for ${arr.name}.`);
  const idx = new Array<number>(sz.length);
  let rem = offset;
  for (let d = sz.length - 1; d >= 0; d--) {
    idx[d] = (rem % sz[d]) + lower[d];
    rem = Math.floor(rem / sz[d]);
  }
  return idx;
}

/** The element at an index tuple. Throws when out of bounds. */
export function getElement(arr: PropertyObject, index: number[]): PropertyObject {
  if (arr.kind !== 'Array') throw new LookupError(`"${arr.name}" is not an array.`);
  const el = arr.elements?.[indexToOffset(arr, index)];
  if (!el) throw new LookupError(`Array ${arr.name} has no element ${indexName(index)}.`);
  return el;
}

/** A default-valued element for a TypeRef. Named types come back as an empty container carrying typeName;
 *  pass a maker (types.ts `elementMaker(registry)`) to instantiate them fully. */
export function newElement(elementType: TypeRef | undefined, name: string): PropertyObject {
  const t = elementType ?? { kind: 'Number' as const };
  switch (t.kind) {
    case 'Number':
      return t.numRep && t.numRep !== 'Double'
        ? { name, kind: 'Number', numRep: t.numRep, value: 0n, flags: 0 }
        : { name, kind: 'Number', value: 0, flags: 0 };
    case 'String': case 'Path': case 'Expression':
      return { name, kind: t.kind, value: '', flags: 0, ...(t.typeName ? { typeName: t.typeName } : {}) };
    case 'Boolean': return { name, kind: 'Boolean', value: false, flags: 0 };
    case 'Reference': return { name, kind: 'Reference', value: null, flags: 0 };
    case 'Enum': return { name, kind: 'Enum', enumType: t.typeName, value: 0, flags: 0 };
    case 'Container':
      return { name, kind: 'Container', fields: [], flags: 0, ...(t.typeName ? { typeName: t.typeName } : {}) };
    case 'Array':
      return { name, kind: 'Array', flags: 0, elements: [], lowerBounds: [0], upperBounds: [-1] };
  }
}

const defaultMaker: ElementMaker = (index, t) => newElement(t, indexName(index));

function* tuples(lower: number[], upper: number[]): Generator<number[]> {
  const sz = sizes(lower, upper);
  if (sz.some((n) => n === 0)) return;
  const idx = [...lower];
  for (;;) {
    yield [...idx];
    let d = idx.length - 1;
    while (d >= 0) {
      if (idx[d] < upper[d]) { idx[d]++; break; }
      idx[d] = lower[d];
      d--;
    }
    if (d < 0) return;
  }
}

function renumber(arr: PropertyObject): void {
  const { lower, upper } = bounds(arr);
  let k = 0;
  for (const idx of tuples(lower, upper)) {
    const el = arr.elements![k++];
    if (el) el.name = indexName(idx);
  }
}

/**
 * Sets new bounds (SetArrayBounds). An element keeps its value when its index tuple is inside both the old
 * and new bounds; new positions get default elements. The number of dimensions may change, in which case
 * only tuples that exist in both shapes keep their element.
 */
export function setBounds(arr: PropertyObject, lower: number[], upper: number[], make: ElementMaker = defaultMaker): void {
  if (arr.kind !== 'Array') throw new LookupError(`"${arr.name}" is not an array.`);
  if (lower.length === 0 || lower.length !== upper.length)
    throw new LookupError('Lower and upper bounds must have the same number of dimensions.');
  lower.forEach((l, d) => {
    if (!Number.isInteger(l) || !Number.isInteger(upper[d]) || upper[d] < l - 1)
      throw new LookupError(`Invalid bounds [${l}..${upper[d]}] for dimension ${d}.`);
  });
  const old = bounds(arr);
  const oldEls = arr.elements ?? [];
  const sameDims = old.lower.length === lower.length;
  const next: PropertyObject[] = [];
  for (const idx of tuples(lower, upper)) {
    const inOld = sameDims && idx.every((i, d) => i >= old.lower[d] && i <= old.upper[d]);
    next.push(inOld ? oldEls[offsetOf(arr, idx)] : make(idx, arr.elementType));
  }
  arr.lowerBounds = [...lower];
  arr.upperBounds = [...upper];
  arr.elements = next;
  renumber(arr);
}

/** 1-D convenience (SetNumElements): keeps the lower bound. */
export function setNumElements(arr: PropertyObject, n: number, make: ElementMaker = defaultMaker): void {
  const { lower } = bounds(arr);
  if (lower.length !== 1) throw new LookupError(`SetNumElements needs a one-dimensional array; ${arr.name} has ${lower.length}.`);
  if (!Number.isInteger(n) || n < 0) throw new LookupError(`Invalid number of elements: ${n}.`);
  setBounds(arr, lower, [lower[0] + n - 1], make);
}

function sliceSize(arr: PropertyObject): number {
  const { lower, upper } = bounds(arr);
  return sizes(lower, upper).slice(1).reduce((a, b) => a * b, 1);
}

const firstIndex = (index: number[] | number) => (typeof index === 'number' ? index : index[0]);

/**
 * Inserts `count` elements at `index` (InsertElements). For a multi-dimensional array this inserts `count`
 * slices along the first dimension at index[0]; the remaining index components are ignored.
 */
export function insertElements(arr: PropertyObject, index: number[] | number, count: number, make: ElementMaker = defaultMaker): void {
  if (arr.kind !== 'Array') throw new LookupError(`"${arr.name}" is not an array.`);
  if (!Number.isInteger(count) || count < 0) throw new LookupError(`Invalid number of elements: ${count}.`);
  const { lower, upper } = bounds(arr);
  const at = firstIndex(index);
  if (!Number.isInteger(at) || at < lower[0] || at > upper[0] + 1)
    throw new LookupError(`Index ${at} is out of bounds for inserting into ${arr.name}.`);
  if (count === 0) return;
  const slice = sliceSize(arr);
  const restLower = lower.slice(1);
  const restUpper = upper.slice(1);
  const added: PropertyObject[] = [];
  for (let r = 0; r < count; r++) {
    if (lower.length === 1) added.push(make([at + r], arr.elementType));
    else for (const rest of tuples(restLower, restUpper)) added.push(make([at + r, ...rest], arr.elementType));
  }
  (arr.elements ??= []).splice((at - lower[0]) * slice, 0, ...added);
  arr.upperBounds = [upper[0] + count, ...restUpper];
  arr.lowerBounds = lower;
  renumber(arr);
}

/** Removes `count` elements (or first-dimension slices) starting at `index` (RemoveElements). */
export function removeElements(arr: PropertyObject, index: number[] | number, count: number): void {
  if (arr.kind !== 'Array') throw new LookupError(`"${arr.name}" is not an array.`);
  const { lower, upper } = bounds(arr);
  const at = firstIndex(index);
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(at) || at < lower[0] || at + count - 1 > upper[0])
    throw new LookupError(`Cannot remove ${count} element(s) at ${at} from ${arr.name} [${lower[0]}..${upper[0]}].`);
  if (count === 0) return;
  const slice = sliceSize(arr);
  arr.elements!.splice((at - lower[0]) * slice, count * slice);
  arr.upperBounds = [upper[0] - count, ...upper.slice(1)];
  arr.lowerBounds = lower;
  renumber(arr);
}

/** Total element count (GetNumElements). */
export { numElements };
