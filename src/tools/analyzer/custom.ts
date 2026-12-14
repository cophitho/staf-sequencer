// Custom rules (Task 56): .tsqarules files list rule definitions and the JS analysis modules that implement
// them, like NI's CustomRules.tsarules. Modules are ordinary ES modules loaded with import(); the analyzer
// passes each an AnalysisContext. Rule configuration modules describe a form and turn answers into rule data.
import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AnalysisModuleFn, AnalysisModuleSpec, CustomRulesFile, FormField, RuleConfig, RuleConfigModule, RuleDef } from './types';

export const STATION_RULES_FILE = 'CustomRules.tsqarules';

export interface LoadedModule { spec: AnalysisModuleSpec; fn?: AnalysisModuleFn; error?: string; file: string }
export interface LoadedCustomRules { rules: RuleDef[]; modules: LoadedModule[]; errors: string[] }

export function parseRulesFile(text: string, file: string): CustomRulesFile {
  const raw = JSON.parse(text) as Partial<CustomRulesFile>;
  if (raw.format !== 'tsqarules') throw new Error(`${file} is not a custom rules file (.tsqarules).`);
  return { format: 'tsqarules', version: 1, rules: raw.rules ?? [], modules: raw.modules ?? [] };
}

const abs = (base: string, p: string) => (isAbsolute(p) ? p : resolve(base, p));

/** Imports a module fresh (the mtime in the URL defeats the import cache, so edited rules reload). */
export async function importFresh(path: string): Promise<Record<string, unknown>> {
  const s = await stat(path);
  const url = `${pathToFileURL(path).href}?v=${Math.round(s.mtimeMs)}`;
  return (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
}

export async function loadCustomRules(files: string[]): Promise<LoadedCustomRules> {
  const out: LoadedCustomRules = { rules: [], modules: [], errors: [] };
  const seen = new Set<string>();
  for (const f of files) {
    let def: CustomRulesFile;
    try { def = parseRulesFile(await readFile(f, 'utf8'), f); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      out.errors.push(`${f}: ${(e as Error).message}`);
      continue;
    }
    const base = dirname(f);
    for (const r of def.rules) {
      if (seen.has(r.id)) { out.errors.push(`${f}: rule id ${r.id} is defined twice.`); continue; }
      seen.add(r.id);
      out.rules.push({ ...r, source: f, configModule: r.configModule ? { ...r.configModule, path: abs(base, r.configModule.path) } : undefined });
    }
    for (const spec of def.modules) {
      const path = abs(base, spec.path);
      const lm: LoadedModule = { spec: { ...spec, path }, file: f };
      try {
        const mod = await importFresh(path);
        const fn = mod[spec.entry ?? 'default'];
        if (typeof fn !== 'function') lm.error = `${path} has no exported function ${spec.entry ?? 'default'}.`;
        else lm.fn = fn as AnalysisModuleFn;
      } catch (e) {
        lm.error = `Cannot load analysis module ${path}: ${(e as Error).message}`;
      }
      out.modules.push(lm);
    }
  }
  return out;
}

export function stationRulesFile(configDir: string): string { return join(configDir, STATION_RULES_FILE); }

async function configModule(rule: RuleDef): Promise<RuleConfigModule> {
  if (!rule.configModule) throw new Error(`Rule ${rule.id} has no configuration module.`);
  const mod = await importFresh(rule.configModule.path);
  const obj = (rule.configModule.entry ? mod[rule.configModule.entry] : mod.default ?? mod) as Partial<RuleConfigModule>;
  if (typeof obj?.form !== 'function' || typeof obj?.apply !== 'function') throw new Error(`${rule.configModule.path} must export form() and apply().`);
  return obj as RuleConfigModule;
}

/** Asks a rule configuration module for its form. */
export async function configForm(rule: RuleDef, config: RuleConfig): Promise<FormField[]> {
  return (await configModule(rule)).form(config);
}

/** Runs a rule configuration module's apply() and returns the new rule data. */
export async function configApply(rule: RuleDef, config: RuleConfig, values: Record<string, unknown>): Promise<unknown> {
  return (await configModule(rule)).apply(config, values);
}
