// Result processing model plug-ins (NI "Process Model Plug-In Architecture", plan Task 28 + 49-51).
//
// FOR THE ENGINE LANE: this is the interface the built-in Report, Database and Offline Results plug-ins
// implement. A plug-in instance receives the documented entry points as method calls:
//   Model Plugin - Begin        -> begin(ctx)
//   Model Plugin - Pre UUT      -> preUut(ctx, info)        (before the serial number prompt)
//   Model Plugin - UUT Start    -> uutStart(ctx, info)      (serial number known)
//   Model Plugin - OnTheFly Step Results -> onTheFly(ctx, records)
//   Model Plugin - UUT Done     -> uutDone(ctx, uut)
//   Model Plugin - Post UUT     -> postUut(ctx, uut)
//   Model Plugin - Pre Batch / Batch Start / Batch Done / Post Batch -> preBatch / batchStart / batchDone / postBatch
//   Model Plugin - End          -> end(ctx, status)
// Plug-ins read only UutResult / ResultRecord (provenance rule). The engine can either call these hooks
// itself (src/engine/plugins.ts) or let main feed EngineEvents to ResultProcessor.handle(), which maps
// executionStarted / uutStarted / stepFinished / uutDone / executionFinished onto the same hooks.
import type { EngineEvent, ResultRecord, UutResult } from '../engine/contracts';

export interface UutInfo { serialNumber: string; socket?: number; batchSerialNumber?: string; startedAt: number }
export interface BatchInfo { batchSerialNumber: string; uuts: UutResult[] }

export type PluginOutput =
  | { t: 'report'; instanceId: string; executionId: string; path: string; format: string; pdfPath?: string }
  | { t: 'log'; instanceId?: string; level: LogLevel; message: string }
  | { t: 'error'; instanceId: string; message: string };

export type LogLevel = 'Debug' | 'Info' | 'Warning' | 'Error' | 'Fatal';

export interface PluginContext {
  executionId: string;
  /** Client sequence file path ('' when unsaved). */
  clientFile: string;
  modelType: 'Sequential' | 'Parallel' | 'Batch';
  /** <Temp>\TestSequencer, for reports with a temporary or temp-folder path. */
  tempDir: string;
  /** Clock, injectable for tests. */
  now(): number;
  emit(o: PluginOutput): void;
  /** Set by the offline utility: the .tsqr file the results came from (DB TSR_FILE_* columns). */
  tsr?: { fileName: string; fileId: string; closed: boolean };
  /** Runs an entry-point sequence from a custom .seq model plug-in when hosted in the engine. */
  runSequence?(seqFilePath: string, entryPoint: string, params?: Record<string, string | number | boolean>): Promise<boolean>;
  /** Invokes a client-overridden legacy process model callback (e.g. GetReportFilePath, ModifyReportHeader/Entry/Footer). */
  legacyCallbacks?: {
    has(name: string): boolean;
    invoke(name: string, params?: Record<string, string | number | boolean>): Promise<Record<string, string | number | boolean> | null>;
  };
}

export interface ResultPlugin {
  begin?(ctx: PluginContext): void | Promise<void>;
  preUut?(ctx: PluginContext, info: UutInfo): void | Promise<void>;
  uutStart?(ctx: PluginContext, info: UutInfo): void | Promise<void>;
  /** On-the-fly: top-level step results of the UUT on `socket`, as they finish (children included). */
  onTheFly?(ctx: PluginContext, records: ResultRecord[], socket?: number): void | Promise<void>;
  uutDone?(ctx: PluginContext, uut: UutResult): void | Promise<void>;
  postUut?(ctx: PluginContext, uut: UutResult): void | Promise<void>;
  preBatch?(ctx: PluginContext, batch: BatchInfo): void | Promise<void>;
  batchStart?(ctx: PluginContext, batch: BatchInfo): void | Promise<void>;
  batchDone?(ctx: PluginContext, batch: BatchInfo): void | Promise<void>;
  postBatch?(ctx: PluginContext, batch: BatchInfo): void | Promise<void>;
  /** The execution ended. `status` is the execution status; Aborted/Terminated mean a UUT may be open. */
  end?(ctx: PluginContext, status: string): void | Promise<void>;
}

export interface PluginInstance<O = unknown> {
  id: string;
  kind: string;
  /** Output column: descriptive name. */
  outputName: string;
  enabled: boolean;
  /** Shown in the Report pane (report plug-ins only). */
  display: boolean;
  newThread: 'no' | 'yes' | 'yesBeforeNextUut';
  options: O;
}

