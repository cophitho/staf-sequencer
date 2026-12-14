// The analysis session: expands the inputs to sequence files, loads them, runs the enabled built-in rules and
// every custom analysis module, and returns the messages (NI: "the most recent analysis").
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { defaultFiles, type ToolFiles } from '../common/files';
import { resolveFile, type SearchDir } from '../common/paths';
import { calledSequence, groupSteps, steps, type StepPlace } from '../common/walk';
import { BUILTIN_RULES, builtinRuleDefs, RO } from './builtin';
import type { BuiltinRule, FileCtx, LoadedFile, SystemCtx } from './context';
import { loadCustomRules, stationRulesFile, type LoadedModule } from './custom';
import { projectFiles, ruleConfig } from './project';
import type {
  AnalysisContext, AnalysisResult, AnalyzerDeps, AnalyzerProject, FileReport, Message, ObjectKind, RuleDef, Severity, Transition,
} from './types';

export type AnalyzeInput = string | { path: string; doc: SequenceFileDoc };

export function messageKey(m: Omit<Message, 'key'>): string {
  const l = m.location ?? {};
  return createHash('sha1').update([m.ruleId, m.file, l.sequence, l.group, l.stepId, l.property, m.text].join('\u0001')).digest('hex').slice(0, 16);
}

const SEQ_EXT = new Set(['.seq']);

function listDir(dir: string, recurse: boolean): string[] {
  const out: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries.sort()) {
    if (e.startsWith('.')) continue;
    const p = join(dir, e);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) { if (recurse) out.push(...listDir(p, true)); }
    else if (SEQ_EXT.has(extname(e).toLowerCase())) out.push(p);
  }
  return out;
}

/** Expands workspaces and folders into sequence file paths. */
export async function expandInputs(paths: { path: string; recurse?: boolean }[], files: ToolFiles, errors: FileReport[]): Promise<string[]> {
  const out: string[] = [];
  for (const { path, recurse } of paths) {
    const p = resolve(path);
    let st;
    try { st = statSync(p); } catch { errors.push({ path: p, ok: false, error: 'File not found.' }); continue; }
    if (st.isDirectory()) { out.push(...listDir(p, recurse ?? true)); continue; }
    const ext = extname(p).toLowerCase();
    if (ext === '.tsw' || ext === '.tpj') {
      if (!files.readWorkspace) { errors.push({ path: p, ok: false, error: 'Reading workspace files is not available yet.' }); continue; }
      try {
        const ws = await files.readWorkspace(p);
        out.push(...workspaceFiles(ws, dirname(p)).filter((f) => SEQ_EXT.has(extname(f).toLowerCase())));
      } catch (e) { errors.push({ path: p, ok: false, error: (e as Error).message }); }
      continue;
    }
    out.push(p);
  }
  return [...new Set(out)];
}

export function workspaceFiles(ws: import('../../shared/model/doc').WorkspaceDoc, base: string): string[] {
  const out: string[] = [];
  const walk = (items: import('../../shared/model/doc').WorkspaceItem[], dir: string) => {
    for (const it of items) {
      if (it.kind === 'file') out.push(resolve(dir, it.path.replace(/\\/g, '/')));
      else walk(it.items, dir);
    }
  };
  for (const pj of ws.projects) walk(pj.items, pj.path ? dirname(resolve(base, pj.path.replace(/\\/g, '/'))) : base);
  return out;
}

function placesOf(doc: SequenceFileDoc, includeSkipped: boolean): StepPlace[] {
  return [...steps(doc)].filter((p) => includeSkipped || p.step.settings.runMode !== 'Skip');
}

interface RuleRun { def: RuleDef; impl?: BuiltinRule; enabled: boolean; severity: Severity; settings: Record<string, boolean | number | string>; data?: unknown }

