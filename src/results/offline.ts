// Offline results (Task 51). `.tsqr` is our own raw results format: a gzip stream of JSON lines, one gzip
// member per line, so a file cut short by a crash still reads up to its last whole line. Lines:
//   {"t":"header","format":"tsqr","version":1,"fileId":..,"created":..,"clientFile":..,"modelType":..,"executionId":..}
//   {"t":"uutStart","info":UutInfo}             (on the fly)
//   {"t":"steps","socket":n,"records":[...]}     (on the fly)
//   {"t":"uut","uut":UutResult}                  (a finished UUT: the record the processors read)
//   {"t":"closed"}                               (the writer closed the file properly)
// The Offline Results plug-in writes these files; the Offline Results Processing Utility (OfflineProcessor)
// watches a folder and later runs them through a result processing configuration's plug-ins.
import { randomUUID } from 'node:crypto';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { constants, gunzipSync, gzipSync } from 'node:zlib';
import type { EngineEvent, ResultRecord, UutResult } from '../engine/contracts';
import {
  registerPluginFactory, ResultProcessor, type LogLevel, type PluginContext, type PluginInstance, type PluginOutput,
  type ResultPlugin, type ResultProcessingConfig, type UutInfo,
} from './plugins';

export const TSQR_EXT = '.tsqr';

export interface TsqrHeader {
  t: 'header'; format: 'tsqr'; version: 1; fileId: string; created: number;
  clientFile: string; modelType: PluginContext['modelType']; executionId: string; stationId?: string;
}

type Line =
  | TsqrHeader
  | { t: 'uutStart'; info: UutInfo }
  | { t: 'steps'; socket?: number; records: ResultRecord[] }
  | { t: 'uut'; uut: UutResult }
  | { t: 'closed' };

/** Appends lines to a .tsqr file, each as its own gzip member, flushed at once. */
export class TsqrWriter {
  uutCount = 0;
  private constructor(readonly path: string, readonly header: TsqrHeader) {}

  static async create(path: string, h: Omit<TsqrHeader, 't' | 'format' | 'version' | 'fileId'> & { fileId?: string }): Promise<TsqrWriter> {
    const header: TsqrHeader = { t: 'header', format: 'tsqr', version: 1, fileId: h.fileId ?? randomUUID(), ...h };
    const w = new TsqrWriter(path, header);
    await writeFile(path, gzipSync(`${JSON.stringify(header)}\n`));
    return w;
  }

  private async line(l: Line): Promise<void> { await appendFile(this.path, gzipSync(`${JSON.stringify(l)}\n`)); }
  uutStart(info: UutInfo) { return this.line({ t: 'uutStart', info }); }
  steps(records: ResultRecord[], socket?: number) { return this.line({ t: 'steps', socket, records }); }
  async uut(uut: UutResult) { this.uutCount++; await this.line({ t: 'uut', uut }); }
  close() { return this.line({ t: 'closed' }); }
}

export interface TsqrContent {
  header: TsqrHeader;
  /** Finished UUTs, in file order. */
  uuts: UutResult[];
  /** UUTs started on the fly but never finished (crash or abort): status Terminated, the steps that were written. */
  partial: UutResult[];
  closed: boolean;
}

