// Thin wrapper over the system `git` (Task 59, adapted from LabFlow's src/main/git.ts). Every call goes through
// execFile with an argument list, never a shell. Nothing here pushes on its own: push() runs only when the Git
// pane's Push button (or Commit and Push) is clicked.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Badge, BranchInfo, CommitInfo, FileStatus, RepoState } from '../shared/ipc/tools';

const exec = promisify(execFile);

export class GitError extends Error {}

async function git(cwd: string, args: string[], input?: string): Promise<string> {
  try {
    const p = exec('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });
    if (input !== undefined) p.child.stdin?.end(input);
    return (await p).stdout;
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message: string; code?: string };
    if (err.code === 'ENOENT') throw new GitError('Git is not installed. Install git and try again.');
    throw new GitError((err.stderr || err.stdout || err.message).trim());
  }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, path);
}

export async function isGitRepo(dir: string): Promise<boolean> {
  try { return (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true'; } catch { return false; }
}

export async function repoRoot(dir: string): Promise<string> {
  return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
}

export async function init(dir: string): Promise<void> { await git(dir, ['init', '-q']); }

export async function clone(url: string, dir: string): Promise<void> {
  if (!/^https:\/\//i.test(url)) throw new GitError('Clone supports https URLs.');
  await git(resolve(dir, '..'), ['clone', '-q', '--', url, dir]);
}

/** Porcelain v1 status. `x` is the staged column, `y` the working tree column; '?' is untracked, 'U' unmerged. */
export async function status(dir: string): Promise<FileStatus[]> {
  const out = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const parts = out.split('\0').filter(Boolean);
  const rows: FileStatus[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    const x = entry[0];
    const y = entry[1];
    const row: FileStatus = { path: entry.slice(3), staged: x === '?' ? '?' : x, unstaged: y === '?' ? '?' : y };
    if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) row.conflict = true;
    if (x === 'R' || x === 'C') { row.from = parts[i + 1]; i++; }
    rows.push(row);
  }
  return rows;
}

export async function stage(dir: string, paths: string[]): Promise<void> { if (paths.length) await git(dir, ['add', '--', ...paths]); }

export async function unstage(dir: string, paths: string[]): Promise<void> {
  if (!paths.length) return;
  try { await git(dir, ['reset', '-q', 'HEAD', '--', ...paths]); } catch { await git(dir, ['rm', '--cached', '-q', '-r', '--', ...paths]); }
}

/** Discards working-tree changes (Undo Check Out). Untracked files are left alone. */
export async function discard(dir: string, paths: string[]): Promise<void> {
  if (paths.length) await git(dir, ['checkout', '--', ...paths]);
}

/** Remove from Source Code Control: stops tracking, keeps the local file. */
export async function untrack(dir: string, paths: string[]): Promise<void> {
  if (paths.length) await git(dir, ['rm', '--cached', '-q', '-r', '--', ...paths]);
}

export async function commit(dir: string, message: string, paths?: string[]): Promise<string> {
  if (!message.trim()) throw new GitError('Write a commit message first.');
  await git(dir, ['commit', '-q', '-F', '-', ...(paths?.length ? ['--', ...paths] : [])], message);
  return (await git(dir, ['rev-parse', 'HEAD'])).trim();
}

export async function log(dir: string, path?: string, limit = 50): Promise<CommitInfo[]> {
  let out: string;
  try {
    out = await git(dir, ['log', `-n${limit}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e', ...(path ? ['--follow', '--', path] : [])]);
  } catch {
    return [];
  }
  return out.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [hash, short, author, date, subject] = r.split('\x1f');
    return { hash, short, author, date, subject };
  });
}

/** A file's bytes at a revision ('HEAD', a commit, ':' for staged, ':1' base/':2' ours/':3' theirs in a merge). */
export async function showFile(dir: string, rev: string, path: string): Promise<string | null> {
  const spec = rev === ':' ? `:${path}` : `${rev}:${path}`;
  try { return await git(dir, ['show', spec]); } catch { return null; }
}

export async function branches(dir: string): Promise<BranchInfo[]> {
  let out = '';
  try { out = await git(dir, ['branch', '--all', '--format=%(HEAD)%1f%(refname)%1f%(refname:short)%1f%(upstream:short)%1f%(upstream:track)']); } catch { return []; }
  return out.split('\n').filter(Boolean).map((l) => {
    const [head, full, name, upstream, track] = l.split('\x1f');
    return { name, current: head === '*', remote: full.startsWith('refs/remotes/'), upstream: upstream || undefined, track: track || undefined, full };
  }).filter((b) => b.full.startsWith('refs/') && !b.full.endsWith('/HEAD')).map(({ full: _f, ...b }) => b);
}

export async function currentBranch(dir: string): Promise<string | null> {
  try { return (await git(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null; } catch { return null; }
}

export async function createBranch(dir: string, name: string, from?: string, checkout = true): Promise<void> {
  if (!/^[\w./-]+$/.test(name) || name.startsWith('-')) throw new GitError(`"${name}" is not a valid branch name.`);
  if (checkout) await git(dir, ['checkout', '-q', '-b', name, ...(from ? [from] : [])]);
  else await git(dir, ['branch', name, ...(from ? [from] : [])]);
}

export async function checkout(dir: string, branch: string): Promise<void> {
  if (branch.startsWith('-')) throw new GitError('Invalid branch.');
  await git(dir, ['checkout', '-q', branch]);
}

export async function fetch(dir: string): Promise<void> { await git(dir, ['fetch', '-q', '--all', '--prune']); }
export async function pull(dir: string): Promise<string> { return git(dir, ['pull', '--no-rebase', '--no-edit']); }

/** Push: only ever called from a user click. Sets upstream on the first push of a branch. */
export async function push(dir: string): Promise<string> {
  const b = await currentBranch(dir);
  if (!b) throw new GitError('Check out a branch before pushing.');
  const up = (await branches(dir)).find((x) => x.name === b)?.upstream;
  return git(dir, up ? ['push', '--porcelain'] : ['push', '--porcelain', '-u', 'origin', b]);
}

export async function merge(dir: string, branch: string): Promise<{ ok: boolean; output: string }> {
  try { return { ok: true, output: await git(dir, ['merge', '--no-edit', '--', branch]) }; } catch (e) { return { ok: false, output: (e as Error).message }; }
}

export async function abortMerge(dir: string): Promise<void> { await git(dir, ['merge', '--abort']); }

/** Resolves a conflicted file by taking one side whole, then stages it. */
export async function takeSide(dir: string, path: string, side: 'ours' | 'theirs'): Promise<void> {
  await git(dir, ['checkout', `--${side}`, '--', path]);
  await stage(dir, [path]);
}

/** Adds a path to .gitignore (Ignore in the Git pane). */
export async function ignore(dir: string, path: string): Promise<void> {
  const root = await repoRoot(dir);
  const p = join(root, '.gitignore');
  let text = '';
  try { text = await readFile(p, 'utf8'); } catch { /* new file */ }
  const line = `/${relOf(root, resolve(dir, path))}`;
  if (text.split(/\r?\n/).includes(line)) return;
  await writeAtomic(p, text + (text === '' || text.endsWith('\n') ? '' : '\n') + line + '\n');
}

export async function config(dir: string): Promise<{ name: string; email: string }> {
  const get = async (k: string) => { try { return (await git(dir, ['config', '--get', k])).trim(); } catch { return ''; } };
  return { name: await get('user.name'), email: await get('user.email') };
}

export async function setConfig(dir: string, name: string, email: string): Promise<void> {
  if (name) await git(dir, ['config', '--local', 'user.name', name]);
  if (email) await git(dir, ['config', '--local', 'user.email', email]);
}

export async function mergeInProgress(dir: string): Promise<boolean> {
  try { await git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']); return true; } catch { return false; }
}

export async function repoState(dir: string): Promise<RepoState> {
  if (!(await isGitRepo(dir))) return { isRepo: false, root: null, branch: null, files: [], branches: [], merging: false, ahead: 0, behind: 0 };
  const root = await repoRoot(dir);
  const [files, bs, branch, merging] = await Promise.all([status(root), branches(root), currentBranch(root), mergeInProgress(root)]);
  const track = bs.find((b) => b.name === branch)?.track ?? '';
  const ahead = Number(/ahead (\d+)/.exec(track)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(track)?.[1] ?? 0);
  return { isRepo: true, root, branch, files, branches: bs, merging, ahead, behind };
}

/** Repo-relative path; git reports the real path (macOS /var is /private/var), so compare real paths. */
export function relOf(root: string, p: string): string {
  // realpathSync.native on both sides: it resolves symlinks (/var -> /private/var on macOS) and Windows 8.3 short
  // names (RUNNER~1), which git's own top-level path never contains.
  let real = p;
  let top = root;
  try { real = join(realpathSync.native(dirname(p)), basename(p)); } catch { /* the folder is gone */ }
  try { top = realpathSync.native(root); } catch { /* keep git's path */ }
  return relative(top, real).split('\\').join('/');
}

/** Workspace badges: one state per path asked for (absolute paths in, same keys out). */
export async function badges(paths: string[]): Promise<Record<string, Badge>> {
  const out: Record<string, Badge> = {};
  const byRoot = new Map<string, string[]>();
  for (const p of paths) {
    const dir = resolve(p, '..');
    let root: string | null = null;
    try { root = await repoRoot(dir); } catch { out[p] = 'none'; continue; }
    byRoot.set(root, [...(byRoot.get(root) ?? []), p]);
  }
  for (const [root, list] of byRoot) {
    const st = await status(root);
    let ignored = new Set<string>();
    try {
      const rels = list.map((p) => relOf(root, p));
      const ig = await git(root, ['check-ignore', '--', ...rels]).catch(() => '');
      ignored = new Set(ig.split('\n').filter(Boolean));
    } catch { /* none ignored */ }
    for (const p of list) {
      const rel = relOf(root, p);
      const s = st.find((f) => f.path === rel);
      if (ignored.has(rel)) out[p] = 'ignored';
      else if (!s) out[p] = 'clean';
      else if (s.conflict) out[p] = 'conflict';
      else if (s.staged === '?') out[p] = 'untracked';
      else if (s.staged === 'A') out[p] = 'added';
      else if (s.unstaged !== ' ') out[p] = 'modified';
      else out[p] = 'staged';
    }
  }
  return out;
}

export const MERGE_ATTRIBUTE = '*.seq merge=testsequencer';

/**
 * Sets up sq-diff in a repository: difftool and mergetool entries plus the merge driver for .seq files, all in
 * the repo-local config. `command` is how to start sq-diff, e.g. `"/path/node" "/path/out/main/sq-diff.js"`.
 */
export async function setUpDiffTools(dir: string, command: string): Promise<void> {
  const root = await repoRoot(dir);
  const set = (k: string, v: string) => git(root, ['config', '--local', k, v]);
  await set('difftool.sqdiff.cmd', `${command} "$LOCAL" "$REMOTE"`);
  await set('mergetool.sqdiff.cmd', `${command} --merge "$BASE" "$LOCAL" "$REMOTE" -o "$MERGED"`);
  await set('mergetool.sqdiff.trustExitCode', 'true');
  await set('merge.testsequencer.name', 'Test Sequencer sequence file merge');
  await set('merge.testsequencer.driver', `${command} --merge %O %A %B -o %A`);
  const attrPath = join(root, '.gitattributes');
  let text = '';
  try { text = await readFile(attrPath, 'utf8'); } catch { /* no file yet */ }
  if (!text.split(/\r?\n/).some((l) => l.trim() === MERGE_ATTRIBUTE)) {
    await writeAtomic(attrPath, text + (text === '' || text.endsWith('\n') ? '' : '\n') + MERGE_ATTRIBUTE + '\n');
  }
}

/** Runs any git command the pane needs that has no wrapper (used by tests). */
export const raw = git;
