// IPC for the tools lane (Tasks 56-60): Sequence Analyzer, File Diff and Merge, documentation, git and the
// Deployment Utility. Dialogs live here; the work lives in src/tools and src/main/{git,deploy}.ts.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { dialog, shell } from 'electron';
import {
  analyze, configApply, configForm, defaultProjectPath, newProject, readProject, stationRulesFile, syncRules, toJUnit, toJsonReport, toText,
  toXmlReport, writeProject, availableRules, type AnalysisResult, type AnalyzerProject,
} from '../../tools/analyzer/index';
import { defaultExpr } from '../../tools/common/expr';
import { defaultFiles } from '../../tools/common/files';
import { applyAllDiffEntries, diffDocs, mergeDocs, type Resolution } from '../../tools/diff/index';
import { sequenceFileDocumentation, workspaceDocumentation } from '../../tools/docs/index';
import { newSpec, readSpec, writeSpec, type DeploySpec, type LogEntry } from '../../tools/deploy/index';
import { getStepType } from '../../shared/steps/registry';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { TOOLS_IPC, type AnalyzerEvent, type AnalyzerProjectInfo, type DeployEvent, type DiffApplyRequest, type DiffView, type MergeView, type ToolResult } from '../../shared/ipc/tools';
import * as git from '../git';
import { DeployRunner } from '../deploy';
import type { MainServices } from '../services';

const fail = (e: unknown): ToolResult<never> => ({ ok: false, error: e instanceof Error ? e.message : String(e) });
const ok = <T>(value?: T): ToolResult<T> => ({ ok: true, value });

function cfgDir(s: MainServices): string { return join(s.dataDir, 'Cfg'); }

async function showSave(s: MainServices, opts: Electron.SaveDialogOptions): Promise<string | null> {
  const win = s.getWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return r.canceled || !r.filePath ? null : r.filePath;
}
async function showOpen(s: MainServices, opts: Electron.OpenDialogOptions): Promise<string[] | null> {
  const win = s.getWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled || !r.filePaths.length ? null : r.filePaths;
}

// ---- analyzer state ----------------------------------------------------------------------------------

interface AnalyzerState { project: AnalyzerProject; path: string; last: AnalysisResult | null; controller: AbortController | null }
const analyzerStates = new WeakMap<MainServices, AnalyzerState>();

async function analyzerState(s: MainServices): Promise<AnalyzerState> {
  let st = analyzerStates.get(s);
  if (st) return st;
  const path = defaultProjectPath(cfgDir(s));
  let project: AnalyzerProject;
  try { project = await readProject(path); } catch { project = { ...newProject(), options: { ...newProject().options, autoSave: true } }; }
  st = { project, path, last: null, controller: null };
  analyzerStates.set(s, st);
  return st;
}

async function projectInfo(s: MainServices, st: AnalyzerState): Promise<AnalyzerProjectInfo> {
  const { rules, errors } = await availableRules([stationRulesFile(cfgDir(s)), ...st.project.customRuleFiles.map((f) => resolve(dirname(st.path), f))]);
  st.project = syncRules(st.project, rules);
  return { project: st.project, path: st.path, rules, errors };
}

async function saveIfAuto(st: AnalyzerState): Promise<void> {
  if (st.project.options.autoSave) await writeProject(st.project, st.path);
}

function openDocsMap(s: MainServices): Map<string, SequenceFileDoc> {
  const m = new Map<string, SequenceFileDoc>();
  for (const id of s.store.ids()) { const p = s.store.pathOf(id); if (p) m.set(p, s.store.get(id)); }
  return m;
}

async function runAnalysis(s: MainServices, inputs: Parameters<typeof analyze>[0], scope: string, useProjectFiles: boolean): Promise<ToolResult<AnalysisResult>> {
  const st = await analyzerState(s);
  if (st.controller) return { ok: false, error: 'An analysis is already running.' };
  st.controller = new AbortController();
  const send = (e: AnalyzerEvent) => s.broadcast(TOOLS_IPC.anEvent, e);
  try {
    const project = useProjectFiles ? st.project : { ...st.project, files: [] };
    const result = await analyze(inputs, project, {
      station: s.station(), stepType: getStepType, expr: await defaultExpr(), openDocs: openDocsMap(s), configDir: cfgDir(s),
      signal: st.controller.signal, onProgress: (p) => send({ t: 'progress', ...p }),
    }, { projectPath: st.path });
    st.last = result;
    send({ t: 'done', result, scope });
    return ok(result);
  } catch (e) { return fail(e); } finally { st.controller = null; }
}

