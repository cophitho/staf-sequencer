// window.sq.tools: the Sequence Analyzer, File Diff and Merge, documentation, source control (git) and the
// Deployment Utility (Tasks 56-60). Main implements it in src/main/handlers/tools.ts.
import type { AnalysisResult, AnalyzerProject, FormField, RuleDef } from '../../tools/analyzer/types';
import type { DiffResult } from '../../tools/diff/diff';
import type { MergeConflict, MergeRow, Resolution } from '../../tools/diff/merge';
import type { SequenceDocOptions } from '../../tools/docs/sequence-doc';
import type { WorkspaceDocOptions } from '../../tools/docs/workspace-doc';
import type { DeploySpec } from '../../tools/deploy/spec';
import type { BuildResult } from '../../tools/deploy/build';
import type { LogEntry } from '../../tools/deploy/log';

export const TOOLS_IPC = {
  // analyzer
  anAnalyzeDoc: 'tools:an:analyzeDoc', anAnalyzeProject: 'tools:an:analyzeProject', anAnalyzePaths: 'tools:an:analyzePaths',
  anStop: 'tools:an:stop', anLast: 'tools:an:last', anProject: 'tools:an:project', anSetProject: 'tools:an:setProject',
  anNewProject: 'tools:an:newProject', anOpenProject: 'tools:an:openProject', anSaveProject: 'tools:an:saveProject',
  anConfigForm: 'tools:an:configForm', anConfigApply: 'tools:an:configApply', anReport: 'tools:an:report',
  anAddFiles: 'tools:an:addFiles', anEvent: 'tools:an:event',
  // diff and merge
  dfAgainstSaved: 'tools:df:againstSaved', dfAgainstFile: 'tools:df:againstFile', dfFiles: 'tools:df:files',
  dfOpenDocs: 'tools:df:openDocs', dfApplyChange: 'tools:df:applyChange',
  dfMerge: 'tools:df:merge', dfSaveMerge: 'tools:df:saveMerge', dfGitVersion: 'tools:df:gitVersion', dfSetUpGit: 'tools:df:setUpGit',
  dfPickFile: 'tools:df:pickFile',
  // documentation
  docSequence: 'tools:doc:sequence', docWorkspace: 'tools:doc:workspace', docPreview: 'tools:doc:preview',
  // git
  gitState: 'tools:git:state', gitOpenRepo: 'tools:git:openRepo', gitInit: 'tools:git:init', gitClone: 'tools:git:clone',
  gitStage: 'tools:git:stage', gitUnstage: 'tools:git:unstage', gitDiscard: 'tools:git:discard', gitUntrack: 'tools:git:untrack',
  gitCommit: 'tools:git:commit', gitLog: 'tools:git:log', gitBranch: 'tools:git:branch', gitCheckout: 'tools:git:checkout',
  gitFetch: 'tools:git:fetch', gitPull: 'tools:git:pull', gitPush: 'tools:git:push', gitMerge: 'tools:git:merge',
  gitAbortMerge: 'tools:git:abortMerge', gitTakeSide: 'tools:git:takeSide', gitIgnore: 'tools:git:ignore',
  gitConfig: 'tools:git:config', gitSetConfig: 'tools:git:setConfig', gitBadges: 'tools:git:badges', gitRepos: 'tools:git:repos',
  // deployment
  depNew: 'tools:dep:new', depOpen: 'tools:dep:open', depSave: 'tools:dep:save', depAnalyze: 'tools:dep:analyze',
  depBuild: 'tools:dep:build', depAbort: 'tools:dep:abort', depPick: 'tools:dep:pick', depEvent: 'tools:dep:event', depSaveLog: 'tools:dep:saveLog',
} as const;

export interface ToolResult<T = undefined> { ok: boolean; error?: string; value?: T }

// ---- analyzer ----
export type AnalyzerEvent =
  | { t: 'progress'; file: string; done: number; total: number }
  | { t: 'done'; result: AnalysisResult; scope: string }
  | { t: 'project'; project: AnalyzerProject; path: string };

