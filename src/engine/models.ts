// Process models at run time (Task 27): model binding (station default, per file, or none; our Sequential,
// Parallel and Batch stand in for SequentialModel.seq, ParallelModel.seq and BatchModel.seq; a customer's
// own model file runs as-is), the per-execution model state, the batch coordinator, and the engine's
// model adapter that performs the model operations the model files call.
import { basename } from 'node:path';
import { bool, container, field, num, parseLookup, resolve, str, type PropertyObject } from '../shared/model/property';
import type { SequenceFileDoc } from '../shared/model/doc';
import { readStationOptions } from '../shared/ipc/editor';
import type { Adapter, AdapterCallResult, ResultRecord, StepExec, UutResult } from './contracts';
import { stationOpt, storeValue, type Frame } from './context';
import type { Engine, Execution, SeqOutcome } from './executor';
import { instantiate, type ExecutionEndStatus, type PluginContext, type PluginInstance, type UutInfo } from './plugins';
import { MODEL_ADAPTER } from './models/build';
import { buildSequentialModel } from './models/sequential';
import { buildParallelModel } from './models/parallel';
import { buildBatchModel } from './models/batch';
import { RuntimeError } from './step-actions';

export { MODEL_ADAPTER };
export type ModelKind = 'Sequential' | 'Parallel' | 'Batch' | 'Custom';

// ---- binding -------------------------------------------------------------------------------------

const BUILTIN: Record<string, { kind: ModelKind; build: () => SequenceFileDoc }> = {
  'sequentialmodel.seq': { kind: 'Sequential', build: () => buildSequentialModel() },
  'sequential.seq': { kind: 'Sequential', build: () => buildSequentialModel() },
  'parallelmodel.seq': { kind: 'Parallel', build: () => buildParallelModel() },
  'parallel.seq': { kind: 'Parallel', build: () => buildParallelModel() },
  'batchmodel.seq': { kind: 'Batch', build: () => buildBatchModel() },
  'batch.seq': { kind: 'Batch', build: () => buildBatchModel() },
};
const built = new Map<ModelKind, SequenceFileDoc>();
const kindOf = new WeakMap<SequenceFileDoc, ModelKind>();

/** Our model for a TestStand model file name (by base name), or undefined for any other file. */
export function builtinModelFile(path: string): SequenceFileDoc | undefined {
  const b = BUILTIN[basename(path.replace(/\\/g, '/')).toLowerCase()];
  if (!b) return undefined;
  let doc = built.get(b.kind);
  if (!doc) { doc = b.build(); built.set(b.kind, doc); kindOf.set(doc, b.kind); }
  return doc;
}

export function modelKind(doc: SequenceFileDoc): ModelKind {
  const known = kindOf.get(doc);
  if (known) return known;
  if (doc.path) {
    const base = basename(doc.path.replace(/\\/g, '/')).toLowerCase();
    if (base === 'sequentialmodel.seq' || base === 'sequential.seq') return 'Sequential';
    if (base === 'parallelmodel.seq' || base === 'parallel.seq') return 'Parallel';
    if (base === 'batchmodel.seq' || base === 'batch.seq') return 'Batch';
  }
  return 'Custom';
}

/** Resolves the model file for a client: the explicit path, the file's own option, or the station's. */
export async function resolveModel(engine: Engine, client: SequenceFileDoc, modelPath: string | null | undefined): Promise<SequenceFileDoc | null> {
  if (modelPath === null) return null;
  let p = modelPath;
  if (p === undefined) {
    const mo = client.modelOption;
    if (mo.kind === 'none') return null;
    const stationFallback = engine.station.modelPath || readStationOptions(engine.station).model.stationModel || 'SequentialModel.seq';
    p = mo.kind === 'file' && mo.path ? mo.path : stationFallback;
  }
  return engine.loadFile(p, client.path);
}

// ---- batch coordinator ---------------------------------------------------------------------------

class BatchCoordinator {
  arrivals = new Map<string, Map<number, number>>();
  allowed = new Map<string, number>();
  active = new Set<number>();
  serials: string[] = [];
  enabled: boolean[] = [];
  batchSerial = '';
  continueTesting = true;
  round = 0;
  current?: { name: string; size: number };
  private waiters: { check(): boolean; resolve(): void }[] = [];

  constructor(public id: string) {}

