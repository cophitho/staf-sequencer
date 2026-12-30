// The engine host in main: runs the engine in an Electron utility process (src/engine/host-entry.ts), so a
// hung or crashing code module cannot take the editor down. It implements the station lane's EngineBinding
// (send + onEvent). When the process dies it writes a crash log, reports the running executions as Aborted,
// restarts the engine and runs the registered crash recovery sequences (Task 31).
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import type { HostIn, HostOut } from '../engine/protocol';
import { CrashManager, type RecoveryOutcome } from '../engine/crash';
import type { StationDoc } from '../shared/model/doc';
import type { MainServices } from './services';
import { RESULTS_IPC } from '../shared/ipc/results';

/** The bit of a utility process the host uses (Electron's UtilityProcess fits; tests pass a fake). */
export interface ChildLike {
  postMessage(m: HostIn): void;
  on(ev: 'message', fn: (m: HostOut) => void): unknown;
  on(ev: 'exit', fn: (code: number | null) => void): unknown;
  kill(): boolean | void;
  readonly pid?: number;
}

export interface EngineHostOptions {
  dataDir: string;
  station(): StationDoc;
  fork?: () => Promise<ChildLike>;
  tempDir?: string;
  stationCallbacksPath?: string;
  frontEndCallbacksPath?: string;
  /** Result processing plug-in output (report paths, log lines) from the engine process. */
  onPluginOutput?(o: unknown): void;
  /** Restart after a crash (default true). */
  restart?: boolean;
}

/** Forks the bundled utility process entry (electron.vite.config.ts input "engineHost"). */
async function forkUtility(): Promise<ChildLike> {
  const { utilityProcess } = await import('electron');
  const child = utilityProcess.fork(join(__dirname, 'engineHost.js'), [], { serviceName: 'STAF Sequencer Engine', stdio: 'inherit' });
  return child as unknown as ChildLike;
}

export class EngineHost {
  readonly name = 'STAF Sequencer engine';
  readonly simulated = false;
  readonly crash: CrashManager;
  private child?: ChildLike;
  private starting?: Promise<ChildLike>;
  private listeners = new Set<(e: EngineEvent) => void>();
  private running = new Set<string>();
  private runFileWaiters = new Map<string, (r: { status: string; error?: { code: number; msg: string } }) => void>();
  private stopping = false;
  /** The crash marker of the previous session is checked once, at the first start. */
  private checkedPrevious = false;
  private n = 0;
  /** The last crash recovery outcome (shown by the UI). */
  lastRecovery?: RecoveryOutcome & { crashLog: string };

  constructor(private opts: EngineHostOptions) {
    this.crash = new CrashManager(opts.dataDir);
  }

