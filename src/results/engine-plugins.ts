// Bridges the built-in Report, Database and Offline Results plug-ins (src/results/plugins.ts) into the
// engine lane's process model plug-in registry (src/engine/plugins.ts). The engine's model calls the
// entry points itself (LoadPlugins, Plugins.Begin ... Plugins.End); this file only adapts the call shapes.
// Names the engine configuration uses: "Report", "Database", "OfflineResults" (KIND_TO_ENGINE).
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResultProcessingConfig as EngineConfig, ResultRecord, UutResult } from '../engine/contracts';
import { bool, container, num, str } from '../shared/model/property';
import { pluginRegistry, type ModelPlugin, type PluginContext as EngineCtx, type PluginRegistry, type UutInfo as EngineUut } from '../engine/plugins';
import './custom-plugin';
import './db/plugin';
import './offline';
import {
  pluginFactories, pluginFactory, type PluginContext, type PluginOutput, type PluginInstance, type ResultPlugin, type ResultProcessingConfig,
} from './plugins';
import './report/plugin';

export const KIND_TO_ENGINE: Record<string, string> = { report: 'Report', database: 'Database', offline: 'OfflineResults', customSeq: 'CustomSeq' };
const ENGINE_TO_KIND = Object.fromEntries(Object.entries(KIND_TO_ENGINE).map(([k, v]) => [v, k]));

/** Where plug-in outputs (report paths, log lines, errors) go; main points it at the renderer. */
export interface PluginHost { tempDir: string; emit(o: PluginOutput & { executionId?: string }): void; now?(): number }
let host: PluginHost = { tempDir: join(tmpdir(), 'TestSequencer'), emit: () => undefined };
export function setPluginHost(h: PluginHost): void { host = h; }

const onTheFlyOf = (inst: PluginInstance) => !!(inst.options as { onTheFly?: boolean } | null)?.onTheFly;

/** Our settings shape -> the engine's ResultProcessingConfig (sent with { t: 'setResultProcessing' }). */
export function toEngineConfig(c: ResultProcessingConfig, disabled = false): EngineConfig {
  if (disabled) return { name: c.name, instances: [] };
  return {
    name: c.name,
    instances: c.instances.map((i) => ({
      id: i.id, plugin: KIND_TO_ENGINE[i.kind] ?? i.kind, enabled: i.enabled, onTheFly: onTheFlyOf(i),
      // The adapter needs the whole instance (output name, display); options travel inside it.
      options: { ...i },
    })),
  };
}

function modelType(ctx: EngineCtx): PluginContext['modelType'] {
  return /batch/i.test(ctx.modelName) ? 'Batch' : /parallel/i.test(ctx.modelName) ? 'Parallel' : 'Sequential';
}

function ourCtx(ctx: EngineCtx): PluginContext {
  return {
    executionId: ctx.executionId, clientFile: ctx.clientPath, modelType: modelType(ctx), tempDir: host.tempDir,
    now: () => (host.now ? host.now() : Date.now()),
    emit: (o) => host.emit({ ...o, executionId: ctx.executionId }),
    runSequence: (seqFilePath, entryPoint, params) => {
      if (!ctx.runPluginSequence) return Promise.resolve(false);
      const fields = Object.entries(params ?? {}).map(([k, v]) =>
        typeof v === 'number' ? num(k, v) : typeof v === 'boolean' ? bool(k, v) : str(k, String(v)),
      );
      return ctx.runPluginSequence(seqFilePath, entryPoint, container('Parameters', fields));
    },
    ...(ctx.legacyCallbacks ? {
      legacyCallbacks: {
        has: (name: string) => ctx.legacyCallbacks!.has(name),
        invoke: async (name: string, params?: Record<string, string | number | boolean>) => {
          const fields = Object.entries(params ?? {}).map(([k, v]) =>
            typeof v === 'number' ? num(k, v) : typeof v === 'boolean' ? bool(k, v) : str(k, String(v)),
          );
          const ret = await ctx.legacyCallbacks!.invoke(name, container('Parameters', fields));
          if (!ret) return null;
          const out: Record<string, string | number | boolean> = {};
          for (const f of ret.fields ?? []) {
            if (typeof f.value === 'string' || typeof f.value === 'number' || typeof f.value === 'boolean') out[f.name] = f.value;
          }
          return out;
        },
      },
    } : {}),
  };
}

const info = (u: EngineUut) => ({ serialNumber: u.serialNumber, socket: u.socket, batchSerialNumber: u.batchSerialNumber, startedAt: Date.now() });

/** Wraps one of our plug-ins as an engine ModelPlugin. One wrapper serves all sockets of an execution. */
export function adapt(p: ResultPlugin, inst: PluginInstance): ModelPlugin {
  let ended = false;
  const batch: UutResult[] = [];
  const guard = async (fn: () => unknown) => {
    try { await fn(); } catch (e) { host.emit({ t: 'error', instanceId: inst.id, message: (e as Error).message }); throw e; }
  };
  return {
    begin: (c) => guard(() => (c.threadType !== 'socket' ? p.begin?.(ourCtx(c)) : undefined)),
    preUUT: (c, u) => guard(() => p.preUut?.(ourCtx(c), info(u))),
    uutStart: (c, u) => guard(() => p.uutStart?.(ourCtx(c), info(u))),
    onTheFlyStepResults: (c, rs: ResultRecord[]) => guard(() => p.onTheFly?.(ourCtx(c), rs, c.socket)),
    uutDone: (c, u) => guard(() => { batch.push(u); return p.uutDone?.(ourCtx(c), u); }),
    postUUT: (c, u) => guard(() => p.postUut?.(ourCtx(c), u)),
    preBatch: (c) => guard(() => p.preBatch?.(ourCtx(c), { batchSerialNumber: '', uuts: [] })),
    batchStart: (c) => guard(() => p.batchStart?.(ourCtx(c), { batchSerialNumber: '', uuts: [] })),
    batchDone: (c, uuts) => guard(() => p.batchDone?.(ourCtx(c), { batchSerialNumber: uuts[0]?.batchSerialNumber ?? '', uuts })),
    postBatch: (c) => guard(() => p.postBatch?.(ourCtx(c), { batchSerialNumber: batch[0]?.batchSerialNumber ?? '', uuts: [...batch] })),
    end: (c, status) => guard(() => {
      if (ended || c.threadType === 'socket') return undefined;
      ended = true;
      // The engine passes the execution status (Passed, Failed, Error, Terminated, Aborted).
      return p.end?.(ourCtx(c), status ?? 'Terminated');
    }),
  };
}

/** Registers every installed results plug-in with the engine registry (idempotent). */
export function registerWithEngine(reg: PluginRegistry = pluginRegistry): void {
  for (const f of pluginFactories()) {
    const name = KIND_TO_ENGINE[f.kind] ?? f.kind;
    reg.register({
      name, displayName: f.label,
      create: (options, instanceId) => {
        const o = (options ?? {}) as Partial<PluginInstance>;
        // Options from toEngineConfig carry the whole instance; bare options are accepted too.
        const inst: PluginInstance = 'kind' in o && 'options' in o
          ? { ...(o as PluginInstance), id: instanceId }
          : { id: instanceId, kind: f.kind, outputName: f.defaultOutputName, enabled: true, display: f.kind === 'report', newThread: 'no', options: options ?? f.defaultOptions() };
        return adapt(f.create(inst), inst);
      },
    });
  }
}

export const kindOfEnginePlugin = (name: string): string | undefined => ENGINE_TO_KIND[name] ?? (pluginFactory(name) ? name : undefined);
