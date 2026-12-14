// Tools lane registrations (Tasks 56-60): Analysis Results pane, Current Analyzer Project window, Diff window,
// Git pane, Deployment Utility window, and the Debug, Edit, Source Control, View and Tools commands.
import { createElement } from 'react';
import { AnalysisResults } from '../analyzer/AnalysisResults';
import { AnalyzerProjectWindow, useProjectTab, type ProjectTab } from '../analyzer/AnalyzerProjectWindow';
import { analyzeCurrent, refreshProject, startAnalyzerMirror, useAnalyzer } from '../analyzer/store';
import { DeployWindow } from '../deploy/DeployWindow';
import { sequenceFileDocumentation, workspaceDocumentation } from '../deploy/DocumentationDialogs';
import { DiffWindow } from '../diff/DiffWindow';
import { diffAgainstFile, diffAgainstHead, diffAgainstSaved } from '../diff/store';
import { GitPane } from '../git/GitPane';
import { act, refresh, repoOfCurrent } from '../git/store';
import { Dialog, notify, openPanel, showMessage, showModal } from '../shell';
import { useDocs } from '../store/docs';
import { registerCommand, registerPanel } from './registry';

registerPanel({ id: 'tools.analysisResults', title: 'Analysis Results', area: 'bottom', mode: 'edit', component: AnalysisResults, order: 60, icon: 'paneAnalysisResults', command: 'view.analysisResults' });
registerPanel({ id: 'tools.analyzerProject', title: 'Current Sequence Analyzer Project', area: 'window', mode: 'edit', component: AnalyzerProjectWindow, order: 80 });
registerPanel({ id: 'tools.diff', title: 'File Diff and Merge', area: 'window', mode: 'edit', component: DiffWindow, order: 81 });
registerPanel({ id: 'tools.git', title: 'Git', area: 'left', mode: 'edit', component: GitPane, order: 60, icon: 'paneGit', command: 'view.git' });
registerPanel({ id: 'tools.deploy', title: 'Test Sequencer Deployment Utility', area: 'window', mode: 'edit', component: DeployWindow, order: 82 });

startAnalyzerMirror();

const hasDoc = () => (useDocs.getState().selection.docId ? true : 'Open a sequence file first.');
const hasSavedDoc = () => {
  const s = useDocs.getState();
  const id = s.selection.docId;
  if (!id) return 'Open a sequence file first.';
  return s.infos[id]?.path ? true : 'Save the file first.';
};

// ---- Sequence Analyzer ----
const openProject = (tab?: ProjectTab) => { if (tab) { useProjectTab.current = tab; useProjectTab.set(tab); } void openPanel('tools.analyzerProject'); };
registerCommand('debug.analyze', async () => { void openPanel('tools.analysisResults'); await analyzeCurrent(); }, hasDoc);
registerCommand('debug.stopAllAnalysis', () => window.sq.tools.analyzer.stop(), () => (useAnalyzer.getState().running ? true : 'No analysis is running.'));
registerCommand('debug.toggleAnalyzeBeforeExecuting', async () => {
  if (!useAnalyzer.getState().info) await refreshProject();
  const info = useAnalyzer.getState().info!;
  const on = info.project.options.analyzeBeforeExecuting !== false;
  await window.sq.tools.analyzer.setProject({ ...info.project, options: { ...info.project.options, analyzeBeforeExecuting: !on } });
  await refreshProject();
}, undefined, () => useAnalyzer.getState().info?.project.options.analyzeBeforeExecuting !== false);
registerCommand('debug.currentAnalyzerProject', () => openProject());
registerCommand('debug.analyzerOptions', () => openProject('options'));
registerCommand('view.analyzerRules', () => openProject('rules'));
registerCommand('view.analyzerOptions', () => openProject('options'));
registerCommand('view.analyzerFiles', () => openProject('files'));
registerCommand('file.newAnalyzerProject', async () => { useAnalyzer.setState({ info: await window.sq.tools.analyzer.newProject() }); openProject('files'); });

// ---- File Diff and Merge ----
registerCommand('edit.diffAgainstSaved', () => { void diffAgainstSaved(); }, hasSavedDoc);
registerCommand('edit.diffAgainstSavedVersion', () => { void diffAgainstSaved(); }, hasSavedDoc);
registerCommand('edit.diffSequenceFileAgainst', () => { void diffAgainstFile(); }, hasDoc);