  onEvent(cb: (e: EngineEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: EngineEvent): void {
    if (e.t === 'executionStarted') this.running.add(e.executionId);
    if (e.t === 'executionFinished') this.running.delete(e.executionId);
    for (const l of [...this.listeners]) { try { l(e); } catch { /* a listener never stops the host */ } }
  }

  /** Executions the engine reported as started and not yet finished. */
  runningExecutions(): string[] { return [...this.running]; }

  async send(req: EngineRequest): Promise<void> {
    const c = await this.ensure();
    c.postMessage({ k: 'req', req });
  }

  /** Starts the engine process (idempotent). A crash marker left by a previous session triggers recovery. */
  async ensure(): Promise<ChildLike> {
    if (this.child) return this.child;
    if (!this.starting) {
      this.starting = (async () => {
        const previous = this.checkedPrevious ? null : await this.crash.previousCrash();
        this.checkedPrevious = true;
        const c = await this.spawn();
        if (previous) void this.recover({ message: `The engine did not stop cleanly (process ${previous.pid}).` });
        return c;
      })().finally(() => { this.starting = undefined; });
    }
    return this.starting;
  }

  private async spawn(): Promise<ChildLike> {
    this.stopping = false;
    const c = await (this.opts.fork ?? forkUtility)();
    this.child = c;
    const ready = new Promise<void>((res) => {
      c.on('message', (m: HostOut) => {
        if (m.k === 'ready') res();
        this.onMessage(m);
      });
    });
    c.on('exit', (code) => { void this.onExit(c, code); });
    const station = this.opts.station();
    c.postMessage({
      k: 'init', dataDir: this.opts.dataDir, tempDir: this.opts.tempDir ?? join(tmpdir(), 'TestSequencer'), station,
      ...(this.opts.stationCallbacksPath ? { stationCallbacksPath: this.opts.stationCallbacksPath } : {}),
      ...(this.opts.frontEndCallbacksPath ? { frontEndCallbacksPath: this.opts.frontEndCallbacksPath } : {}),
    });
    await ready;
    await this.crash.markRunning({ pid: c.pid });
    return c;
  }

  private onMessage(m: HostOut): void {
    switch (m.k) {
      case 'event': this.emit(m.e); return;
      case 'pluginOutput': this.opts.onPluginOutput?.(m.o); return;
      case 'runFileDone': { const w = this.runFileWaiters.get(m.id); this.runFileWaiters.delete(m.id); w?.(m); return; }
      case 'fatal': this.emit({ t: 'error', message: `Engine failure: ${m.message}` }); return;
      default: return;
    }
  }

  private async onExit(c: ChildLike, code: number | null): Promise<void> {
    if (this.child !== c) return;
    this.child = undefined;
    for (const w of this.runFileWaiters.values()) w({ status: 'Error', error: { code: -17000, msg: 'The engine process exited.' } });
    this.runFileWaiters.clear();
    if (this.stopping) { await this.crash.markStopped(); return; }
    const lost = this.runningExecutions();
    for (const id of lost) this.emit({ t: 'executionFinished', executionId: id, status: 'Aborted', results: [] });
    this.emit({ t: 'output', message: `The engine process exited unexpectedly (code ${code}). Running executions were aborted.`, severity: 'error' });
    if (this.opts.restart === false) return;
    await this.recover({ message: 'The engine process exited unexpectedly.', exitCode: code, executions: lost });
  }

  /** Crash log, restart, then the registered recovery sequences in a fresh engine (no model, no user). */
  private async recover(info: { message: string; exitCode?: number | null; executions?: string[] }): Promise<void> {
    const crashLog = await this.crash.recordCrash(info);
    if (!this.child) await this.ensure();
    const out = await this.crash.runRecovery((path, sequence) => this.runFile(path, sequence));
    this.lastRecovery = { ...out, crashLog };
    if (out.ran.length || out.errors) {
      this.emit({
        t: 'output', severity: out.errors ? 'error' : 'info',
        message: out.errors
          ? `Crash recovery: ${out.errors} of ${out.ran.length} sequences reported errors. See ${out.logPath}.`
          : `Crash recovery: ran ${out.ran.length} sequence(s). Crash log: ${crashLog}.`,
      });
    }
  }

  /** Runs one sequence of a file on disk in the engine process (crash recovery). */
  async runFile(path: string, sequence: string): Promise<{ status: string; error?: { code: number; msg: string } }> {
    const c = await this.ensure();
    const id = `rf${++this.n}`;
    return new Promise((res) => {
      this.runFileWaiters.set(id, res);
      c.postMessage({ k: 'runFile', id, path, sequence });
    });
  }

  /** Graceful stop (app quit): terminate executions, then end the process and clear the crash marker. */
  async stop(): Promise<void> {
    const c = this.child;
    if (!c) return;
    this.stopping = true;
    c.postMessage({ k: 'stop' });
    await new Promise<void>((res) => {
      const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } res(); }, 6000);
      c.on('exit', () => { clearTimeout(t); res(); });
    });
    await this.crash.markStopped();
  }

  /** Kills the engine process (Abort All when a module hangs past terminate). */
  kill(): void { try { this.child?.kill(); } catch { /* gone */ } }
}

const hosts = new WeakMap<MainServices, EngineHost>();
const pluginWarningListeners = new Set<(o: { t: string; instanceId?: string; executionId?: string; level?: string; message: string }) => void>();

export function onEnginePluginWarning(fn: (o: { t: string; instanceId?: string; executionId?: string; level?: string; message: string }) => void): () => void {
  pluginWarningListeners.add(fn);
  return () => pluginWarningListeners.delete(fn);
}

/** The engine host for these services (created on first use). The agent and station lanes look this up. */
export function engineHostOf(s: MainServices): EngineHost {
  let h = hosts.get(s);
  if (!h) {
    h = new EngineHost({
      dataDir: s.dataDir,
      station: () => s.station(),
      onPluginOutput: (o) => {
        s.broadcast(RESULTS_IPC.output, o);
        const rec = o as { t?: string; instanceId?: string; executionId?: string; level?: string; message?: string } | null;
        if (rec && typeof rec.message === 'string' && (rec.t === 'error' || (rec.t === 'log' && rec.level === 'Warning'))) {
          for (const fn of pluginWarningListeners) {
            fn({ t: rec.t, instanceId: rec.instanceId, executionId: rec.executionId, level: rec.level, message: rec.message });
          }
        }
      },
    });
    hosts.set(s, h);
  }
  return h;
}
