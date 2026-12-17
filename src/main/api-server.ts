// The engine API server (Task 55): gRPC testsequencer.v1 (proto/testsequencer.v1.proto) over StationCore.
// Local 127.0.0.1 by default; remote stations opt in through <Config>/api.json and always use mutual TLS.
// Every call runs as the session's user (Users.Login) and goes through the same privilege checks as the app.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { Measurement, ResultRecord, UutResult } from '../engine/contracts';
import type { ExecutionView, FileView, StationMessage } from '../shared/ipc/station';
import { PrivilegeError } from '../shared/users/enforce';
import type { StationCore } from './station-core';
import type { UserManager } from './users';

export const API_VERSION = 'testsequencer.v1';
export const DEFAULT_PORT = 50411;

export interface ApiConfig {
  /** Local listener; default true on 127.0.0.1:50411. */
  enabled?: boolean;
  host?: string;
  port?: number;
  /** Remote listener: opt-in, mutual TLS only. */
  remote?: { enabled: boolean; host?: string; port?: number; caCert: string; serverCert: string; serverKey: string };
}

export interface ApiServerOptions {
  configDir?: string;
  config?: ApiConfig;
  version?: string;
  protoPath?: string;
}

/** Finds the proto: SQ_PROTO_PATH, the packaged resources folder, or the nearest proto/ above this file. */
export function findProto(): string {
  const env = process.env['SQ_PROTO_PATH'];
  if (env && existsSync(env)) return env;
  const res = (process as { resourcesPath?: string }).resourcesPath;
  if (res && existsSync(join(res, 'proto', 'testsequencer.v1.proto'))) return join(res, 'proto', 'testsequencer.v1.proto');
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const p = join(dir, 'proto', 'testsequencer.v1.proto');
    if (existsSync(p)) return p;
    dir = dirname(dir);
  }
  return resolve('proto', 'testsequencer.v1.proto');
}

export const LOADER_OPTIONS: protoLoader.Options = { keepCase: false, longs: Number, enums: String, defaults: true, oneofs: true };

export function loadApi(protoPath = findProto()): Record<string, grpc.ServiceClientConstructor> {
  const def = protoLoader.loadSync(protoPath, LOADER_OPTIONS);
  const pkg = grpc.loadPackageDefinition(def) as unknown as { testsequencer: { v1: Record<string, grpc.ServiceClientConstructor> } };
  return pkg.testsequencer.v1;
}

// ---- message mapping (plain JSON shapes -> proto camelCase objects) ---------------------------------

function measurementMsg(m: Measurement) {
  const value = typeof m.value === 'number' ? { number: m.value } : typeof m.value === 'boolean' ? { boolean: m.value } : { text: String(m.value) };
  return { name: m.name ?? '', ...value, units: m.units ?? '', comp: m.comp ?? '', low: m.low === undefined ? '' : String(m.low), high: m.high === undefined ? '' : String(m.high), status: m.status ?? '' };
}
export function resultMsg(r: ResultRecord): Record<string, unknown> {
  return {
    stepId: r.stepId, stepName: r.stepName, stepType: r.stepType, status: r.status, group: r.group, sequencePath: r.sequencePath,
    sequenceFile: r.sequenceFile, startedAtMs: r.startedAt, durationMs: r.durationMs, simulated: r.simulated,
    errorCode: r.error?.code ?? 0, errorMsg: r.error?.msg ?? '', measurements: (r.measurements ?? []).map(measurementMsg),
    reportText: r.reportText ?? '', children: (r.children ?? []).map(resultMsg),
  };
}
function uutMsg(u: UutResult) {
  return { serialNumber: u.serialNumber, status: u.status, startedAtMs: u.startedAt, durationMs: u.durationMs, entryPoint: u.entryPoint, loginName: u.loginName, stationId: u.stationId, sequenceFile: u.sequenceFile, socket: u.socket ?? 0, results: u.results.map(resultMsg) };
}
export function executionMsg(v: ExecutionView) {
  return {
    executionId: v.executionId, name: v.name, file: v.file, fileId: v.fileId ?? '', sequence: v.sequence, entryPoint: v.entryPoint ?? '',
    state: v.state, result: v.result ?? '', serialNumber: v.serialNumber ?? '', startedAtMs: v.startedAt, endedAtMs: v.endedAt ?? 0,
    currentStepId: v.currentStepId ?? '', steps: v.steps.map((s) => ({ ...s, status: s.status ?? '' })),
    errors: v.errors.map((e) => ({ ...e, dialogId: e.dialogId ?? '' })), uuts: v.uuts.map(uutMsg),
    waiting: v.waiting ? { kind: v.waiting.kind, dialogId: v.waiting.dialogId, payloadJson: JSON.stringify(v.waiting.payload ?? null) } : null,
    simulated: v.simulated, reportPaths: v.reportPaths ?? [],
    progress: v.progress ? {
      completedSteps: v.progress.completedSteps,
      totalSteps: v.progress.totalSteps,
      percent: v.progress.percent,
      currentStepName: v.progress.currentStepName,
      currentGroup: v.progress.currentGroup,
      elapsedMs: v.progress.elapsedMs,
      estimatedRemainingMs: v.progress.estimatedRemainingMs ?? 0,
    } : null,
  };
}
function fileMsg(f: FileView) { return { ...f, path: f.path ?? '', model: f.model ?? '', sequences: f.sequences.map((s) => ({ ...s, comment: s.comment ?? '' })) }; }
export function uiMessageMsg(m: StationMessage) {
  const ev = m.event as { t?: string } | undefined;
  return { seq: m.seq, kind: m.kind, executionId: m.executionId ?? '', execution: m.execution ? executionMsg(m.execution) : null, file: m.file ? fileMsg(m.file) : null, fileId: m.fileId ?? '', text: m.text ?? '', eventType: ev?.t ?? '' };
}

