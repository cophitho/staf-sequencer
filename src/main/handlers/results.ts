// Results IPC (Tasks 48-51): result processing settings, report save/read, Database Viewer operations,
// the Offline Results Processing Utility, window.sq.run (start and control executions of open documents),
// and the Incomplete Executions question on quit.
//
// Engine: the engine lane's binding (MainServices.engineBinding) when set; until then a LocalEngineHost
// (src/results/engine-host.ts) runs the engine lane's Engine in this process.
//
// Two ways plug-ins run, never both for one execution:
//   - the engine lane's Engine calls them itself through src/engine/plugins.ts (registerWithEngine below,
//     configuration sent with { t: 'setResultProcessing' });
//   - a binding marked simulated (the station lane's SimulatedEngine) runs no plug-ins, so main feeds its
//     events to a ResultProcessor here.
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';
import type { EngineEvent, EngineRequest, UutResult } from '../../engine/contracts';
import { connect, type QueryResult } from '../../results/db/dbms/index';
import { defaultDatabaseOptions, type DatabaseOptions, activeSchema, normalizeDatabaseOptions } from '../../results/db/options';
import { browseTable, createDefaultTables, plainRows, runSql, toCsv, withConnection } from '../../results/db/viewer';
import { LocalEngineHost } from '../../results/engine-host';
import { registerWithEngine, setPluginHost, toEngineConfig } from '../../results/engine-plugins';
import { OfflineProcessor, type OfflineUtilitySettings } from '../../results/offline';
import { activeConfig, pluginFactories, pluginFactory, ResultProcessor, type PluginOutput, type ResultProcessingConfig, type ResultProcessingSettings } from '../../results/plugins';
import { readReportFile } from '../../results/read-report';
import { formatExt, normalizeReportOptions, type ReportOptions } from '../../results/report/options';
import { writeReportFile } from '../../results/report/plugin';
import { loadSettings, saveSettings, type StoredResultsSettings } from '../../results/settings-store';
import { RESULTS_IPC as C, RUN_IPC, type Ok, type QuitChoice, type RunControl, type RunStart, type TableView } from '../../shared/ipc/results';
import type { MainServices } from '../services';

const err = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });
const table = (r: Parameters<typeof plainRows>[0] & { total?: number; changes?: number }): TableView => {
  const p = plainRows(r);
  return { columns: p.columns, rows: p.rows.map((row) => row.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v))), total: r.total, changes: r.changes };
};

type Binding = NonNullable<MainServices['engineBinding']>;

/** Toolbar and Debug menu actions -> engine requests. */
export function controlRequest(id: string | null, action: RunControl, threadId?: number): EngineRequest | null {
  switch (action) {
    case 'breakAll': case 'resumeAll': case 'terminateAll': case 'abortAll': return { t: action };
    default: break;
  }
  if (!id) return null;
  switch (action) {
    case 'break': return { t: 'pause', executionId: id };
    case 'resume': return { t: 'resume', executionId: id };
    case 'terminate': case 'abort': return { t: action, executionId: id };
    case 'stepInto': case 'stepOver': case 'stepOut': return { t: action, executionId: id, ...(threadId !== undefined ? { threadId } : {}) };
    default: return null;
  }
}

