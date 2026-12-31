// Editor lane IPC (Tasks 43-47): station document persistence, editor preferences, the workspace,
// Find in Files on disk, path resolution and shell helpers. Files live under the station config folder
// (<dataDir>/Cfg) as JSON; bigint values are tagged so Int64 station globals round-trip exactly.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { app, clipboard, dialog, shell } from 'electron';
import { builtinModelFile } from '../../engine/models';
import { replaceCustomFeatureCalls, sanitizeFeatureCallId, type FeatureCallDef } from '../../shared/steps/feature-calls';
import { scaffoldPlugin, type PluginScaffoldRequest } from '../../tools/plugins/scaffold';
import { scaffoldReferenceFramework, type FrameworkScaffoldRequest } from '../../tools/framework/scaffold';
import { loadSettings, saveSettings } from '../../results/settings-store';
import { newInstance } from '../../results/plugins';
import { readSequenceFile } from '../../files/index';
import { readStation, writeStation } from '../../files/station-ini';
import { findInDoc } from '../../shared/find/find';
import {
  EDITOR_IPC, defaultEditorPrefs, readStationOptions, writeStationOptions,
  type EditorPrefs, type FindInFilesRequest, type FindInFilesResult, type PathStatus, type PickOptions, type WorkspaceState,
} from '../../shared/ipc/editor';
import type { ModelOption, SequenceFileDoc, StationDoc, WorkspaceDoc } from '../../shared/model/doc';
import { extractModelDescriptor } from '../../shared/model/process-model';
import type { MainServices } from '../services';
import {
  inspectCom,
  inspectDll,
  inspectDotNet,
  inspectDotNetType,
  inspectLabView,
  inspectPython,
  listComServers,
  listGacAssemblies,
} from '../module-inspect';
import { openPath } from './doc';

const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === 'object' && '$bigint' in (v as Record<string, unknown>) && Object.keys(v as object).length === 1 ? BigInt((v as { $bigint: string }).$bigint) : v;

export function readJson<T>(file: string): T | undefined {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8'), reviver) as T) : undefined; } catch { return undefined; }
}

/** Atomic write: temp file then rename, so a crash never leaves half a config file. */
export function writeJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, replacer, 2));
  renameSync(tmp, file);
}

export const editorFiles = (dataDir: string) => ({
  station: join(dataDir, 'Cfg', 'Station.json'),
  prefs: join(dataDir, 'Cfg', 'SequenceEditor.json'),
  workspace: join(dataDir, 'Cfg', 'LastWorkspace.json'),
});

function mergePrefs(base: EditorPrefs, patch: Partial<EditorPrefs>): EditorPrefs {
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...cur, ...v } : v;
  }
  return out as unknown as EditorPrefs;
}

async function listSeqFiles(dir: string, recursive: boolean): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && recursive) out.push(...(await listSeqFiles(p, true)));
    else if (e.isFile() && /\.seq$/i.test(e.name)) out.push(p);
  }
  return out;
}

export async function findInFiles(req: FindInFilesRequest): Promise<FindInFilesResult> {
  const files = req.files ?? (req.dir ? await listSeqFiles(req.dir, req.recursive ?? true) : []);
  const skip = new Set((req.skip ?? []).map((p) => p.toLowerCase()));
  const result: FindInFilesResult = { matches: [], errors: [], searched: 0 };
  for (const f of files) {
    if (skip.has(f.toLowerCase())) continue;
    try {
      const { doc } = await readSequenceFile(f);
      result.searched++;
      for (const m of findInDoc(doc, req.query, f)) {
        const { site: _site, ...rest } = m;
        result.matches.push(rest);
      }
    } catch (e) {
      result.errors.push({ file: f, message: (e as Error).message });
    }
  }
  return result;
}

