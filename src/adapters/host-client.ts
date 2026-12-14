// Adapter host processes (plan Global Constraints: length-prefixed JSON over stdio, never a network port).
// Code modules run in a child process so a hung or crashing module cannot take the engine down
// (Review Focus 4). One HostClient owns one process: it spawns it, pings it, kills it on Abort,
// and starts a fresh one on the next call after a crash.
//
// Frame: 4-byte little-endian length, then that many bytes of UTF-8 JSON.
// Engine -> host request:  {"id":1,"method":"call","params":{...}}
// Host -> engine response: {"id":1,"result":...} or {"id":1,"error":{"message":"...","code":-17000,"traceback":"..."}}
// Host -> engine request (API shim, Task 39): {"id":"h1","method":"ctx","params":{...},"for":1}; the engine answers
// with {"id":"h1","result":...}. "for" names the engine request the host is serving, so the right step answers.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterError } from '../engine/contracts';
import { killTree } from '../engine/win-process';

export const MAX_FRAME_BYTES = 256 * 1024 * 1024;

export function encodeFrame(msg: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

/** Splits a byte stream into JSON messages. */
export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: unknown[] = [];
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len > MAX_FRAME_BYTES) throw new Error(`Host frame of ${len} bytes is larger than the ${MAX_FRAME_BYTES} limit.`);
      if (this.buf.length < 4 + len) break;
      out.push(JSON.parse(this.buf.subarray(4, 4 + len).toString('utf8')));
      this.buf = this.buf.subarray(4 + len);
    }
    return out;
  }
}

export interface HostSpec {
  /** Shown in errors: "Python host", ".NET host". */
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string | undefined>;
  cwd?: string;
  /** How long the first ping may take. Default 15 s (a .NET host cold start can be slow). */
  startupTimeoutMs?: number;
}

export type HostRequestHandler = (method: string, params: unknown, forId: number | undefined) => Promise<unknown> | unknown;

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Tags the request with the execution it serves, so Abort can find the host (Global sessions). */
  executionId?: string;
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
  executionId?: string;
  cleanup(): void;
}

const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS_IN_WINDOW = 5;

export class HostClient {
  private proc: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private stderrTail: string[] = [];
  private crashTimes: number[] = [];
  /** Starts after the first one; a fresh process after a crash counts as a restart. */
  restarts = 0;
  private started = 0;
  private disposed = false;
  onRequest: HostRequestHandler | null = null;
  onStderr: ((text: string) => void) | null = null;

  constructor(readonly spec: HostSpec) {}

  get alive(): boolean {
    return !!this.proc && this.proc.exitCode === null && this.proc.signalCode === null && !this.proc.killed;
  }
  get pid(): number | undefined {
    return this.proc?.pid;
  }
  /** Executions with a request in flight on this host. */
  busyFor(executionId: string): boolean {
    for (const p of this.pending.values()) if (p.executionId === executionId) return true;
    return false;
  }
  get busy(): boolean {
    return this.pending.size > 0;
  }

