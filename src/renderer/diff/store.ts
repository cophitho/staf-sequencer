// File Diff and Merge renderer state: what the Diff window shows, and commands including
// live interactive 2-way compare and copy-to-A / copy-to-B merge.
import { create } from 'zustand';
import type { Resolution } from '../../tools/diff/merge';
import type { DiffView, MergeView, ToolResult } from '../../shared/ipc/tools';
import { notify, openPanel } from '../shell';
import { useDocs } from '../store/docs';

interface DiffState {
  diff: DiffView | null;
  merge: MergeView | null;
  resolutions: Record<string, Resolution>;
  busy: boolean;
}

export const useDiff = create<DiffState>(() => ({ diff: null, merge: null, resolutions: {}, busy: false }));

async function show(p: Promise<ToolResult<DiffView>>): Promise<boolean> {
  useDiff.setState({ busy: true });
  const r = await p;
  useDiff.setState({ busy: false });
  if (!r.ok || !r.value) { if (r.error) notify(r.error); return false; }
  useDiff.setState({ diff: r.value, merge: null, resolutions: {} });
  void openPanel('tools.diff');
  return true;
}

const currentDoc = () => useDocs.getState().selection.docId;
const currentPath = () => { const s = useDocs.getState(); const id = s.selection.docId; return id ? s.infos[id]?.path ?? null : null; };

export function diffAgainstSaved(): Promise<boolean> { const id = currentDoc(); return id ? show(window.sq.tools.diff.againstSaved(id)) : Promise.resolve(false); }
export function diffAgainstFile(path?: string): Promise<boolean> { const id = currentDoc(); return id ? show(window.sq.tools.diff.againstFile(id, path)) : Promise.resolve(false); }
export function diffFiles(a: string, b: string): Promise<boolean> { return show(window.sq.tools.diff.files(a, b)); }
export function diffOpenDocs(docIdA: string, docIdB: string): Promise<boolean> {
  return show(window.sq.tools.diff.openDocs(docIdA, docIdB));
}

export async function applyDiffToSide(entryPaths: string[], direction: 'toA' | 'toB'): Promise<boolean> {
  const diff = useDiff.getState().diff;
  if (!diff || !entryPaths.length) return false;
  useDiff.setState({ busy: true });
  const r = await window.sq.tools.diff.applyChange({
    docIdA: diff.docIdA ?? null,
    docIdB: diff.docIdB ?? null,
    pathA: diff.pathA,
    pathB: diff.pathB,
    nameA: diff.nameA,
    nameB: diff.nameB,
    title: diff.title,
    entryPaths,
    direction,
  });
  useDiff.setState({ busy: false });
  if (!r.ok || !r.value) { if (r.error) notify(r.error); return false; }
  useDiff.setState({ diff: r.value });
  notify(
    entryPaths.length === 1
      ? `Copied difference to ${direction === 'toA' ? diff.nameA : diff.nameB}.`
      : `Copied ${entryPaths.length} differences to ${direction === 'toA' ? diff.nameA : diff.nameB}.`,
  );
  return true;
}

/** Source Control > Show Differences: the current file against its last commit. */
export async function diffAgainstHead(): Promise<boolean> {
  const p = currentPath();
  if (!p) { notify('Save the file first.'); return false; }
  const dir = p.replace(/[\\/][^\\/]*$/, '');
  const repo = await window.sq.tools.git.openRepo(dir);
  if (!repo.ok || !repo.value) { notify(repo.error ?? 'This file is not in a git repository.'); return false; }
  return show(window.sq.tools.diff.gitVersion(repo.value, p, 'HEAD'));
}

export async function startMerge(base: string, ours: string, theirs: string): Promise<boolean> {
  useDiff.setState({ busy: true });
  const r = await window.sq.tools.diff.merge(base, ours, theirs, {});
  useDiff.setState({ busy: false });
  if (!r.ok || !r.value) { if (r.error) notify(r.error); return false; }
  useDiff.setState({ merge: r.value, diff: null, resolutions: Object.fromEntries(r.value.conflicts.map((c) => [c.path, c.resolution])) });
  void openPanel('tools.diff');
  return true;
}

/** Picks one side for a conflict and recomputes the merged column. */
export async function resolve(path: string, res: Resolution): Promise<void> {
  const m = useDiff.getState().merge;
  if (!m) return;
  const resolutions = { ...useDiff.getState().resolutions, [path]: res };
  useDiff.setState({ resolutions });
  const r = await window.sq.tools.diff.merge(m.paths.base, m.paths.ours, m.paths.theirs, resolutions);
  if (r.ok && r.value) useDiff.setState({ merge: r.value });
}

export async function saveMerge(): Promise<void> {
  const { merge, resolutions } = useDiff.getState();
  if (!merge) return;
  const r = await window.sq.tools.diff.saveMerge(merge.paths.base, merge.paths.ours, merge.paths.theirs, resolutions);
  if (r.ok && r.value) notify(`Saved the merge to ${r.value}.`);
  else if (r.error) notify(r.error);
}