export interface ResultProcessingConfig {
  name: string;
  purpose: 'inline' | 'offline';
  instances: PluginInstance[];
}

export interface ResultProcessingSettings {
  active: string;
  configs: ResultProcessingConfig[];
  /** Disable all result processing globally across executions. */
  disabled?: boolean;
  /** Advanced Result Processing Settings: on-the-fly processing interval and batch size. */
  advanced: { onTheFlyIntervalMs: number; maxResultsPerBatch: number };
}

export interface PluginFactory<O = unknown> {
  kind: string;
  label: string;
  defaultOutputName: string;
  defaultOptions(): O;
  /** Options column summary. */
  summary(options: O): string;
  create(instance: PluginInstance<O>): ResultPlugin;
  /** Plug-ins that make no sense in an offline configuration (the offline results plug-in itself). */
  inlineOnly?: boolean;
  /** Template plug-ins (e.g. custom .seq) that users insert manually rather than appearing in default configs. */
  manualOnly?: boolean;
}

const factories = new Map<string, PluginFactory>();
export function registerPluginFactory<O>(f: PluginFactory<O>): void { factories.set(f.kind, f as unknown as PluginFactory); }
export function pluginFactory(kind: string): PluginFactory | undefined { return factories.get(kind); }
export function pluginFactories(): PluginFactory[] { return [...factories.values()]; }

export const INLINE_CONFIG = '<Default for Inline Processing>';
export const OFFLINE_CONFIG = '<Default for Offline Processing>';