export async function analyze(
  inputs: AnalyzeInput[], project: AnalyzerProject, deps: AnalyzerDeps = {}, opts: { projectPath?: string } = {},
): Promise<AnalysisResult> {
  const startedAt = new Date().toISOString();
  const id = randomUUID();
  const files = deps.files ?? defaultFiles();
  const searchDirs: SearchDir[] = deps.station?.searchDirectories ?? [];
  const raw: Omit<Message, 'key'>[] = [];
  const reports: FileReport[] = [];
  let stopped = false;
  const shouldStop = () => stopped || deps.signal?.aborted === true;

  // Rules: built-in plus custom, with the project's configuration applied.
  const customFiles = [...(deps.configDir ? [stationRulesFile(deps.configDir)] : []), ...project.customRuleFiles.map((f) => (opts.projectPath ? resolve(dirname(opts.projectPath), f) : resolve(f)))];
  const custom = await loadCustomRules(customFiles);
  for (const e of custom.errors) raw.push({ ruleId: RO.internal, severity: 'error', text: e, file: '' });
  const runs = new Map<string, RuleRun>();
  for (const def of [...BUILTIN_RULES, ...custom.rules]) {
    const c = ruleConfig(project, def);
    runs.set(def.id, { def, impl: BUILTIN_RULES.find((b) => b.id === def.id), enabled: c.enabled, severity: c.severity ?? def.severity, settings: c.settings, data: c.data });
  }

  // Files: explicit inputs, the project's files, then sequence calls and models when the options say so.
  const docInputs = inputs.filter((i): i is { path: string; doc: SequenceFileDoc } => typeof i !== 'string');
  const pathInputs = [...inputs.filter((i): i is string => typeof i === 'string').map((p) => ({ path: p })), ...projectFiles(project, opts.projectPath)];
  const queue: string[] = await expandInputs(pathInputs, files, reports);
  const cache = new Map<string, SequenceFileDoc | null>();
  const loaded: LoadedFile[] = [];
  for (const d of docInputs) { cache.set(d.path, d.doc); loaded.push({ path: d.path, doc: d.doc, dir: d.doc.path ? dirname(d.doc.path) : (d.path.includes('/') || d.path.includes('\\') ? dirname(d.path) : null) }); }

  const load = async (p: string): Promise<SequenceFileDoc | undefined> => {
    if (cache.has(p)) return cache.get(p) ?? undefined;
    const open = deps.openDocs?.get(p);
    if (open) { cache.set(p, open); return open; }
    try { const doc = await files.readSequenceFile(p); cache.set(p, doc); return doc; } catch { cache.set(p, null); return undefined; }
  };

  for (let i = 0; i < queue.length && !shouldStop(); i++) {
    const p = queue[i];
    if (loaded.some((l) => l.path === p)) continue;
    const open = deps.openDocs?.get(p);
    let doc: SequenceFileDoc | undefined = open;
    if (!doc) {
      try { doc = await files.readSequenceFile(p); } catch (e) {
        raw.push({ ruleId: RO.openError, severity: 'error', text: `Cannot open ${basename(p)}: ${(e as Error).message}`, file: p });
        reports.push({ path: p, ok: false, error: (e as Error).message });
        cache.set(p, null);
        continue;
      }
    }
    cache.set(p, doc);
    if (doc.protection === 'lockedForView') {
      raw.push({ ruleId: RO.locked, severity: 'warning', text: `${basename(p)} is locked and was not analyzed.`, file: p });
      reports.push({ path: p, ok: false, error: 'Locked for viewing.' });
      continue;
    }
    loaded.push({ path: p, doc, dir: dirname(p) });
    const dir = dirname(p);
    if (project.options.analyzeSubsequences) {
      for (const pl of steps(doc)) {
        const call = calledSequence(pl.step);
        if (call?.file && !call.dynamic) { const t = resolveFile(call.file, dir, searchDirs); if (t && !queue.includes(t)) queue.push(t); }
      }
    }
    if (project.options.analyzeModelFiles && doc.modelOption.kind === 'file' && doc.modelOption.path) {
      const t = resolveFile(doc.modelOption.path, dir, searchDirs);
      if (t && !queue.includes(t)) queue.push(t);
    }
  }

  const ruleData = new Map<string, Record<string, unknown>>();
  const ctxBase = (file: LoadedFile | null): Omit<AnalysisContext, 'transition' | 'objectKind' | 'object'> => ({
    analysisId: id,
    file: file?.doc as SequenceFileDoc,
    filePath: file?.path ?? '',
    getRuleConfiguration: (ruleId) => {
      const r = runs.get(ruleId);
      return { enabled: r?.enabled ?? false, severity: r?.severity, settings: r?.settings ?? {}, data: r?.data };
    },
    getRuleAnalysisData: (ruleId) => { let d = ruleData.get(ruleId); if (!d) { d = {}; ruleData.set(ruleId, d); } return d; },
    reportMessage: (ruleId, text, location) => {
      const r = runs.get(ruleId);
      raw.push({ ruleId, severity: r?.severity ?? 'warning', text, file: file?.path ?? '', location });
    },
    stopAnalysis: () => { stopped = true; },
  });

  const callModules = async (mods: LoadedModule[], ctx: AnalysisContext) => {
    for (const m of mods) {
      if (!m.fn || shouldStop()) continue;
      try {
        const r = await m.fn(ctx);
        if (r === false || typeof r === 'string') raw.push({ ruleId: RO.internal, severity: 'error', text: `${basename(m.spec.path)}: ${typeof r === 'string' ? r : 'the analysis module reported an error.'}`, file: ctx.filePath });
      } catch (e) {
        raw.push({ ruleId: RO.internal, severity: 'error', text: `${basename(m.spec.path)}: ${(e as Error).message}`, file: ctx.filePath });
      }
    }
  };
  for (const m of custom.modules) if (m.error) raw.push({ ruleId: RO.internal, severity: 'error', text: m.error, file: '' });
  const byObject = (k: ObjectKind) => custom.modules.filter((m) => m.spec.objects.includes(k));
  const byTransition = (t: Transition) => custom.modules.filter((m) => m.spec.transitions?.includes(t));
  const transition = async (t: Transition, file: LoadedFile | null, extra: Partial<AnalysisContext> = {}) => {
    const mods = byTransition(t);
    if (mods.length) await callModules(mods, { ...ctxBase(file), transition: t, objectKind: null, object: null, ...extra });
  };

  await transition('beforeSystem', null);
  let done = 0;
  for (const f of loaded) {
    if (shouldStop()) break;
    deps.onProgress?.({ file: f.path, done: done++, total: loaded.length });
    const places = placesOf(f.doc, project.options.analyzeSkippedSteps);
    for (const run of runs.values()) {
      if (!run.enabled || !run.impl?.checkFile || shouldStop()) continue;
      const ctx: FileCtx = {
        doc: f.doc, path: f.path, dir: f.dir, settings: run.settings, options: project.options, deps, searchDirs, places,
        hit: (text, where) => raw.push({ ruleId: run.def.id, severity: run.severity, text, file: f.path, location: where }),
        load,
      };
      try { await run.impl.checkFile(ctx); } catch (e) {
        raw.push({ ruleId: RO.internal, severity: 'error', text: `Rule "${run.def.name}" failed: ${(e as Error).message}`, file: f.path });
      }
    }
    // Custom analysis modules, object by object, with transitions around files and sequences.
    await transition('beforeFile', f);
    const base = ctxBase(f);
    if (byObject('file').length) await callModules(byObject('file'), { ...base, transition: null, objectKind: 'file', object: f.doc });
    for (const t of f.doc.types) if (byObject('type').length) await callModules(byObject('type'), { ...base, transition: null, objectKind: 'type', object: t });
    if (byObject('variable').length) {
      for (const v of f.doc.fileGlobals.fields ?? []) await callModules(byObject('variable'), { ...base, transition: null, objectKind: 'variable', object: v, variablePath: `FileGlobals.${v.name}` });
    }
    for (const seq of f.doc.sequences) {
      await transition('beforeSequence', f, { sequence: seq, object: seq });
      if (byObject('sequence').length) await callModules(byObject('sequence'), { ...base, transition: null, objectKind: 'sequence', object: seq, sequence: seq });
      if (byObject('variable').length) {
        for (const [root, c] of [['Locals', seq.locals], ['Parameters', seq.parameters]] as const) {
          for (const v of c.fields ?? []) await callModules(byObject('variable'), { ...base, transition: null, objectKind: 'variable', object: v, sequence: seq, variablePath: `${root}.${v.name}` });
        }
      }
      if (byObject('step').length) {
        for (const g of STEP_GROUPS) {
          for (const s of groupSteps(seq, g)) {
            if (!project.options.analyzeSkippedSteps && s.settings.runMode === 'Skip') continue;
            await callModules(byObject('step'), { ...base, transition: null, objectKind: 'step', object: s, sequence: seq, group: g });
          }
        }
      }
      await transition('afterSequence', f, { sequence: seq, object: seq });
    }
    await transition('afterFile', f);
    const nSteps = [...steps(f.doc)].length;
    reports.push({ path: f.path, ok: true, steps: nSteps, sequences: f.doc.sequences.length });
  }

  if (!shouldStop()) {
    for (const run of runs.values()) {
      if (!run.enabled || !run.impl?.checkSystem) continue;
      const sc: SystemCtx = {
        files: loaded, settings: run.settings, options: project.options, deps, searchDirs,
        hit: (file, text, where) => raw.push({ ruleId: run.def.id, severity: run.severity, text, file, location: where }),
      };
      try { await run.impl.checkSystem(sc); } catch (e) {
        raw.push({ ruleId: RO.internal, severity: 'error', text: `Rule "${run.def.name}" failed: ${(e as Error).message}`, file: '' });
      }
    }
    await transition('afterSystem', null);
  }

  // Messages for disabled rules are discarded (NI: modules run regardless, messages are filtered).
  const ignored = new Set(project.ignored);
  const all: Message[] = raw
    .filter((m) => runs.get(m.ruleId)?.enabled ?? true)
    .map((m) => ({ ...m, key: messageKey(m) }));
  const unique = [...new Map(all.map((m) => [m.key, m])).values()];
  return {
    id, startedAt, finishedAt: new Date().toISOString(), stopped: shouldStop(), files: reports,
    messages: unique.filter((m) => !ignored.has(m.key)),
    ignored: unique.filter((m) => ignored.has(m.key)),
    rules: [...runs.values()].map((r) => ({ id: r.def.id, name: r.def.name, enabled: r.enabled, severity: r.severity, settings: r.settings })),
  };
}

/** Every rule available on this machine: built-in plus the custom rules files given. */
export async function availableRules(customFiles: string[]): Promise<{ rules: RuleDef[]; errors: string[] }> {
  const custom = await loadCustomRules(customFiles);
  return { rules: [...builtinRuleDefs(), ...custom.rules], errors: custom.errors };
}

export function counts(messages: Message[]): Record<Severity, number> {
  return { error: messages.filter((m) => m.severity === 'error').length, warning: messages.filter((m) => m.severity === 'warning').length, info: messages.filter((m) => m.severity === 'info').length };
}