  private changed(): void {
    for (const w of [...this.waiters]) if (w.check()) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(); }
  }
  private until(check: () => boolean, signal: AbortSignal): Promise<void> {
    if (check()) return Promise.resolve();
    return new Promise((res, rej) => {
      const w = { check, resolve: () => { signal.removeEventListener('abort', onAbort); res(); } };
      const onAbort = () => { const i = this.waiters.indexOf(w); if (i >= 0) this.waiters.splice(i, 1); const e = new Error('stopped'); e.name = 'AbortError'; rej(e); };
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(w);
    });
  }
  private count(point: string, socket: number): number { return this.arrivals.get(point)?.get(socket) ?? 0; }

  async socketSync(point: string, socket: number, nowait: boolean, signal: AbortSignal): Promise<void> {
    let m = this.arrivals.get(point);
    if (!m) { m = new Map(); this.arrivals.set(point, m); }
    const mine = (m.get(socket) ?? 0) + 1;
    m.set(socket, mine);
    this.changed();
    if (nowait) return;
    await this.until(() => (this.allowed.get(point) ?? 0) >= mine, signal);
  }

  async controllerWait(point: string, signal: AbortSignal): Promise<void> {
    const target = (this.allowed.get(point) ?? 0) + 1;
    await this.until(() => [...this.active].every((s) => this.count(point, s) >= target), signal);
  }

  allow(point: string): void {
    this.allowed.set(point, (this.allowed.get(point) ?? 0) + 1);
    this.changed();
  }

  addThreads(): void {
    this.round++;
    this.current = { name: `${this.id}:batch${this.round}`, size: Math.max(1, this.active.size) };
  }

  socketDone(socket: number): void {
    this.active.delete(socket);
    this.changed();
  }
}

// ---- runtime ------------------------------------------------------------------------------------

interface UutState {
  uut: UutInfo;
  startedAt: number;
  main?: { status: SeqOutcome['status']; records: ResultRecord[]; startedAt: number; durationMs: number; error?: { code: number; msg: string } };
  last?: UutResult;
  index: number;
}

export interface ModelRuntimeOptions { user?: string; entryPoint?: string; parent?: ModelRuntime; socket?: number }

export class ModelRuntime {
  readonly kind: ModelKind;
  numSockets: number;
  plugins: PluginInstance[] = [];
  readonly socketExecs: Execution[] = [];
  coordinator?: BatchCoordinator;
  private uuts = new Map<string, UutState>();
  private pluginData = new Map<string, Record<string, unknown>>();
  readonly batchUuts: UutResult[] = [];
  readonly emptyPreUutCalls = new Map<string, number>();
  private pluginDocs = new Map<string, SequenceFileDoc>();
  lastBatchUuts: UutResult[] = [];

  constructor(readonly engine: Engine, readonly modelFile: SequenceFileDoc, readonly client: SequenceFileDoc, readonly opts: ModelRuntimeOptions = {}) {
    this.kind = modelKind(modelFile);
    this.numSockets = opts.parent?.numSockets ?? (this.kind === 'Parallel' || this.kind === 'Batch' ? 2 : 1);
    if (opts.parent) { this.plugins = opts.parent.plugins; this.coordinator = opts.parent.coordinator; }
    engine.modelAdapter ??= modelAdapter(engine);
  }

  get parent(): ModelRuntime | undefined { return this.opts.parent; }
  get root(): ModelRuntime { return this.opts.parent ?? this; }

  isModelFile(f: SequenceFileDoc): boolean { return f === this.modelFile; }

  /** Worst UUT verdict so far (the execution status passed to the plug-ins' End). */
  worst: 'Passed' | 'Failed' | 'Error' | 'Terminated' = 'Passed';
  private endedFor = new Set<string>();
  noteVerdict(s: UutResult['status']): void {
    const rank = { Passed: 0, Failed: 1, Error: 2, Terminated: 3 } as const;
    if (rank[s] > rank[this.worst]) this.worst = s;
  }
  /** Calls End once per execution (the model's cleanup, or the engine after an Abort). */
  async endPlugins(exec: Execution, status: ExecutionEndStatus): Promise<void> {
    if (this.endedFor.has(exec.id)) return;
    this.endedFor.add(exec.id);
    await this.forPlugins(exec, (p, c) => p.plugin.end?.(c, status));
  }

