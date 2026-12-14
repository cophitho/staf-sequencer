// Three-way merge of sequence files (Task 57). Items merge by identity (steps by id, sequences, types and
// properties by name) and every property merges on its own, so two people editing different properties of the
// same step never conflict. The same property changed two ways is one conflict, resolved per property.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { diffValues } from './diff';
import { arrayKey, deepEqual, isObj, keyOf, labelFor, pathKey, sectionOf, show, type Section, type Seg } from './tree';

export type Resolution = 'ours' | 'theirs' | 'base';
export type RowSource = 'ours' | 'theirs' | 'both' | 'conflict';

export interface MergeConflict {
  path: string;
  label: string;
  section: Section;
  base: unknown;
  ours: unknown;
  theirs: unknown;
  baseText: string;
  oursText: string;
  theirsText: string;
  resolution: Resolution;
}

/** One differing property in the merge view: which side the merged value came from. */
export interface MergeRow {
  path: string;
  label: string;
  section: Section;
  source: RowSource;
  baseText: string;
  oursText: string;
  theirsText: string;
  mergedText: string;
}

export interface MergeResult<T = SequenceFileDoc> { doc: T; conflicts: MergeConflict[]; rows: MergeRow[] }

class Ctx {
  conflicts: MergeConflict[] = [];
  rows: MergeRow[] = [];
  constructor(public roots: { b: unknown; o: unknown; t: unknown }, public resolutions: Record<string, Resolution>) {}

  label(p: Seg[]): string {
    for (const r of [this.roots.o, this.roots.t, this.roots.b]) {
      const l = labelFor(r, p);
      if (l) return l;
    }
    return pathKey(p);
  }

  /** Rows for a side's whole-subtree change, one per differing property. */
  sideRows(source: 'ours' | 'theirs' | 'both', p: Seg[], b: unknown, side: unknown): void {
    const root = source === 'theirs' ? this.roots.t : this.roots.o;
    for (const e of diffValues(b, side, this.roots.b, root, p)) {
      this.rows.push({
        path: e.path, label: e.label, section: e.section, source,
        baseText: e.aText, oursText: source === 'theirs' ? e.aText : e.bText, theirsText: source === 'ours' ? e.aText : e.bText, mergedText: e.bText,
      });
    }
  }

  conflict(p: Seg[], b: unknown, o: unknown, t: unknown): unknown {
    const key = pathKey(p);
    const resolution = this.resolutions[key] ?? 'ours';
    const merged = resolution === 'theirs' ? t : resolution === 'base' ? b : o;
    const label = this.label(p);
    this.conflicts.push({ path: key, label, section: sectionOf(p), base: b, ours: o, theirs: t, baseText: show(b), oursText: show(o), theirsText: show(t), resolution });
    this.rows.push({ path: key, label, section: sectionOf(p), source: 'conflict', baseText: show(b), oursText: show(o), theirsText: show(t), mergedText: show(merged) });
    return merged;
  }
}

