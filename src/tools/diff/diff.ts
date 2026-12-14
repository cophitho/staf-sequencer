// Two-way semantic diff of sequence files and type palettes (Task 57). Items are matched by identity, not
// position: steps by id, sequences, types and properties by name. A renamed step is a change, a step that
// changed place is a move, and every differing property is its own row.
import type { SequenceFileDoc, TypeDef } from '../../shared/model/doc';
import { arrayKey, deepEqual, isObj, keyOf, labelFor, pathKey, sectionOf, show, type Section, type Seg } from './tree';

export type DiffKind = 'changed' | 'added' | 'removed' | 'moved';

export interface DiffEntry {
  kind: DiffKind;
  /** Machine path (pathKey of the segments). */
  path: string;
  label: string;
  section: Section;
  a?: unknown;
  b?: unknown;
  aText: string;
  bText: string;
}

export interface DiffResult {
  entries: DiffEntry[];
  counts: Record<DiffKind, number>;
  identical: boolean;
}

/** Keys that are bookkeeping, not content. */
const SKIP_ROOT = new Set(['path', 'format']);

function lcs(a: string[], b: string[]): Set<string> {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const keep = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { keep.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return keep;
}

export function diffValues(a: unknown, b: unknown, rootA: unknown, rootB: unknown, path: Seg[] = []): DiffEntry[] {
  const out: DiffEntry[] = [];
  const push = (kind: DiffKind, p: Seg[], av: unknown, bv: unknown) => out.push({
    kind, path: pathKey(p), label: labelFor(kind === 'added' ? rootB : rootA, p), section: sectionOf(p), a: av, b: bv, aText: show(av), bText: show(bv),
  });
  const walk = (x: unknown, y: unknown, p: Seg[]): void => {
    if (deepEqual(x, y)) return;
    if (x === undefined) { push('added', p, x, y); return; }
    if (y === undefined) { push('removed', p, x, y); return; }
    if (isObj(x) && isObj(y)) {
      const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])];
      for (const k of keys) {
        if (p.length === 0 && SKIP_ROOT.has(k)) continue;
        walk(x[k], y[k], [...p, k]);
      }
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      const k = arrayKey(x, y);
      if (k) {
        const xa = x.map((v, i) => [keyOf(v, k, i), v] as const);
        const ya = y.map((v, i) => [keyOf(v, k, i), v] as const);
        const xm = new Map(xa);
        const ym = new Map(ya);
        for (const [key, v] of xa) if (!ym.has(key)) push('removed', [...p, key], v, undefined);
        for (const [key, v] of ya) if (!xm.has(key)) push('added', [...p, key], undefined, v);
        if (k !== 'index') {
          const common = xa.map(([key]) => key).filter((key) => ym.has(key));
          const commonB = ya.map(([key]) => key).filter((key) => xm.has(key));
          const kept = lcs(common, commonB);
          for (const key of common) if (!kept.has(key)) push('moved', [...p, key], common.indexOf(key), commonB.indexOf(key));
        }
        for (const [key, v] of xa) if (ym.has(key)) walk(v, ym.get(key), [...p, key]);
        return;
      }
    }
    push('changed', p, x, y);
  };
  walk(a, b, path);
  return out;
}

function result(entries: DiffEntry[]): DiffResult {
  const counts: Record<DiffKind, number> = { changed: 0, added: 0, removed: 0, moved: 0 };
  for (const e of entries) counts[e.kind]++;
  return { entries, counts, identical: entries.length === 0 };
}

/** Diffs two sequence files. File 1 is `a`, File 2 is `b`. */
export function diffDocs(a: SequenceFileDoc, b: SequenceFileDoc): DiffResult {
  return result(diffValues(a, b, a, b));
}

/** Type diff: two type palettes, or the types of two sequence files. */
export function diffTypes(a: TypeDef[], b: TypeDef[]): DiffResult {
  const ra = { types: a };
  const rb = { types: b };
  return result(diffValues(ra, rb, ra, rb));
}

/** Entries grouped by section, in the order the Differences table shows them. */
export function bySection(entries: DiffEntry[]): { section: Section; entries: DiffEntry[] }[] {
  const order: Section[] = ['Sequences', 'File Globals', 'File Properties', 'Types', 'File'];
  return order.map((section) => ({ section, entries: entries.filter((e) => e.section === section) })).filter((g) => g.entries.length);
}