let idn = 0;
export const newInstanceId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(++idn).toString(36)}`;

export function newInstance(kind: string, over: Partial<PluginInstance> = {}): PluginInstance {
  const f = pluginFactory(kind);
  return {
    id: newInstanceId(kind), kind, outputName: f?.defaultOutputName ?? kind, enabled: true, display: kind === 'report',
    newThread: 'no', options: f?.defaultOptions() ?? {}, ...over,
  };
}

/** Reset to Defaults: one instance of each installed plug-in (no offline plug-in in an offline config). */
export function defaultConfig(name: string, purpose: 'inline' | 'offline'): ResultProcessingConfig {
  const kinds = ['report', 'database', 'offline'].filter((k) => factories.has(k) && !(purpose === 'offline' && factories.get(k)!.inlineOnly));
  for (const f of factories.values()) if (!kinds.includes(f.kind) && !f.manualOnly && !(purpose === 'offline' && f.inlineOnly)) kinds.push(f.kind);
  return { name, purpose, instances: kinds.map((k) => newInstance(k, { enabled: k === 'report', id: `${k}-default` })) };
}

export function defaultSettings(): ResultProcessingSettings {
  return {
    active: INLINE_CONFIG,
    configs: [defaultConfig(INLINE_CONFIG, 'inline'), defaultConfig(OFFLINE_CONFIG, 'offline')],
    disabled: false,
    advanced: { onTheFlyIntervalMs: 0, maxResultsPerBatch: 500 },
  };
}

export function activeConfig(s: ResultProcessingSettings): ResultProcessingConfig {
  return s.configs.find((c) => c.name === s.active) ?? s.configs[0];
}

// ---- ResultProcessor: EngineEvents -> plug-in entry points ---------------------------------------

interface ExecState {
  ctx: PluginContext;
  plugins: { inst: PluginInstance; p: ResultPlugin }[];
  /** Per socket: the open UUT and the step records not yet passed on (children wait for their call). */
  open: Map<number, { info: UutInfo; rootDepth: number; pending: ResultRecord[] }>;
  uuts: UutResult[];
  deferred: Promise<unknown>[];
  beforeNextUut: Promise<unknown>[];
}

/**
 * Turns the engine's event stream into plug-in calls for one result processing configuration. Events are
 * handled strictly in order (a queue), so on-the-fly writes never interleave out of order.
 */
export class ResultProcessor {
  private execs = new Map<string, ExecState>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private config: () => ResultProcessingConfig,
    private makeCtx: (e: Extract<EngineEvent, { t: 'executionStarted' }>) => PluginContext,
  ) {}

  /** Queues an engine event; the returned promise settles when it (and everything before it) is processed. */
  handle(e: EngineEvent): Promise<void> {
    this.queue = this.queue.then(() => this.process(e)).catch(() => undefined);
    return this.queue;
  }

  /** Waits for queued and background ("New Thread") plug-in work. */
  async idle(): Promise<void> {
    await this.queue;
    await Promise.allSettled([...this.execs.values()].flatMap((x) => x.deferred));
  }

  private async call(x: ExecState, fn: (p: ResultPlugin) => void | Promise<void> | undefined): Promise<void> {
    for (const { inst, p } of x.plugins) {
      const run = async () => {
        try { await fn(p); } catch (err) { x.ctx.emit({ t: 'error', instanceId: inst.id, message: (err as Error).message }); }
      };
      if (inst.newThread === 'no') await run();
      else if (inst.newThread === 'yes') x.deferred.push(run());
      else x.beforeNextUut.push(run());
    }
  }

  private async process(e: EngineEvent): Promise<void> {
    if (e.t === 'executionStarted') {
      const cfg = this.config();
      const plugins = cfg.instances.filter((i) => i.enabled).flatMap((inst) => {
        const f = pluginFactory(inst.kind);
        return f ? [{ inst, p: f.create(inst) }] : [];
      });
      const x: ExecState = { ctx: this.makeCtx(e), plugins, open: new Map(), uuts: [], deferred: [], beforeNextUut: [] };
      this.execs.set(e.executionId, x);
      await this.call(x, (p) => p.begin?.(x.ctx));
      return;
    }
    if (!('executionId' in e) || !e.executionId) return;
    const x = this.execs.get(e.executionId);
    if (!x) return;
    switch (e.t) {
      case 'uutStarted': {
        await Promise.allSettled(x.beforeNextUut.splice(0));
        const info: UutInfo = { serialNumber: e.serialNumber, socket: e.socket, batchSerialNumber: e.batchSerialNumber, startedAt: e.startedAt };
        x.open.set(e.socket ?? 0, { info, rootDepth: Number.POSITIVE_INFINITY, pending: [] });
        await this.call(x, (p) => p.preUut?.(x.ctx, info));
        await this.call(x, (p) => p.uutStart?.(x.ctx, info));
        return;
      }
      case 'stepFinished': {
        const rec = e.result;
        const sock = rec.socket ?? 0;
        let u = x.open.get(sock);
        if (!u) {
          // No uutStarted (a model without it, or Single Pass): the UUT opens at its first result.
          u = { info: { serialNumber: '', socket: rec.socket, startedAt: rec.startedAt }, rootDepth: Number.POSITIVE_INFINITY, pending: [] };
          x.open.set(sock, u);
        }
        const d = rec.sequencePath.length;
        if (d < u.rootDepth) u.rootDepth = d;
        if (d > u.rootDepth) { u.pending.push(rec); return; } // a child: arrives again inside its call's result
        u.pending = u.pending.filter((p) => p.sequencePath.length <= d); // children now carried by this record
        const open = u;
        await this.call(x, (p) => p.onTheFly?.(x.ctx, [rec], open.info.socket));
        return;
      }
      case 'uutDone': {
        x.open.delete(e.uut.socket ?? 0);
        x.uuts.push(e.uut);
        await this.call(x, (p) => p.uutDone?.(x.ctx, e.uut));
        await this.call(x, (p) => p.postUut?.(x.ctx, e.uut));
        return;
      }
      case 'executionFinished': {
        // Aborted mid-UUT: hand plug-ins the orphaned child results so on-the-fly logs keep them.
        for (const [sock, u] of x.open) {
          if (u.pending.length) await this.call(x, (p) => p.onTheFly?.(x.ctx, u.pending, sock));
        }
        x.open.clear();
        if (x.ctx.modelType === 'Batch') {
          const batches = new Map<string, UutResult[]>();
          for (const u of x.uuts) if (u.batchSerialNumber !== undefined) batches.set(u.batchSerialNumber, [...(batches.get(u.batchSerialNumber) ?? []), u]);
          for (const [serial, uuts] of batches) {
            const b: BatchInfo = { batchSerialNumber: serial, uuts };
            await this.call(x, (p) => p.batchDone?.(x.ctx, b));
            await this.call(x, (p) => p.postBatch?.(x.ctx, b));
          }
        }
        await Promise.allSettled(x.beforeNextUut.splice(0));
        await this.call(x, (p) => p.end?.(x.ctx, e.status));
        await Promise.allSettled(x.deferred);
        this.execs.delete(e.executionId);
        return;
      }
      default:
        return;
    }
  }
}