// ---- Source Control (git) ----
async function confirm(title: string, text: string, ok: string): Promise<boolean> {
  return !!(await showModal<boolean>((close) => createElement(Dialog, {
    title, onCancel: () => close(false),
    buttons: [createElement('button', { key: 'ok', type: 'button', className: 'sq-btn is-primary', onClick: () => close(true) }, ok),
      createElement('button', { key: 'c', type: 'button', className: 'sq-btn', onClick: () => close(false) }, 'Cancel')],
    children: createElement('p', null, text),
  })));
}
// git takes absolute pathspecs inside the work tree (it resolves symlinked folders itself), so commands pass
// the file's absolute path and show its name.
const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;
const withRepo = (fn: (repo: string, path: string, name: string) => Promise<void>) => async () => {
  const r = await repoOfCurrent();
  if (r) await fn(r.repo, r.path, nameOf(r.path));
};

registerCommand('sourceControl.getLatestVersion', withRepo(async (repo) => { await act('Pull', () => window.sq.tools.git.pull(repo), () => 'Pulled the latest version.'); }), hasSavedDoc);
registerCommand('sourceControl.checkOut', () => { void showMessage('Check Out', 'Git does not lock files. Edit the file, then use Check In to commit it.'); }, hasSavedDoc);
registerCommand('sourceControl.checkIn', withRepo(async () => { void openPanel('tools.git'); }), hasSavedDoc);
registerCommand('sourceControl.undoCheckOut', withRepo(async (repo, path, name) => {
  if (await confirm('Undo Check Out', `Throw away your changes to ${name}? This cannot be undone.`, 'Undo Changes')) await act('Undo', () => window.sq.tools.git.discard(repo, [path]));
}), hasSavedDoc);
registerCommand('sourceControl.addToSourceControl', withRepo(async (repo, path, name) => { await act('Add', () => window.sq.tools.git.stage(repo, [path]), () => `Added ${name}. Commit it from the Git pane.`); }), hasSavedDoc);
registerCommand('sourceControl.removeFromSourceControl', withRepo(async (repo, path, name) => {
  if (await confirm('Remove from Source Code Control', `Stop tracking ${name}? The file stays on disk.`, 'Stop Tracking')) await act('Remove', () => window.sq.tools.git.untrack(repo, [path]));
}), hasSavedDoc);
registerCommand('sourceControl.showHistory', withRepo(async (repo, path, name) => {
  const r = await window.sq.tools.git.log(repo, path);
  if (!r.ok) { notify(r.error ?? 'No history.'); return; }
  await showMessage(`History of ${name}`, r.value?.length
    ? createElement('div', { style: { maxHeight: 360, overflow: 'auto' } }, ...r.value.map((c) => createElement('div', { key: c.hash }, `${c.short}  ${c.date.slice(0, 10)}  ${c.author}  ${c.subject}`)))
    : 'This file has no commits yet.');
}), hasSavedDoc);
registerCommand('sourceControl.showDifferences', () => { void diffAgainstHead(); }, hasSavedDoc);
registerCommand('sourceControl.sccProperties', withRepo(async (repo, path, name) => {
  const [cfg, st] = await Promise.all([window.sq.tools.git.config(repo), window.sq.tools.git.state(repo)]);
  const f = st.value?.files.find((x) => path.split('\\').join('/').endsWith(`/${x.path}`));
  await showMessage('Source Control Properties', createElement('div', null,
    createElement('p', null, `Repository: ${repo}`), createElement('p', null, `Branch: ${st.value?.branch ?? 'none'}`),
    createElement('p', null, `File: ${name}, ${f ? (f.staged === '?' ? 'not in git' : 'changed') : 'unchanged'}`),
    createElement('p', null, `Commits as: ${cfg.value?.name || 'not set'} ${cfg.value?.email ? `<${cfg.value.email}>` : ''}`)));
}), hasSavedDoc);
registerCommand('sourceControl.refreshAllStatus', () => refresh());
registerCommand('sourceControl.sccProviderOptions', withRepo(async (repo) => {
  if (await confirm('Source Control Options', 'Use Test Sequencer to compare and merge .seq files in this repository (git difftool, mergetool and a merge driver)?', 'Set Up')) {
    await act('Set up', () => window.sq.tools.diff.setUpGit(repo), () => 'git now compares and merges .seq files with Test Sequencer.');
  }
}), hasSavedDoc);
registerCommand('sourceControl.runScc', () => { void openPanel('tools.git'); });

// ---- Tools ----
registerCommand('tools.deploy', () => { void openPanel('tools.deploy'); });
registerCommand('tools.sequenceFileDocumentation', () => sequenceFileDocumentation(), hasDoc);
registerCommand('tools.workspaceDocumentation', () => workspaceDocumentation());
