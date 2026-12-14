// Git pane state: the open repository and its status. Every network operation (fetch, pull, push) runs only
// from a button the user clicks.
import { create } from 'zustand';
import type { CommitInfo, RepoState, ToolResult } from '../../shared/ipc/tools';
import { notify } from '../shell';
import { useDocs } from '../store/docs';

interface GitState {
  repos: string[];
  repo: string | null;
  state: RepoState | null;
  log: CommitInfo[];
  busy: string | null;
  error: string | null;
}

export const useGit = create<GitState>(() => ({ repos: [], repo: null, state: null, log: [], busy: null, error: null }));

export async function loadRepos(): Promise<void> {
  const repos = await window.sq.tools.git.repos();
  useGit.setState((s) => ({ repos, repo: s.repo ?? repos[0] ?? null }));
  await refresh();
}

export async function refresh(): Promise<void> {
  const repo = useGit.getState().repo;
  if (!repo) { useGit.setState({ state: null, log: [] }); return; }
  const [st, log] = await Promise.all([window.sq.tools.git.state(repo), window.sq.tools.git.log(repo)]);
  useGit.setState({ state: st.value ?? null, log: log.value ?? [], error: st.ok ? null : st.error ?? null });
}

export async function selectRepo(dir: string): Promise<void> {
  useGit.setState({ repo: dir });
  await refresh();
}

/** Runs one git action with a busy label, then refreshes. */
export async function act<T>(label: string, p: () => Promise<ToolResult<T>>, done?: (v: T | undefined) => string | undefined): Promise<boolean> {
  useGit.setState({ busy: label, error: null });
  try {
    const r = await p();
    if (!r.ok) { useGit.setState({ error: r.error ?? `${label} failed.` }); return false; }
    const msg = done?.(r.value);
    if (msg) notify(msg);
    return true;
  } finally {
    useGit.setState({ busy: null });
    await refresh();
  }
}

export async function openRepo(dir?: string): Promise<void> {
  const r = await window.sq.tools.git.openRepo(dir);
  if (r.ok && r.value) { await loadRepos(); await selectRepo(r.value); } else if (r.error) notify(r.error);
}

/** The repository holding the current document, opening it in the pane if needed. */
export async function repoOfCurrent(): Promise<{ repo: string; path: string } | null> {
  const s = useDocs.getState();
  const path = s.selection.docId ? s.infos[s.selection.docId]?.path : null;
  if (!path) { notify('Save the file first.'); return null; }
  const r = await window.sq.tools.git.openRepo(path.replace(/[\\/][^\\/]*$/, ''));
  if (!r.ok || !r.value) { notify(r.error ?? 'This file is not in a git repository.'); return null; }
  if (useGit.getState().repo !== r.value) { await loadRepos(); await selectRepo(r.value); }
  return { repo: r.value, path };
}
