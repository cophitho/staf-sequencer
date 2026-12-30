// Station IPC (Tasks 53-54): environments, localization, Tools menu, status bar data, the operator interface
// windows and their engine bridge. Every engine request goes through StationCore, which checks privileges.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, type BrowserWindowConstructorOptions } from 'electron';
import {
  STATION_IPC, type ExecControl, type OiKind, type StartRequest, type StationResult, type StationTask,
  type TestDistributionRequest, type ToolMenuItem, type UiProfile, type WebMonitorOptions,
} from '../../shared/ipc/station';
import { buildTestDistribution, verifyDistributionIntegrity } from '../../tools/deploy/portable-dist';
import type { MainServices } from '../services';
import { describeEnvironment, writeTsenv } from '../environments';
import { StationCore } from '../station-core';
import type { EngineBinding } from '../station-engine';
import { diffTraces } from '../station-trace';
import { StationWebMonitor } from '../web-monitor';
import { usersOf } from '../users';
import { startApiServer } from '../api-server';
import { openPath } from './doc';
import { onStationSaved } from './editor';
import { engineHostOf, onEnginePluginWarning } from '../engine-host';

const fail = (e: unknown): StationResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) });
const cores = new WeakMap<object, StationCore>();

/** The station's StationCore, created on first use. The API server and the OIs share it. */
export function stationOf(s: MainServices): StationCore {
  let c = cores.get(s);
  if (!c) {
    c = new StationCore({
      dataDir: s.dataDir, argv: process.argv, store: s.store, users: usersOf(s), station: () => s.station(),
      openDoc: async (path) => (await openPath(s, path)).docId, engine: stationEngine(s),
      appDir: app.isPackaged ? process.resourcesPath : undefined,
    });
    onEnginePluginWarning((w) => c!.recordPluginWarning(w));
    onStationSaved(() => c!.updateShiftSchedule());
    cores.set(s, c);
  }
  return c;
}

/**
 * The engine the OIs and the API drive: a binding another lane set, else the engine host (a utility process).
 * SQ_STATION_ENGINE=simulated selects the Simulated engine (demos and UI tests; it marks every value simulated).
 */
export function stationEngine(s: MainServices): EngineBinding | undefined {
  if (s.engineBinding) return s.engineBinding;
  if (process.env['SQ_STATION_ENGINE'] === 'simulated') return undefined;
  return engineHostOf(s);
}

/** `--oi`, `--oi=full`, `--oi=simple`, `--oi=production`, or `--oi=custom`: open an operator interface at startup. */
export function oiFromArgv(argv: readonly string[]): OiKind | null {
  const a = argv.find((x) => x === '--oi' || x.startsWith('--oi='));
  if (!a) return null;
  if (a.endsWith('=simple')) return 'simple';
  if (a.endsWith('=production')) return 'production';
  if (a.endsWith('=custom')) return 'custom';
  return 'full';
}

export function uiProfileFromArgv(argv: readonly string[]): string | undefined {
  const eq = argv.find((x) => x.startsWith('--ui-profile='));
  if (eq) return eq.slice('--ui-profile='.length) || undefined;
  const idx = argv.indexOf('--ui-profile');
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : undefined;
}

/** The runtime-only package (its package.json has "sqVariant": "runtime") is the Operator Station. SQ_VARIANT overrides. */
export function isRuntimeVariant(): boolean {
  const env = process.env['SQ_VARIANT'];
  if (env) return env === 'runtime';
  try { return (JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { sqVariant?: string }).sqVariant === 'runtime'; } catch { return false; }
}

/** The operator interface main opens at startup instead of the Sequence Editor; null means the editor. */
export function startupOperatorInterface(argv: readonly string[] = process.argv): OiKind | null {
  return oiFromArgv(argv) ?? (isRuntimeVariant() ? 'production' : null);
}