  batchFor(exec: Execution): { name: string; size: number } | undefined {
    if (this.kind !== 'Batch' || exec.socket === undefined) return undefined;
    return this.coordinator?.current;
  }

  threadType(): PluginContext['threadType'] {
    if (this.opts.parent) return 'socket';
    return this.kind === 'Parallel' || this.kind === 'Batch' ? 'controller' : 'sequential';
  }

  hasClientCallback(name: string): boolean {
    const seq = this.client.sequences.find((sq) => sq.name === name);
    return !!seq && (seq.setup.length > 0 || seq.main.length > 0 || seq.cleanup.length > 0);
  }

  async invokeClientCallback(exec: Execution, name: string, params?: PropertyObject): Promise<PropertyObject | null> {
    if (!this.hasClientCallback(name)) return null;
    const seq = this.client.sequences.find((sq) => sq.name === name)!;
    const merged = structuredClone(seq.parameters ?? container('Parameters', []));
    merged.fields ??= [];
    for (const incoming of params?.fields ?? []) {
      const existing = merged.fields.find((f) => f.name === incoming.name);
      if (existing) {
        if (existing.kind === 'Container' && incoming.kind === 'Container') {
          existing.fields ??= [];
          for (const sub of incoming.fields ?? []) {
            const ef = existing.fields.find((f) => f.name === sub.name);
            if (ef) ef.value = sub.value;
            else existing.fields.push(structuredClone(sub));
          }
        } else {
          existing.value = incoming.value;
        }
      } else {
        merged.fields.push(structuredClone(incoming));
      }
    }
    const child = this.engine.startExecution({
      file: this.client,
      sequence: seq.name,
      params: merged,
      parent: exec,
      name: `Callback: ${seq.name}`,
      isProcessModel: true,
    });
    const out = await child.done;
    if (out.status === 'Error') {
      this.engine.emit({
        t: 'output',
        executionId: exec.id,
        message: `Legacy callback ${name}: ${out.error?.msg ?? 'runtime error'}`,
        severity: 'error',
      });
    }
    return out.parameters;
  }

  ctx(exec: Execution, inst: PluginInstance): PluginContext {
    const key = `${exec.id}:${inst.id}`;
    let data = this.pluginData.get(key);
    if (!data) { data = {}; this.pluginData.set(key, data); }
    return {
      executionId: exec.id, threadType: this.threadType(), ...(exec.socket !== undefined ? { socket: exec.socket } : {}),
      numSockets: this.numSockets, modelName: this.modelFile.path ?? '', clientPath: this.client.path ?? '',
      stationId: this.engine.opts.stationId ?? '', loginName: this.root.opts.user ?? this.engine.opts.user ?? '',
      entryPoint: this.root.opts.entryPoint ?? '', data,
      legacyCallbacks: {
        has: (name) => this.hasClientCallback(name),
        invoke: (name, params) => this.invokeClientCallback(exec, name, params),
      },
      runPluginSequence: async (seqFilePath, entryPoint, params) => {
        if (!seqFilePath) return false;
        let doc = this.pluginDocs.get(seqFilePath);
        if (!doc) {
          doc = await this.engine.loadFile(seqFilePath, this.client.path);
          this.pluginDocs.set(seqFilePath, doc);
        }
        const norm = (s: string) => s.toLowerCase().replace(/[–—-]/g, '-').replace(/\s+/g, ' ').trim();
        const want = norm(entryPoint);
        const seq = doc.sequences.find((sq) => sq.name === entryPoint || norm(sq.name) === want);
        if (!seq) return false;
        const child = this.engine.startExecution({
          file: doc,
          sequence: seq.name,
          params,
          parent: exec,
          name: `Plug-in: ${seq.name}`,
          isProcessModel: true,
        });
        const outcome = await child.done;
        if (outcome.status === 'Error') {
          throw new Error(outcome.error?.msg ?? `Plug-in entry point "${seq.name}" ended with status Error.`);
        }
        return true;
      },
    };
  }

  async forPlugins(exec: Execution, fn: (p: PluginInstance, ctx: PluginContext) => unknown): Promise<void> {
    for (const p of this.plugins) {
      try { await fn(p, this.ctx(exec, p)); } catch (e) {
        this.engine.emit({ t: 'output', executionId: exec.id, message: `Plug-in ${p.name} (${p.id}): ${(e as Error).message}`, severity: 'error' });
      }
    }
  }

