// @testsequencer/client: a typed TypeScript client for the Test Sequencer engine API (testsequencer.v1).
// Uses only the public gRPC contract in proto/testsequencer.v1.proto. © 2026 TestFlow Technologies Inc.
//
//   const c = new TestSequencerClient();            // 127.0.0.1:50411
//   await c.login('operator', 'secret');
//   const f = await c.openFile('/path/Test.seq');
//   const { executionId } = await c.start({ fileId: f.fileId, entryPoint: 'Test UUTs' });
//   const stop = c.subscribe((m) => { ... m.execution?.waiting ... });
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

// ---- message types (camelCase, as proto-loader delivers them) ---------------------------------------

export interface EngineInfo { product: string; version: string; apiVersion: string; engineName: string; simulated: boolean; stationId: string }
export interface SequenceInfo { name: string; kind: string; comment: string }
export interface SequenceFile { fileId: string; path: string; name: string; model: string; entryPoints: string[]; sequences: SequenceInfo[] }
export interface StepRow { stepId: string; name: string; type: string; group: string; description: string; depth: number; status: string }
export interface StepList { fileId: string; sequence: string; steps: StepRow[] }
export interface Measurement { name: string; value?: 'number' | 'text' | 'boolean'; number?: number; text?: string; boolean?: boolean; units: string; comp: string; low: string; high: string; status: string }
export interface StepResult {
  stepId: string; stepName: string; stepType: string; status: string; group: string; sequencePath: string[]; sequenceFile: string;
  startedAtMs: number; durationMs: number; simulated: boolean; errorCode: number; errorMsg: string; measurements: Measurement[];
  reportText: string; children: StepResult[];
}
export interface UutResult { serialNumber: string; status: string; startedAtMs: number; durationMs: number; entryPoint: string; loginName: string; stationId: string; sequenceFile: string; socket: number; results: StepResult[] }
export interface Prompt { kind: 'uutInfo' | 'messagePopup' | 'input' | 'runtimeError' | string; dialogId: string; payloadJson: string }
export interface ExecutionError { code: number; msg: string; stepId: string; location: string; dialogId: string }
export interface Execution {
  executionId: string; name: string; file: string; fileId: string; sequence: string; entryPoint: string; state: string; result: string;
  serialNumber: string; startedAtMs: number; endedAtMs: number; currentStepId: string; steps: StepRow[]; errors: ExecutionError[];
  uuts: UutResult[]; waiting: Prompt | null; simulated: boolean; reportPaths: string[];
}
export interface UIMessage { seq: number; kind: string; executionId: string; execution: Execution | null; file: SequenceFile | null; fileId: string; text: string; eventType: string }
export interface UserInfo { loginName: string; fullName: string; loggedIn: boolean }
export interface StationStatus { user: string; environment: string; model: string; language: string }
export interface Tool { id: string; text: string; enabled: boolean; separatorBefore: boolean; type: string; items: Tool[] }
export interface ExecutionResults { executionId: string; status: string; uuts: UutResult[]; results: StepResult[] }
export interface Report { format: string; content: string; paths: string[] }

export interface ClientOptions {
  /** Default: plain text, which only works against 127.0.0.1. Remote stations need grpc.credentials.createSsl(ca, key, cert). */
  credentials?: grpc.ChannelCredentials;
  /** Path to testsequencer.v1.proto; found next to the package or in the repo by default. */
  protoPath?: string;
}

export const LOADER_OPTIONS: protoLoader.Options = { keepCase: false, longs: Number, enums: String, defaults: true, oneofs: true };

function findProto(): string {
  const candidates = [join(__dirname, '..', 'proto', 'testsequencer.v1.proto'), join(__dirname, '..', '..', '..', 'proto', 'testsequencer.v1.proto')];
  let dir = __dirname;
  for (let i = 0; i < 6; i++) { candidates.push(join(dir, 'proto', 'testsequencer.v1.proto')); dir = dirname(dir); }
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error('testsequencer.v1.proto not found. Pass protoPath.');
  return hit;
}

type Unary = (req: unknown, md: grpc.Metadata, cb: (e: grpc.ServiceError | null, r: unknown) => void) => void;

export class TestSequencerClient {
  private clients: Record<string, grpc.Client & Record<string, Unary>> = {};
  private token = '';

  constructor(readonly address = '127.0.0.1:50411', opts: ClientOptions = {}) {
    const def = protoLoader.loadSync(opts.protoPath ?? findProto(), LOADER_OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { testsequencer: { v1: Record<string, grpc.ServiceClientConstructor> } }).testsequencer.v1;
    const creds = opts.credentials ?? grpc.credentials.createInsecure();
    for (const svc of ['Engine', 'SequenceFiles', 'Executions', 'UIMessages', 'Users', 'Station', 'Reports']) {
      this.clients[svc] = new pkg[svc](address, creds) as grpc.Client & Record<string, Unary>;
    }
  }

  private md(): grpc.Metadata {
    const m = new grpc.Metadata();
    if (this.token) m.set('authorization', `Bearer ${this.token}`);
    return m;
  }

