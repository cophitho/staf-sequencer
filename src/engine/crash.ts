// Crash recovery (Task 31, Crash_Recovery_for_TestStand_Applications.txt, Registering_a_Crash_Recovery_Sequence.txt).
// The host marks the engine as running while it is alive; when the engine process dies (or the app is
// killed) the marker survives, so the next start knows it crashed. A crash writes a crash log (the newest 100
// are kept), then the registered recovery sequences run in registration order, in a fresh engine with no
// process model and no logged-in user, to put hardware back into a safe state. Their errors go to a
// recovery log (the newest 100 entries), whose path the UI shows.
import { mkdir, readdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface RecoveryRegistration { id: string; file: string; sequence: string }
export interface CrashInfo { message: string; stack?: string; executions?: string[]; exitCode?: number | null; at?: number }
export type RecoveryRunner = (file: string, sequence: string) => Promise<{ status: string; error?: { code: number; msg: string } }>;
export interface RecoveryOutcome { ran: { id: string; file: string; sequence: string; status: string; error?: string }[]; logPath: string; errors: number }

const KEEP = 100;

export class CrashManager {
  readonly logDir: string;
  readonly stateDir: string;
  constructor(readonly dataDir: string) {
    this.logDir = join(dataDir, 'CrashLogs');
    this.stateDir = join(dataDir, 'CrashRecovery');
  }

  private get regPath() { return join(this.stateDir, 'registered.json'); }
  private get markerPath() { return join(this.stateDir, 'engine-running.json'); }
  get recoveryLogPath() { return join(this.logDir, 'CrashRecovery.log'); }

  async registered(): Promise<RecoveryRegistration[]> {
    try { return JSON.parse(await readFile(this.regPath, 'utf8')) as RecoveryRegistration[]; } catch { return []; }
  }

  /** Engine.RegisterSequenceToExecuteOnCrash: returns the id to unregister with. */
  async register(file: string, sequence: string): Promise<string> {
    const list = await this.registered();
    const id = randomUUID();
    list.push({ id, file, sequence });
    await mkdir(this.stateDir, { recursive: true });
    await writeFile(this.regPath, JSON.stringify(list, null, 2));
    return id;
  }

  async unregister(id: string): Promise<boolean> {
    const list = await this.registered();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return false;
    await mkdir(this.stateDir, { recursive: true });
    await writeFile(this.regPath, JSON.stringify(next, null, 2));
    return true;
  }

  /** Called when the engine starts; a marker still present at the next start means it did not stop cleanly. */
  async markRunning(info: { pid?: number } = {}): Promise<void> {
    await mkdir(this.stateDir, { recursive: true });
    await writeFile(this.markerPath, JSON.stringify({ pid: info.pid ?? process.pid, since: Date.now() }));
  }

  async markStopped(): Promise<void> { await rm(this.markerPath, { force: true }); }

  /** The marker of an engine that never stopped (a crash or a killed process), or null. */
  async previousCrash(): Promise<{ pid: number; since: number } | null> {
    try { return JSON.parse(await readFile(this.markerPath, 'utf8')) as { pid: number; since: number }; } catch { return null; }
  }

  /** Writes a crash log and prunes old ones (the newest 100 are kept). Returns its path. */
  async recordCrash(info: CrashInfo): Promise<string> {
    await mkdir(this.logDir, { recursive: true });
    const at = info.at ?? Date.now();
    const path = join(this.logDir, `crash-${new Date(at).toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.log`);
    const body = [
      `Test Sequencer engine crash`, `Time: ${new Date(at).toISOString()}`,
      ...(info.exitCode !== undefined ? [`Exit code: ${info.exitCode}`] : []),
      `Message: ${info.message}`,
      ...(info.executions?.length ? [`Running executions: ${info.executions.join(', ')}`] : []),
      ...(info.stack ? ['', info.stack] : []), '',
    ].join('\n');
    await writeFile(path, body);
    const logs = (await readdir(this.logDir)).filter((f) => f.startsWith('crash-') && f.endsWith('.log')).sort();
    for (const old of logs.slice(0, Math.max(0, logs.length - KEEP))) await rm(join(this.logDir, old), { force: true });
    return path;
  }

  /** Runs the registered recovery sequences in order; errors land in the recovery log (newest 100 entries). */
  async runRecovery(run: RecoveryRunner): Promise<RecoveryOutcome> {
    const out: RecoveryOutcome = { ran: [], logPath: this.recoveryLogPath, errors: 0 };
    const entries: string[] = [];
    for (const r of await this.registered()) {
      let status = 'Error';
      let error: string | undefined;
      try {
        const res = await run(r.file, r.sequence);
        status = res.status;
        if (res.error) error = `${res.error.code}: ${res.error.msg}`;
      } catch (e) { error = (e as Error).message; }
      if (error || status === 'Error') {
        out.errors++;
        entries.push(`${new Date().toISOString()}\t${r.file}\t${r.sequence}\t${error ?? status}`);
      }
      out.ran.push({ id: r.id, file: r.file, sequence: r.sequence, status, ...(error ? { error } : {}) });
    }
    if (entries.length) {
      await mkdir(this.logDir, { recursive: true });
      await appendFile(this.recoveryLogPath, entries.join('\n') + '\n');
      const lines = (await readFile(this.recoveryLogPath, 'utf8')).split('\n').filter(Boolean);
      if (lines.length > KEEP) await writeFile(this.recoveryLogPath, lines.slice(-KEEP).join('\n') + '\n');
    }
    return out;
  }
}