export function openOperatorInterface(kind: OiKind, profileId?: string): BrowserWindow {
  const titleMap: Record<OiKind, string> = {
    simple: 'STAF Sequencer Simple Operator Interface',
    full: 'STAF Sequencer Operator Interface',
    production: 'STAF Sequencer Production Operator Interface',
    custom: 'STAF Sequencer Custom Operator Interface',
  };
  const opts: BrowserWindowConstructorOptions = {
    width: 1360, height: 860, minWidth: 400, minHeight: 400,
    title: titleMap[kind] ?? titleMap.full,
    show: false,
    // The station-dark application background, so the first frame is not white.
    backgroundColor: '#363738',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  };
  const win = new BrowserWindow(opts);
  win.once('ready-to-show', () => win.show());
  const query: Record<string, string> = { oi: kind };
  if (profileId) query['profile'] = profileId;
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    const qs = new URLSearchParams(query).toString();
    void win.loadURL(`${devUrl}/station/index.html?${qs}`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/station/index.html'), { query });
  }
  return win;
}

export function registerStationHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const core = stationOf(s);
  const users = usersOf(s);
  core.subscribe((m) => s.broadcast(STATION_IPC.event, m));

  // The engine API listens on 127.0.0.1 unless <Config>/api.json says otherwise (Task 55).
  void startApiServer(core, users, { configDir: core.env.path('Config') }).catch((e) => console.warn(`Engine API not started: ${(e as Error).message}`));

  const oi = startupOperatorInterface();
  const startupProfile = uiProfileFromArgv(process.argv);
  if (oi) app.whenReady().then(() => openOperatorInterface(oi, startupProfile)).catch(() => {});

  ipc.handle(STATION_IPC.status, () => core.status());
  ipc.handle(STATION_IPC.env, () => core.envView());
  ipc.handle(STATION_IPC.envLoad, (_e, path: string) => { try { return core.loadEnv(path); } catch (e) { return { error: (e as Error).message }; } });
  ipc.handle(STATION_IPC.envSave, async (_e, path: string, settings: Record<string, string>) => {
    try {
      users.require('Configure.ConfigEngine');
      if (!path) throw new Error('The global environment cannot be changed.');
      await writeFile(path, writeTsenv(settings));
      return { ok: true };
    } catch (e) { return fail(e); }
  });
  ipc.handle(STATION_IPC.envSet, async (_e, path: string) => {
    try {
      users.require('Configure.ConfigEngine');
      if (path) {
        const d = describeEnvironment(path, core.env.global);
        if (d.problems.length) throw new Error(d.problems.join(' '));
      }
      if (core.executions().some((v) => v.state !== 'Completed')) throw new Error('End all executions before changing the environment.');
      // Changing environments restarts the application in the new one (NI "Changing Environments").
      const args = process.argv.slice(1).filter((a, i, all) => a !== '--env' && all[i - 1] !== '--env' && !a.startsWith('--env='));
      app.relaunch({ args: path ? [...args, '--env', path] : args });
      app.quit();
      return { ok: true };
    } catch (e) { return fail(e); }
  });
  ipc.handle(STATION_IPC.envBrowse, async (_e, kind: 'file' | 'saveFile' | 'folder') => {
    const filters = [{ name: 'Environment files', extensions: ['tsenv'] }];
    if (kind === 'saveFile') {
      const r = await dialog.showSaveDialog({ defaultPath: 'Environment.tsenv', filters });
      return r.canceled ? null : r.filePath ?? null;
    }
    const r = await dialog.showOpenDialog({ properties: [kind === 'folder' ? 'openDirectory' : 'openFile', 'createDirectory'], filters: kind === 'file' ? filters : undefined });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });

  ipc.handle(STATION_IPC.strings, (_e, category: string) => core.strings.category(category));
  ipc.handle(STATION_IPC.languages, () => ({ current: core.strings.language, available: core.strings.languages() }));
  ipc.handle(STATION_IPC.setLanguage, (_e, language: string) => { try { core.setLanguage(language); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.resStr, (_e, category: string, tag: string, d?: string) => core.strings.get(category, tag, d));

  ipc.handle(STATION_IPC.toolsItems, () => core.tools.items());
  ipc.handle(STATION_IPC.toolsRuntime, () => core.tools.runtimeItems(core.toolsDeps()));
  ipc.handle(STATION_IPC.toolsSet, (_e, items: ToolMenuItem[]) => { try { users.require('Configure.ConfigEngine'); core.tools.setItems(items); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.toolsRestore, () => { try { users.require('Configure.ConfigEngine'); core.tools.restoreDefaults(); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.toolsInvoke, async (_e, id: string) => { try { await core.tools.invoke(id, core.toolsDeps()); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.toolsExport, async (_e, ids?: string[], path?: string) => {
    try {
      let p = path;
      if (!p) {
        const r = await dialog.showSaveDialog({ title: 'Export Tools Menu', defaultPath: 'ToolsMenu.ini', filters: [{ name: 'Tools menu files', extensions: ['ini'] }] });
        if (r.canceled || !r.filePath) return { ok: false };
        p = r.filePath;
      }
      await writeFile(p, core.tools.exportItems(ids));
      return { ok: true };
    } catch (e) { return fail(e); }
  });
  ipc.handle(STATION_IPC.toolsImport, async (_e, path?: string) => {
    try {
      users.require('Configure.ConfigEngine');
      let p = path;
      if (!p) {
        const r = await dialog.showOpenDialog({ title: 'Import Tools Menu', properties: ['openFile'], filters: [{ name: 'Tools menu files', extensions: ['ini'] }] });
        if (r.canceled || !r.filePaths[0]) return { ok: false };
        p = r.filePaths[0];
      }
      core.tools.importItems(await readFile(p, 'utf8'));
      return { ok: true };
    } catch (e) { return fail(e); }
  });

  ipc.handle(STATION_IPC.openOi, (_e, kind: OiKind, profileId?: string) => { openOperatorInterface(kind ?? 'full', profileId); return { ok: true }; });

  ipc.handle(STATION_IPC.engineInfo, () => ({ name: core.engine.name, simulated: core.engine.simulated }));
  ipc.handle(STATION_IPC.files, () => core.files());
  ipc.handle(STATION_IPC.openFile, async (e, path?: string) => {
    try {
      let p = path;
      if (!p) {
        const win = BrowserWindow.fromWebContents(e.sender);
        const o = { properties: ['openFile' as const], filters: [{ name: 'Sequence Files', extensions: ['seq'] }] };
        const r = await (win ? dialog.showOpenDialog(win, o) : dialog.showOpenDialog(o));
        if (r.canceled || !r.filePaths[0]) return null;
        p = r.filePaths[0];
      }
      return core.fileView(await core.openFile(p));
    } catch (err) { return { error: (err as Error).message }; }
  });
  ipc.handle(STATION_IPC.closeFile, (_e, fileId: string) => { try { core.closeFile(fileId); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.fileInfo, (_e, fileId: string, sequence?: string) => { try { return core.steps(fileId, sequence); } catch (e) { return { error: (e as Error).message }; } });
  ipc.handle(STATION_IPC.start, async (_e, r: StartRequest) => { try { return { executionId: await core.startAndWait(r) }; } catch (e) { return { error: (e as Error).message }; } });
  ipc.handle(STATION_IPC.control, (_e, id: string | null, action: ExecControl) => { try { core.control(id, action); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.answer, (_e, dialogId: string, value: unknown) => { try { core.answer(dialogId, value); return { ok: true }; } catch (e) { return fail(e); } });
  ipc.handle(STATION_IPC.executions, () => core.executions());
  ipc.handle(STATION_IPC.closeExecution, (_e, id: string) => { try { core.closeExecution(id); return { ok: true }; } catch (e) { return fail(e); } });

  ipc.handle(STATION_IPC.metricsGet, (_e, taskId?: string | null) => core.metrics.view(taskId, core.engine.simulated));
  ipc.handle(STATION_IPC.metricsReset, (_e, taskId?: string | null) => {
    try {
      users.require('Configure.ConfigEngine');
      const metrics = core.metrics.reset(taskId, core.engine.simulated);
      core.broadcastMetrics(metrics);
      return { ok: true, metrics };
    } catch (e) { return fail(e); }
  });
  ipc.handle(STATION_IPC.metricsExportCsv, async (e, taskId?: string | null) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: 'Export Production Yield CSV', defaultPath: 'station-yield.csv', filters: [{ name: 'CSV Files', extensions: ['csv'] }] };
      const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
      if (r.canceled || !r.filePath) return { ok: false };
      await writeFile(r.filePath, core.metrics.toCsv(taskId), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (err) { return fail(err); }
  });

  ipc.handle(STATION_IPC.tasksList, () => ({ tasks: core.tasks.list(), activeTaskId: core.tasks.activeTaskId() }));
  ipc.handle(STATION_IPC.tasksSave, (_e, task: Omit<StationTask, 'updatedAt'> & { updatedAt?: number }) => {
    try {
      users.require('Configure.ConfigEngine');
      if (!task || typeof task.name !== 'string' || !task.name.trim()) throw new Error('Task name is required.');
      core.tasks.save(task);
      core.broadcastTasks();
      return { ok: true, tasks: core.tasks.list(), activeTaskId: core.tasks.activeTaskId() };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.tasksDelete, (_e, id: string) => {
    try {
      users.require('Configure.ConfigEngine');
      core.tasks.delete(id);
      core.broadcastTasks();
      return { ok: true, tasks: core.tasks.list(), activeTaskId: core.tasks.activeTaskId() };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.taskActivate, async (_e, id: string | null) => {
    try {
      let file;
      const task = id ? core.tasks.get(id) : undefined;
      if (id && !task) throw new Error(`Station task "${id}" not found.`);
      if (task?.sequenceFile?.trim()) {
        const fid = await core.openFile(task.sequenceFile);
        file = core.fileView(fid);
      }
      core.tasks.setActive(id);
      core.broadcastTasks();
      core.broadcastMetrics(core.metrics.view(id, core.engine.simulated));
      return { ok: true, activeTaskId: core.tasks.activeTaskId(), file };
    } catch (err) { return fail(err); }
  });

  ipc.handle(STATION_IPC.uiProfilesList, () => core.uiProfiles.list());
  ipc.handle(STATION_IPC.uiProfileSave, (_e, profile: Omit<UiProfile, 'updatedAt'> & { updatedAt?: number }) => {
    try {
      users.require('Configure.ConfigEngine');
      if (!profile || typeof profile.name !== 'string' || !profile.name.trim() || !Array.isArray(profile.widgets)) {
        throw new Error('UI profile requires a name and widget layout.');
      }
      core.uiProfiles.save(profile);
      core.broadcastUiProfiles();
      return { ok: true, profiles: core.uiProfiles.list() };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.uiProfileDelete, (_e, id: string) => {
    try {
      users.require('Configure.ConfigEngine');
      core.uiProfiles.delete(id);
      core.broadcastUiProfiles();
      return { ok: true, profiles: core.uiProfiles.list() };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.uiProfileExportProject, async (e, id: string) => {
    try {
      users.require('Configure.ConfigEngine');
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: 'Select Folder to Export Custom Operator UI', properties: ['openDirectory' as const, 'createDirectory' as const] };
      const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
      if (r.canceled || !r.filePaths[0]) return { ok: false };
      const outPath = core.uiProfiles.exportProject(id, r.filePaths[0]);
      return { ok: true, path: outPath };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.configSummary, () => core.configSummary());

  // ---- SPC Analytics ----
  ipc.handle(STATION_IPC.spcGet, (_e, filter?: { sequenceFile?: string; includeSimulated?: boolean }) => core.spc.summary(filter));
  ipc.handle(STATION_IPC.spcReset, () => {
    try {
      users.require('Configure.ConfigEngine');
      return { ok: true, spc: core.spc.reset() };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.spcExportCsv, async (e, filter?: { sequenceFile?: string; includeSimulated?: boolean }) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: 'Export SPC Analytics CSV', defaultPath: `station-spc-${new Date().toISOString().slice(0, 10)}.csv`, filters: [{ name: 'CSV Files', extensions: ['csv'] }] };
      const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
      if (r.canceled || !r.filePath) return { ok: false };
      await writeFile(r.filePath, core.spc.exportCsv(filter), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (err) { return fail(err); }
  });

  // ---- Time-Travel Trace & Golden Diff ----
  ipc.handle(STATION_IPC.tracesList, () => core.traces.list());
  ipc.handle(STATION_IPC.traceGet, (_e, id: string) => core.traces.get(id));
  ipc.handle(STATION_IPC.traceSetGolden, (_e, id: string, golden: boolean) => {
    try {
      const trace = core.traces.setGolden(id, golden);
      if (!trace) return { ok: false, error: 'Trace not found.' };
      return { ok: true, trace };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.traceDiff, (_e, goldenId: string, targetId: string) => {
    const g = core.traces.get(goldenId);
    const t = core.traces.get(targetId);
    if (!g || !t) return { error: 'One or both trace snapshots could not be found.' };
    return diffTraces(g, t);
  });
  ipc.handle(STATION_IPC.traceExport, async (e, id: string) => {
    try {
      const text = core.traces.exportTrace(id);
      if (!text) return { ok: false, error: 'Trace not found.' };
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: 'Export Execution Trace', defaultPath: `${id}.staftrace.json`, filters: [{ name: 'STAF Trace Bundle', extensions: ['json'] }] };
      const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts));
      if (r.canceled || !r.filePath) return { ok: false };
      await writeFile(r.filePath, text, 'utf8');
      return { ok: true, path: r.filePath };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.traceImport, async (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: 'Import Execution Trace (.staftrace.json)', properties: ['openFile' as const], filters: [{ name: 'STAF Trace Bundle', extensions: ['json'] }] };
      const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
      if (r.canceled || !r.filePaths[0]) return { ok: false };
      const text = await readFile(r.filePaths[0], 'utf8');
      return { ok: true, trace: core.traces.importTrace(text) };
    } catch (err) { return fail(err); }
  });

  // ---- Portable Test Distribution ----
  ipc.handle(STATION_IPC.distBuild, async (_e, req: TestDistributionRequest) => {
    try {
      const modelsDir = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'models');
      const result = await buildTestDistribution(req, {
        modelsDir,
        station: s.station(),
        configDir: core.env.path('Config'),
      });
      return { ok: true, result };
    } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.distVerify, (_e, distDir: string) => verifyDistributionIntegrity(distDir));
  ipc.handle(STATION_IPC.distLaunch, (_e, distDir: string, mode: 'production' | 'editor' = 'production') => {
    try {
      const tsenv = join(distDir, 'Station.tsenv');
      const args = ['--env', tsenv, ...(mode === 'production' ? ['--oi=production'] : [])];
      if (!app.isPackaged) args.unshift(app.getAppPath());
      const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true };
    } catch (err) { return fail(err); }
  });

  // ---- Live Web Station Monitor ----
  const webMonitor = new StationWebMonitor(core);
  app.once('before-quit', () => { void webMonitor.stop(); });
  ipc.handle(STATION_IPC.webMonitorStatus, () => webMonitor.status());
  ipc.handle(STATION_IPC.webMonitorStart, async (_e, opts?: WebMonitorOptions) => {
    try { return { ok: true, status: await webMonitor.start(opts) }; } catch (err) { return fail(err); }
  });
  ipc.handle(STATION_IPC.webMonitorStop, async () => {
    try { return { ok: true, status: await webMonitor.stop() }; } catch (err) { return fail(err); }
  });
}