export function resolveAgainst(p: string, baseDir: string | null | undefined, station: StationDoc): string | null {
  if (!p) return null;
  const candidates = isAbsolute(p) ? [p] : [
    ...(baseDir ? [resolvePath(baseDir, p)] : []),
    ...station.searchDirectories.filter((d) => d.enabled).map((d) => resolvePath(d.path, p)),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

const stationListeners = new Set<(doc: StationDoc) => void>();
export function onStationSaved(fn: (doc: StationDoc) => void): () => void {
  stationListeners.add(fn);
  return () => stationListeners.delete(fn);
}

export function registerEditorHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const files = editorFiles(s.dataDir);
  // Load the saved station document over the built-in one, keeping any field the file lacks.
  const saved = readJson<StationDoc>(files.station);
  if (saved) s.setStation({ ...s.station(), ...saved });
  s.setStation(writeStationOptions(s.station(), readStationOptions(s.station())));

  let prefs = mergePrefs(defaultEditorPrefs(), readJson<Partial<EditorPrefs>>(files.prefs) ?? {});
  let workspace: WorkspaceState = { doc: readJson<WorkspaceDoc>(files.workspace) ?? null, dirty: false };

  ipc.handle(EDITOR_IPC.stationGet, () => s.station());
  ipc.handle(EDITOR_IPC.stationSet, (_e, doc: StationDoc) => {
    try {
      s.setStation(doc);
      writeJson(files.station, doc);
      s.broadcast(EDITOR_IPC.stationEvent, doc);
      for (const fn of stationListeners) fn(doc);
      return { ok: true };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  });

  ipc.handle(EDITOR_IPC.stationImportCfg, async () => {
    try {
      const r = await dialog.showOpenDialog({
        title: 'Import TestStand / STAF Station Config Folder (Cfg)',
        properties: ['openDirectory'],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const imported = await readStation(r.filePaths[0]);
      if (!imported.found.length) {
        return { ok: false, error: 'No StationGlobals.ini, TestExec.ini, or SearchDirectories.cfg files were found in that folder.' };
      }
      const cur = s.station();
      const merged: StationDoc = {
        ...cur,
        stationGlobals: (imported.station.stationGlobals.fields?.length ? imported.station.stationGlobals : cur.stationGlobals),
        searchDirectories: imported.station.searchDirectories.length ? imported.station.searchDirectories : cur.searchDirectories,
        typePalettes: imported.station.typePalettes.length ? imported.station.typePalettes : cur.typePalettes,
        modelPath: imported.station.modelPath || cur.modelPath,
        options: imported.station.options.fields?.length ? imported.station.options : cur.options,
      };
      const synced = writeStationOptions(merged, readStationOptions(merged));
      s.setStation(synced);
      writeJson(files.station, synced);
      s.broadcast(EDITOR_IPC.stationEvent, synced);
      return { ok: true, found: imported.found, warnings: imported.warnings };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipc.handle(EDITOR_IPC.stationExportCfg, async () => {
    try {
      const r = await dialog.showOpenDialog({
        title: 'Export Station Config Bundle (TestStand Cfg Format)',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const written = await writeStation(r.filePaths[0], s.station(), { backup: true });
      return { ok: true, files: written };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipc.handle(EDITOR_IPC.prefsGet, () => prefs);
  ipc.handle(EDITOR_IPC.prefsSet, (_e, patch: Partial<EditorPrefs>) => {
    prefs = mergePrefs(prefs, patch);
    writeJson(files.prefs, prefs);
    return prefs;
  });

  ipc.handle(EDITOR_IPC.workspaceGet, () => workspace);
  ipc.handle(EDITOR_IPC.workspaceSet, (_e, doc: WorkspaceDoc | null, dirty = true) => {
    workspace = { doc, dirty };
    if (doc) writeJson(files.workspace, doc);
    if (doc?.path && !dirty) writeJson(doc.path, doc);
    return { ok: true };
  });
  ipc.handle(EDITOR_IPC.workspaceOpen, async () => {
    const r = await dialog.showOpenDialog({ title: 'Open Workspace', properties: ['openFile'], filters: [{ name: 'STAF Sequencer Workspace', extensions: ['tsqw'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const doc = readJson<WorkspaceDoc>(r.filePaths[0]);
    if (!doc) return null;
    workspace = { doc: { ...doc, path: r.filePaths[0] }, dirty: false };
    writeJson(files.workspace, workspace.doc);
    return workspace;
  });
  ipc.handle(EDITOR_IPC.workspaceSaveAs, async () => {
    if (!workspace.doc) return { ok: false, error: 'There is no workspace to save.' };
    const r = await dialog.showSaveDialog({ title: 'Save Workspace', defaultPath: workspace.doc.path ?? 'Workspace.tsqw', filters: [{ name: 'STAF Sequencer Workspace', extensions: ['tsqw'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    workspace = { doc: { ...workspace.doc, path: r.filePath }, dirty: false };
    writeJson(r.filePath, workspace.doc);
    writeJson(files.workspace, workspace.doc);
    return { ok: true };
  });

  ipc.handle(EDITOR_IPC.pickFiles, async (_e, o: PickOptions) => {
    const filters = o.extensions?.length ? [{ name: 'Files', extensions: o.extensions }] : undefined;
    if (o.save) {
      const r = await dialog.showSaveDialog({ title: o.title, defaultPath: o.defaultPath, filters });
      return r.canceled || !r.filePath ? [] : [r.filePath];
    }
    const props: ('openFile' | 'openDirectory' | 'multiSelections')[] = [o.directory ? 'openDirectory' : 'openFile'];
    if (o.multi) props.push('multiSelections');
    const r = await dialog.showOpenDialog({ title: o.title, defaultPath: o.defaultPath, properties: props, filters });
    return r.canceled ? [] : r.filePaths;
  });
  ipc.handle(EDITOR_IPC.pathStatus, (_e, paths: string[], baseDir?: string | null): PathStatus[] =>
    paths.map((p) => ({ path: p, resolved: resolveAgainst(p, baseDir, s.station()) })));
  ipc.handle(EDITOR_IPC.findInFiles, (_e, req: FindInFilesRequest) => findInFiles(req));
  ipc.handle(EDITOR_IPC.reveal, (_e, p: string) => { if (p) shell.showItemInFolder(p); });
  ipc.handle(EDITOR_IPC.copyText, (_e, text: string) => clipboard.writeText(text));
  ipc.handle(EDITOR_IPC.exportItems, async (_e, data: unknown, defaultName: string) => {
    const r = await dialog.showSaveDialog({ defaultPath: defaultName, filters: [{ name: 'STAF Sequencer Items', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    writeJson(r.filePath, data);
    return { ok: true };
  });
  ipc.handle(EDITOR_IPC.importItems, async () => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'STAF Sequencer Items', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return readJson<unknown>(r.filePaths[0]) ?? null;
  });

  const modelsDir = () => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'models');
  const resolveModelTarget = (option?: ModelOption, clientPath?: string | null): { target: string | null; diskPath: string | null } => {
    if (option?.kind === 'none') return { target: null, diskPath: null };
    const stOpts = readStationOptions(s.station());
    const target = option?.kind === 'file' && option.path
      ? option.path
      : (stOpts.model.stationModel || s.station().modelPath || 'SequentialModel.seq');
    const baseDir = clientPath ? dirname(clientPath) : null;
    const fromClient = resolveAgainst(target, baseDir, s.station());
    if (fromClient) return { target, diskPath: fromClient };
    const inModels = join(modelsDir(), basename(target));
    if (existsSync(inModels)) return { target, diskPath: inModels };
    return { target, diskPath: null };
  };

  ipc.handle(EDITOR_IPC.modelInfo, async (_e, option?: ModelOption, clientPath?: string | null) => {
    const { target, diskPath } = resolveModelTarget(option, clientPath);
    if (!target) return extractModelDescriptor(null, null);
    let doc: SequenceFileDoc | null = null;
    if (diskPath) {
      try { doc = (await readSequenceFile(diskPath)).doc; } catch { doc = null; }
    }
    if (!doc) doc = builtinModelFile(target) ?? null;
    return extractModelDescriptor(doc, diskPath ?? target);
  });

  ipc.handle(EDITOR_IPC.openModelFile, async (_e, explicitPath?: string) => {
    const opt: ModelOption | undefined = explicitPath ? { kind: 'file', path: explicitPath } : undefined;
    const { target, diskPath } = resolveModelTarget(opt, null);
    if (!diskPath) return { error: target ? `Model file not found on disk: ${target}` : 'No process model is selected.' };
    try {
      const info = await openPath(s, diskPath);
      return { docId: info.docId };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipc.handle(EDITOR_IPC.listGacAssemblies, (_e, refresh?: boolean) => listGacAssemblies(Boolean(refresh)));
  ipc.handle(EDITOR_IPC.inspectDotNet, (_e, req: { path?: string; assemblyName?: string; baseDir?: string | null; className?: string }) => inspectDotNet(req, s.station()));
  ipc.handle(EDITOR_IPC.inspectDotNetType, (_e, req: { path?: string; assemblyName?: string; baseDir?: string | null; typeName: string }) => inspectDotNetType(req, s.station()));
  ipc.handle(EDITOR_IPC.inspectDll, (_e, req: { path: string; header?: string; sourceFile?: string; baseDir?: string | null }) => inspectDll(req, s.station()));
  ipc.handle(EDITOR_IPC.inspectPython, (_e, req: { path: string; baseDir?: string | null }) => inspectPython(req, s.station()));
  ipc.handle(EDITOR_IPC.inspectLabView, (_e, req: { path?: string; projectPath?: string; baseDir?: string | null }) => inspectLabView(req, s.station()));
  ipc.handle(EDITOR_IPC.listComServers, (_e, refresh?: boolean) => listComServers(Boolean(refresh)));
  ipc.handle(EDITOR_IPC.inspectCom, (_e, req: { path?: string; progId?: string; clsid?: string; baseDir?: string | null }) => inspectCom(req, s.station()));

  // Feature Calls persistence (<userData>/feature-calls.json)
  const fcFile = join(s.dataDir, 'feature-calls.json');
  const readCustomCalls = (): FeatureCallDef[] => {
    const raw = readJson<FeatureCallDef[]>(fcFile);
    return Array.isArray(raw) ? raw : [];
  };
  const syncCustomCalls = (defs: FeatureCallDef[]) => {
    writeJson(fcFile, defs);
    replaceCustomFeatureCalls(defs);
  };
  replaceCustomFeatureCalls(readCustomCalls());
  ipc.handle(EDITOR_IPC.featureCallsList, () => readCustomCalls());
  ipc.handle(EDITOR_IPC.featureCallsSave, (_e, def: FeatureCallDef) => {
    try {
      const id = sanitizeFeatureCallId(def.id || def.name);
      const nextDef: FeatureCallDef = { ...def, id, builtin: false };
      const cur = readCustomCalls();
      const idx = cur.findIndex((x) => x.id === id);
      const next = idx >= 0 ? cur.map((x, i) => (i === idx ? nextDef : x)) : [...cur, nextDef];
      syncCustomCalls(next);
      return { ok: true, calls: next };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  ipc.handle(EDITOR_IPC.featureCallsDelete, (_e, id: string) => {
    try {
      const cleanId = sanitizeFeatureCallId(id);
      const next = readCustomCalls().filter((x) => x.id !== cleanId);
      syncCustomCalls(next);
      return { ok: true, calls: next };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // Plug-In Creator Wizard
  ipc.handle(EDITOR_IPC.scaffoldPlugin, async (_e, req: PluginScaffoldRequest) => {
    try {
      const result = await scaffoldPlugin(req);
      if (req.kind === 'resultSeq' && req.registerInResultProcessing && result.primarySeqPath) {
        const rp = loadSettings(s.dataDir);
        const active = rp.processing.configs.find((c) => c.name === rp.processing.active) ?? rp.processing.configs[0];
        if (active) {
          active.instances.push(newInstance('customSeq', {
            outputName: req.name.trim() || 'Custom Plug-In',
            enabled: true,
            display: false,
            options: { sequenceFile: result.primarySeqPath, description: `Generated by Plug-In Studio`, onTheFly: false },
          }));
          saveSettings(s.dataDir, rp);
        }
      }
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // STAF Reference Test Framework Wizard
  ipc.handle(EDITOR_IPC.scaffoldFramework, async (_e, req: FrameworkScaffoldRequest) => {
    try {
      const result = await scaffoldReferenceFramework(req);
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