  uutState(exec: Execution): UutState {
    let s = this.uuts.get(exec.id);
    if (!s) { s = { uut: { serialNumber: '', uutIndex: 0, ...(exec.socket !== undefined ? { socket: exec.socket } : {}) }, startedAt: Date.now(), index: 0 }; this.uuts.set(exec.id, s); }
    return s;
  }

  /** Remembers the MainSequence callback's outcome for the UUT result (called by sequence calls). */
  noteCall(exec: Execution, frame: Frame, seqName: string, out: SeqOutcome, startedAt: number): void {
    if (seqName !== 'MainSequence' || !frame.isProcessModel) return;
    const s = this.uutState(exec);
    s.main = { status: out.status, records: out.records, startedAt, durationMs: Date.now() - startedAt, ...(out.error ? { error: out.error } : {}) };
  }

  /** On-the-fly result processing (ProcessModelPostResults): client results only. */
  async onTheFly(exec: Execution, records: ResultRecord[]): Promise<void> {
    const fly = this.plugins.filter((p) => p.onTheFly && p.plugin.onTheFlyStepResults);
    if (!fly.length) return;
    const modelPath = this.modelFile.path ?? '';
    const client = records.filter((r) => r.sequenceFile !== modelPath);
    if (!client.length) return;
    for (const p of fly) await Promise.resolve(p.plugin.onTheFlyStepResults!(this.ctx(exec, p), client)).catch(() => undefined);
  }

  uutResult(exec: Execution): UutResult {
    const s = this.uutState(exec);
    const m = s.main;
    const status: UutResult['status'] = !m ? (exec.terminating ? 'Terminated' : 'Error')
      : m.status === 'Aborted' ? 'Terminated' : m.status;
    return {
      executionId: exec.id,
      serialNumber: s.uut.serialNumber,
      ...(s.uut.batchSerialNumber ? { batchSerialNumber: s.uut.batchSerialNumber } : {}),
      ...(exec.socket !== undefined ? { socket: exec.socket } : {}),
      status,
      startedAt: s.startedAt,
      durationMs: Date.now() - s.startedAt,
      stationId: this.engine.opts.stationId ?? '',
      loginName: this.root.opts.user ?? this.engine.opts.user ?? '',
      sequenceFile: this.client.path ?? '',
      entryPoint: this.root.opts.entryPoint ?? '',
      results: m?.records ?? [],
      ...(s.uut.partNumber ? { partNumber: s.uut.partNumber } : {}),
      ...(m?.error ? { error: m.error } : {}),
    };
  }
}

// ---- model operations -----------------------------------------------------------------------------

function get(ctx: PropertyObject, lookup: string): PropertyObject | undefined {
  try { return resolve(ctx, parseLookup(lookup)); } catch { return undefined; }
}
function set(ctx: PropertyObject, lookup: string, v: string | number | boolean): void {
  const p = get(ctx, lookup);
  if (p) storeValue(p, v);
}
function readUut(ctx: PropertyObject, s: UutState): void {
  const u = get(ctx, 'Parameters.UUT');
  if (!u) return;
  const sn = field(u, 'SerialNumber')?.value;
  if (typeof sn === 'string') s.uut.serialNumber = sn;
  const pn = field(u, 'PartNumber')?.value;
  if (typeof pn === 'string' && pn) s.uut.partNumber = pn;
  const bsn = field(u, 'BatchSerialNumber')?.value;
  if (typeof bsn === 'string' && bsn) s.uut.batchSerialNumber = bsn;
}
function serialFrom(reply: unknown): string | null {
  if (reply === null || reply === undefined) return null;
  if (typeof reply === 'string') return reply;
  if (typeof reply === 'object') {
    const r = reply as { serialNumber?: unknown; stop?: unknown };
    if (r.stop) return null;
    if (r.serialNumber === null || r.serialNumber === undefined) return null;
    return String(r.serialNumber);
  }
  return String(reply);
}

type Op = (engine: Engine, exec: Execution, model: ModelRuntime, sx: StepExec, extra: Record<string, unknown>) => Promise<void> | void;