export interface AnalyzerProjectInfo { project: AnalyzerProject; path: string; rules: RuleDef[]; errors: string[] }

export interface AnalyzerApi {
  /** Analyzes an open document as it is in the editor (saved or not). */
  analyzeDoc(docId: string): Promise<ToolResult<AnalysisResult>>;
  analyzeProject(): Promise<ToolResult<AnalysisResult>>;
  analyzePaths(paths: string[]): Promise<ToolResult<AnalysisResult>>;
  stop(): Promise<void>;
  last(): Promise<AnalysisResult | null>;
  project(): Promise<AnalyzerProjectInfo>;
  /** Replaces the current project in memory (and saves it when the project auto-saves). */
  setProject(project: AnalyzerProject): Promise<ToolResult>;
  newProject(): Promise<AnalyzerProjectInfo>;
  /** Opens a .tsqa project; shows a dialog when no path is given. */
  openProject(path?: string): Promise<ToolResult<AnalyzerProjectInfo>>;
  /** Saves the current project; `saveAs` asks for a path. */
  saveProject(saveAs?: boolean): Promise<ToolResult<string>>;
  /** Adds files or folders to the project (dialog when no paths given). */
  addFiles(folders?: boolean): Promise<ToolResult<AnalyzerProjectInfo>>;
  configForm(ruleId: string): Promise<ToolResult<FormField[]>>;
  configApply(ruleId: string, values: Record<string, unknown>): Promise<ToolResult>;
  /** Saves the last analysis as a report file; asks where. */
  report(format: 'xml' | 'json' | 'junit' | 'text'): Promise<ToolResult<string>>;
  onEvent(cb: (e: AnalyzerEvent) => void): () => void;
}

// ---- diff and merge ----
export interface DiffView {
  title: string;
  nameA: string;
  nameB: string;
  pathA: string | null;
  pathB: string | null;
  docIdA?: string | null;
  docIdB?: string | null;
  result: DiffResult;
}

export interface DiffApplyRequest {
  docIdA?: string | null;
  docIdB?: string | null;
  pathA?: string | null;
  pathB?: string | null;
  nameA?: string;
  nameB?: string;
  title?: string;
  entryPaths: string[];
  direction: 'toA' | 'toB';
}

export interface MergeView {
  title: string;
  paths: { base: string; ours: string; theirs: string };
  conflicts: Omit<MergeConflict, 'base' | 'ours' | 'theirs'>[];
  rows: MergeRow[];
}

export interface DiffApi {
  againstSaved(docId: string): Promise<ToolResult<DiffView>>;
  /** Diffs an open document against a file; asks for the file when no path is given. */
  againstFile(docId: string, path?: string): Promise<ToolResult<DiffView>>;
  files(a: string, b: string): Promise<ToolResult<DiffView>>;
  openDocs(docIdA: string, docIdB: string): Promise<ToolResult<DiffView>>;
  applyChange(req: DiffApplyRequest): Promise<ToolResult<DiffView>>;
  merge(base: string, ours: string, theirs: string, resolutions?: Record<string, Resolution>): Promise<ToolResult<MergeView>>;
  /** Writes the merge (with the chosen resolutions) to `out`, or asks where. */
  saveMerge(base: string, ours: string, theirs: string, resolutions: Record<string, Resolution>, out?: string): Promise<ToolResult<string>>;
  /** Diffs a repository file at a revision (e.g. HEAD) against the working copy. */
  gitVersion(repo: string, path: string, rev: string): Promise<ToolResult<DiffView>>;
  setUpGit(repo: string): Promise<ToolResult>;
  pickFile(title: string): Promise<string | null>;
}

// ---- documentation ----
export interface DocsApi {
  /** Writes Sequence File Documentation for an open document; asks for the destination when none is given. */
  sequenceFile(docId: string, options: Partial<SequenceDocOptions>, dest?: string, launchViewer?: boolean): Promise<ToolResult<string>>;
  workspace(workspacePath: string | null, options: Partial<WorkspaceDocOptions>, dest?: string, launchViewer?: boolean): Promise<ToolResult<string>>;
  preview(docId: string, options: Partial<SequenceDocOptions>): Promise<ToolResult<string>>;
}

