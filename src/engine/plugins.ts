// Process model plug-ins (Task 28, Process_Model_Plug-In_Architecture.txt, Model_Plug-in_Entry_Points.txt).
// A plug-in is code the model calls at fixed points (Begin, Pre UUT, UUT Start, OnTheFly Step Results,
// UUT Done, Post UUT, End, and the batch ones). The results lanes register the built-in Report, Database
// and Offline Results plug-ins here; a result processing configuration lists named instances of them, each
// with its own options, so two report instances with different formats both write.
import type { PropertyObject } from '../shared/model/property';
import type { ResultProcessingConfig, ResultRecord, UutResult } from './contracts';

export type ExecutionEndStatus = 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted';

export type ModelThreadType = 'sequential' | 'controller' | 'socket';

export interface PluginContext {
  executionId: string;
  threadType: ModelThreadType;
  socket?: number;
  numSockets: number;
  modelName: string;
  clientPath: string;
  stationId: string;
  loginName: string;
  entryPoint: string;
  /** Per-instance data the plug-in keeps between entry points (ModelData). */
  data: Record<string, unknown>;
  /** Executes a named sequence in a custom plug-in .seq file (returns false if entry point is absent). */
  runPluginSequence?(seqFilePath: string, entryPoint: string, params?: PropertyObject): Promise<boolean>;
  /** Invokes a client-overridden legacy process model callback (e.g. GetReportFilePath, ModifyReportHeader). */
  legacyCallbacks?: {
    has(name: string): boolean;
    invoke(name: string, params?: PropertyObject): Promise<PropertyObject | null>;
  };
}

export interface UutInfo { serialNumber: string; batchSerialNumber?: string; socket?: number; partNumber?: string; uutIndex: number }

/** One configured plug-in instance. Every entry point is optional ("implement only what you need"). */
export interface ModelPlugin {
  initialize?(ctx: PluginContext): void | Promise<void>;
  begin?(ctx: PluginContext): void | Promise<void>;
  preBatch?(ctx: PluginContext, sockets: UutInfo[]): void | Promise<void>;
  preUUT?(ctx: PluginContext, uut: UutInfo): void | Promise<void>;
  batchStart?(ctx: PluginContext): void | Promise<void>;
  uutStart?(ctx: PluginContext, uut: UutInfo): void | Promise<void>;
  onTheFlyStepResults?(ctx: PluginContext, results: ResultRecord[]): void | Promise<void>;
  uutDone?(ctx: PluginContext, uut: UutResult): void | Promise<void>;
  batchDone?(ctx: PluginContext, uuts: UutResult[]): void | Promise<void>;
  postUUT?(ctx: PluginContext, uut: UutResult): void | Promise<void>;
  postBatch?(ctx: PluginContext): void | Promise<void>;
  /**
   * End of the execution. `status` is how it ended: Passed, Failed or Error from the UUT verdicts, Terminated,
   * or Aborted (Abort skips the model's cleanup; the engine still calls End once so reports can close).
   */
  end?(ctx: PluginContext, status?: ExecutionEndStatus): void | Promise<void>;
}

export interface PluginFactory {
  /** Plug-in name as configurations reference it, e.g. "Report", "Database", "OfflineResults". */
  name: string;
  displayName?: string;
  /** Creates an instance for one execution with the instance's options. */
  create(options: unknown, instanceId: string): ModelPlugin;
}

export class PluginRegistry {
  private factories = new Map<string, PluginFactory>();
  register(f: PluginFactory): void { this.factories.set(f.name, f); }
  unregister(name: string): void { this.factories.delete(name); }
  get(name: string): PluginFactory | undefined { return this.factories.get(name); }
  list(): PluginFactory[] { return [...this.factories.values()]; }
}

/** The process-wide registry the built-in plug-ins register into (results lanes). */
export const pluginRegistry = new PluginRegistry();

export interface PluginInstance { id: string; name: string; onTheFly: boolean; plugin: ModelPlugin }

/** Instantiates the enabled instances of a configuration; unknown plug-in names are reported, not fatal. */
export function instantiate(reg: PluginRegistry, config: ResultProcessingConfig, warn: (msg: string) => void): PluginInstance[] {
  const out: PluginInstance[] = [];
  for (const inst of config.instances) {
    if (!inst.enabled) continue;
    const f = reg.get(inst.plugin);
    if (!f) { warn(`Result processing plug-in "${inst.plugin}" is not installed.`); continue; }
    out.push({ id: inst.id, name: inst.plugin, onTheFly: !!inst.onTheFly, plugin: f.create(inst.options, inst.id) });
  }
  return out;
}