export function registerResultsHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const tempDir = join(tmpdir(), 'TestSequencer');
  let settings: StoredResultsSettings = loadSettings(s.dataDir);
  const emit = (o: PluginOutput & { executionId?: string }) => s.broadcast(C.output, o);
  setPluginHost({ tempDir, emit });
  registerWithEngine();

  // ---- engine binding: the engine lane's (MainServices.engineBinding) when set, else our local host ----
  let bound: Binding | undefined;
  let unbind: (() => void) | undefined;
  let fallback: ResultProcessor | undefined;
  let local: LocalEngineHost | undefined;
  const listeners = new Set<(e: EngineEvent) => void>();
  const config = (): ResultProcessingConfig => activeConfig(settings.processing);
  const effectiveConfig = (): ResultProcessingConfig =>
    settings.processing.disabled ? { ...config(), instances: [] } : config();
  const pushConfig = () => {
    if (bound && !bound.simulated) void bound.send({ t: 'setResultProcessing', config: toEngineConfig(config(), !!settings.processing.disabled) });
  };
  const bind = (): Binding => {
    const b: Binding = s.engineBinding ?? (local ??= new LocalEngineHost({ station: s.station(), stationId: hostname() }));
    if (b === bound) return b;
    unbind?.();
    bound = b;
    fallback = b.simulated
      ? new ResultProcessor(effectiveConfig, (e) => ({ executionId: e.executionId, clientFile: 'file' in e ? e.file : '', modelType: 'Sequential', tempDir, now: () => Date.now(), emit: (o) => emit({ ...o, executionId: e.executionId }) }))
      : undefined;
    unbind = b.onEvent((e: EngineEvent) => {
      s.broadcast(RUN_IPC.event, e);
      for (const l of [...listeners]) l(e);
      if (fallback) void fallback.handle(e).catch((x: unknown) => emit({ t: 'log', level: 'Error', message: (x as Error).message }));
    });
    pushConfig();
    return b;
  };
  bind();

  // ---- settings ----
  ipc.handle(C.settings, () => { bind(); return { ...settings, tempDir }; });
  ipc.handle(C.setProcessing, async (_e, p: ResultProcessingSettings): Promise<Ok> => {
    try {
      settings = { ...settings, processing: p };
      await saveSettings(s.dataDir, settings);
      pushConfig();
      return { ok: true };
    } catch (e) { return { ok: false, ...err(e) }; }
  });
  ipc.handle(C.factories, () => pluginFactories().map((f) => ({ kind: f.kind, label: f.label, defaultOutputName: f.defaultOutputName, inlineOnly: !!f.inlineOnly })));
  ipc.handle(C.summaries, (_e, list: { id: string; kind: string; options: unknown }[]) =>
    Object.fromEntries(list.map((i) => { try { return [i.id, pluginFactory(i.kind)?.summary(i.options) ?? '']; } catch { return [i.id, '']; } })));

  // ---- reports ----
  ipc.handle(C.saveReport, async (_e, uuts: UutResult[], o: ReportOptions, path?: string) => {
    try {
      const opts = normalizeReportOptions(o);
      let p = path;
      if (!p) {
        const w = s.getWindow();
        const ext = formatExt(opts.format);
        const r = w ? await dialog.showSaveDialog(w, { title: 'Save Report As', defaultPath: `report.${ext}`, filters: [{ name: 'Report', extensions: [ext] }] })
          : await dialog.showSaveDialog({ title: 'Save Report As', defaultPath: `report.${ext}` });
        if (r.canceled || !r.filePath) return null;
        p = r.filePath;
      }
      const written = await writeReportFile(p, uuts, opts);
      return { path: written.path };
    } catch (e) { return err(e); }
  });
  ipc.handle(C.readReport, async (_e, path?: string) => {
    try {
      let p = path;
      if (!p) {
        const r = await dialog.showOpenDialog({ title: 'Open Report', properties: ['openFile'], filters: [{ name: 'Reports', extensions: ['xml', 'html', 'htm', 'txt'] }] });
        if (r.canceled || !r.filePaths[0]) return null;
        p = r.filePaths[0];
      }
      return await readReportFile(p);
    } catch (e) { return err(e); }
  });
  ipc.handle(C.openPath, async (_e, p: string, reveal?: boolean): Promise<Ok> => {
    if (typeof p !== 'string' || !p) return { ok: false, error: 'No path.' };
    if (reveal) { shell.showItemInFolder(p); return { ok: true }; }
    const msg = await shell.openPath(p);
    return msg ? { ok: false, error: msg } : { ok: true };
  });
  ipc.handle(C.browse, async (_e, kind: 'folder' | 'file' | 'saveFile', title?: string, extensions?: string[]) => {
    const filters = extensions?.length ? [{ name: 'Files', extensions }] : undefined;
    if (kind === 'saveFile') { const r = await dialog.showSaveDialog({ title, filters }); return r.canceled ? null : r.filePath ?? null; }
    const r = await dialog.showOpenDialog({ title, filters, properties: [kind === 'folder' ? 'openDirectory' : 'openFile', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });

  // ---- Database Viewer ----
  ipc.handle(C.dbTest, async (_e, link: string): Promise<Ok> => {
    try { const c = await connect(link); await c.close(); return { ok: true }; } catch (e) { return { ok: false, ...err(e) }; }
  });
  ipc.handle(C.dbTables, async (_e, link: string) => { try { return await withConnection(link, (c) => c.listTables()); } catch (e) { return err(e); } });
  ipc.handle(C.dbCreate, async (_e, link: string, o?: Partial<DatabaseOptions>) => {
    try {
      const schema = activeSchema(normalizeDatabaseOptions({ ...defaultDatabaseOptions(), ...(o ?? {}) }));
      return { created: await withConnection(link, (c) => createDefaultTables(c, schema)) };
    } catch (e) { return err(e); }
  });
  ipc.handle(C.dbBrowse, async (_e, link: string, t: string, limit: number, offset: number) => {
    try { return table(await withConnection(link, (c) => browseTable(c, t, limit, offset))); } catch (e) { return err(e); }
  });
  ipc.handle(C.dbSql, async (_e, link: string, sql: string) => {
    try { return table(await withConnection(link, (c) => runSql(c, sql))); } catch (e) { return err(e); }
  });
  ipc.handle(C.dbCsv, async (_e, link: string, src: { table?: string; sql?: string }, path?: string) => {
    try {
      let p = path;
      if (!p) {
        const r = await dialog.showSaveDialog({ title: 'Export to CSV', defaultPath: `${src.table ?? 'query'}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] });
        if (r.canceled || !r.filePath) return null;
        p = r.filePath;
      }
      const rows = await withConnection<QueryResult>(link, (c) => (src.table ? browseTable(c, src.table, 1_000_000, 0) : runSql(c, src.sql ?? '')));
      await writeFile(p, toCsv(rows));
      return { path: p };
    } catch (e) { return err(e); }
  });

  // ---- Offline Results Processing Utility ----
  const offlineConfig = (): ResultProcessingConfig =>
    settings.processing.configs.find((c) => c.purpose === 'offline') ?? { name: 'offline', purpose: 'offline', instances: [] };
  let offline = new OfflineProcessor(settings.offlineUtility, offlineConfig, { tempDir, onEvent: (e) => s.broadcast(C.offlineEvent, e) });
  ipc.handle(C.offlineStatus, () => offline.status);
  ipc.handle(C.offlineSettings, async (_e, u: OfflineUtilitySettings): Promise<Ok> => {
    try {
      const was = offline.status.watching;
      await offline.stop();
      settings = { ...settings, offlineUtility: u };
      await saveSettings(s.dataDir, settings);
      offline = new OfflineProcessor(u, offlineConfig, { tempDir, onEvent: (e) => s.broadcast(C.offlineEvent, e) });
      if (was) offline.start();
      return { ok: true };
    } catch (e) { return { ok: false, ...err(e) }; }
  });
  ipc.handle(C.offlineStart, (): Ok => { offline.start(); return { ok: true }; });
  ipc.handle(C.offlineStop, async (): Promise<Ok> => { await offline.stop(); return { ok: true }; });
  ipc.handle(C.offlineProcess, async (_e, path?: string) => {
    try {
      if (path) return { reports: await offline.processFile(path) };
      const before = offline.status.lastReports.length;
      await offline.scan();
      return { reports: offline.status.lastReports.slice(0, Math.max(0, offline.status.lastReports.length - before)) };
    } catch (e) { return err(e); }
  });

  // ---- window.sq.run ----
  ipc.handle(RUN_IPC.info, () => { const b = bind(); return { available: true, name: b.name, simulated: b.simulated }; });
  ipc.handle(RUN_IPC.send, async (_e, req: EngineRequest): Promise<Ok> => {
    try { await bind().send(req); return { ok: true }; } catch (e) { return { ok: false, ...err(e) }; }
  });
  ipc.handle(RUN_IPC.control, async (_e, id: string | null, action: RunControl, threadId?: number): Promise<Ok> => {
    const req = controlRequest(id, action, threadId);
    if (!req) return { ok: false, error: 'Select an execution first.' };
    try { await bind().send(req); return { ok: true }; } catch (e) { return { ok: false, ...err(e) }; }
  });
  ipc.handle(RUN_IPC.start, async (_e, r: RunStart) => {
    try {
      const doc = s.store.get(r.docId);
      const file = { ...doc, path: s.store.pathOf(r.docId) ?? doc.path };
      const b = bind();
      const requestId = `run-${randomUUID()}`;
      const started = new Promise<{ executionId: string } | { error: string }>((resolve) => {
        const timer = setTimeout(() => { listeners.delete(l); resolve({ error: 'The engine did not start the execution.' }); }, 5000);
        const l = (e: EngineEvent) => {
          if (e.t === 'executionStarted' && e.requestId === requestId) { clearTimeout(timer); listeners.delete(l); resolve({ executionId: e.executionId }); }
          else if (e.t === 'error') { clearTimeout(timer); listeners.delete(l); resolve({ error: e.message }); }
        };
        listeners.add(l);
      });
      if (!b.simulated) void b.send({ t: 'setStation', station: s.station() });
      // Not awaited: the engine may resolve start only when the run ends.
      void Promise.resolve(b.send({
        t: 'start', file, sequence: r.sequence ?? 'MainSequence', requestId, station: s.station(),
        ...(r.entryPoint ? { entryPoint: r.entryPoint, modelPath: r.model } : { modelPath: null }),
        ...(r.breakOnFirstStep ? { breakOnFirstStep: true } : {}),
        ...(r.stepIds?.length ? { interactive: { stepIds: r.stepIds, ...(r.loopCount ? { loopCount: r.loopCount } : {}) } } : {}),
      })).catch(() => undefined);
      return await started;
    } catch (e) { return err(e); }
  });

  // ---- Incomplete Executions on quit ----
  let running = 0;
  let allowQuit = false;
  let asking = false;
  ipc.handle(C.setRunning, (_e, n: number) => { running = Math.max(0, Number(n) || 0); });
  const ask = (ev: { preventDefault(): void }) => {
    if (allowQuit || running <= 0) return;
    ev.preventDefault();
    if (asking) return;
    asking = true;
    s.broadcast(C.quitRequest, { running });
  };
  app.on('before-quit', ask);
  app.on('browser-window-created', (_e, w: BrowserWindow) => w.on('close', ask));
  for (const w of BrowserWindow.getAllWindows()) w.on('close', ask);
  ipc.handle(C.quitAnswer, async (_e, choice: QuitChoice) => {
    asking = false;
    if (choice === 'cancel') return;
    try { await bind().send({ t: choice === 'abort' ? 'abortAll' : 'terminateAll' }); } catch { /* quitting anyway */ }
    allowQuit = true;
    app.quit();
  });
}