// ---- git ----
export interface FileStatus { path: string; staged: string; unstaged: string; conflict?: boolean; from?: string }
export interface CommitInfo { hash: string; short: string; author: string; date: string; subject: string }
export interface BranchInfo { name: string; current: boolean; remote: boolean; upstream?: string; track?: string }
export interface RepoState {
  isRepo: boolean;
  root: string | null;
  branch: string | null;
  files: FileStatus[];
  branches: BranchInfo[];
  merging: boolean;
  ahead: number;
  behind: number;
}
/** Workspace badge for a file. */
export type Badge = 'clean' | 'modified' | 'added' | 'staged' | 'untracked' | 'conflict' | 'ignored' | 'none';

export interface GitApi {
  repos(): Promise<string[]>;
  /** Picks a folder (dialog when none given) and remembers it in the repository list. */
  openRepo(dir?: string): Promise<ToolResult<string>>;
  init(dir: string): Promise<ToolResult>;
  clone(url: string, dir?: string): Promise<ToolResult<string>>;
  state(repo: string): Promise<ToolResult<RepoState>>;
  stage(repo: string, paths: string[]): Promise<ToolResult>;
  unstage(repo: string, paths: string[]): Promise<ToolResult>;
  discard(repo: string, paths: string[]): Promise<ToolResult>;
  untrack(repo: string, paths: string[]): Promise<ToolResult>;
  commit(repo: string, message: string, paths?: string[]): Promise<ToolResult<string>>;
  log(repo: string, path?: string): Promise<ToolResult<CommitInfo[]>>;
  branch(repo: string, name: string, from?: string): Promise<ToolResult>;
  checkout(repo: string, branch: string): Promise<ToolResult>;
  fetch(repo: string): Promise<ToolResult>;
  pull(repo: string): Promise<ToolResult<string>>;
  /** Only called from the Push button. */
  push(repo: string): Promise<ToolResult<string>>;
  merge(repo: string, branch: string): Promise<ToolResult<string>>;
  abortMerge(repo: string): Promise<ToolResult>;
  takeSide(repo: string, path: string, side: 'ours' | 'theirs'): Promise<ToolResult>;
  ignore(repo: string, path: string): Promise<ToolResult>;
  config(repo: string): Promise<ToolResult<{ name: string; email: string }>>;
  setConfig(repo: string, name: string, email: string): Promise<ToolResult>;
  /** Source control state per absolute file path, for Workspace pane badges. */
  badges(paths: string[]): Promise<Record<string, Badge>>;
}

// ---- deployment ----
export type DeployEvent = { t: 'log'; entry: LogEntry } | { t: 'progress'; value: number; text: string } | { t: 'done'; result: BuildResult };

export interface DeploySpecInfo { spec: DeploySpec; path: string | null }

export interface DeployApi {
  newSpec(): Promise<DeploySpecInfo>;
  /** Opens a .tsqd spec (dialog when no path). */
  open(path?: string): Promise<ToolResult<DeploySpecInfo>>;
  /** Saves; asks for a path when the spec has none or saveAs is set. */
  save(spec: DeploySpec, path: string | null, saveAs?: boolean): Promise<ToolResult<string>>;
  analyze(spec: DeploySpec, path: string | null): Promise<ToolResult<BuildResult>>;
  build(spec: DeploySpec, path: string | null): Promise<ToolResult<BuildResult>>;
  abort(): Promise<void>;
  /** Folder or file picker for the spec's fields. */
  pick(kind: 'folder' | 'workspace' | 'file' | 'manifest', title: string): Promise<string | null>;
  saveLog(entries: LogEntry[]): Promise<ToolResult<string>>;
  onEvent(cb: (e: DeployEvent) => void): () => void;
}

export interface ToolsApi { analyzer: AnalyzerApi; diff: DiffApi; docs: DocsApi; git: GitApi; deploy: DeployApi }
