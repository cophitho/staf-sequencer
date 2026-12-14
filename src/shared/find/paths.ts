// Edit Paths in Files and Replace Text in All Paths (Task 46). Path sites are module paths and Path-typed
// properties. Replacing previews first (nothing changes) and then applies as ops per document.
import type { SeqEditOp } from '../ops/seq-edit-op';
import type { OpenFile } from './rename';
import { collectSites, editSites, type TextSite } from './sites';

export interface PathRef {
  docId: string;
  file: string;
  /** Display location of the property that holds the path. */
  location: string;
  sequence?: string;
  value: string;
  site: TextSite;
}

export interface PathChange { ref: PathRef; before: string; after: string }

export function collectPaths(files: OpenFile[]): PathRef[] {
  const out: PathRef[] = [];
  for (const f of files)
    for (const s of collectSites(f.doc))
      if (s.kind === 'path') out.push({ docId: f.docId, file: f.path ?? f.name, location: s.location, sequence: s.seq, value: s.text, site: s });
  return out;
}

/** Replaces `find` with `replace` in each path. Pure: returns only the paths that would change. */
export function previewReplaceInPaths(refs: PathRef[], find: string, replace: string, caseSensitive: boolean): PathChange[] {
  if (!find) return [];
  const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  const out: PathChange[] = [];
  for (const ref of refs) {
    const after = ref.value.replace(re, () => replace);
    if (after !== ref.value) out.push({ ref, before: ref.value, after });
  }
  return out;
}

/** Ops per document for a set of path changes (from a preview, or from Change in the Edit Paths dialog). */
export function applyPathChanges(files: OpenFile[], changes: PathChange[]): { docId: string; ops: SeqEditOp[] }[] {
  const byDoc = new Map<string, PathChange[]>();
  for (const c of changes) byDoc.set(c.ref.docId, [...(byDoc.get(c.ref.docId) ?? []), c]);
  const out: { docId: string; ops: SeqEditOp[] }[] = [];
  for (const [docId, list] of byDoc) {
    const f = files.find((x) => x.docId === docId);
    if (!f) continue;
    out.push({ docId, ops: editSites(f.doc, list.map((c) => ({ site: c.ref.site, text: c.after }))) });
  }
  return out;
}
