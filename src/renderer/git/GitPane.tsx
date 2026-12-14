// Git pane: repository, branch, changes (stage, unstage, discard), commit, history, and fetch, pull and push.
// Push runs only when the user clicks Push.
import { useEffect, useState } from 'react';
import type { FileStatus } from '../../shared/ipc/tools';
import { Dialog, openPanel, promptText, showContextMenu, showModal } from '../shell';
import { useDiff } from '../diff/store';
import { act, loadRepos, openRepo, refresh, selectRepo, useGit } from './store';
import './git.css';

const join = (root: string, rel: string) => `${root}/${rel}`;

function stateLetter(f: FileStatus, staged: boolean): string {
  if (f.conflict) return 'U';
  const c = staged ? f.staged : f.unstaged;
  return c === '?' ? 'q' : c;
}
const letterText: Record<string, string> = { M: 'M', A: 'A', D: 'D', R: 'R', U: '!', q: 'U', C: 'C' };

async function showFileDiff(repo: string, f: FileStatus): Promise<void> {
  const r = await window.sq.tools.diff.gitVersion(repo, join(repo, f.path), 'HEAD');
  if (r.ok && r.value) { useDiff.setState({ diff: r.value, merge: null, resolutions: {} }); void openPanel('tools.diff'); }
  else useGit.setState({ error: r.error ?? 'No differences to show.' });
}

async function askIdentity(repo: string): Promise<boolean> {
  const cur = await window.sq.tools.git.config(repo);
  if (cur.value?.name && cur.value.email) return true;
  const v = await showModal<{ name: string; email: string }>((close) => <IdentityForm close={close} />);
  if (!v) return false;
  return act('Save identity', () => window.sq.tools.git.setConfig(repo, v.name, v.email));
}