function mergeNode(c: Ctx, p: Seg[], b: unknown, o: unknown, t: unknown): unknown {
  if (deepEqual(o, t)) {
    if (!deepEqual(b, o)) c.sideRows('both', p, b, o);
    return o;
  }
  if (deepEqual(b, o)) { c.sideRows('theirs', p, b, t); return t; }
  if (deepEqual(b, t)) { c.sideRows('ours', p, b, o); return o; }
  if (isObj(o) && isObj(t) && (b === undefined || isObj(b))) {
    const base = (b ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const keys = [...Object.keys(o), ...Object.keys(t).filter((k) => !(k in o)), ...Object.keys(base).filter((k) => !(k in o) && !(k in t))];
    for (const k of keys) {
      const v = mergeNode(c, [...p, k], base[k], o[k], t[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(o) && Array.isArray(t) && (b === undefined || Array.isArray(b))) {
    const base = (b ?? []) as unknown[];
    const k = arrayKey(base, o, t);
    if (k === 'index' && o.length === t.length && base.length === o.length) return o.map((x, i) => mergeNode(c, [...p, `[${i}]`], base[i], x, t[i]));
    if (k === 'id' || k === 'name') return mergeKeyed(c, p, k, base, o, t);
  }
  return c.conflict(p, b, o, t);
}

function mergeKeyed(c: Ctx, p: Seg[], k: 'id' | 'name', b: unknown[], o: unknown[], t: unknown[]): unknown[] {
  const kb = b.map((x) => keyOf(x, k));
  const ko = o.map((x) => keyOf(x, k));
  const kt = t.map((x) => keyOf(x, k));
  const bm = new Map(b.map((x, i) => [kb[i], x]));
  const om = new Map(o.map((x, i) => [ko[i], x]));
  const tm = new Map(t.map((x, i) => [kt[i], x]));
  // Order: if only theirs reordered the items they share with base, follow theirs; else follow ours.
  const sameOrder = (a: string[], z: string[]) => { const fa = a.filter((x) => z.includes(x)); const fz = z.filter((x) => a.includes(x)); return deepEqual(fa, fz); };
  const skeleton = sameOrder(kb, ko) && !sameOrder(kb, kt) ? kt : ko;
  const other = skeleton === kt ? ko : kt;
  const order = [...skeleton];
  // Insert the other side's additions after their nearest predecessor that is already placed.
  other.forEach((key, i) => {
    if (order.includes(key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const idx = order.indexOf(other[j]); if (idx >= 0) { at = idx + 1; break; } }
    order.splice(at, 0, key);
  });
  for (const key of kb) if (!order.includes(key)) order.push(key);
  const out: unknown[] = [];
  for (const key of order) {
    const here = [...p, key];
    const bi = bm.get(key);
    const oi = om.get(key);
    const ti = tm.get(key);
    let v: unknown;
    if (oi !== undefined && ti !== undefined) v = mergeNode(c, here, bi, oi, ti);
    else if (oi !== undefined) {
      if (bi === undefined) { c.sideRows('ours', here, undefined, oi); v = oi; }
      else if (deepEqual(bi, oi)) { c.sideRows('theirs', here, bi, undefined); v = undefined; }
      else v = c.conflict(here, bi, oi, undefined);
    } else if (ti !== undefined) {
      if (bi === undefined) { c.sideRows('theirs', here, undefined, ti); v = ti; }
      else if (deepEqual(bi, ti)) { c.sideRows('ours', here, bi, undefined); v = undefined; }
      else v = c.conflict(here, bi, undefined, ti);
    } else {
      c.sideRows('both', here, bi, undefined);
      v = undefined;
    }
    if (v !== undefined) out.push(v);
  }
  return out;
}

/** Merges any two edits of a common base value (documents, type lists, property trees). */
export function mergeValues<T>(base: T | undefined, ours: T, theirs: T, resolutions: Record<string, Resolution> = {}): MergeResult<T> {
  const c = new Ctx({ b: base, o: ours, t: theirs }, resolutions);
  const doc = mergeNode(c, [], base, ours, theirs) as T;
  return { doc, conflicts: c.conflicts, rows: c.rows };
}

/**
 * Three-way merge of sequence files. A conflict keeps `ours` unless `resolutions[conflict.path]` says otherwise;
 * call again with resolutions to apply the user's choices. The merged doc keeps ours' path.
 */
export function mergeDocs(base: SequenceFileDoc | undefined, ours: SequenceFileDoc, theirs: SequenceFileDoc, resolutions: Record<string, Resolution> = {}): MergeResult {
  const strip = (d: SequenceFileDoc | undefined) => (d ? { ...d, path: null } : undefined);
  const r = mergeValues(strip(base), strip(ours)!, strip(theirs)!, resolutions);
  return { ...r, doc: { ...r.doc, path: ours.path } };
}
