// Find Results state (Task 46): two result sets, as TestStand has Find Results 1 and 2. Searching open
// files runs in the renderer over the document mirror; closed files are searched by main (Find in Files).
import { create } from 'zustand';
import { buildRegex, findInDoc, replaceMatches, replaceValues, type FindMatch, type FindQuery } from '../../shared/find';
import { STEP_GROUPS } from '../../shared/model/doc';
import { applyOps, reportError } from '../settings/edit';
import { openFilesNow } from '../settings/scope';
import { useDocs } from '../store/docs';

export type Hit = Omit<FindMatch, 'site'> & { site?: FindMatch['site'] };
export type SearchScope = 'selectedSteps' | 'sequence' | 'file' | 'openFiles';

export interface ResultSet {
  query: FindQuery | null;
  label: string;
  hits: Hit[];
  cursor: number;
  searching: boolean;
  errors: { file: string; message: string }[];
}

const empty = (): ResultSet => ({ query: null, label: '', hits: [], cursor: -1, searching: false, errors: [] });
export const useFind = create<{ sets: [ResultSet, ResultSet]; active: 0 | 1 }>(() => ({ sets: [empty(), empty()], active: 0 }));

let stopRequested = false;
export function stopSearch(): void { stopRequested = true; }

function patch(i: 0 | 1, p: Partial<ResultSet>): void {
  useFind.setState((s) => {
    const sets = [...s.sets] as [ResultSet, ResultSet];
    sets[i] = { ...sets[i], ...p };
    return { sets, active: i };
  });
}

/** Restricts hits to the selected steps or the current sequence. */
function inScope(h: Hit, scope: SearchScope): boolean {
  const sel = useDocs.getState().selection;
  if (scope === 'selectedSteps') return !!h.site?.stepId && sel.stepIds.includes(h.site.stepId);
  if (scope === 'sequence') return h.site?.seq === sel.sequence;
  return true;
}

/** Find All over open documents. Validates the regex first so the user sees the error, not zero hits. */
export function findOpen(query: FindQuery, scope: SearchScope, set: 0 | 1 = 0): Hit[] {
  if (query.regex && !buildRegex(query)) { reportError('The regular expression is not valid.'); return []; }
  const s = useDocs.getState();
  const files = openFilesNow().filter((f) => scope === 'openFiles' || f.docId === s.selection.docId);
  const hits = files.flatMap((f) => findInDoc(f.doc, query, f.path ?? f.name, f.docId)).filter((h) => inScope(h, scope));
  const where = { selectedSteps: 'the selected steps', sequence: 'the current sequence', file: 'the current file', openFiles: 'all open files' }[scope];
  patch(set, { query, hits, cursor: hits.length ? 0 : -1, label: `"${query.text}" in ${where}: ${hits.length} found`, searching: false, errors: [] });
  return hits;
}

/** Find in Files: open files in the renderer, then the rest of the folder (or file list) in main. */
export async function findInFiles(query: FindQuery, opts: { dir?: string; recursive?: boolean; files?: string[] }, set: 0 | 1 = 0): Promise<void> {
  if (query.regex && !buildRegex(query)) { reportError('The regular expression is not valid.'); return; }
  stopRequested = false;
  const open = openFilesNow();
  const inDir = (p: string | null) => !opts.dir || (!!p && p.toLowerCase().startsWith(opts.dir.toLowerCase()));
  const openHits: Hit[] = open.filter((f) => (opts.files ? !!f.path && opts.files.includes(f.path) : inDir(f.path)))
    .flatMap((f) => findInDoc(f.doc, query, f.path ?? f.name, f.docId));
  patch(set, { query, hits: openHits, cursor: openHits.length ? 0 : -1, label: `"${query.text}": searching...`, searching: true, errors: [] });
  const api = window.sq?.editor;
  if (!api || (!opts.dir && !opts.files)) { patch(set, { searching: false, label: `"${query.text}" in open files: ${openHits.length} found` }); return; }
  const r = await api.findInFiles({ query, dir: opts.dir, recursive: opts.recursive, files: opts.files, skip: open.map((f) => f.path).filter((p): p is string => !!p) });
  if (stopRequested) { patch(set, { searching: false, label: `"${query.text}": stopped, ${openHits.length} found in open files` }); return; }
  const hits = [...openHits, ...r.matches];
  patch(set, { hits, cursor: hits.length ? 0 : -1, searching: false, errors: r.errors, label: `"${query.text}" in ${opts.dir ?? `${opts.files?.length ?? 0} files`}: ${hits.length} found in ${r.searched + open.length} files` });
}