  /** Spawns the process (if needed) and waits for the first ping. */
  async ensureStarted(): Promise<void> {
    if (this.disposed) throw new AdapterError(`The ${this.spec.name} was closed.`);
    if (this.alive) return this.starting ?? undefined;
    if (this.starting) return this.starting;
    const now = Date.now();
    this.crashTimes = this.crashTimes.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.crashTimes.length >= MAX_RESTARTS_IN_WINDOW) {
      throw new AdapterError(`The ${this.spec.name} stopped ${this.crashTimes.length} times in a minute and was not restarted. ${this.tail()}`.trim());
    }
    if (this.started > 0) this.restarts++;
    this.started++;
    this.starting = this.spawn().finally(() => { this.starting = null; });
    return this.starting;
  }

  private spawn(): Promise<void> {
    const { command, args, env, cwd } = this.spec;
    let proc: ChildProcess;
    try {
      proc = spawn(command, args, {
        cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      });
    } catch (e) {
      return Promise.reject(new AdapterError(`Could not start the ${this.spec.name}: ${(e as Error).message}`));
    }
    this.proc = proc;
    this.stderrTail = [];
    const decoder = new FrameDecoder();
    proc.stdout!.on('data', (chunk: Buffer) => {
      let msgs: unknown[];
      try { msgs = decoder.push(chunk); } catch (e) { this.fail(proc, (e as Error).message); return; }
      for (const m of msgs) this.onMessage(m as Record<string, unknown>);
    });
    proc.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.stderrTail.push(text);
      if (this.stderrTail.length > 40) this.stderrTail.shift();
      this.onStderr?.(text);
    });
    proc.stdin!.on('error', () => { /* the exit handler reports it */ });
    const spawnError = new Promise<never>((_, reject) => {
      proc.once('error', (e) => reject(new AdapterError(`Could not start the ${this.spec.name} (${command}): ${e.message}`)));
    });
    spawnError.catch(() => {});
    proc.once('exit', (code, signal) => this.onExit(proc, code, signal));
    const timeout = this.spec.startupTimeoutMs ?? 15_000;
    return Promise.race([this.send('ping', {}, { timeoutMs: timeout }).then(() => undefined), spawnError]);
  }

  private tail(): string {
    const t = this.stderrTail.join('').trim();
    return t ? t.split('\n').slice(-12).join('\n') : '';
  }

  private onExit(proc: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.proc !== proc) return;
    this.proc = null;
    if (!this.disposed && this.pending.size > 0) this.crashTimes.push(Date.now());
    const how = signal ? `signal ${signal}` : `exit code ${code}`;
    const tail = this.tail();
    this.rejectAll(new AdapterError(`The ${this.spec.name} stopped unexpectedly (${how}).${tail ? `\n${tail}` : ''}`));
  }

  private fail(proc: ChildProcess, why: string): void {
    if (this.proc !== proc) return;
    this.proc = null;
    killTree(proc);
    this.rejectAll(new AdapterError(`The ${this.spec.name} sent a bad message: ${why}`));
  }

  private rejectAll(e: Error, onlyExecution?: string): void {
    for (const [id, p] of this.pending) {
      if (onlyExecution && p.executionId !== onlyExecution) continue;
      this.pending.delete(id);
      p.cleanup();
      p.reject(e);
    }
  }

  private onMessage(m: Record<string, unknown>): void {
    if (typeof m.method === 'string' && m.id !== undefined) {
      void this.answerHost(m);
      return;
    }
    const id = m.id as number;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    p.cleanup();
    if (m.error) {
      const err = m.error as { message?: string; code?: number; traceback?: string };
      const msg = [err.message ?? 'The module raised an error.', err.traceback ? err.traceback.trimEnd() : ''].filter(Boolean).join('\n');
      p.reject(new AdapterError(msg, typeof err.code === 'number' ? err.code : -17000));
    } else p.resolve(m.result);
  }

  private async answerHost(m: Record<string, unknown>): Promise<void> {
    const reply = (body: Record<string, unknown>): void => {
      if (this.alive) this.proc!.stdin!.write(encodeFrame({ id: m.id, ...body }));
    };
    if (!this.onRequest) { reply({ error: { message: `The engine does not answer "${String(m.method)}".` } }); return; }
    try {
      reply({ result: (await this.onRequest(String(m.method), m.params, m.for as number | undefined)) ?? null });
    } catch (e) {
      reply({ error: { message: (e as Error).message } });
    }
  }

  private send(method: string, params: unknown, opts: RequestOptions = {}): Promise<unknown> {
    const proc = this.proc;
    if (!proc) return Promise.reject(new AdapterError(`The ${this.spec.name} is not running.`));
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = (): void => {
        // Abort: the module may be stuck in native code or an endless loop, so the only safe move is to kill.
        this.kill(`The step was aborted. The ${this.spec.name} was stopped.`);
      };
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      this.pending.set(id, { resolve, reject, executionId: opts.executionId, cleanup });
      if (opts.timeoutMs) {
        timer = setTimeout(() => {
          this.kill(`The ${this.spec.name} did not answer within ${opts.timeoutMs} ms and was stopped.`);
        }, opts.timeoutMs);
      }
      if (opts.signal) {
        if (opts.signal.aborted) { queueMicrotask(onAbort); }
        else opts.signal.addEventListener('abort', onAbort, { once: true });
      }
      proc.stdin!.write(encodeFrame({ id, method, params }));
    });
  }

  /** Sends a request, starting (or restarting) the process first. */
  async request(method: string, params: unknown, opts: RequestOptions = {}): Promise<unknown> {
    if (opts.signal?.aborted) throw new AdapterError('The step was aborted before the module was called.');
    await this.ensureStarted();
    return this.send(method, params, opts);
  }

  /** Health check: round-trip time in ms. Rejects if the host does not answer in time. */
  async ping(timeoutMs = 2000): Promise<number> {
    const t0 = performance.now();
    await this.request('ping', {}, { timeoutMs });
    return performance.now() - t0;
  }

  /** Kills the process now and fails every request in flight. The next request starts a fresh process. */
  kill(reason = `The ${this.spec.name} was stopped.`): void {
    const proc = this.proc;
    this.proc = null;
    this.starting = null;
    if (proc && proc.exitCode === null) {
      try { killTree(proc); } catch { /* already gone */ }
    }
    this.rejectAll(new AdapterError(reason));
  }

  /** Stops the process for good. */
  dispose(): void {
    this.disposed = true;
    this.kill(`The ${this.spec.name} was closed.`);
  }
}