/** A plain-text report built only from result records (provenance rule). */
export function textReport(v: ExecutionView): string {
  const lines = [`STAF Sequencer report`, `Execution: ${v.name}`, `File: ${v.file}`, `Result: ${v.result ?? v.state}`];
  if (v.simulated) lines.push('Values are simulated.');
  const uuts = v.uuts.length ? v.uuts : [{ serialNumber: '', status: v.result ?? '', results: v.results ?? [] } as unknown as UutResult];
  for (const u of uuts) {
    lines.push('', `UUT ${u.serialNumber || '(no serial number)'}: ${u.status}`);
    for (const r of u.results) {
      const ms = (r.measurements ?? []).map((m) => `${m.name ?? ''} ${m.value}${m.units ? ` ${m.units}` : ''}${m.status ? ` ${m.status}` : ''}`).join('; ');
      lines.push(`  ${r.group.padEnd(7)} ${r.stepName.padEnd(32)} ${r.status}${ms ? `  ${ms}` : ''}${r.error ? `  error ${r.error.code}: ${r.error.msg}` : ''}`);
    }
  }
  return lines.join('\n') + '\n';
}

// ---- server ---------------------------------------------------------------------------------------

type Call = grpc.ServerUnaryCall<Record<string, unknown>, unknown>;
type Cb = grpc.sendUnaryData<unknown>;

function grpcError(e: unknown): grpc.ServiceError {
  const msg = e instanceof Error ? e.message : String(e);
  const code = e instanceof PrivilegeError ? grpc.status.PERMISSION_DENIED : /not found|no sequence|no execution|no longer exists/i.test(msg) ? grpc.status.NOT_FOUND : grpc.status.FAILED_PRECONDITION;
  return Object.assign(new Error(msg), { code, details: msg, metadata: new grpc.Metadata() }) as grpc.ServiceError;
}

export class ApiServer {
  private servers: grpc.Server[] = [];
  private sessions = new Map<string, string>();
  readonly ports: { local?: number; remote?: number } = {};

  constructor(private core: StationCore, private users: UserManager, private opts: ApiServerOptions = {}) {}

  /** The session user: `authorization: Bearer <token>` from Users.Login; none = nobody logged in. */
  private userOf(call: { metadata: grpc.Metadata }): string | null {
    const h = call.metadata.get('authorization')[0];
    const token = typeof h === 'string' ? h.replace(/^Bearer\s+/i, '') : '';
    return (token && this.sessions.get(token)) || null;
  }

  private unary<T>(fn: (req: Record<string, unknown>, user: string | null, call: Call) => T | Promise<T>) {
    return (call: Call, cb: Cb) => {
      Promise.resolve().then(() => fn(call.request, this.userOf(call), call)).then((r) => cb(null, r ?? {}), (e) => cb(grpcError(e)));
    };
  }

  private execution(id: string): ExecutionView {
    const v = this.core.tracker.get(id);
    if (!v) throw new Error(`No execution ${id}.`);
    return v;
  }