const OPS: Record<string, Op> = {
  Noop: () => {},

  ReadModelOptions: (engine, exec, model, sx) => {
    const dflt = model.kind === 'Parallel' || model.kind === 'Batch' ? 2 : 1;
    const fromModelOpt = stationOpt(engine.station, 'model.numTestSockets', dflt);
    const n = model.parent ? model.numSockets : stationOpt(engine.station, 'ModelOptions.NumTestSockets', fromModelOpt);
    set(sx.ctx, 'Parameters.ModelOptions.NumTestSockets', n);
    const showDlg = stationOpt(engine.station, 'model.parallelShowUutDlg', true);
    set(sx.ctx, 'Parameters.ModelOptions.ParallelModel_ShowUUTDlg', showDlg);
  },
  ApplyModelOptions: (_e, _x, model, sx) => {
    if (model.parent) return;
    const n = Number(get(sx.ctx, 'Parameters.ModelOptions.NumTestSockets')?.value ?? model.numSockets);
    if (model.kind === 'Parallel' || model.kind === 'Batch') model.numSockets = Math.max(1, Math.floor(n));
  },
  LoadPlugins: async (engine, exec, model) => {
    if (model.parent) return;
    let rpConfig = structuredClone(engine.resultProcessing);
    if (model.hasClientCallback('ReportOptions')) {
      const rpParams = container('Parameters', [
        container('ReportOptions', [
          str('Format', ''),
          bool('DisableReportGeneration', false),
          bool('GeneratePdf', false),
          bool('AppendIfExists', false),
          str('ReportFilePath', ''),
        ]),
      ]);
      const ret = await model.invokeClientCallback(exec, 'ReportOptions', rpParams);
      const ro = ret ? field(ret, 'ReportOptions') : undefined;
      if (ro) {
        const disabled = Boolean(field(ro, 'DisableReportGeneration')?.value);
        const fmt = String(field(ro, 'Format')?.value ?? '').trim().toLowerCase();
        const genPdf = Boolean(field(ro, 'GeneratePdf')?.value);
        const append = Boolean(field(ro, 'AppendIfExists')?.value);
        const filePath = String(field(ro, 'ReportFilePath')?.value ?? '').trim();
        rpConfig = {
          ...rpConfig,
          instances: rpConfig.instances.map((inst) => {
            if (inst.plugin !== 'Report') return inst;
            if (disabled) return { ...inst, enabled: false };
            const base = (inst.options ?? {}) as Record<string, unknown>;
            const inner = ((base.options ?? base) as Record<string, unknown>);
            const nextInner: Record<string, unknown> = { ...inner };
            if (fmt && ['html', 'xml', 'txt', 'atml5', 'atml6'].includes(fmt)) nextInner.format = fmt;
            if (genPdf) nextInner.generatePdf = true;
            if (append) nextInner.appendIfExists = true;
            if (filePath) {
              nextInner.path = {
                ...((inner.path as Record<string, unknown>) ?? {}),
                expression: filePath,
                directory: 'specific',
              };
            }
            return {
              ...inst,
              options: 'options' in base ? { ...base, options: nextInner } : nextInner,
            };
          }),
        };
      }
    }
    if (model.hasClientCallback('DatabaseOptions')) {
      const dbParams = container('Parameters', [
        container('DatabaseOptions', [
          bool('DisableDatabaseLogging', false),
          str('DataLink', ''),
          str('SchemaName', ''),
        ]),
      ]);
      const ret = await model.invokeClientCallback(exec, 'DatabaseOptions', dbParams);
      const dbo = ret ? field(ret, 'DatabaseOptions') : undefined;
      if (dbo) {
        const disabled = Boolean(field(dbo, 'DisableDatabaseLogging')?.value);
        const dataLink = String(field(dbo, 'DataLink')?.value ?? '').trim();
        const schemaName = String(field(dbo, 'SchemaName')?.value ?? '').trim();
        rpConfig = {
          ...rpConfig,
          instances: rpConfig.instances.map((inst) => {
            if (inst.plugin !== 'Database') return inst;
            if (disabled) return { ...inst, enabled: false };
            const base = (inst.options ?? {}) as Record<string, unknown>;
            const inner = ((base.options ?? base) as Record<string, unknown>);
            const nextInner: Record<string, unknown> = { ...inner };
            if (dataLink) nextInner.dataLink = dataLink;
            if (schemaName) nextInner.schemaName = schemaName;
            return {
              ...inst,
              options: 'options' in base ? { ...base, options: nextInner } : nextInner,
            };
          }),
        };
      }
    }
    model.plugins = instantiate(engine.plugins, rpConfig, (m) => engine.emit({ t: 'output', executionId: exec.id, message: m, severity: 'warning' }));
    await model.forPlugins(exec, (p, c) => p.plugin.initialize?.(c));
  },

  'Plugins.Begin': (_e, exec, model) => model.forPlugins(exec, (p, c) => p.plugin.begin?.(c)),
  'Plugins.PreUUT': async (_e, exec, model, sx) => {
    const s = model.uutState(exec);
    readUut(sx.ctx, s);
    if (!get(sx.ctx, 'Parameters.ContinueTesting')?.value) return;
    await model.forPlugins(exec, (p, c) => p.plugin.preUUT?.(c, { ...s.uut }));
  },
  'Plugins.UUTStart': async (engine, exec, model, sx) => {
    const s = model.uutState(exec);
    readUut(sx.ctx, s);
    s.startedAt = Date.now();
    s.main = undefined;
    engine.emit({
      t: 'uutStarted', executionId: exec.id, serialNumber: s.uut.serialNumber, startedAt: s.startedAt,
      ...(exec.socket !== undefined ? { socket: exec.socket } : {}),
      ...(s.uut.batchSerialNumber ? { batchSerialNumber: s.uut.batchSerialNumber } : {}),
    });
    await model.forPlugins(exec, (p, c) => p.plugin.uutStart?.(c, { ...s.uut }));
  },
  'Plugins.UUTDone': async (engine, exec, model, sx) => {
    const thread = [...exec.threads].find((t) => t.id === sx.services.threadId);
    await thread?.flushPostResults();
    const uut = model.uutResult(exec);
    model.uutState(exec).last = uut;
    model.root.batchUuts.push(uut);
    model.root.noteVerdict(uut.status);
    engine.emit({ t: 'uutDone', executionId: exec.id, uut });
    await model.forPlugins(exec, (p, c) => p.plugin.uutDone?.(c, uut));
    const uutParam = container('UUT', [
      str('SerialNumber', uut.serialNumber ?? ''),
      str('PartNumber', uut.partNumber ?? ''),
      str('Status', uut.status),
      num('DurationMs', uut.durationMs),
    ]);
    if (model.hasClientCallback('TestReport')) {
      await model.invokeClientCallback(exec, 'TestReport', container('Parameters', [uutParam, str('ReportText', '')]));
    }
    if (model.hasClientCallback('LogToDatabase')) {
      await model.invokeClientCallback(exec, 'LogToDatabase', container('Parameters', [uutParam]));
    }
  },
  'Plugins.PostUUT': async (_e, exec, model) => {
    const s = model.uutState(exec);
    const uut = s.last ?? model.uutResult(exec);
    await model.forPlugins(exec, (p, c) => p.plugin.postUUT?.(c, uut));
    s.index++;
    s.uut = { serialNumber: '', uutIndex: s.index, ...(exec.socket !== undefined ? { socket: exec.socket } : {}) };
  },
  'Plugins.PreBatch': (_e, exec, model) => {
    const c = model.coordinator;
    const sockets: UutInfo[] = (c?.serials ?? []).map((sn, i) => ({ serialNumber: sn, socket: i, uutIndex: c?.round ?? 0, batchSerialNumber: c?.batchSerial }));
    return model.forPlugins(exec, (p, ctx) => p.plugin.preBatch?.(ctx, sockets));
  },
  'Plugins.BatchStart': (_e, exec, model) => model.forPlugins(exec, (p, c) => p.plugin.batchStart?.(c)),
  'Plugins.BatchDone': (_e, exec, model) => {
    const uuts = model.batchUuts.splice(0);
    model.lastBatchUuts = [...uuts];
    return model.forPlugins(exec, (p, c) => p.plugin.batchDone?.(c, uuts));
  },
  'Plugins.PostBatch': (_e, exec, model) => model.forPlugins(exec, (p, c) => p.plugin.postBatch?.(c)),
  'Plugins.End': (_e, exec, model) => model.endPlugins(exec, exec.aborted ? 'Aborted' : exec.terminating ? 'Terminated' : model.root.worst),

  /** DoPreUUT: the UUT Information dialog (serial number, part number, or stop). */
  IdentifyUUT: async (engine, exec, model, sx) => {
    if (exec.terminating) { set(sx.ctx, 'Parameters.ContinueTesting', false); return; }
    const s = model.uutState(exec);
    let reply: unknown;
    try {
      reply = await engine.dialog(exec, 'uutInfo', {
        socket: exec.socket, uutIndex: s.index, model: model.kind, client: model.client.path ?? '',
        lastStatus: s.last?.status, lastSerial: s.last?.serialNumber,
      }, exec.socket);
    } catch {
      reply = null;
    }
    const sn = serialFrom(reply);
    if (sn === null) { set(sx.ctx, 'Parameters.ContinueTesting', false); return; }
    set(sx.ctx, 'Parameters.UUT.SerialNumber', sn);
    if (reply && typeof reply === 'object' && 'partNumber' in reply && (reply as { partNumber?: unknown }).partNumber !== undefined) {
      set(sx.ctx, 'Parameters.UUT.PartNumber', String((reply as { partNumber?: unknown }).partNumber ?? ''));
    }
    set(sx.ctx, 'Parameters.UUT.UUTLoopIndex', s.index);
    if (exec.socket !== undefined) set(sx.ctx, 'Parameters.UUT.TestSocketIndex', exec.socket);
    set(sx.ctx, 'Parameters.ContinueTesting', true);
  },
  /** DoPostUUT: the pass/fail/error/terminated banner (shown, not waited for). */
  UUTBanner: (engine, exec, model) => {
    if (!stationOpt(engine.station, 'model.showUutBanner', true)) return;
    const s = model.uutState(exec);
    const uut = s.last ?? model.uutResult(exec);
    engine.emit({
      t: 'dialog', executionId: exec.id, dialogId: engine.newDialogId(), kind: 'uutBanner',
      payload: { serialNumber: uut.serialNumber, partNumber: uut.partNumber, status: uut.status, durationMs: uut.durationMs, socket: exec.socket },
    });
  },

  CreateSocketExecutions: (engine, exec, model, _sx, extra) => {
    const entry = String(extra['entry'] ?? 'Test UUTs - Test Socket Entry Point');
    if (model.kind === 'Batch') model.coordinator ??= new BatchCoordinator(exec.id);
    const maskField = field(engine.station.options, 'TaskEnabledSockets');
    const mask = maskField?.kind === 'Array' ? (maskField.elements ?? []).map((el) => Boolean(el.value)) : null;
    for (let i = 0; i < model.numSockets; i++) {
      if (mask && i < mask.length && mask[i] === false) continue;
      const child = new ModelRuntime(engine, model.modelFile, model.client, { parent: model, socket: i });
      model.coordinator?.active.add(i);
      const se = engine.startExecution({
        file: model.modelFile, sequence: entry, name: `Test Socket ${i}`, parent: exec, socket: i, model: child, isProcessModel: true,
      });
      model.socketExecs.push(se);
    }
  },
  WaitForSockets: async (_e, _exec, model) => {
    await Promise.all(model.socketExecs.map((e) => e.done));
  },

  'Batch.InitializeModelData': (_e, exec, model) => { model.coordinator ??= new BatchCoordinator(exec.id); },
  'Batch.WaitForTestSockets': (_e, _x, model, sx, extra) => model.coordinator!.controllerWait(String(extra['point']), sx.signal),
  'Batch.AllowTestSocketsToContinue': (_e, _x, model, _sx, extra) => model.coordinator!.allow(String(extra['point'])),
  'Batch.AddThreadsToBatch': (_e, _x, model) => model.coordinator!.addThreads(),
  'Batch.SetContinueTesting': (_e, _x, model, sx) => { model.coordinator!.continueTesting = Boolean(get(sx.ctx, 'Locals.ContinueTesting')?.value); },
  'Batch.SyncWithController': (_e, exec, model, sx, extra) =>
    model.coordinator!.socketSync(String(extra['point']), exec.socket ?? 0, extra['nowait'] === true, sx.signal),
  'Batch.SyncWithControllerAtRestart': async (_e, exec, model, sx, extra) => {
    const c = model.coordinator!;
    await c.socketSync(String(extra['point']), exec.socket ?? 0, false, sx.signal);
    set(sx.ctx, 'Locals.ContinueTesting', c.continueTesting && !exec.terminating);
  },
  'Batch.RemoveFromBatch': () => {},
  'Batch.SocketDone': (_e, exec, model) => { model.coordinator?.socketDone(exec.socket ?? 0); },
  'Batch.SocketUUT': (_e, exec, model, sx) => {
    const c = model.coordinator!;
    const i = exec.socket ?? 0;
    const enabled = c.enabled.length === 0 || c.enabled[i] !== false;
    set(sx.ctx, 'Parameters.UUT.SerialNumber', c.serials[i] ?? '');
    set(sx.ctx, 'Parameters.UUT.BatchSerialNumber', c.batchSerial);
    set(sx.ctx, 'Parameters.UUT.TestSocketIndex', i);
    set(sx.ctx, 'Parameters.ContinueTesting', c.continueTesting && enabled);
  },
  /** DoPreBatch: one dialog for the whole batch (serial numbers per socket, or stop). */
  'Batch.BatchInfoDialog': async (engine, exec, model, sx) => {
    const c = model.coordinator!;
    let reply: unknown = null;
    if (!exec.terminating) {
      try { reply = await engine.dialog(exec, 'batchInfo', { sockets: model.numSockets, round: c.round }); } catch { reply = null; }
    }
    const r = reply as { serialNumbers?: string[]; enabled?: boolean[]; batchSerialNumber?: string; serialNumber?: string | null; stop?: boolean } | null;
    let stop = !r || r.stop === true || (r.serialNumbers === undefined && (r.serialNumber === null || r.serialNumber === undefined));
    if (!stop && r) {
      if (r.serialNumbers) c.serials = r.serialNumbers;
      else c.serials = Array.from({ length: model.numSockets }, (_v, i) => `${r.serialNumber}-${i}`);
      c.enabled = r.enabled ?? Array.from({ length: model.numSockets }, () => true);
      c.batchSerial = r.batchSerialNumber ?? (r.serialNumber ?? '');
      if (!c.serials.length || c.enabled.every((v) => !v)) stop = true;
    }
    set(sx.ctx, 'Parameters.ContinueTesting', !stop);
  },
  'Batch.Banner': (engine, exec, model) => {
    if (!stationOpt(engine.station, 'model.showUutBanner', true)) return;
    engine.emit({
      t: 'dialog', executionId: exec.id, dialogId: engine.newDialogId(), kind: 'uutBanner',
      payload: {
        batch: true, round: model.coordinator?.round, batchSerial: model.coordinator?.batchSerial,
        uuts: model.lastBatchUuts.map((u) => ({ socket: u.socket, serialNumber: u.serialNumber, status: u.status, durationMs: u.durationMs })),
      },
    });
  },

  /** Configuration entry points (Configuration_Entry_Points.txt). */
  'Config.ResultProcessing': async (engine, exec) => {
    const reply = await engine.dialog(exec, 'resultProcessing', engine.resultProcessing);
    if (reply && typeof reply === 'object' && Array.isArray((reply as { instances?: unknown }).instances)) {
      engine.resultProcessing = reply as typeof engine.resultProcessing;
      engine.emit({ t: 'stationOptions', path: 'ResultProcessing', value: reply });
    }
  },
  'Config.ModelOptions': async (engine, exec, model) => {
    const cur = { numTestSockets: stationOpt(engine.station, 'ModelOptions.NumTestSockets', model.numSockets) };
    const reply = await engine.dialog(exec, 'modelOptions', cur);
    if (reply && typeof reply === 'object') engine.emit({ t: 'stationOptions', path: 'ModelOptions', value: reply });
  },
};

/** The engine-internal adapter that performs model operations (module.entry names the operation). */
export function modelAdapter(engine: Engine): Adapter {
  return {
    id: MODEL_ADAPTER,
    displayName: 'Process model',
    unsupportedReason: () => null,
    async call(module, _inputs, sx): Promise<AdapterCallResult> {
      const t0 = performance.now();
      const exec = engine.executions.get(sx.services.executionId);
      const model = exec?.model;
      if (!exec || !model) throw new RuntimeError(`"${module.entry}" runs only inside a process model execution.`);
      const fn = OPS[module.entry ?? ''];
      if (!fn) throw new RuntimeError(`Unknown process model operation "${module.entry}".`);
      await fn(engine, exec, model, sx, module.extra ?? {});
      return { outputs: {}, moduleTimeMs: performance.now() - t0 };
    },
  };
}

/** Every model operation name (for the analyzer and docs). */
export const MODEL_OPERATIONS = Object.keys(OPS);