/**
 * Host processes by key. Adapters choose keys that encode their sharing rule: one per execution,
 * per thread, per interpreter session, or one global host. Abort kills every host serving that execution.
 */
export class HostPool {
  private hosts = new Map<string, { client: HostClient; owner?: string }>();

  constructor(private makeSpec: (key: string) => HostSpec) {}

  /** `owner` ties the host's lifetime to an execution (unload kills it). Omit for shared hosts. */
  get(key: string, owner?: string): HostClient {
    let h = this.hosts.get(key);
    if (!h) {
      h = { client: new HostClient(this.makeSpec(key)), owner };
      this.hosts.set(key, h);
    }
    return h.client;
  }

  peek(key: string): HostClient | undefined {
    return this.hosts.get(key)?.client;
  }

  entries(): [string, HostClient][] {
    return [...this.hosts].map(([k, v]) => [k, v.client]);
  }

  /** Abort: kill hosts owned by the execution and any shared host busy on its behalf. */
  abort(executionId: string): void {
    for (const { client, owner } of this.hosts.values()) {
      if (owner === executionId || client.busyFor(executionId)) client.kill(`The execution was aborted. The ${client.spec.name} was stopped.`);
    }
  }

  /** End of an execution: dispose the hosts it owns. Shared hosts stay. */
  release(executionId: string): void {
    for (const [key, h] of this.hosts) {
      if (h.owner === executionId) {
        h.client.dispose();
        this.hosts.delete(key);
      }
    }
  }

  delete(key: string): void {
    this.hosts.get(key)?.client.dispose();
    this.hosts.delete(key);
  }

  disposeAll(): void {
    for (const h of this.hosts.values()) h.client.dispose();
    this.hosts.clear();
  }
}

// ---- where the hosts live ------------------------------------------------------------------------

let hostsDirOverride: string | null = null;
export function setHostsDir(dir: string | null): void {
  hostsDirOverride = dir;
}

/** The `hosts/` folder: SQ_HOSTS_DIR, then next to the app sources (dev and tests), then the packaged resources. */
export function hostsDir(): string {
  if (hostsDirOverride) return hostsDirOverride;
  if (process.env.SQ_HOSTS_DIR) return process.env.SQ_HOSTS_DIR;
  const candidates: string[] = [];
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    candidates.push(resolve(here, '../../hosts'), resolve(here, '../../../hosts'));
  } catch { /* bundled as CJS */ }
  candidates.push(resolve(process.cwd(), 'hosts'));
  const res = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (res) candidates.push(join(res, 'hosts'));
  return candidates.find((c) => existsSync(join(c, 'python-host'))) ?? candidates[candidates.length - 1];
}

/** How to run a Node script host: plain node in tests and the CLI, Electron's own binary in node mode in the app. */
export function nodeCommand(): { command: string; env: Record<string, string> } {
  if (process.versions.electron) return { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
  return { command: process.execPath, env: {} };
}
