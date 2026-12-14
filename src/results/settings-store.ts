// Persists result processing settings and the offline utility's settings (<userData>/ResultProcessing.json).
// Unknown or missing fields fall back to defaults so an older file never breaks a newer build.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defaultUtilitySettings, type OfflineUtilitySettings } from './offline';
import { defaultSettings, pluginFactory, type PluginInstance, type ResultProcessingSettings } from './plugins';

export interface StoredResultsSettings { processing: ResultProcessingSettings; offlineUtility: OfflineUtilitySettings }

export const settingsPath = (dataDir: string) => join(dataDir, 'ResultProcessing.json');

function normInstance(i: Partial<PluginInstance>): PluginInstance | null {
  if (!i || typeof i.kind !== 'string' || typeof i.id !== 'string') return null;
  const f = pluginFactory(i.kind);
  return {
    id: i.id, kind: i.kind, outputName: i.outputName ?? f?.defaultOutputName ?? i.kind, enabled: i.enabled !== false,
    display: i.display ?? i.kind === 'report', newThread: i.newThread ?? 'no',
    options: { ...((f?.defaultOptions() as object | undefined) ?? {}), ...((i.options as object | undefined) ?? {}) },
  };
}

export function normalizeSettings(raw: unknown, dataDir: string): StoredResultsSettings {
  const d = defaultSettings();
  const r = (raw ?? {}) as Partial<StoredResultsSettings>;
  const p = r.processing;
  const configs = Array.isArray(p?.configs) && p.configs.length
    ? p.configs.map((c) => ({ name: String(c.name), purpose: c.purpose === 'offline' ? 'offline' as const : 'inline' as const, instances: (c.instances ?? []).map(normInstance).filter((x): x is PluginInstance => !!x) }))
    : d.configs;
  return {
    processing: {
      active: p?.active && configs.some((c) => c.name === p.active) ? p.active : configs[0].name,
      configs,
      advanced: { ...d.advanced, ...(p?.advanced ?? {}) },
    },
    offlineUtility: { ...defaultUtilitySettings(join(dataDir, 'UnprocessedResults')), ...(r.offlineUtility ?? {}) },
  };
}

export function loadSettings(dataDir: string): StoredResultsSettings {
  const p = settingsPath(dataDir);
  try { return normalizeSettings(existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null, dataDir); } catch { return normalizeSettings(null, dataDir); }
}

export async function saveSettings(dataDir: string, s: StoredResultsSettings): Promise<void> {
  const p = settingsPath(dataDir);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(s, null, 2));
}