function IdentityForm({ close }: { close(v?: { name: string; email: string }): void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  return (
    <Dialog title="Who is committing?" onCancel={() => close()} buttons={<>
      <button type="button" className="sq-btn is-primary" disabled={!name.trim() || !email.trim()} onClick={() => close({ name: name.trim(), email: email.trim() })}>OK</button>
      <button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <p>Git records a name and email with each commit for this repository.</p>
      <label className="sq-form-row"><span>Name</span><input className="sq-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="sq-form-row"><span>Email</span><input className="sq-input" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    </Dialog>
  );
}

function FileRow({ repo, f, staged }: { repo: string; f: FileStatus; staged: boolean }) {
  const letter = stateLetter(f, staged);
  const g = window.sq.tools.git;
  const menu = (e: React.MouseEvent) => showContextMenu(e, [
    { label: 'Show Differences', onClick: () => void showFileDiff(repo, f), disabled: letter === 'q' ? 'The file is not in git yet.' : false },
    staged ? { label: 'Unstage', onClick: () => void act('Unstage', () => g.unstage(repo, [f.path])) } : { label: 'Stage', onClick: () => void act('Stage', () => g.stage(repo, [f.path])) },
    ...(f.conflict ? [
      { label: 'Use Yours', onClick: () => void act('Resolve', () => g.takeSide(repo, f.path, 'ours')) },
      { label: 'Use Theirs', onClick: () => void act('Resolve', () => g.takeSide(repo, f.path, 'theirs')) },
    ] : []),
    'separator',
    { label: 'Discard Changes', onClick: () => void act('Discard', () => g.discard(repo, [f.path])), disabled: staged || letter === 'q' ? 'Only unstaged changes to tracked files can be discarded.' : false },
    { label: 'Add to .gitignore', onClick: () => void act('Ignore', () => g.ignore(repo, f.path)) },
    { label: 'Stop Tracking', onClick: () => void act('Stop tracking', () => g.untrack(repo, [f.path])), disabled: letter === 'q' },
  ]);
  return (
    <div className="gp-file" onContextMenu={menu} onDoubleClick={() => void showFileDiff(repo, f)} data-testid="git-file">
      <span className="name" title={f.path}>{f.path}</span>
      <span className={`st gp-st-${letter}`} title={letter === 'q' ? 'Untracked' : letter}>{letterText[letter] ?? letter}</span>
      <button type="button" className="gp-iconbtn" title={staged ? 'Unstage' : 'Stage'} aria-label={staged ? `Unstage ${f.path}` : `Stage ${f.path}`}
        onClick={() => void act(staged ? 'Unstage' : 'Stage', () => (staged ? g.unstage(repo, [f.path]) : g.stage(repo, [f.path])))}>{staged ? '-' : '+'}</button>
    </div>
  );
}

export function GitPane() {
  const { repos, repo, state, log, busy, error } = useGit();
  const [msg, setMsg] = useState('');
  useEffect(() => { void loadRepos(); }, []);
  const g = window.sq?.tools?.git;
  const staged = state?.files.filter((f) => f.staged !== ' ' && f.staged !== '?' && !f.conflict) ?? [];
  const changes = state?.files.filter((f) => f.unstaged !== ' ' || f.staged === '?' || f.conflict) ?? [];

  const commit = async () => {
    if (!repo || !msg.trim() || !(await askIdentity(repo))) return;
    const paths = staged.length ? undefined : changes.filter((f) => !f.conflict).map((f) => f.path);
    if (!staged.length && paths?.length) await window.sq.tools.git.stage(repo, paths);
    if (await act('Commit', () => g.commit(repo, msg.trim()), (h) => `Committed ${String(h ?? '').slice(0, 7)}.`)) setMsg('');
  };
  const newBranch = async () => {
    if (!repo) return;
    const name = await promptText('New Branch', 'Branch name', '', (v) => (/^[\w./-]+$/.test(v) || !v ? undefined : 'Use letters, digits, dots, slashes and dashes.'));
    if (name) await act('Branch', () => g.branch(repo, name));
  };

  return (
    <div className="gp" data-testid="git-pane">
      <div className="gp-bar">
        <select className="sq-input" aria-label="Repository" value={repo ?? ''} onChange={(e) => void selectRepo(e.target.value)}>
          {!repos.length ? <option value="">No repository</option> : null}
          {repos.map((r) => <option key={r} value={r}>{r.split(/[\\/]/).pop()}</option>)}
        </select>
        <button type="button" className="sq-btn" onClick={() => void openRepo()}>Open...</button>
        <button type="button" className="sq-btn" title="Refresh" onClick={() => void refresh()}>Refresh</button>
      </div>
      {repo && state?.isRepo ? (
        <>
          <div className="gp-bar">
            <select className="sq-input" aria-label="Branch" value={state.branch ?? ''} onChange={(e) => void act('Switch branch', () => g.checkout(repo, e.target.value))}>
              {state.branches.filter((b) => !b.remote).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            </select>
            <button type="button" className="sq-btn" onClick={() => void newBranch()}>New Branch</button>
          </div>
          <div className="gp-bar">
            <button type="button" className="sq-btn" disabled={!!busy} onClick={() => void act('Fetch', () => g.fetch(repo))}>Fetch</button>
            <button type="button" className="sq-btn" disabled={!!busy} onClick={() => void act('Pull', () => g.pull(repo), () => 'Pulled.')}>Pull{state.behind ? ` (${state.behind})` : ''}</button>
            <button type="button" className="sq-btn" disabled={!!busy} data-testid="git-push" onClick={() => void act('Push', () => g.push(repo), () => 'Pushed.')}>Push{state.ahead ? ` (${state.ahead})` : ''}</button>
            {busy ? <span className="gp-note">{busy}...</span> : null}
          </div>
          {state.merging ? (
            <div className="gp-merge">A merge is in progress. Resolve each conflicted file, then commit.
              <button type="button" className="sq-btn" onClick={() => void act('Abort merge', () => g.abortMerge(repo))}>Abort Merge</button></div>
          ) : null}
          {error ? <div className="gp-error">{error}</div> : null}
          <div className="gp-commit">
            <textarea className="sq-input" placeholder="Commit message" value={msg} onChange={(e) => setMsg(e.target.value)} data-testid="git-message" />
            <button type="button" className="sq-btn is-primary" disabled={!msg.trim() || (!staged.length && !changes.length) || !!busy} onClick={() => void commit()}>
              {staged.length ? `Commit ${staged.length} staged` : 'Commit all changes'}
            </button>
          </div>
          <div className="gp-body">
            <h4>Staged ({staged.length})<span className="grow" />{staged.length ? <button type="button" className="gp-iconbtn" onClick={() => void act('Unstage', () => g.unstage(repo, staged.map((f) => f.path)))}>Unstage all</button> : null}</h4>
            {staged.map((f) => <FileRow key={`s:${f.path}`} repo={repo} f={f} staged />)}
            <h4>Changes ({changes.length})<span className="grow" />{changes.length ? <button type="button" className="gp-iconbtn" onClick={() => void act('Stage', () => g.stage(repo, changes.map((f) => f.path)))}>Stage all</button> : null}</h4>
            {changes.map((f) => <FileRow key={`c:${f.path}`} repo={repo} f={f} staged={false} />)}
            {!staged.length && !changes.length ? <div className="gp-note">No changes.</div> : null}
            <h4>History</h4>
            <div className="gp-log" data-testid="git-log">
              {log.map((c) => <div key={c.hash} title={`${c.author}, ${c.date}`}><span className="h">{c.short}</span><span className="s">{c.subject}</span></div>)}
            </div>
          </div>
        </>
      ) : (
        <div className="gp-note">
          {repo ? `${repo} is not a git repository.` : 'Open a folder that is in a git repository.'}
          {repo ? <p><button type="button" className="sq-btn" onClick={() => void act('Init', () => g.init(repo))}>Create Repository Here</button></p> : null}
          {error ? <div className="gp-error">{error}</div> : null}
        </div>
      )}
    </div>
  );
}

