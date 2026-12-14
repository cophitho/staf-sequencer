// .tsqa analyzer projects: the rules to run with their settings, the files to analyze, and ignored messages.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { AnalyzerOptions, AnalyzerProject, RuleConfig, RuleDef, RuleSettingValues } from './types';

export const DEFAULT_OPTIONS: AnalyzerOptions = {
  analyzeSkippedSteps: false,
  analyzeSubsequences: false,
  analyzeModelFiles: false,
  autoSave: false,
  analyzeBeforeExecuting: true,
};

export function newProject(name = 'MyAnalyzerProject'): AnalyzerProject {
  return { format: 'tsqa', version: 1, name, files: [], options: { ...DEFAULT_OPTIONS }, rules: {}, ignored: [], customRuleFiles: [] };
}

export function defaultSettings(rule: RuleDef): RuleSettingValues {
  return Object.fromEntries((rule.settings ?? []).map((s) => [s.name, s.default]));
}

/** The effective configuration of a rule in a project: defaults filled in, locked rules always on. */
export function ruleConfig(project: AnalyzerProject, rule: RuleDef): RuleConfig & { settings: RuleSettingValues } {
  const c = project.rules[rule.id];
  return {
    enabled: rule.locked ? true : (c?.enabled ?? rule.defaultEnabled ?? true),
    severity: c?.severity,
    settings: { ...defaultSettings(rule), ...(c?.settings ?? {}) },
    data: c?.data,
  };
}

/** Adds rules new to this machine and drops rules that no longer exist, as NI's analyzer does on open. */
export function syncRules(project: AnalyzerProject, rules: RuleDef[]): AnalyzerProject {
  const next: Record<string, RuleConfig> = {};
  for (const r of rules) next[r.id] = project.rules[r.id] ?? { enabled: r.defaultEnabled ?? true };
  return { ...project, rules: next };
}

export function setRule(project: AnalyzerProject, ruleId: string, patch: Partial<RuleConfig>): AnalyzerProject {
  const cur = project.rules[ruleId] ?? { enabled: true };
  return { ...project, rules: { ...project.rules, [ruleId]: { ...cur, ...patch, settings: patch.settings ? { ...(cur.settings ?? {}), ...patch.settings } : cur.settings } } };
}

export function parseProject(text: string): AnalyzerProject {
  const raw = JSON.parse(text) as Partial<AnalyzerProject>;
  if (raw.format !== 'tsqa') throw new Error('This is not a Test Sequencer analyzer project (.tsqa).');
  const base = newProject(raw.name);
  return {
    ...base,
    ...raw,
    format: 'tsqa',
    version: 1,
    options: { ...base.options, ...(raw.options ?? {}) },
    rules: raw.rules ?? {},
    ignored: raw.ignored ?? [],
    files: raw.files ?? [],
    customRuleFiles: raw.customRuleFiles ?? [],
  };
}

export async function readProject(path: string): Promise<AnalyzerProject> {
  return parseProject(await readFile(path, 'utf8'));
}

export async function writeProject(project: AnalyzerProject, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

/** Project file paths are stored relative to the project file; this makes them absolute. */
export function projectFiles(project: AnalyzerProject, projectPath?: string): { path: string; recurse?: boolean }[] {
  const base = projectPath ? dirname(projectPath) : process.cwd();
  return project.files.map((f) => ({ ...f, path: isAbsolute(f.path) ? f.path : resolve(base, f.path) }));
}

export const DEFAULT_PROJECT_NAME = 'MyAnalyzerProject.tsqa';
export function defaultProjectPath(configDir: string): string { return join(configDir, DEFAULT_PROJECT_NAME); }
