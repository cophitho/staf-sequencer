// Station IPC (Tasks 53-54): environments, localization, Tools menu, status bar data, the operator interface
// windows and their engine bridge. Every engine request goes through StationCore, which checks privileges.
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, type BrowserWindowConstructorOptions } from 'electron';
import { STATION_IPC, type ExecControl, type StartRequest, type StationResult, type ToolMenuItem } from '../../shared/ipc/station';
import type { MainServices } from '../services';
import { describeEnvironment, writeTsenv } from '../environments';
import { StationCore } from '../station-core';
import type { EngineBinding } from '../station-engine';
import { usersOf } from '../users';
import { startApiServer } from '../api-server';
import { openPath } from './doc';
import { engineHostOf } from '../engine-host';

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

/** `--oi`, `--oi=full` or `--oi=simple`: open an operator interface at startup. */
export function oiFromArgv(argv: readonly string[]): 'simple' | 'full' | null {
  const a = argv.find((x) => x === '--oi' || x.startsWith('--oi='));
  if (!a) return null;
  return a.endsWith('=simple') ? 'simple' : 'full';
}

/** The runtime-only package (its package.json has "sqVariant": "runtime") is the Operator Station. SQ_VARIANT overrides. */
export function isRuntimeVariant(): boolean {
  const env = process.env['SQ_VARIANT'];
  if (env) return env === 'runtime';
  try { return (JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { sqVariant?: string }).sqVariant === 'runtime'; } catch { return false; }
}

/** The operator interface main opens at startup instead of the Sequence Editor; null means the editor. */
export function startupOperatorInterface(argv: readonly string[] = process.argv): 'simple' | 'full' | null {
  return oiFromArgv(argv) ?? (isRuntimeVariant() ? 'full' : null);
}

export function openOperatorInterface(kind: 'simple' | 'full'): BrowserWindow {
  const opts: BrowserWindowConstructorOptions = {
    width: 1280, height: 800, minWidth: 400, minHeight: 400,
    title: kind === 'full' ? 'Test Sequencer Operator Interface' : 'Test Sequencer Simple Operator Interface',
    show: false,
    // The station-dark application background, so the first frame is not white.
    backgroundColor: '#363738',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  };
  const win = new BrowserWindow(opts);
  win.once('ready-to-show', () => win.show());
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(`${devUrl}/station/index.html?oi=${kind}`);
  else void win.loadFile(join(__dirname, '../renderer/station/index.html'), { query: { oi: kind } });
  return win;
}

export function registerStationHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const core = stationOf(s);
  const users = usersOf(s);
  core.subscribe((m) => s.broadcast(STATION_IPC.event, m));

  // The engine API listens on 127.0.0.1 unless <Config>/api.json says otherwise (Task 55).
  void startApiServer(core, users, { configDir: core.env.path('Config') }).catch((e) => console.warn(`Engine API not started: ${(e as Error).message}`));

  const oi = startupOperatorInterface();
  if (oi) app.whenReady().then(() => openOperatorInterface(oi)).catch(() => {});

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

  ipc.handle(STATION_IPC.openOi, (_e, kind: 'simple' | 'full') => { openOperatorInterface(kind === 'simple' ? 'simple' : 'full'); return { ok: true }; });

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
}
