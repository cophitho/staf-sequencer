// Interactive 2-way semantic diff merge helper (pure Node, zero Electron imports).
// Copies individual differences (steps, sequences, Locals, Parameters, FileGlobals, limits, properties)
// cleanly between two SequenceFileDoc ASTs by identity (#id for steps, @name for sequences/types/fields).
import type { SequenceFileDoc } from '../../shared/model/doc';
import { isObj, parsePathKey, type Seg } from './tree';

function findKeyedIndex(arr: unknown[], seg: string): number {
  if (seg.startsWith('#')) {
    const id = seg.slice(1);
    return arr.findIndex((x) => isObj(x) && x.id === id);
  }
  if (seg.startsWith('@')) {
    const name = seg.slice(1);
    return arr.findIndex((x) => isObj(x) && x.name === name);
  }
  if (/^\[\d+\]$/.test(seg)) {
    return Number(seg.slice(1, -1));
  }
  return -1;
}

function readAt(root: unknown, segs: Seg[]): unknown {
  let cur: unknown = root;
  for (const seg of segs) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = findKeyedIndex(cur, seg);
      cur = idx >= 0 ? cur[idx] : undefined;
    } else if (isObj(cur)) {
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function createSkeleton(sourceNode: unknown, segs: Seg[], depth: number): unknown {
  if (Array.isArray(sourceNode)) return [];
  if (isObj(sourceNode)) {
    // Preserve identity/kind metadata when materializing intermediate property containers.
    const next: Record<string, unknown> = {};
    for (const k of ['id', 'name', 'kind', 'flags', 'typeName', 'elementType', 'lowerBounds', 'upperBounds']) {
      if (k in sourceNode && sourceNode[k] !== undefined) next[k] = structuredClone(sourceNode[k]);
    }
    const childKey = segs[depth];
    if (childKey === 'fields') next.fields = [];
    if (childKey === 'elements') next.elements = [];
    return next;
  }
  return {};
}

function applyOne(target: SequenceFileDoc, source: SequenceFileDoc, entryPath: string): void {
  const segs = parsePathKey(entryPath);
  if (!segs.length) return;
  const sourceVal = readAt(source, segs);

  let tgtCur: unknown = target;
  let srcCur: unknown = source;

  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i];
    const nextSeg = segs[i + 1];

    if (Array.isArray(tgtCur) && Array.isArray(srcCur)) {
      const srcIdx = findKeyedIndex(srcCur, seg);
      let tgtIdx = findKeyedIndex(tgtCur, seg);
      if (tgtIdx < 0) {
        if (sourceVal === undefined) return; // Parent already absent in target.
        const srcChild = srcIdx >= 0 ? srcCur[srcIdx] : undefined;
        if (!srcChild) return;
        const skel = createSkeleton(srcChild, segs, i + 1);
        const at = srcIdx >= 0 ? Math.min(srcIdx, tgtCur.length) : tgtCur.length;
        tgtCur.splice(at, 0, skel);
        tgtIdx = at;
      }
      tgtCur = tgtCur[tgtIdx];
      srcCur = srcIdx >= 0 ? srcCur[srcIdx] : undefined;
      continue;
    }

    if (isObj(tgtCur)) {
      const srcNext = isObj(srcCur) ? srcCur[seg] : undefined;
      if (tgtCur[seg] === undefined) {
        if (sourceVal === undefined) return;
        if (srcNext === undefined) return;
        tgtCur[seg] = nextSeg?.startsWith('#') || nextSeg?.startsWith('@') || nextSeg?.startsWith('[')
          ? []
          : createSkeleton(srcNext, segs, i + 1);
      }
      tgtCur = tgtCur[seg];
      srcCur = srcNext;
      continue;
    }

    return;
  }

  const last = segs[segs.length - 1];

  if (Array.isArray(tgtCur)) {
    const tgtIdx = findKeyedIndex(tgtCur, last);
    if (sourceVal === undefined) {
      if (tgtIdx >= 0) tgtCur.splice(tgtIdx, 1);
    } else {
      const cloned = structuredClone(sourceVal);
      if (tgtIdx >= 0) {
        tgtCur[tgtIdx] = cloned;
      } else {
        const srcIdx = Array.isArray(srcCur) ? findKeyedIndex(srcCur, last) : -1;
        const at = srcIdx >= 0 ? Math.min(srcIdx, tgtCur.length) : tgtCur.length;
        tgtCur.splice(at, 0, cloned);
      }
    }
    return;
  }

  if (isObj(tgtCur)) {
    if (sourceVal === undefined) {
      delete tgtCur[last];
    } else {
      tgtCur[last] = structuredClone(sourceVal);
    }
  }
}

/** Copies a single DiffEntry path from `source` into a cloned `target`. */
export function applyDiffEntry(
  target: SequenceFileDoc,
  source: SequenceFileDoc,
  entryPath: string,
): SequenceFileDoc {
  const next = structuredClone(target);
  applyOne(next, source, entryPath);
  return next;
}

/** Copies multiple DiffEntry paths from `source` into a cloned `target` in order. */
export function applyAllDiffEntries(
  target: SequenceFileDoc,
  source: SequenceFileDoc,
  entryPaths: string[],
): SequenceFileDoc {
  const next = structuredClone(target);
  for (const p of entryPaths) applyOne(next, source, p);
  return next;
}