/** Analyze File Before Executing: run lanes call this before an execution. Returns the error count. */
export async function analyzeDocForRun(s: MainServices, docId: string): Promise<{ enabled: boolean; errors: number; result?: AnalysisResult }> {
  const st = await analyzerState(s);
  if (st.project.options.analyzeBeforeExecuting === false) return { enabled: false, errors: 0 };
  const doc = s.store.get(docId);
  const r = await runAnalysis(s, [{ path: s.store.pathOf(docId) ?? doc.path ?? `Unsaved ${docId}`, doc }], basename(s.store.pathOf(docId) ?? 'Unsaved file'), false);
  return { enabled: true, errors: r.value?.messages.filter((m) => m.severity === 'error').length ?? 0, result: r.value };
}

// ---- diff helpers ------------------------------------------------------------------------------------

async function loadDoc(p: string): Promise<SequenceFileDoc> { return defaultFiles().readSequenceFile(p); }

function docName(s: MainServices, docId: string): string {
  const p = s.store.pathOf(docId);
  return p ? basename(p) : 'Unsaved file';
}

function view(
  title: string,
  nameA: string,
  nameB: string,
  pathA: string | null,
  pathB: string | null,
  a: SequenceFileDoc,
  b: SequenceFileDoc,
  docIdA: string | null = null,
  docIdB: string | null = null,
): DiffView {
  return { title, nameA, nameB, pathA, pathB, docIdA, docIdB, result: diffDocs(a, b) };
}

async function mergeView(base: string, ours: string, theirs: string, resolutions: Record<string, Resolution> = {}): Promise<{ view: MergeView; doc: SequenceFileDoc }> {
  const [b, o, t] = await Promise.all([loadDoc(base).catch(() => undefined), loadDoc(ours), loadDoc(theirs)]);
  const r = mergeDocs(b, o, t, resolutions);
  return {
    doc: r.doc,
    view: {
      title: `Merge ${basename(ours)}`,
      paths: { base, ours, theirs },
      conflicts: r.conflicts.map(({ base: _b, ours: _o, theirs: _t, ...c }) => c),
      rows: r.rows,
    },
  };
}

// ---- git helpers -------------------------------------------------------------------------------------

async function reposFile(s: MainServices): Promise<string> { await mkdir(s.dataDir, { recursive: true }); return join(s.dataDir, 'git-repos.json'); }
async function readRepos(s: MainServices): Promise<string[]> {
  try { return JSON.parse(await readFile(await reposFile(s), 'utf8')) as string[]; } catch { return []; }
}
async function rememberRepo(s: MainServices, dir: string): Promise<void> {
  const list = [dir, ...(await readRepos(s)).filter((d) => d !== dir)].slice(0, 20);
  await writeFile(await reposFile(s), JSON.stringify(list, null, 2));
}

const wrap = <A extends unknown[], T>(fn: (...a: A) => Promise<T>) => async (_e: unknown, ...a: A): Promise<ToolResult<T>> => {
  try { return ok(await fn(...a)); } catch (e) { return fail(e); }
};

const deployRunners = new WeakMap<MainServices, DeployRunner>();
const runnerOf = (s: MainServices) => { let r = deployRunners.get(s); if (!r) { r = new DeployRunner(); deployRunners.set(s, r); } return r; };