  handlers(): Record<string, grpc.UntypedServiceImplementation> {
    const c = this.core;
    const u = this.users;
    const ctl = (action: Parameters<StationCore['control']>[1]) => this.unary((r, user) => { c.control((r['executionId'] as string) || null, action, user); return {}; });
    return {
      Engine: {
        GetInfo: this.unary(() => ({ product: 'STAF Sequencer', version: this.opts.version ?? '', apiVersion: API_VERSION, engineName: c.engine.name, simulated: c.engine.simulated, stationId: hostname() })),
      },
      SequenceFiles: {
        // Opening a file is reading, as in NI's OI after login; running and editing are what privileges guard.
        Open: this.unary(async (r) => fileMsg(c.fileView(await c.openFile(String(r['path']))))),
        Close: this.unary((r) => { c.closeFile(String(r['fileId'])); return {}; }),
        List: this.unary(() => ({ files: c.files().map(fileMsg) })),
        GetSteps: this.unary((r) => { const s = c.steps(String(r['fileId']), (r['sequence'] as string) || undefined); return { ...s, steps: s.steps.map((x) => ({ ...x, status: x.status ?? '' })) }; }),
      },
      Executions: {
        Start: this.unary(async (r, user) => ({ executionId: await c.startAndWait({ fileId: String(r['fileId']), sequence: (r['sequence'] as string) || undefined, entryPoint: (r['entryPoint'] as string) || null }, user) })),
        Break: ctl('break'), Resume: ctl('resume'), Terminate: ctl('terminate'), Abort: ctl('abort'), Restart: ctl('restart'),
        Step: this.unary((r, user) => {
          const k = String(r['kind']);
          c.control(String(r['executionId']), k === 'STEP_INTO' ? 'stepInto' : k === 'STEP_OUT' ? 'stepOut' : 'stepOver', user);
          return {};
        }),
        BreakAll: ctl('breakAll'), ResumeAll: ctl('resumeAll'), TerminateAll: ctl('terminateAll'), AbortAll: ctl('abortAll'),
        List: this.unary(() => ({ executions: c.executions().map(executionMsg) })),
        Get: this.unary((r) => executionMsg(this.execution(String(r['executionId'])))),
        Answer: this.unary((r) => { c.answer(String(r['dialogId']), r['stop'] ? null : String(r['value'] ?? '')); return {}; }),
        Close: this.unary((r) => { c.closeExecution(String(r['executionId'])); return {}; }),
        RunSequence: this.unary(async (r, user) => {
          const fileId = await c.openFile(String(r['path']));
          const id = await c.startAndWait({ fileId, sequence: String(r['sequence'] || 'MainSequence'), entryPoint: null }, user);
          const timeout = Number(r['timeoutMs'] ?? 0);
          const v = await new Promise<ExecutionView>((res, rej) => {
            const done = (x: ExecutionView | undefined) => { if (x?.state === 'Completed') { off(); if (t) clearTimeout(t); res(x); } };
            const off = c.tracker.on((x) => { if (x.executionId === id) done(x); });
            const t = timeout > 0 ? setTimeout(() => { off(); rej(new Error('The remote sequence did not finish in time.')); }, timeout) : null;
            done(c.tracker.get(id));
          });
          return { status: v.result ?? 'Error', results: (v.results ?? []).map(resultMsg), executionId: id };
        }),
      },
      UIMessages: {
        Subscribe: (call: grpc.ServerWritableStream<Record<string, unknown>, unknown>) => {
          const since = Number(call.request['sinceSeq'] ?? 0);
          const replay = !!call.request['replay'];
          // Messages are written in seq order from one listener; replay happens synchronously before live ones.
          const off = c.subscribe((m) => { if (!call.cancelled) call.write(uiMessageMsg(m)); }, replay ? since : undefined);
          const end = () => off();
          call.on('cancelled', end);
          call.on('close', end);
          call.on('error', end);
        },
      },
      Users: {
        Login: this.unary(async (r) => {
          const res = await u.authenticate(String(r['loginName'] ?? ''), String(r['password'] ?? ''));
          if (!res.ok) return { ok: false, error: res.error, sessionToken: '', user: null };
          const token = randomBytes(24).toString('base64url');
          this.sessions.set(token, res.loginName!);
          const rec = u.view().users.find((x) => x.loginName === res.loginName);
          return { ok: true, error: '', sessionToken: token, user: { loginName: res.loginName, fullName: rec?.fullName ?? '', loggedIn: true } };
        }),
        Logout: this.unary((_r, _user, call) => {
          const h = call.metadata.get('authorization')[0];
          if (typeof h === 'string') this.sessions.delete(h.replace(/^Bearer\s+/i, ''));
          return {};
        }),
        CurrentUser: this.unary((_r, user) => {
          const rec = user ? u.view().users.find((x) => x.loginName === user) : undefined;
          return { loginName: user ?? '', fullName: rec?.fullName ?? '', loggedIn: !!user };
        }),
        HasPrivilege: this.unary((r, user) => ({ granted: u.can(user, String(r['privilege'] ?? '')) })),
        ListLoginNames: this.unary(() => ({ loginNames: u.view().users.map((x) => x.loginName) })),
      },
      Station: {
        GetStatus: this.unary((_r, user) => { const s = c.status(); return { user: user ?? '', environment: s.environment.text, model: s.model, language: s.language }; }),
        GetEnvironment: this.unary(() => { const e = c.envView(); return { path: e.path, name: e.name, commonAppData: e.resolved.CommonAppData, localAppData: e.resolved.LocalAppData, public: e.resolved.Public, config: e.resolved.Config }; }),
        GetString: this.unary((r) => {
          const v = c.strings.lookup(String(r['category']), String(r['tag']));
          return { value: v ?? String(r['defaultString'] ?? ''), found: v !== undefined };
        }),
        ListTools: this.unary(async (_r, user) => {
          const map = (l: Awaited<ReturnType<StationCore['tools']['runtimeItems']>>): unknown[] => l.map((t) => ({ ...t, items: map(t.items ?? []) }));
          return { items: map(await c.tools.runtimeItems(c.toolsDeps(user))) };
        }),
        InvokeTool: this.unary(async (r, user) => { await c.tools.invoke(String(r['id']), c.toolsDeps(user)); return {}; }),
      },
      Reports: {
        GetResults: this.unary((r) => {
          const v = this.execution(String(r['executionId']));
          return { executionId: v.executionId, status: v.result ?? v.state, uuts: v.uuts.map(uutMsg), results: (v.results ?? []).map(resultMsg) };
        }),
        GetReport: this.unary((r) => {
          const v = this.execution(String(r['executionId']));
          const fmt = String(r['format'] || 'text');
          if (fmt !== 'text') {
            const paths = (v.reportPaths ?? []).filter((p) => p.toLowerCase().endsWith(`.${fmt.toLowerCase()}`));
            return { format: fmt, content: paths[0] && existsSync(paths[0]) ? readFileSync(paths[0], 'utf8') : '', paths };
          }
          return { format: 'text', content: textReport(v), paths: v.reportPaths ?? [] };
        }),
      },
    };
  }