/** Reads a .tsqr file or buffer. Tolerates a truncated tail (a crash while writing). */
export function readTsqr(buf: Uint8Array): TsqrContent {
  const text = gunzipSync(buf, { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
  const lines = text.split('\n');
  let header: TsqrHeader | null = null;
  const uuts: UutResult[] = [];
  const open = new Map<number, { info: UutInfo; records: ResultRecord[] }>();
  let closed = false;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let l: Line;
    try { l = JSON.parse(lines[i]) as Line; } catch { if (i === lines.length - 1) break; throw new Error(`Line ${i + 1} of the results file is damaged.`); }
    if (l.t === 'header') header = l;
    else if (l.t === 'uutStart') open.set(l.info.socket ?? 0, { info: l.info, records: [] });
    else if (l.t === 'steps') {
      const o = open.get(l.socket ?? 0) ?? { info: { serialNumber: '', socket: l.socket, startedAt: l.records[0]?.startedAt ?? 0 }, records: [] };
      o.records.push(...l.records);
      open.set(l.socket ?? 0, o);
    } else if (l.t === 'uut') { open.delete(l.uut.socket ?? 0); uuts.push(l.uut); }
    else if (l.t === 'closed') closed = true;
  }
  if (!header || header.format !== 'tsqr') throw new Error('This is not a Test Sequencer results (.tsqr) file.');
  const h = header;
  const partial = [...open.values()].map(({ info, records }) => ({
    executionId: h.executionId, serialNumber: info.serialNumber, socket: info.socket, batchSerialNumber: info.batchSerialNumber,
    status: 'Terminated' as const, startedAt: info.startedAt,
    durationMs: records.length ? Math.max(...records.map((r) => r.startedAt + r.durationMs)) - info.startedAt : 0,
    stationId: h.stationId ?? '', loginName: '', sequenceFile: h.clientFile, entryPoint: '', results: records,
  }));
  return { header: h, uuts, partial, closed };
}

export async function readTsqrFile(path: string): Promise<TsqrContent> { return readTsqr(await readFile(path)); }

// ---- the Offline Results plug-in ---------------------------------------------------------------

export interface OfflineOptions {
  /** Directory in Which to Store Result Files. */
  directory: string;
  /** Store Results as They are Generated (On-the-fly). */
  onTheFly: boolean;
  /** Limit the Number of UUTs per File (0 = one file per execution). */
  maxUutsPerFile: number;
  autoStartUtility: boolean;
  exitWhenDone: boolean;
  startMinimized: boolean;
}

export const defaultOfflineOptions = (): OfflineOptions => ({ directory: '', onTheFly: false, maxUutsPerFile: 0, autoStartUtility: false, exitWhenDone: false, startMinimized: false });
export const normalizeOfflineOptions = (o?: Partial<OfflineOptions> | null): OfflineOptions => ({ ...defaultOfflineOptions(), ...(o ?? {}) });

const stem = (p: string) => basename(p).replace(/\.[^.]*$/, '') || 'SequenceFile';
const pad = (n: number) => String(n).padStart(2, '0');

/** File Name Format: <ClientFile>[hh mm ss][m d yyyy].tsqr, numbered when the name is taken. */
export function offlineFileName(dir: string, clientFile: string, now: number): string {
  const d = new Date(now);
  const base = `${stem(clientFile)}[${pad(d.getHours())} ${pad(d.getMinutes())} ${pad(d.getSeconds())}][${d.getMonth() + 1} ${d.getDate()} ${d.getFullYear()}]`;
  let p = join(dir, `${base}${TSQR_EXT}`);
  for (let n = 2; existsSync(p); n++) p = join(dir, `${base}_${n}${TSQR_EXT}`);
  return p;
}

export class OfflineResultsPlugin implements ResultPlugin {
  readonly o: OfflineOptions;
  private w: TsqrWriter | null = null;
  /** Paths written, so the utility (or a test) can pick them up. */
  readonly files: string[] = [];

  constructor(private inst: PluginInstance<Partial<OfflineOptions>>, private stationId = '') { this.o = normalizeOfflineOptions(inst.options); }

  private async writer(ctx: PluginContext): Promise<TsqrWriter> {
    if (this.w && (this.o.maxUutsPerFile <= 0 || this.w.uutCount < this.o.maxUutsPerFile)) return this.w;
    if (this.w) await this.w.close();
    const dir = this.o.directory || join(ctx.tempDir, 'UnprocessedResults');
    await mkdir(dir, { recursive: true });
    const path = offlineFileName(dir, ctx.clientFile, ctx.now());
    this.w = await TsqrWriter.create(path, { created: ctx.now(), clientFile: ctx.clientFile, modelType: ctx.modelType, executionId: ctx.executionId, stationId: this.stationId });
    this.files.push(path);
    ctx.emit({ t: 'log', instanceId: this.inst.id, level: 'Info', message: `Writing offline results to ${path}` });
    return this.w;
  }

  async begin(ctx: PluginContext): Promise<void> { await this.writer(ctx); }
  async uutStart(ctx: PluginContext, info: UutInfo): Promise<void> { if (this.o.onTheFly) await (await this.writer(ctx)).uutStart(info); }
  async onTheFly(ctx: PluginContext, records: ResultRecord[], socket?: number): Promise<void> {
    if (this.o.onTheFly) await (await this.writer(ctx)).steps(records, socket);
  }
  async uutDone(ctx: PluginContext, uut: UutResult): Promise<void> { await (await this.writer(ctx)).uut(uut); }
  async end(): Promise<void> { if (this.w) { await this.w.close(); this.w = null; } }
}

registerPluginFactory<Partial<OfflineOptions>>({
  kind: 'offline',
  label: 'Offline Results File',
  defaultOutputName: 'Offline Results File',
  defaultOptions: () => defaultOfflineOptions(),
  summary: (o) => normalizeOfflineOptions(o).directory || '<Temp>/UnprocessedResults',
  create: (inst) => new OfflineResultsPlugin(inst),
  inlineOnly: true,
});

// ---- the Offline Results Processing Utility -------------------------------------------------------

export type DeleteMode = 'never' | 'immediately' | 'olderThanDays' | 'moreThanFiles';

export interface OfflineUtilitySettings {
  /** Folder the utility watches for .tsqr files (the inbox). */
  watchDir: string;
  /** Processed files move here (the outbox). Default: <watchDir>/Processed. */
  outboxDir: string;
  deleteProcessed: { mode: DeleteMode; days: number; files: number };
  filesSimultaneously: number;
  minLogLevel: LogLevel | 'Disable';
  /** Log file. Default: <watchDir>/OfflineResultsProcessing.log. */
  logFile: string;
  /** An unclosed file untouched this long is treated as abandoned and processed (TSR_FILE_CLOSED false). */
  abandonAfterMs: number;
  pollMs: number;
}

export const defaultUtilitySettings = (watchDir = ''): OfflineUtilitySettings => ({
  watchDir, outboxDir: '', deleteProcessed: { mode: 'never', days: 30, files: 1000 }, filesSimultaneously: 1,
  minLogLevel: 'Info', logFile: '', abandonAfterMs: 10 * 60_000, pollMs: 2000,
});

const LEVELS: Record<LogLevel, number> = { Debug: 0, Info: 1, Warning: 2, Error: 3, Fatal: 4 };

export interface OfflineStatus { watching: boolean; watchDir: string; processed: number; failed: number; queue: string[]; current: string[]; lastReports: string[] }

export class OfflineProcessor {
  private watcher: FSWatcher | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = new Set<string>();
  private scanning: Promise<void> | null = null;
  readonly status: OfflineStatus;

  constructor(
    public settings: OfflineUtilitySettings,
    private config: () => ResultProcessingConfig,
    private deps: { tempDir: string; now?: () => number; onEvent?: (o: PluginOutput | { t: 'status'; status: OfflineStatus }) => void } ,
  ) {
    this.status = { watching: false, watchDir: settings.watchDir, processed: 0, failed: 0, queue: [], current: [], lastReports: [] };
  }

  private get outbox(): string { return this.settings.outboxDir || join(this.settings.watchDir, 'Processed'); }
  private get logPath(): string { return this.settings.logFile || join(this.settings.watchDir, 'OfflineResultsProcessing.log'); }
  private now(): number { return this.deps.now ? this.deps.now() : Date.now(); }

  async log(level: LogLevel, message: string): Promise<void> {
    const min = this.settings.minLogLevel;
    if (min === 'Disable' || LEVELS[level] < LEVELS[min]) return;
    this.deps.onEvent?.({ t: 'log', level, message });
    try { await appendFile(this.logPath, `${new Date(this.now()).toISOString()} [${level}] ${message}\n`); } catch { /* the log never stops processing */ }
  }

  private emitStatus(): void { this.deps.onEvent?.({ t: 'status', status: { ...this.status, queue: [...this.status.queue], current: [...this.status.current] } }); }

  /** Runs one .tsqr file through the configured plug-ins; returns the reports written. */
  async processFile(path: string): Promise<string[]> {
    const content = await readTsqrFile(path);
    const h = content.header;
    const reports: string[] = [];
    const rp = new ResultProcessor(this.config, () => ({
      executionId: h.executionId, clientFile: h.clientFile, modelType: h.modelType, tempDir: this.deps.tempDir, now: () => h.created,
      tsr: { fileName: basename(path), fileId: h.fileId, closed: content.closed },
      emit: (o) => {
        if (o.t === 'report') reports.push(o.path);
        if (o.t === 'error') void this.log('Error', `${basename(path)}: ${o.message}`);
        this.deps.onEvent?.(o);
      },
    }));
    const ev: EngineEvent[] = [{ t: 'executionStarted', executionId: h.executionId, name: 'Offline', file: h.clientFile }];
    for (const u of [...content.uuts, ...content.partial]) {
      ev.push({ t: 'uutStarted', executionId: h.executionId, serialNumber: u.serialNumber, socket: u.socket, batchSerialNumber: u.batchSerialNumber, startedAt: u.startedAt });
      ev.push({ t: 'uutDone', executionId: h.executionId, uut: u });
    }
    ev.push({ t: 'executionFinished', executionId: h.executionId, status: content.closed ? 'Passed' : 'Terminated', results: [] });
    for (const e of ev) await rp.handle(e);
    await rp.idle();
    return reports;
  }

  private async ready(path: string): Promise<boolean> {
    try {
      const c = await readTsqrFile(path);
      if (c.closed) return true;
      const st = await stat(path);
      return this.now() - st.mtimeMs > this.settings.abandonAfterMs;
    } catch { return false; }
  }

  /** Processes every finished .tsqr file in the watch folder, N at a time. */
  scan(): Promise<void> {
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      try {
        await mkdir(this.settings.watchDir, { recursive: true });
        const names = (await readdir(this.settings.watchDir)).filter((n) => n.toLowerCase().endsWith(TSQR_EXT)).sort();
        const todo: string[] = [];
        for (const n of names) {
          const p = join(this.settings.watchDir, n);
          if (!this.busy.has(p) && (await this.ready(p))) todo.push(p);
        }
        this.status.queue = todo.map((p) => basename(p));
        this.emitStatus();
        const n = Math.max(1, this.settings.filesSimultaneously);
        for (let i = 0; i < todo.length; i += n) await Promise.all(todo.slice(i, i + n).map((p) => this.one(p)));
        await this.cleanOutbox();
      } finally {
        this.scanning = null;
      }
    })();
    return this.scanning;
  }

  private async one(path: string): Promise<void> {
    this.busy.add(path);
    this.status.current.push(basename(path));
    this.status.queue = this.status.queue.filter((q) => q !== basename(path));
    this.emitStatus();
    try {
      await this.log('Info', `Processing ${basename(path)}`);
      const reports = await this.processFile(path);
      this.status.processed++;
      this.status.lastReports = [...reports, ...this.status.lastReports].slice(0, 20);
      for (const r of reports) await this.log('Info', `Report: ${r}`);
      if (this.settings.deleteProcessed.mode === 'immediately') await unlink(path);
      else {
        await mkdir(this.outbox, { recursive: true });
        await rename(path, join(this.outbox, basename(path)));
      }
      await this.log('Info', `Done ${basename(path)}`);
    } catch (e) {
      this.status.failed++;
      await this.log('Error', `Could not process ${basename(path)}: ${(e as Error).message}`);
      try { await mkdir(join(this.settings.watchDir, 'Failed'), { recursive: true }); await rename(path, join(this.settings.watchDir, 'Failed', basename(path))); } catch { /* leave it */ }
    } finally {
      this.busy.delete(path);
      this.status.current = this.status.current.filter((c) => c !== basename(path));
      this.emitStatus();
    }
  }

  /** Delete Processed Files: older than N days, or keep at most N files in the outbox. */
  private async cleanOutbox(): Promise<void> {
    const d = this.settings.deleteProcessed;
    if (d.mode !== 'olderThanDays' && d.mode !== 'moreThanFiles') return;
    if (!existsSync(this.outbox)) return;
    const files = await Promise.all((await readdir(this.outbox)).filter((n) => n.endsWith(TSQR_EXT)).map(async (n) => ({ p: join(this.outbox, n), t: (await stat(join(this.outbox, n))).mtimeMs })));
    files.sort((a, b) => a.t - b.t);
    const drop = d.mode === 'olderThanDays' ? files.filter((f) => this.now() - f.t > d.days * 86_400_000) : files.slice(0, Math.max(0, files.length - d.files));
    for (const f of drop) { await unlink(f.p).catch(() => undefined); await this.log('Debug', `Deleted ${basename(f.p)}`); }
  }

  start(): void {
    if (this.status.watching) return;
    this.status.watching = true;
    this.status.watchDir = this.settings.watchDir;
    void mkdir(this.settings.watchDir, { recursive: true }).then(() => {
      try { this.watcher = watch(this.settings.watchDir, () => void this.scan()); } catch { /* polling covers it */ }
    });
    this.timer = setInterval(() => void this.scan(), Math.max(250, this.settings.pollMs));
    void this.log('Info', `Watching ${this.settings.watchDir}`);
    void this.scan();
    this.emitStatus();
  }

  async stop(): Promise<void> {
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.status.watching = false;
    await this.scanning;
    await this.log('Info', 'Stopped watching');
    this.emitStatus();
  }
}