export function registerToolsHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  // ---- Sequence Analyzer ----
  ipc.handle(TOOLS_IPC.anAnalyzeDoc, async (_e, docId: string) => {
    const doc = s.store.get(docId);
    return runAnalysis(s, [{ path: s.store.pathOf(docId) ?? `Unsaved file`, doc }], docName(s, docId), false);
  });
  ipc.handle(TOOLS_IPC.anAnalyzeProject, async () => {
    const st = await analyzerState(s);
    if (!st.project.files.length) return { ok: false, error: 'The analyzer project has no files. Add files on the Files tab.' };
    return runAnalysis(s, [], st.project.name, true);
  });
  ipc.handle(TOOLS_IPC.anAnalyzePaths, (_e, paths: string[]) => runAnalysis(s, paths, paths.map((p) => basename(p)).join(', '), false));
  ipc.handle(TOOLS_IPC.anStop, async () => { (await analyzerState(s)).controller?.abort(); });
  ipc.handle(TOOLS_IPC.anLast, async () => (await analyzerState(s)).last);
  ipc.handle(TOOLS_IPC.anProject, async () => projectInfo(s, await analyzerState(s)));
  ipc.handle(TOOLS_IPC.anSetProject, async (_e, project: AnalyzerProject) => {
    try {
      const st = await analyzerState(s);
      st.project = project;
      await saveIfAuto(st);
      s.broadcast(TOOLS_IPC.anEvent, { t: 'project', project, path: st.path } satisfies AnalyzerEvent);
      return ok();
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anNewProject, async () => {
    const st = await analyzerState(s);
    st.project = newProject('New Analyzer Project');
    st.path = join(cfgDir(s), `AnalyzerProject-${Date.now()}.tsqa`);
    return projectInfo(s, st);
  });
  ipc.handle(TOOLS_IPC.anOpenProject, async (_e, path?: string) => {
    try {
      const p = path ?? (await showOpen(s, { properties: ['openFile'], filters: [{ name: 'Analyzer Projects', extensions: ['tsqa'] }] }))?.[0];
      if (!p) return { ok: false };
      const st = await analyzerState(s);
      st.project = await readProject(p);
      st.path = p;
      return ok(await projectInfo(s, st));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anSaveProject, async (_e, saveAs?: boolean) => {
    try {
      const st = await analyzerState(s);
      if (saveAs) {
        const p = await showSave(s, { defaultPath: st.path, filters: [{ name: 'Analyzer Projects', extensions: ['tsqa'] }] });
        if (!p) return { ok: false };
        st.path = p;
      }
      await writeProject(st.project, st.path);
      return ok(st.path);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anAddFiles, async (_e, folders?: boolean) => {
    try {
      const picked = await showOpen(s, folders ? { properties: ['openDirectory', 'multiSelections'] } : { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Sequence and Workspace Files', extensions: ['seq', 'tsw'] }] });
      const st = await analyzerState(s);
      if (picked) {
        const base = dirname(st.path);
        const files = [...st.project.files];
        for (const p of picked) { const rel = relative(base, p) || p; if (!files.some((f) => resolve(base, f.path) === p)) files.push({ path: rel, recurse: folders ? true : undefined }); }
        st.project = { ...st.project, files };
        await saveIfAuto(st);
      }
      return ok(await projectInfo(s, st));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anConfigForm, async (_e, ruleId: string) => {
    try {
      const info = await projectInfo(s, await analyzerState(s));
      const rule = info.rules.find((r) => r.id === ruleId);
      if (!rule) throw new Error(`Rule ${ruleId} is not available.`);
      return ok(await configForm(rule, info.project.rules[ruleId] ?? { enabled: true }));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anConfigApply, async (_e, ruleId: string, values: Record<string, unknown>) => {
    try {
      const st = await analyzerState(s);
      const info = await projectInfo(s, st);
      const rule = info.rules.find((r) => r.id === ruleId);
      if (!rule) throw new Error(`Rule ${ruleId} is not available.`);
      const cur = st.project.rules[ruleId] ?? { enabled: true };
      const data = await configApply(rule, cur, values);
      st.project = { ...st.project, rules: { ...st.project.rules, [ruleId]: { ...cur, data } } };
      await saveIfAuto(st);
      return ok();
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.anReport, async (_e, format: 'xml' | 'json' | 'junit' | 'text') => {
    try {
      const st = await analyzerState(s);
      if (!st.last) throw new Error('Run an analysis first.');
      const ext = format === 'text' ? 'txt' : format === 'junit' ? 'xml' : format;
      const p = await showSave(s, { defaultPath: `AnalysisReport.${ext}`, filters: [{ name: 'Report', extensions: [ext] }] });
      if (!p) return { ok: false };
      const text = format === 'xml' ? toXmlReport(st.last, st.project.name) : format === 'json' ? toJsonReport(st.last) : format === 'junit' ? toJUnit(st.last) : toText(st.last);
      await writeFile(p, text, 'utf8');
      return ok(p);
    } catch (e) { return fail(e); }
  });

  // ---- File Diff and Merge ----
  ipc.handle(TOOLS_IPC.dfAgainstSaved, async (_e, docId: string) => {
    try {
      const p = s.store.pathOf(docId);
      if (!p) throw new Error('This file has never been saved.');
      const saved = await loadDoc(p);
      return ok(view(`${basename(p)}: saved version against the editor`, `${basename(p)} (saved)`, `${basename(p)} (editor)`, p, null, saved, s.store.get(docId), null, docId));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfAgainstFile, async (_e, docId: string, path?: string) => {
    try {
      const p = path ?? (await showOpen(s, { title: 'Diff Sequence File Against', properties: ['openFile'], filters: [{ name: 'Sequence Files', extensions: ['seq'] }] }))?.[0];
      if (!p) return { ok: false };
      const openB = s.store.ids().find((id) => s.store.pathOf(id) === p) ?? null;
      const other = openB ? s.store.get(openB) : await loadDoc(p);
      return ok(view(`${docName(s, docId)} against ${basename(p)}`, docName(s, docId), basename(p), s.store.pathOf(docId), p, s.store.get(docId), other, docId, openB));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfFiles, async (_e, a: string, b: string) => {
    try {
      const openA = s.store.ids().find((id) => s.store.pathOf(id) === a) ?? null;
      const openB = s.store.ids().find((id) => s.store.pathOf(id) === b) ?? null;
      const docA = openA ? s.store.get(openA) : await loadDoc(a);
      const docB = openB ? s.store.get(openB) : await loadDoc(b);
      return ok(view(`${basename(a)} against ${basename(b)}`, basename(a), basename(b), a, b, docA, docB, openA, openB));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfOpenDocs, async (_e, docIdA: string, docIdB: string) => {
    try {
      const docA = s.store.get(docIdA);
      const docB = s.store.get(docIdB);
      const nameA = docName(s, docIdA);
      const nameB = docName(s, docIdB);
      return ok(view(`${nameA} against ${nameB}`, nameA, nameB, s.store.pathOf(docIdA), s.store.pathOf(docIdB), docA, docB, docIdA, docIdB));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfApplyChange, async (_e, req: DiffApplyRequest) => {
    try {
      if (!req.entryPaths.length) throw new Error('No differences selected.');
      const hasOpenA = Boolean(req.docIdA && s.store.ids().includes(req.docIdA));
      const hasOpenB = Boolean(req.docIdB && s.store.ids().includes(req.docIdB));
      let docA = hasOpenA ? s.store.get(req.docIdA!) : (req.pathA ? await loadDoc(req.pathA) : null);
      let docB = hasOpenB ? s.store.get(req.docIdB!) : (req.pathB ? await loadDoc(req.pathB) : null);
      if (!docA || !docB) throw new Error('Both sides of the comparison must be available.');

      const label = req.entryPaths.length === 1 ? 'Merge diff entry' : `Merge ${req.entryPaths.length} diff entries`;
      if (req.direction === 'toA') {
        const nextA = applyAllDiffEntries(docA, docB, req.entryPaths);
        if (hasOpenA) {
          s.store.replaceDocument(req.docIdA!, nextA, label);
        } else if (req.pathA) {
          await defaultFiles().writeSequenceFile({ ...nextA, path: req.pathA }, req.pathA);
        } else {
          throw new Error('Side A is read-only.');
        }
        docA = nextA;
      } else {
        const nextB = applyAllDiffEntries(docB, docA, req.entryPaths);
        if (hasOpenB) {
          s.store.replaceDocument(req.docIdB!, nextB, label);
        } else if (req.pathB) {
          await defaultFiles().writeSequenceFile({ ...nextB, path: req.pathB }, req.pathB);
        } else {
          throw new Error('Side B is read-only.');
        }
        docB = nextB;
      }

      const nameA = req.nameA || (hasOpenA ? docName(s, req.docIdA!) : (req.pathA ? basename(req.pathA) : 'File A'));
      const nameB = req.nameB || (hasOpenB ? docName(s, req.docIdB!) : (req.pathB ? basename(req.pathB) : 'File B'));
      const title = req.title || `${nameA} against ${nameB}`;
      return ok(view(title, nameA, nameB, req.pathA ?? null, req.pathB ?? null, docA, docB, hasOpenA ? req.docIdA! : null, hasOpenB ? req.docIdB! : null));
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfMerge, async (_e, base: string, ours: string, theirs: string, resolutions?: Record<string, Resolution>) => {
    try { return ok((await mergeView(base, ours, theirs, resolutions)).view); } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfSaveMerge, async (_e, base: string, ours: string, theirs: string, resolutions: Record<string, Resolution>, out?: string) => {
    try {
      const target = out ?? (await showSave(s, { defaultPath: ours, filters: [{ name: 'Sequence Files', extensions: ['seq'] }] }));
      if (!target) return { ok: false };
      const { doc } = await mergeView(base, ours, theirs, resolutions);
      await defaultFiles().writeSequenceFile({ ...doc, path: target }, target);
      return ok(target);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.dfGitVersion, async (_e, repo: string, path: string, rev: string) => {
    let tmp: string | null = null;
    try {
      const root = await git.repoRoot(repo);
      const abs = resolve(root, path);
      const text = await git.showFile(root, rev, git.relOf(root, abs));
      if (text === null) throw new Error(`${path} does not exist at ${rev}.`);
      tmp = await mkdtemp(join(tmpdir(), 'sq-diff-'));
      const old = join(tmp, basename(path));
      await writeFile(old, text, 'utf8');
      const before = await loadDoc(old);
      const openId = s.store.ids().find((id) => s.store.pathOf(id) === abs);
      const after = openId ? s.store.get(openId) : await loadDoc(abs);
      return ok(view(`${basename(path)}: ${rev} against working copy`, `${basename(path)} (${rev})`, `${basename(path)} (working copy)`, null, abs, before, after));
    } catch (e) { return fail(e); } finally { if (tmp) await rm(tmp, { recursive: true, force: true }); }
  });
  ipc.handle(TOOLS_IPC.dfSetUpGit, wrap(async (repo: string) => {
    const cli = join(__dirname, 'sq-diff.js');
    const env = process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
    await git.setUpDiffTools(repo, `${env}"${process.execPath}" "${cli}"`);
  }));
  ipc.handle(TOOLS_IPC.dfPickFile, async (_e, title: string) => (await showOpen(s, { title, properties: ['openFile'], filters: [{ name: 'Sequence Files', extensions: ['seq'] }, { name: 'All Files', extensions: ['*'] }] }))?.[0] ?? null);

  // ---- Documentation ----
  ipc.handle(TOOLS_IPC.docSequence, async (_e, docId: string, options, dest?: string, launch?: boolean) => {
    try {
      const doc = s.store.get(docId);
      const fmt = options?.format === 'markdown' ? 'markdown' : 'html';
      const ext = fmt === 'markdown' ? 'md' : 'html';
      const p = s.store.pathOf(docId);
      const target = dest ?? (await showSave(s, { defaultPath: p ? join(dirname(p), `${basename(p, extname(p))}.${ext}`) : `SequenceFile.${ext}`, filters: [{ name: fmt === 'markdown' ? 'Markdown' : 'HTML', extensions: [ext] }] }));
      if (!target) return { ok: false };
      await writeFile(target, sequenceFileDocumentation({ ...doc, path: p ?? doc.path }, { ...options, format: fmt }, s.station()), 'utf8');
      if (launch) void shell.openPath(target);
      return ok(target);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.docWorkspace, async (_e, wsPath: string | null, options, dest?: string, launch?: boolean) => {
    try {
      const ws = wsPath ?? (await showOpen(s, { properties: ['openFile'], filters: [{ name: 'Workspace Files', extensions: ['tsw'] }] }))?.[0];
      if (!ws) return { ok: false };
      const fmt = options?.format ?? 'html';
      const ext = fmt === 'markdown' ? 'md' : fmt === 'csv' ? 'csv' : 'html';
      const target = dest ?? (await showSave(s, { defaultPath: join(dirname(ws), `${basename(ws, extname(ws))}.${ext}`), filters: [{ name: 'Documentation', extensions: [ext] }] }));
      if (!target) return { ok: false };
      const files = defaultFiles();
      const doc = await files.readWorkspace!(ws);
      await writeFile(target, await workspaceDocumentation(doc, ws, options, files), 'utf8');
      if (launch) void shell.openPath(target);
      return ok(target);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.docPreview, async (_e, docId: string, options) => {
    try { return ok(sequenceFileDocumentation({ ...s.store.get(docId), path: s.store.pathOf(docId) }, options, s.station())); } catch (e) { return fail(e); }
  });

  // ---- Git ----
  ipc.handle(TOOLS_IPC.gitRepos, () => readRepos(s));
  ipc.handle(TOOLS_IPC.gitOpenRepo, async (_e, dir?: string) => {
    try {
      const d = dir ?? (await showOpen(s, { title: 'Open Git Repository', properties: ['openDirectory'] }))?.[0];
      if (!d) return { ok: false };
      if (!(await git.isGitRepo(d))) throw new Error(`${d} is not inside a git repository.`);
      const root = await git.repoRoot(d);
      await rememberRepo(s, root);
      return ok(root);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.gitInit, wrap(async (dir: string) => { await git.init(dir); await rememberRepo(s, dir); }));
  ipc.handle(TOOLS_IPC.gitClone, async (_e, url: string, dir?: string) => {
    try {
      const parent = dir ?? (await showOpen(s, { title: 'Clone into folder', properties: ['openDirectory', 'createDirectory'] }))?.[0];
      if (!parent) return { ok: false };
      const name = basename(url.replace(/\.git$/, ''));
      const target = join(parent, name);
      await git.clone(url, target);
      await rememberRepo(s, target);
      return ok(target);
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.gitState, wrap((repo: string) => git.repoState(repo)));
  ipc.handle(TOOLS_IPC.gitStage, wrap((repo: string, paths: string[]) => git.stage(repo, paths)));
  ipc.handle(TOOLS_IPC.gitUnstage, wrap((repo: string, paths: string[]) => git.unstage(repo, paths)));
  ipc.handle(TOOLS_IPC.gitDiscard, wrap((repo: string, paths: string[]) => git.discard(repo, paths)));
  ipc.handle(TOOLS_IPC.gitUntrack, wrap((repo: string, paths: string[]) => git.untrack(repo, paths)));
  ipc.handle(TOOLS_IPC.gitCommit, wrap((repo: string, message: string, paths?: string[]) => git.commit(repo, message, paths)));
  ipc.handle(TOOLS_IPC.gitLog, wrap((repo: string, path?: string) => git.log(repo, path)));
  ipc.handle(TOOLS_IPC.gitBranch, wrap((repo: string, name: string, from?: string) => git.createBranch(repo, name, from)));
  ipc.handle(TOOLS_IPC.gitCheckout, wrap((repo: string, branch: string) => git.checkout(repo, branch)));
  ipc.handle(TOOLS_IPC.gitFetch, wrap((repo: string) => git.fetch(repo)));
  ipc.handle(TOOLS_IPC.gitPull, wrap((repo: string) => git.pull(repo)));
  ipc.handle(TOOLS_IPC.gitPush, wrap((repo: string) => git.push(repo)));
  ipc.handle(TOOLS_IPC.gitMerge, async (_e, repo: string, branch: string) => {
    try { const r = await git.merge(repo, branch); return { ok: r.ok, value: r.output, error: r.ok ? undefined : r.output }; } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.gitAbortMerge, wrap((repo: string) => git.abortMerge(repo)));
  ipc.handle(TOOLS_IPC.gitTakeSide, wrap((repo: string, path: string, side: 'ours' | 'theirs') => git.takeSide(repo, path, side)));
  ipc.handle(TOOLS_IPC.gitIgnore, wrap((repo: string, path: string) => git.ignore(repo, path)));
  ipc.handle(TOOLS_IPC.gitConfig, wrap((repo: string) => git.config(repo)));
  ipc.handle(TOOLS_IPC.gitSetConfig, wrap((repo: string, name: string, email: string) => git.setConfig(repo, name, email)));
  ipc.handle(TOOLS_IPC.gitBadges, async (_e, paths: string[]) => { try { return await git.badges(paths); } catch { return {}; } });

  // ---- Deployment Utility ----
  const depSend = (e: DeployEvent) => s.broadcast(TOOLS_IPC.depEvent, e);
  ipc.handle(TOOLS_IPC.depNew, () => ({ spec: newSpec(), path: null }));
  ipc.handle(TOOLS_IPC.depOpen, async (_e, path?: string) => {
    try {
      const p = path ?? (await showOpen(s, { properties: ['openFile'], filters: [{ name: 'Deployment Specifications', extensions: ['tsqd'] }] }))?.[0];
      if (!p) return { ok: false };
      return ok({ spec: await readSpec(p), path: p });
    } catch (e) { return fail(e); }
  });
  ipc.handle(TOOLS_IPC.depSave, async (_e, spec: DeploySpec, path: string | null, saveAs?: boolean) => {
    try {
      const p = !path || saveAs ? await showSave(s, { defaultPath: path ?? `${spec.name}.tsqd`, filters: [{ name: 'Deployment Specifications', extensions: ['tsqd'] }] }) : path;
      if (!p) return { ok: false };
      await writeSpec(spec, p);
      return ok(p);
    } catch (e) { return fail(e); }
  });
  const runDeploy = async (spec: DeploySpec, path: string | null, analyzeOnly: boolean) => {
    try {
      const result = await runnerOf(s).run(spec, path, {
        onLog: (entry) => depSend({ t: 'log', entry }),
        onProgress: (value, text) => depSend({ t: 'progress', value, text }),
      }, { analyzeOnly, searchDirs: s.station().searchDirectories });
      depSend({ t: 'done', result });
      return ok(result);
    } catch (e) { return fail(e); }
  };
  ipc.handle(TOOLS_IPC.depAnalyze, (_e, spec: DeploySpec, path: string | null) => runDeploy(spec, path, true));
  ipc.handle(TOOLS_IPC.depBuild, (_e, spec: DeploySpec, path: string | null) => runDeploy(spec, path, false));
  ipc.handle(TOOLS_IPC.depAbort, () => runnerOf(s).abort());
  ipc.handle(TOOLS_IPC.depPick, async (_e, kind: 'folder' | 'workspace' | 'file' | 'manifest', title: string) => {
    const opts: Electron.OpenDialogOptions = kind === 'folder' ? { title, properties: ['openDirectory', 'createDirectory'] }
      : kind === 'workspace' ? { title, properties: ['openFile'], filters: [{ name: 'Workspace Files', extensions: ['tsw'] }] }
        : kind === 'manifest' ? { title, properties: ['openFile'], filters: [{ name: 'Deployment Manifest', extensions: ['json'] }] }
          : { title, properties: ['openFile'] };
    return (await showOpen(s, opts))?.[0] ?? null;
  });
  ipc.handle(TOOLS_IPC.depSaveLog, async (_e, entries: LogEntry[]) => {
    try {
      const p = await showSave(s, { defaultPath: 'DeploymentLog.txt', filters: [{ name: 'Text', extensions: ['txt'] }] });
      if (!p) return { ok: false };
      await writeFile(p, entries.map((x) => `${x.n}\t${x.severity}\t${x.code}\t${x.message}${x.details ? `\n\t\t${x.details.join('\n\t\t')}` : ''}`).join('\n') + '\n', 'utf8');
      return ok(p);
    } catch (e) { return fail(e); }
  });
}