  private call<T>(svc: string, method: string, req: object = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      const c = this.clients[svc];
      (c[method] as Unary).call(c, req, this.md(), (e, r) => (e ? reject(e) : resolve(r as T)));
    });
  }

  // Services with a Close rpc shadow grpc.Client.close on the generated class, so call the base method.
  close(): void { for (const c of Object.values(this.clients)) grpc.Client.prototype.close.call(c); }

  // Engine
  getInfo() { return this.call<EngineInfo>('Engine', 'GetInfo'); }

  // Users: login keeps the session token for later calls.
  async login(loginName: string, password: string): Promise<UserInfo> {
    const r = await this.call<{ ok: boolean; error: string; sessionToken: string; user: UserInfo }>('Users', 'Login', { loginName, password });
    if (!r.ok) throw new Error(r.error || 'Login failed.');
    this.token = r.sessionToken;
    return r.user;
  }
  async logout(): Promise<void> { await this.call('Users', 'Logout'); this.token = ''; }
  currentUser() { return this.call<UserInfo>('Users', 'CurrentUser'); }
  async hasPrivilege(privilege: string): Promise<boolean> { return (await this.call<{ granted: boolean }>('Users', 'HasPrivilege', { privilege })).granted; }
  async loginNames(): Promise<string[]> { return (await this.call<{ loginNames: string[] }>('Users', 'ListLoginNames')).loginNames; }

  // Sequence files
  openFile(path: string) { return this.call<SequenceFile>('SequenceFiles', 'Open', { path }); }
  async closeFile(fileId: string): Promise<void> { await this.call('SequenceFiles', 'Close', { fileId }); }
  async listFiles(): Promise<SequenceFile[]> { return (await this.call<{ files: SequenceFile[] }>('SequenceFiles', 'List')).files; }
  getSteps(fileId: string, sequence = '') { return this.call<StepList>('SequenceFiles', 'GetSteps', { fileId, sequence }); }

  // Executions
  start(r: { fileId: string; sequence?: string; entryPoint?: string }) { return this.call<{ executionId: string }>('Executions', 'Start', { fileId: r.fileId, sequence: r.sequence ?? '', entryPoint: r.entryPoint ?? '' }); }
  async break(executionId: string) { await this.call('Executions', 'Break', { executionId }); }
  async resume(executionId: string) { await this.call('Executions', 'Resume', { executionId }); }
  async terminate(executionId: string) { await this.call('Executions', 'Terminate', { executionId }); }
  async abort(executionId: string) { await this.call('Executions', 'Abort', { executionId }); }
  async restart(executionId: string) { await this.call('Executions', 'Restart', { executionId }); }
  async step(executionId: string, kind: 'STEP_INTO' | 'STEP_OVER' | 'STEP_OUT') { await this.call('Executions', 'Step', { executionId, kind }); }
  async breakAll() { await this.call('Executions', 'BreakAll'); }
  async resumeAll() { await this.call('Executions', 'ResumeAll'); }
  async terminateAll() { await this.call('Executions', 'TerminateAll'); }
  async abortAll() { await this.call('Executions', 'AbortAll'); }
  async listExecutions(): Promise<Execution[]> { return (await this.call<{ executions: Execution[] }>('Executions', 'List')).executions; }
  getExecution(executionId: string) { return this.call<Execution>('Executions', 'Get', { executionId }); }
  /** Answers a prompt. For the UUT serial-number prompt, `stop: true` ends Test UUTs. */
  async answer(dialogId: string, value: string, stop = false) { await this.call('Executions', 'Answer', { dialogId, value, stop }); }
  async closeExecution(executionId: string) { await this.call('Executions', 'Close', { executionId }); }
  runSequence(path: string, sequence: string, timeoutMs = 0) { return this.call<{ status: string; results: StepResult[]; executionId: string }>('Executions', 'RunSequence', { path, sequence, parametersJson: '', timeoutMs }); }

  // Station
  getStatus() { return this.call<StationStatus>('Station', 'GetStatus'); }
  getEnvironment() { return this.call<{ path: string; name: string; commonAppData: string; localAppData: string; public: string; config: string }>('Station', 'GetEnvironment'); }
  getString(category: string, tag: string, defaultString = '') { return this.call<{ value: string; found: boolean }>('Station', 'GetString', { category, tag, defaultString }); }
  async listTools(): Promise<Tool[]> { return (await this.call<{ items: Tool[] }>('Station', 'ListTools')).items; }
  async invokeTool(id: string) { await this.call('Station', 'InvokeTool', { id }); }

  // Reports
  getResults(executionId: string) { return this.call<ExecutionResults>('Reports', 'GetResults', { executionId }); }
  getReport(executionId: string, format = 'text') { return this.call<Report>('Reports', 'GetReport', { executionId, format }); }

  /** UI messages in seq order. With `since`, kept messages after it are replayed first. Returns a stop function. */
  subscribe(onMessage: (m: UIMessage) => void, opts: { since?: number; onError?: (e: Error) => void } = {}): () => void {
    const c = this.clients['UIMessages'] as unknown as { Subscribe(req: object, md: grpc.Metadata): grpc.ClientReadableStream<UIMessage> };
    const stream = c.Subscribe({ sinceSeq: opts.since ?? 0, replay: opts.since !== undefined }, this.md());
    stream.on('data', onMessage);
    stream.on('error', (e: grpc.ServiceError) => { if (e.code !== grpc.status.CANCELLED) opts.onError?.(e); });
    return () => stream.cancel();
  }
}

/** Waits for a UI message that satisfies `pred`, using an existing subscription stream. */
export function waitFor(client: TestSequencerClient, pred: (m: UIMessage) => boolean, timeoutMs = 10_000): Promise<UIMessage> {
  return new Promise((resolve, reject) => {
    const stop = client.subscribe((m) => { if (pred(m)) { clearTimeout(t); stop(); resolve(m); } });
    const t = setTimeout(() => { stop(); reject(new Error('Timed out waiting for a UI message.')); }, timeoutMs);
  });
}