/** Shows a hit: opens its file if needed, selects its sequence and step, and shows the right pane. */
export async function gotoHit(h: Hit): Promise<void> {
  let docId = h.docId;
  if (!docId) {
    const r = await window.sq?.doc.open(h.file);
    if (!r || 'error' in r) { reportError(r && 'error' in r ? r.error : 'The file could not be opened.'); return; }
    docId = r.docId;
  }
  const doc = useDocs.getState().docs[docId];
  const seq = h.site?.seq ?? doc?.sequences[0]?.name ?? null;
  let group = h.site?.group;
  if (!group && h.site?.stepId && doc)
    for (const s of doc.sequences) for (const g of STEP_GROUPS) if (s[g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup'].some((x) => x.id === h.site!.stepId)) group = g;
  useDocs.getState().select({ docId, sequence: seq, ...(group ? { group } : {}), stepIds: h.site?.stepId ? [h.site.stepId] : [] });
  try { (await import('../shell/dock')).dock.openPanel(h.site?.stepId ? 'editor.stepSettings' : 'editor.variables'); } catch { /* no shell */ }
}

export function step(set: 0 | 1, delta: 1 | -1): Hit | null {
  const s = useFind.getState().sets[set];
  if (!s.hits.length) return null;
  const cursor = (s.cursor + delta + s.hits.length) % s.hits.length;
  patch(set, { cursor });
  const h = s.hits[cursor];
  void gotoHit(h);
  return h;
}

/** The live match for a stored hit: documents may have changed since the search. */
function liveMatch(h: Hit, q: FindQuery): FindMatch | undefined {
  if (!h.docId) return undefined;
  const f = openFilesNow().find((x) => x.docId === h.docId);
  if (!f) return undefined;
  return findInDoc(f.doc, q, f.path ?? f.name, f.docId).find((m) => m.location === h.location && m.foundIn === h.foundIn && m.start === h.start);
}

/** Replace Found Text (current hit) or every hit in open files, then refresh the result set. */
export async function replaceHits(set: 0 | 1, replacement: string, which: 'current' | 'all', wholeValue = false): Promise<number> {
  const s = useFind.getState().sets[set];
  if (!s.query) return 0;
  const targets = which === 'current' ? (s.hits[s.cursor] ? [s.hits[s.cursor]] : []) : s.hits;
  const byDoc = new Map<string, FindMatch[]>();
  let skipped = 0;
  for (const h of targets) {
    const m = liveMatch(h, s.query);
    if (!m || m.site.readOnly) { skipped++; continue; }
    byDoc.set(m.docId!, [...(byDoc.get(m.docId!) ?? []), m]);
  }
  let n = 0;
  for (const [docId, ms] of byDoc) {
    const doc = useDocs.getState().docs[docId];
    if (!doc) continue;
    const ops = wholeValue ? replaceValues(doc, ms, replacement) : replaceMatches(doc, ms, replacement, s.query);
    if (ops.length && (await applyOps(docId, ops, wholeValue ? 'Replace value' : `Replace "${s.query.text}"`))) n += ms.length;
  }
  if (skipped) reportError(`${skipped} match(es) were skipped: they are in closed files, in type names, or changed since the search.`);
  const cursor = s.cursor;
  findOpen(s.query, 'openFiles', set);
  patch(set, { cursor: Math.min(cursor, useFind.getState().sets[set].hits.length - 1) });
  return n;
}