  private readConfig(): ApiConfig {
    if (this.opts.config) return this.opts.config;
    const p = this.opts.configDir ? join(this.opts.configDir, 'api.json') : '';
    if (p && existsSync(p)) { try { return JSON.parse(readFileSync(p, 'utf8')) as ApiConfig; } catch { /* defaults */ } }
    return {};
  }

  private makeServer(): grpc.Server {
    const api = loadApi(this.opts.protoPath);
    const server = new grpc.Server();
    for (const [name, impl] of Object.entries(this.handlers())) server.addService(api[name].service, impl);
    return server;
  }

  private bind(server: grpc.Server, addr: string, creds: grpc.ServerCredentials): Promise<number> {
    return new Promise((res, rej) => server.bindAsync(addr, creds, (e, port) => (e ? rej(e) : res(port))));
  }

  /** Starts the listeners. Returns the bound ports (port 0 picks a free one). */
  async start(): Promise<{ local?: number; remote?: number }> {
    const cfg = this.readConfig();
    if (cfg.enabled !== false) {
      const s = this.makeServer();
      this.ports.local = await this.bind(s, `${cfg.host ?? '127.0.0.1'}:${cfg.port ?? DEFAULT_PORT}`, grpc.ServerCredentials.createInsecure());
      this.servers.push(s);
    }
    if (cfg.remote?.enabled) {
      const r = cfg.remote;
      const base = this.opts.configDir ?? '.';
      const read = (p: string) => readFileSync(resolve(base, p));
      // Mutual TLS: the client must present a certificate signed by caCert.
      const creds = grpc.ServerCredentials.createSsl(read(r.caCert), [{ cert_chain: read(r.serverCert), private_key: read(r.serverKey) }], true);
      const s = this.makeServer();
      this.ports.remote = await this.bind(s, `${r.host ?? '0.0.0.0'}:${r.port ?? DEFAULT_PORT + 1}`, creds);
      this.servers.push(s);
    }
    return { ...this.ports };
  }

  async stop(): Promise<void> {
    await Promise.all(this.servers.map((s) => new Promise<void>((res) => s.tryShutdown(() => res()))));
    this.servers = [];
  }
}

/** Starts the station's API server; a port already in use only logs. */
export async function startApiServer(core: StationCore, users: UserManager, opts: ApiServerOptions = {}): Promise<ApiServer> {
  const server = new ApiServer(core, users, opts);
  await server.start();
  return server;
}
