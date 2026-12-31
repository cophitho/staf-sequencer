// The executor (Task 24): engine, executions and threads. A thread runs sequence invocations (frames):
// Setup, Main, Cleanup step groups (Step_Groups.txt), each step through the 37 actions (step-actions.ts).
// Run-time errors jump to Cleanup and propagate up the call stack (Run-Time_Errors.txt). Terminate runs
// Cleanup; Abort does not (Terminating_and_Aborting_Executions.txt).
import '../shared/steps/registry';
import { clone, container, field, parseLookup, resolve, str, bool, type PropertyObject } from '../shared/model/property';
import { baseResult } from '../shared/model/factory';
import type { ModuleCall, SequenceDoc, SequenceFileDoc, StationDoc, StepDoc, StepGroupName, StepStatus, TypeDef } from '../shared/model/doc';
import { getStepType } from '../shared/steps/catalog';
import type { ExprEnv, ExprValue } from '../shared/expr/contracts';
import type {
  Adapter, Breakpoint, EngineEvent, EngineRequest, ExecutionId, ProfileSample, ResultProcessingConfig, ResultRecord,
  StepBehavior, StepExec, StepServices, SyncRegistry,
} from './contracts';
import { stepBehaviors } from './steps/index';
import { featureCallBehavior } from './steps/feature-calls';
import { getAdapter } from '../adapters/index';
import { switchingFor } from './steps/switching';
import { substepsOf } from './steps/custom';
import { abortAll, releaseExecution, sequenceReturned } from '../adapters/call';
import { preloadModules, runModuleCall, type ModuleContext } from '../adapters/framework';
import { unsupportedAdapter } from '../adapters/unsupported';
import { Frame, stationOpt, storeValue, type AsyncOutcome } from './context';
import { analyzeBlocks } from './flow-blocks';
import { AbortExecution, RuntimeError, executeStep, getStatus, setStatus, type GroupRun, type StepRun } from './step-actions';
import { SyncRegistryImpl, instrumentSync } from './sync/registry';
import { exprApi } from './expr/index';
import { runEngineCallbacks, type EngineCallbackKind } from './callbacks';
import { callSequenceFromStep, waitForAsync } from './calls';
import { afterStep, beforeStep, pauseThread } from './debug';
import { builtinModelFile, ModelRuntime, resolveModel, MODEL_ADAPTER } from './models';
import { pluginRegistry, type PluginRegistry } from './plugins';
import type { RemoteRunner, RemoteCallRequest, RemoteCallResult } from './remote';

export type ExecStatus = 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted';

export type TraceEvent =
  | { kind: 'action'; n: number; name: string; stepId: string; stepName: string; sequence: string; executionId: string }
  | { kind: 'sequence'; phase: 'enter' | 'exit'; name: string; file: string; executionId: string; threadId: number; depth: number; isProcessModel: boolean };

export interface EngineOptions {
  emit(e: EngineEvent): void;
  station?: StationDoc;
  platform?: NodeJS.Platform;
  /** Extra or replacement step behaviours (looked up before the registered families). */
  behaviors?: StepBehavior[];
  /** Extra or replacement adapters (looked up before src/adapters). */
  adapters?: Adapter[];
  /** Loads a sequence file by path (Sequence Call to another file, model files). Default: src/files. */
  loadFile?(path: string, relativeTo: string | null): Promise<SequenceFileDoc>;
  /** StationCallbacks.seq (Station engine callbacks). */
  stationCallbacks?: SequenceFileDoc | null;
  /** FrontEndCallbacks.seq (LoginLogout and the rest). */
  frontEndCallbacks?: SequenceFileDoc | null;
  remote?: RemoteRunner;
  plugins?: PluginRegistry;
  resultProcessing?: ResultProcessingConfig;
  trace?(t: TraceEvent): void;
  switching?: ExprEnv['switching'];
  currentUserHasPrivilege?(privilege: string): boolean;
  user?: string;
  stationId?: string;
  /** Workspace the run belongs to (adapters search its folders). */
  workspacePath?: string | null;
}

export interface ExecSpec {
  file: SequenceFileDoc;
  sequence: string;
  name?: string;
  params?: PropertyObject;
  parent?: Execution;
  socket?: number;
  model?: ModelRuntime;
  interactive?: { stepIds: string[]; loopCount?: number; runFromStepId?: string; targetSequence?: string };
  breakOnFirstStep?: boolean;
  requestId?: string;
  isProcessModel?: boolean;
}

export interface SeqOutcome {
  status: ExecStatus;
  error?: { code: number; msg: string };
  records: ResultRecord[];
  frame: Frame;
}

interface PendingDialog { resolve(v: unknown): void; reject(e: Error): void; executionId: string; socket?: number; kind: string }

const GROUPS: StepGroupName[] = ['Setup', 'Main', 'Cleanup'];
const groupSteps = (seq: SequenceDoc, g: StepGroupName) => (g === 'Setup' ? seq.setup : g === 'Main' ? seq.main : seq.cleanup);

// ---- Engine --------------------------------------------------------------------------------------

export class Engine {
  readonly opts: EngineOptions;
  station: StationDoc;
  readonly sync = new SyncRegistryImpl();
  readonly executions = new Map<ExecutionId, Execution>();
  readonly plugins: PluginRegistry;
  resultProcessing: ResultProcessingConfig;
  breakpoints: Breakpoint[] = [];
  /** Pass counters per breakpoint (Breakpoint Settings: skip n, break on n+1, repeat). */
  readonly bpPasses = new Map<string, number>();
  watches: { id: string; expr: string; breakWhenChanged?: boolean; breakCondition?: string }[] = [];
  readonly watchValues = new Map<string, string>();
  tracing = { enabled: false, delayMs: 0 };
  profilerEnabled = false;
  debugOptions = { breakOnStepFailure: false, breakOnSequenceFailure: false };
  readonly pending = new Map<string, PendingDialog>();
  private nextExec = 1;
  nextThread = 1;
  private nextDialog = 1;
  private nextInteractive = 1;
  private fileCache = new Map<string, SequenceFileDoc>();

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.station = opts.station ?? {
      stationGlobals: container('StationGlobals'), options: container('StationOptions'),
      searchDirectories: [], typePalettes: [], modelPath: 'SequentialModel.seq',
    };
    this.plugins = opts.plugins ?? pluginRegistry;
    this.resultProcessing = opts.resultProcessing ?? { instances: [] };
  }

  get platform(): NodeJS.Platform { return this.opts.platform ?? process.platform; }

  /** ExprEnv.switching: the injected provider, else the station's (routes and sessions from station options). */
  get switching(): ExprEnv['switching'] { return this.opts.switching ?? (switchingFor(this.station) as unknown as ExprEnv['switching']); }

  emit(e: EngineEvent): void {
    try { this.opts.emit(e); } catch { /* a listener must never stop a run */ }
  }

  trace(t: TraceEvent): void { this.opts.trace?.(t); }

  behaviorFor(type: string): StepBehavior | undefined {
    return this.opts.behaviors?.find((b) => b.type === type)
      ?? stepBehaviors.find((b) => b.type === type)
      ?? (type.startsWith('STAF_FC_') ? featureCallBehavior(type) : undefined);
  }

  /** Whether a step calls its code module at action 16. Types without a module (flow, Statement) do not. */
  usesModule(step: StepDoc): boolean {
    const info = getStepType(step.type);
    if (info) return info.usesModule;
    return (step.module?.adapter ?? step.adapter ?? 'None') !== 'None';
  }

  findAdapter(id: string): Adapter | undefined {
    if (id === MODEL_ADAPTER) return this.modelAdapter;
    return this.opts.adapters?.find((a) => a.id === id) ?? getAdapter(id);
  }

  /** The adapter for a module, or a run-time error naming it when this platform cannot run it (plan A4). */
  adapterFor(id: string): Adapter {
    const a = this.findAdapter(id);
    if (!a || a.unsupportedReason(this.platform) !== null) throw new RuntimeError(`Module not supported on this platform: ${id}`, -17001);
    return a;
  }

  /** Engine-internal adapter that runs process model operations (models.ts). */
  modelAdapter?: Adapter;

  /** Loads (and caches) a sequence file. Our process models resolve by name without touching disk. */
  async loadFile(path: string, relativeTo: string | null): Promise<SequenceFileDoc> {
    const builtin = builtinModelFile(path);
    if (builtin) return builtin;
    const key = `${relativeTo ?? ''}|${path}`;
    const hit = this.fileCache.get(key);
    if (hit) return hit;
    let doc: SequenceFileDoc;
    if (this.opts.loadFile) doc = await this.opts.loadFile(path, relativeTo);
    else {
      const { readSequenceFile } = await import('../files/index');
      const { resolve: resolvePath, dirname, isAbsolute } = await import('node:path');
      const full = isAbsolute(path) || !relativeTo ? path : resolvePath(dirname(relativeTo), path);
      doc = { ...(await readSequenceFile(full)).doc, path: full };
    }
    this.fileCache.set(key, doc);
    return doc;
  }

  newDialogId(): string { return `dlg${this.nextDialog++}`; }

  /** Shows a dialog in the UI and waits for its reply (dialogReply, or uutInfo for UUT dialogs). */
  dialog(exec: Execution, kind: Extract<EngineEvent, { t: 'dialog' }>['kind'], payload: unknown, socket?: number): Promise<unknown> {
    const dialogId = this.newDialogId();
    return new Promise((resolveP, reject) => {
      this.pending.set(dialogId, { resolve: resolveP, reject, executionId: exec.id, socket, kind });
      const stop = () => { if (this.pending.delete(dialogId)) reject(new AbortExecution()); };
      exec.onStop(stop);
      this.emit({ t: 'dialog', executionId: exec.id, dialogId, kind, payload });
    });
  }

  private reply(dialogId: string, value: unknown): void {
    const p = this.pending.get(dialogId);
    if (!p) return;
    this.pending.delete(dialogId);
    p.resolve(value);
  }

  // ---- requests -------------------------------------------------------------------------------

  async handle(req: EngineRequest): Promise<void> {
    try {
      await this.handleInner(req);
    } catch (e) {
      this.emit({ t: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  private async handleInner(req: EngineRequest): Promise<void> {
    const ex = 'executionId' in req ? this.executions.get(req.executionId as string) : undefined;
    switch (req.t) {
      case 'start': await this.start(req); return;
      case 'pause': ex?.breakAll(); return;
      case 'resume': ex?.resumeAll('run'); return;
      case 'stepOver': case 'stepInto': case 'stepOut': ex?.resumeThread(req.threadId, req.t); return;
      case 'setNextStep': ex?.setNextStep(req.threadId, req.stepId); return;
      case 'terminate': ex?.terminate(); return;
      case 'abort': ex?.abort(); return;
      case 'terminateAll': for (const e of this.executions.values()) e.terminate(); return;
      case 'abortAll': for (const e of this.executions.values()) e.abort(); return;
      case 'breakAll': for (const e of this.executions.values()) e.breakAll(); return;
      case 'resumeAll': for (const e of this.executions.values()) e.resumeAll('run'); return;
      case 'setBreakpoints': this.breakpoints = req.breakpoints; this.bpPasses.clear(); return;
      case 'setWatches': this.watches = req.watches; this.watchValues.clear(); return;
      case 'evaluate': {
        try {
          if (!ex) throw new Error('No such execution.');
          const th = (req.threadId !== undefined ? ex.threadById(req.threadId) : undefined) ?? ex.rootThread;
          const fr = th?.frames[th.frames.length - 1 - (req.frame ?? 0)];
          if (!th || !fr) throw new Error('The execution has no sequence running.');
          const v = exprApi().evaluate(req.expr, fr.ctx, th.env());
          this.emit({ t: 'evalResult', requestId: req.requestId, value: plainOf(v) });
        } catch (e) {
          this.emit({ t: 'evalResult', requestId: req.requestId, error: (e as Error).message });
        }
        return;
      }
      case 'uutInfo': {
        for (const [id, p] of this.pending) {
          if (p.kind !== 'uutInfo' && p.kind !== 'batchInfo') continue;
          const execMatch = p.executionId === req.executionId || this.executions.get(p.executionId)?.parent?.id === req.executionId;
          if (execMatch && (req.socket === undefined || p.socket === undefined || p.socket === req.socket)) {
            this.reply(id, { serialNumber: req.serialNumber });
            return;
          }
        }
        return;
      }
      case 'dialogReply': this.reply(req.dialogId, req.value); return;
      case 'setTracing': this.tracing = { enabled: req.enabled, delayMs: req.delayMs ?? 0 }; return;
      case 'profiler': this.profilerEnabled = req.enabled; return;
      case 'setDebugOptions':
        if (req.breakOnStepFailure !== undefined) this.debugOptions.breakOnStepFailure = req.breakOnStepFailure;
        if (req.breakOnSequenceFailure !== undefined) this.debugOptions.breakOnSequenceFailure = req.breakOnSequenceFailure;
        return;
      case 'unloadAllModules':
        this.fileCache.clear();
        for (const a of this.opts.adapters ?? []) await a.unload?.('all').catch(() => undefined);
        this.emit({ t: 'output', message: 'All cached sequence files and modules unloaded.', severity: 'info' });
        return;
      case 'setResultProcessing': this.resultProcessing = req.config; return;
      case 'setStation': this.station = req.station; return;
      case 'frontEndCallback': {
        try {
          const value = await this.runFrontEndCallback(req.name, req.params ?? {});
          this.emit({ t: 'reply', requestId: req.requestId, ok: true, value });
        } catch (e) {
          this.emit({ t: 'reply', requestId: req.requestId, ok: false, error: (e as Error).message });
        }
        return;
      }
    }
  }

  /** Starts an execution from a UI request: a plain sequence, or a process model entry point. */
  async start(req: Extract<EngineRequest, { t: 'start' }>): Promise<Execution> {
    if (req.station) this.station = req.station;
    const r = req;
    if (r.resultProcessing) this.resultProcessing = r.resultProcessing;
    const interactive = req.interactive || r.runFromStepId
      ? {
          stepIds: req.interactive?.stepIds ?? [],
          loopCount: req.interactive?.loopCount,
          runFromStepId: r.runFromStepId,
          ...(req.entryPoint ? { targetSequence: req.sequence || 'MainSequence' } : {}),
        }
      : undefined;
    if (interactive && interactive.stepIds.length > 0) {
      const targetSeqName = req.sequence || 'MainSequence';
      const targetSeq = req.file.sequences.find((s) => s.name === targetSeqName);
      const allIds = new Set(targetSeq ? [...targetSeq.setup, ...targetSeq.main, ...targetSeq.cleanup].map((s) => s.id) : []);
      if (!interactive.stepIds.some((id) => allIds.has(id))) {
        throw new Error(`None of the selected steps were found in "${targetSeqName}".`);
      }
    }
    if (req.entryPoint) {
      const modelFile = await resolveModel(this, req.file, req.modelPath);
      if (!modelFile) throw new Error('This sequence file has no process model. Choose a model or run the sequence directly.');
      const model = new ModelRuntime(this, modelFile, req.file, { user: req.user, entryPoint: req.entryPoint });
      return this.startExecution({
        file: modelFile, sequence: req.entryPoint, name: `${req.entryPoint} (${req.file.path ?? 'Untitled'})`, model,
        interactive, breakOnFirstStep: req.breakOnFirstStep, requestId: req.requestId, isProcessModel: true,
      });
    }
    return this.startExecution({
      file: req.file, sequence: req.sequence, interactive, breakOnFirstStep: req.breakOnFirstStep, requestId: req.requestId,
    });
  }

  startExecution(spec: ExecSpec): Execution {
    const id = `E${this.nextExec++}`;
    const exec = new Execution(this, id, spec);
    if (spec.interactive) exec.interactiveExeNum = this.nextInteractive++;
    this.executions.set(id, exec);
    this.emit({
      t: 'executionStarted', executionId: id, name: exec.name, file: spec.model?.client.path ?? spec.file.path ?? '',
      ...(spec.socket !== undefined ? { socket: spec.socket } : {}),
      ...(spec.requestId ? { requestId: spec.requestId } : {}),
      ...(spec.parent ? { parentId: spec.parent.id } : {}),
      ...(spec.interactive ? { interactive: true } : {}),
    });
    exec.run();
    return exec;
  }

  /** Resolves when every execution has finished. */
  async idle(): Promise<void> {
    for (;;) {
      const live = [...this.executions.values()].filter((e) => !e.finished);
      if (!live.length) return;
      await Promise.all(live.map((e) => e.done));
    }
  }

  /** Runs a sequence on behalf of a remote caller (station lane gRPC server) and returns its outputs. */
  async serveRemoteCall(req: RemoteCallRequest): Promise<RemoteCallResult> {
    const file = req.file ?? (req.filePath ? await this.loadFile(req.filePath, null) : null);
    if (!file) throw new Error('The remote call names no sequence file.');
    const seq = file.sequences.find((s) => s.name === req.sequence);
    if (!seq) throw new Error(`Sequence "${req.sequence}" not found.`);
    const params = clone(seq.parameters);
    for (const p of params.fields ?? []) {
      const a = req.parameters ? field(req.parameters, p.name) : undefined;
      if (a) storeValue(p, a);
    }
    const exec = this.startExecution({ file, sequence: req.sequence, params, name: `${req.sequence} (remote)` });
    const r = await exec.done;
    return {
      status: r.status === 'Aborted' ? 'Error' : r.status, results: r.results, parameters: r.parameters,
      ...(r.error ? { error: r.error } : {}),
    };
  }

  /** Runs a front-end callback (FrontEndCallbacks.seq), e.g. LoginLogout. Returns its parameters. */
  async runFrontEndCallback(name: string, params: Record<string, unknown>): Promise<unknown> {
    const file = this.opts.frontEndCallbacks;
    const seq = file?.sequences.find((s) => s.name === name);
    if (!file || !seq) return null;
    const p = clone(seq.parameters);
    for (const f of p.fields ?? []) if (f.name in params) storeValue(f, params[f.name] as ExprValue);
    const exec = this.startExecution({ file, sequence: name, params: p, name });
    const r = await exec.done;
    if (r.status === 'Error') throw new Error(r.error?.msg ?? `${name} failed.`);
    return r.parameters;
  }
}

function plainOf(v: ExprValue): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const p = v as PropertyObject;
    if (p.kind === 'Container') return Object.fromEntries((p.fields ?? []).map((f) => [f.name, plainOf(f.kind === 'Container' || f.kind === 'Array' ? f : (f.value as ExprValue))]));
    if (p.kind === 'Array') return (p.elements ?? []).map((e) => plainOf(e.kind === 'Container' || e.kind === 'Array' ? e : (e.value as ExprValue)));
  }
  if (Array.isArray(v)) return v.map(plainOf);
  return typeof v === 'bigint' ? v.toString() : v;
}

// ---- Execution -----------------------------------------------------------------------------------

export interface ExecResult {
  status: ExecStatus;
  results: ResultRecord[];
  error?: { code: number; msg: string };
  parameters: PropertyObject;
}

export class Execution {
  readonly id: ExecutionId;
  readonly name: string;
  readonly engine: Engine;
  readonly spec: ExecSpec;
  readonly parent?: Execution;
  readonly socket?: number;
  readonly model?: ModelRuntime;
  readonly threads = new Set<Thread>();
  rootThread?: Thread;
  terminating = false;
  aborted = false;
  finished = false;
  results: ResultRecord[] = [];
  readonly sessions = new Map<string, unknown>();
  readonly fileGlobals = new Map<SequenceFileDoc, PropertyObject>();
  readonly loadedFiles = new Set<SequenceFileDoc>();
  readonly onExit: (() => void | Promise<void>)[] = [];
  interactiveExeNum?: number;
  /** Station option: interactive failures and errors propagate to the execution. */
  interactivePropagates = true;
  readonly profile: ProfileSample[] = [];
  readonly done: Promise<ExecResult>;
  private resolveDone!: (r: ExecResult) => void;
  private stopListeners = new Set<() => void>();

  constructor(engine: Engine, id: string, spec: ExecSpec) {
    this.engine = engine;
    this.id = id;
    this.spec = spec;
    this.name = spec.name ?? spec.sequence;
    this.parent = spec.parent;
    this.socket = spec.socket;
    this.model = spec.model;
    this.done = new Promise((r) => { this.resolveDone = r; });
  }

  /** Batch this execution's thread belongs to (Batch model sockets), for batch synchronization. */
  batch(): { name: string; size: number } | undefined {
    return this.model?.batchFor(this);
  }

  /** Called when the execution stops (terminate or abort): pending dialogs and waits give up. */
  onStop(fn: () => void): void { this.stopListeners.add(fn); }

  private copies = new Map<SequenceFileDoc, SequenceFileDoc>();
  /** This execution's run-time copy of a file (made on first use; the document itself is never written). */
  runtimeCopy(file: SequenceFileDoc): SequenceFileDoc {
    let c = this.copies.get(file);
    if (!c) { c = clone(file); this.copies.set(file, c); }
    return c;
  }
  /** A sequence as this execution runs it: from the run-time copy when one exists (Property Loader edits). */
  runtimeSeq(file: SequenceFileDoc, seq: SequenceDoc): SequenceDoc {
    return this.copies.get(file)?.sequences.find((s) => s.name === seq.name) ?? seq;
  }

  fileGlobalsFor(file: SequenceFileDoc): PropertyObject {
    let g = this.fileGlobals.get(file);
    if (!g) {
      // A socket execution shares its controller's file globals for the model file only.
      g = clone(file.fileGlobals);
      g.name = 'FileGlobals';
      this.fileGlobals.set(file, g);
    }
    return g;
  }

  newThread(): Thread {
    const t = new Thread(this, this.engine.nextThread++);
    this.threads.add(t);
    return t;
  }

  threadById(id: number): Thread | undefined {
    return [...this.threads].find((t) => t.id === id);
  }

  terminate(): void {
    if (this.terminating || this.finished) return;
    this.terminating = true;
    for (const t of this.threads) t.onTerminate();
    // Socket executions of a process model stop with their controller.
    for (const e of this.engine.executions.values()) if (e.parent === this && e.socket !== undefined) e.terminate();
    for (const fn of this.stopListeners) fn();
    this.resumeAll('run');
  }

  abort(): void {
    if (this.aborted || this.finished) return;
    this.aborted = true;
    this.terminating = true;
    for (const t of this.threads) t.onAbort();
    for (const e of this.engine.executions.values()) if (e.parent === this && e.socket !== undefined) e.abort();
    for (const fn of this.stopListeners) fn();
    // Kill hung code modules (adapter hosts) so the engine survives (Review Focus 4).
    for (const a of this.engine.opts.adapters ?? []) { try { a.abort?.(this.id); } catch { /* best effort */ } }
    try { abortAll(this.id); } catch { /* best effort */ }
    this.resumeAll('run');
  }

  breakAll(): void { for (const t of this.threads) t.breakRequested = true; }

  resumeAll(mode: Thread['mode']): void {
    for (const t of this.threads) if (t.paused) t.resume(mode);
  }

  resumeThread(threadId: number | undefined, how: 'stepOver' | 'stepInto' | 'stepOut'): void {
    const t = threadId !== undefined ? this.threadById(threadId) : [...this.threads].find((x) => x.paused);
    t?.resume(how);
  }

  setNextStep(threadId: number, stepId: string): void {
    const t = this.threadById(threadId) ?? [...this.threads].find((x) => x.paused);
    if (t) t.redirect = stepId;
  }

  /** Runs the root sequence on the root thread, then reports the outcome. */
  run(): void {
    const t = this.newThread();
    this.rootThread = t;
    void (async () => {
      let out: SeqOutcome | undefined;
      let params = this.spec.params;
      try {
        const file = this.spec.file;
        const seq = file.sequences.find((s) => s.name === this.spec.sequence);
        if (!seq) throw new RuntimeError(`Sequence "${this.spec.sequence}" not found in ${file.path ?? 'the sequence file'}.`);
        params ??= clone(seq.parameters);
        if (this.spec.interactive) {
          this.interactivePropagates = stationOpt(this.engine.station, 'Interactive.PropagateFailures', true);
          await runEngineCallbacks(t, 'PreInteractive', undefined, undefined, undefined, file);
        }
        out = await t.runSequence({ file, seq, params, isProcessModel: !!this.spec.isProcessModel, breakOnFirstStep: this.spec.breakOnFirstStep });
        if (this.spec.interactive) await runEngineCallbacks(t, 'PostInteractive', undefined, undefined, undefined, file).catch(() => undefined);
      } catch (e) {
        if (!(e instanceof AbortExecution) && !this.aborted) {
          this.engine.emit({ t: 'output', executionId: this.id, message: (e as Error).message, severity: 'error' });
          out = { status: 'Error', error: { code: (e as RuntimeError).code ?? -17000, msg: (e as Error).message }, records: [], frame: undefined as unknown as Frame };
        }
      }
      // Wait for threads this execution started (new-thread sequence calls).
      for (const th of this.threads) if (th !== t) await th.finished.catch(() => undefined);
      for (const fn of t.onExit.splice(0)) await Promise.resolve(fn()).catch(() => undefined);
      t.resolveFinished();
      if (!this.aborted) {
        for (const fn of this.onExit.splice(0)) await Promise.resolve(fn()).catch(() => undefined);
        for (const f of this.loadedFiles) await runEngineCallbacks(t, 'Unload', undefined, undefined, undefined, f).catch(() => undefined);
      }
      await t.flushPostResults();
      // Abort skipped the model's cleanup: the plug-ins still get End once, with the Aborted status.
      if (this.aborted && this.model) await this.model.endPlugins(this, 'Aborted').catch(() => undefined);
      // The adapters release the modules and hosts this execution loaded (also after Abort).
      await releaseExecution(this.id).catch(() => undefined);
      for (const a of this.engine.opts.adapters ?? []) await a.unload?.(this.id).catch(() => undefined);
      const status: ExecStatus = this.aborted ? 'Aborted' : this.terminating && out?.status !== 'Error' ? 'Terminated' : (out?.status ?? 'Error');
      this.results = out?.records ?? [];
      this.finished = true;
      if (this.profile.length) this.engine.emit({ t: 'profile', executionId: this.id, samples: this.profile.splice(0) });
      this.engine.emit({ t: 'executionFinished', executionId: this.id, status, results: this.results });
      this.engine.executions.delete(this.id);
      this.resolveDone({ status, results: this.results, ...(out?.error ? { error: out.error } : {}), parameters: out?.frame?.parameters ?? params ?? container('Parameters') });
    })();
  }
}

// ---- Thread --------------------------------------------------------------------------------------

export interface RunInit {
  file: SequenceFileDoc;
  seq: SequenceDoc;
  params: PropertyObject;
  caller?: Frame;
  callingStep?: PropertyObject;
  isProcessModel: boolean;
  isEngineCallback?: boolean;
  breakOnFirstStep?: boolean;
}

export class Thread {
  readonly id: number;
  readonly exec: Execution;
  readonly engine: Engine;
  readonly frames: Frame[] = [];
  readonly sync: SyncRegistry;
  readonly onExit: (() => void | Promise<void>)[] = [];
  mode: 'run' | 'stepInto' | 'stepOver' | 'stepOut' = 'run';
  stepDepth = 0;
  breakRequested = false;
  watchBreak = false;
  firstStepPending = false;
  paused?: { resolve(): void };
  pausedDepth = 0;
  redirect?: string;
  readonly finished: Promise<void>;
  resolveFinished!: () => void;
  private live = new Set<AbortController>();
  private postBuffer: ResultRecord[] = [];
  private lastPost = performance.now();
  private envCache?: ExprEnv;

  constructor(exec: Execution, id: number) {
    this.exec = exec;
    this.engine = exec.engine;
    this.id = id;
    this.sync = instrumentSync(this.engine.sync, (kind, name, start, end) => this.profileSample(kind, name, start, end));
    this.finished = new Promise((r) => { this.resolveFinished = r; });
  }

  env(): ExprEnv {
    if (this.envCache) return this.envCache;
    const eng = this.engine;
    this.envCache = {
      outputMessage: (msg, category, severity) => eng.emit({ t: 'output', executionId: this.exec.id, message: msg, category, severity: (severity as 'info') ?? 'info' }),
      currentUserHasPrivilege: eng.opts.currentUserHasPrivilege,
      switching: eng.switching,
      targetName: () => eng.opts.stationId ?? '',
    };
    return this.envCache;
  }

  onTerminate(): void { for (const c of this.live) c.abort(new Error('terminate')); }
  onAbort(): void { for (const c of this.live) c.abort(new Error('abort')); }

  requestBreak(): void { this.breakRequested = true; }

  resume(mode: Thread['mode']): void {
    const p = this.paused;
    if (!p) return;
    this.paused = undefined;
    this.mode = mode;
    this.stepDepth = this.pausedDepth;
    this.engine.emit({ t: 'resumed', executionId: this.exec.id });
    p.resolve();
  }

  profileSample(kind: ProfileSample['kind'], name: string, start: number, end: number): void {
    if (!this.engine.profilerEnabled) return;
    this.exec.profile.push({ threadId: this.id, kind, name, start, end });
  }

  /** Must the frame leave Setup/Main for Cleanup now? */
  private mustLeave(frame: Frame): boolean {
    if (frame.error || frame.rsBool('GotoCleanup') || frame.terminated) return true;
    // Terminate stops client sequences; the process model keeps running (report, next UUT decision).
    if (this.exec.terminating && !frame.isProcessModel) { frame.terminated = true; return true; }
    return false;
  }

  async runSequence(init: RunInit): Promise<SeqOutcome> {
    const exec = this.exec;
    const root = this.frames[0];
    const frame = new Frame({
      file: init.file, seq: exec.runtimeSeq(init.file, init.seq), parameters: init.params,
      fileGlobals: exec.fileGlobalsFor(init.file), stationGlobals: this.engine.station.stationGlobals,
      caller: init.caller, callingStep: init.callingStep, isProcessModel: init.isProcessModel,
      isEngineCallback: init.isEngineCallback, executionId: exec.id, executionName: exec.name, threadId: this.id,
      socket: exec.socket, numSockets: exec.model?.numSockets, clientFile: exec.model?.client ?? null, root,
      recordResults: this.recordResultsFor(init.seq),
    });
    if (!exec.loadedFiles.has(init.file)) {
      exec.loadedFiles.add(init.file);
      await this.preload(init.file);
      await runEngineCallbacks(this, 'Load', init.caller, undefined, undefined, init.file);
    }
    this.frames.push(frame);
    if (init.breakOnFirstStep) this.firstStepPending = true;
    const t0 = performance.now();
    this.engine.trace({ kind: 'sequence', phase: 'enter', name: init.seq.name, file: init.file.path ?? '', executionId: exec.id, threadId: this.id, depth: frame.depth, isProcessModel: frame.isProcessModel });
    try {
      const specInter = exec.spec.interactive;
      const matchesInteractive = specInter
        ? exec.spec.isProcessModel
          ? !init.isEngineCallback && !frame.isProcessModel && frame.seq.name === (specInter.targetSequence ?? 'MainSequence') && (!exec.model || init.file === exec.model.client)
          : frame.depth === 0
        : false;
      const inter = matchesInteractive ? specInter : undefined;
      if (inter && inter.stepIds.length > 0) {
        const allIds = new Set([...frame.seq.setup, ...frame.seq.main, ...frame.seq.cleanup].map((s) => s.id));
        if (!inter.stepIds.some((id) => allIds.has(id))) {
          frame.error = { code: -17500, msg: `None of the selected steps were found in "${frame.seq.name}".` };
        }
      }
      if (!frame.error) {
        for (const group of GROUPS) {
          if (exec.aborted) throw new AbortExecution();
          if (group !== 'Cleanup' && this.mustLeave(frame)) continue;
          if (inter && group !== 'Main' && !stationOpt(this.engine.station, 'Interactive.RunSetupCleanup', true)) continue;
          frame.group = group;
          frame.setRS('StepGroup', group);
          const loops = inter && group === 'Main' && !inter.runFromStepId ? Math.max(1, inter.loopCount ?? 1) : 1;
          for (let k = 0; k < loops; k++) {
            if (k > 0 && this.mustLeave(frame)) break;
            await this.runGroup(frame, group, inter && group === 'Main' ? inter : undefined);
          }
        }
      }
    } finally {
      this.frames.pop();
      for (const fn of frame.onExit.splice(0)) await Promise.resolve(fn()).catch(() => undefined);
      // Modules set to "Unload after sequence executes" go now.
      await sequenceReturned(exec.id, this.id).catch(() => undefined);
      this.profileSample('sequence', init.seq.name, t0, performance.now());
      this.engine.trace({ kind: 'sequence', phase: 'exit', name: init.seq.name, file: init.file.path ?? '', executionId: exec.id, threadId: this.id, depth: frame.depth, isProcessModel: frame.isProcessModel });
    }
    if (frame.rsBool('SequenceFailed')) frame.failed = true;
    const status: ExecStatus = frame.error ? 'Error' : frame.terminated ? 'Terminated' : frame.failed ? 'Failed' : 'Passed';
    return { status, ...(frame.error ? { error: frame.error } : {}), records: frame.records, frame };
  }

  moduleContext(file: SequenceFileDoc): ModuleContext {
    return { executionId: this.exec.id, threadId: this.id, sequenceFilePath: file.path, workspacePath: this.engine.opts.workspacePath ?? null };
  }

  /** Load option "Preload when execution begins" for the modules of a file the execution starts using. */
  private async preload(file: SequenceFileDoc): Promise<void> {
    const mods: ModuleCall[] = [];
    for (const sq of file.sequences) {
      for (const st of [...sq.setup, ...sq.main, ...sq.cleanup]) if (st.module && st.module.loadOption === 'preload') mods.push(st.module);
    }
    if (!mods.length) return;
    const failures = await preloadModules(mods, this.moduleContext(file), (id) => this.engine.findAdapter(id), 'execution').catch(() => []);
    for (const f of failures) this.engine.emit({ t: 'output', executionId: this.exec.id, message: `Could not preload ${f.module.path ?? f.module.entry ?? ''}: ${f.error}`, severity: 'warning' });
  }

  private recordResultsFor(seq: SequenceDoc): boolean {
    if (stationOpt(this.engine.station, 'DisableResultRecording', false)) return false;
    const rr = field(seq.props, 'RecordResults');
    if (rr && rr.value !== undefined && rr.value !== null && !rr.value) return false;
    if (this.exec.spec.interactive && !stationOpt(this.engine.station, 'Interactive.RecordResults', true)) return false;
    return true;
  }

  private async runGroup(frame: Frame, group: StepGroupName, inter?: ExecSpec['interactive']): Promise<void> {
    const steps = groupSteps(frame.seq, group);
    const gr: GroupRun = { steps, blocks: analyzeBlocks(steps), state: frame.groupFlowState(group), reentry: new Set() };
    const selected = inter && inter.stepIds.length ? new Set(inter.stepIds) : undefined;
    const nextSel = (from: number) => {
      if (!selected) return from;
      let i = from;
      while (i < steps.length && !selected.has(steps[i].id)) i++;
      return i;
    };
    let idx = inter?.runFromStepId ? Math.max(0, steps.findIndex((s) => s.id === inter.runFromStepId)) : nextSel(0);
    let prev = -1;
    while (idx >= 0 && idx < steps.length) {
      if (this.exec.aborted) throw new AbortExecution();
      if (group !== 'Cleanup' && this.mustLeave(frame)) break;
      const step = steps[idx];
      const dflt = nextSel(idx + 1) < steps.length ? nextSel(idx + 1) : -1;
      frame.setRS('PreviousStepIndex', prev);
      frame.setRS('StepIndex', idx);
      frame.setRS('NextStepIndex', dflt);
      const redirect = await beforeStep(this, frame, step, idx, steps);
      if (redirect !== undefined) { idx = redirect; continue; }
      if (this.exec.aborted) throw new AbortExecution();
      if (group !== 'Cleanup' && this.mustLeave(frame)) break;
      const sr = this.newStepRun(frame, step, idx, group, gr);
      this.engine.emit({ t: 'stepStarted', executionId: this.exec.id, threadId: this.id, stepId: step.id, sequence: frame.seq.name, file: frame.file.path ?? '' });
      const t0 = performance.now();
      try {
        await executeStep(sr, (n, name) => this.engine.trace({ kind: 'action', n, name, stepId: step.id, stepName: step.name, sequence: frame.seq.name, executionId: this.exec.id }));
      } finally {
        this.live.delete(sr.controller);
        frame.setStep(undefined);
        this.profileSample('step', step.name, t0, performance.now());
      }
      frame.stepsExecuted++;
      frame.setRS('NumStepsExecuted', frame.stepsExecuted);
      let retry: number | undefined;
      if (sr.propagate) retry = await this.unhandledError(frame, sr);
      await afterStep(this, frame, sr);
      const nsi = frame.rsNum('NextStepIndex');
      let next: number;
      if (retry !== undefined) next = retry;
      else if (nsi !== dflt) next = nsi;
      else next = sr.jump ?? (dflt < 0 ? steps.length : dflt);
      await this.exitLeftLoops(gr, next);
      prev = idx;
      idx = next;
      if (this.engine.tracing.enabled && this.engine.tracing.delayMs > 0) await new Promise((r) => setTimeout(r, this.engine.tracing.delayMs));
    }
    await this.exitLeftLoops(gr, -1);
  }

  /** Ends steps-lane loop blocks (Sweep Loop...) that flow left without reaching their End. */
  private async exitLeftLoops(gr: GroupRun, next: number): Promise<void> {
    for (const [i, v] of gr.state) {
      const lb = v as { loopBehavior?: StepBehavior; sx?: StepExec } | undefined;
      if (!lb?.loopBehavior?.loop || !lb.sx) continue;
      const end = gr.blocks.endOf[i] >= 0 ? gr.blocks.endOf[i] : gr.steps.length;
      if (next > i && next <= end) continue;
      gr.state.delete(i);
      await Promise.resolve(lb.loopBehavior.loop.end(lb.sx, 'exit')).catch(() => undefined);
    }
  }

  /**
   * A run-time error the step did not ignore: the station's On Run-Time Error option decides (Show Dialog,
   * Run Cleanup, Ignore, Retry, Abort). Returns a step index to retry, or undefined.
   */
  private async unhandledError(frame: Frame, sr: StepRun): Promise<number | undefined> {
    const err = sr.propagate!;
    let action = String(stationOpt(this.engine.station, 'RTEOption', 'RunCleanup'));
    const alreadyReported = frame.rsBool('ErrorReported');
    if (action === 'ShowDialog' && !alreadyReported) {
      const dialogId = this.engine.newDialogId();
      const reply = await new Promise<unknown>((res, rej) => {
        this.engine.pending.set(dialogId, { resolve: res, reject: rej, executionId: this.exec.id, kind: 'runtimeError' });
        this.exec.onStop(() => { if (this.engine.pending.delete(dialogId)) res({ action: 'RunCleanup' }); });
        this.engine.emit({ t: 'runtimeError', executionId: this.exec.id, stepId: sr.step.id, code: err.code, msg: err.msg, dialogId });
      });
      action = String((reply as { action?: string } | null)?.action ?? 'RunCleanup');
      frame.setRS('ErrorReported', true);
    }
    switch (action) {
      case 'Ignore': return undefined;
      case 'Retry': return sr.index;
      case 'Abort': this.exec.abort(); throw new AbortExecution();
      default: {
        frame.error = err;
        const se = frame.rs('SequenceError');
        storeValue(field(se, 'Occurred')!, true);
        storeValue(field(se, 'Code')!, err.code);
        storeValue(field(se, 'Msg')!, err.msg);
        return undefined;
      }
    }
  }

  newStepRun(frame: Frame, step: StepDoc, index: number, group: StepGroupName, gr: GroupRun): StepRun {
    const props = runtimeStepProps(frame, step);
    const result = field(props, 'Result')!;
    // Each step execution starts with a clear status and error.
    const st = field(result, 'Status'); if (st) st.value = '';
    const er = field(result, 'Error');
    if (er) { storeValue(field(er, 'Occurred')!, false); storeValue(field(er, 'Code')!, 0); storeValue(field(er, 'Msg')!, ''); }
    frame.setStep(props);
    const controller = new AbortController();
    if (this.exec.aborted) controller.abort(new Error('abort'));
    // A Terminate issued before a Cleanup step starts does not stop it (Cleanup runs normally).
    else if (this.exec.terminating && group !== 'Cleanup' && !frame.isProcessModel) controller.abort(new Error('terminate'));
    this.live.add(controller);
    const inter = this.exec.spec.interactive;
    const sr: StepRun = {
      thread: this, frame, step, index, group, steps: gr.steps, blocks: gr.blocks, gr, props, result,
      record: frame.recordResults && step.settings.recordResult !== false,
      startedAt: Date.now(), engineStart: (performance.now()) / 1000, t0: performance.now(), moduleTimeMs: 0,
      measurements: [], simulated: false, additional: [], moduleError: false, postStepCalled: false, queue: [],
      looping: (step.settings.looping?.type ?? 'None') !== 'None', inIteration: false,
      loop: { numIter: 0, numPassed: 0, numFailed: 0, endingIndex: 0, records: [], iterStartedAt: 0, iterT0: 0, iterMeasurementsFrom: 0 },
      batchSkip: false, causedSeqFail: false,
      evalPreconditions: !inter || stationOpt(this.engine.station, 'Interactive.EvaluatePreconditions', false),
      controller, trace: [], terminated: false,
      ...(inter && frame.depth === 0 ? { interactiveExeNum: this.exec.interactiveExeNum } : {}),
    };
    (sr as StepRun & { reentry?: boolean }).reentry = gr.reentry.delete(index);
    return sr;
  }

  /** The StepExec a behaviour or adapter gets (built once per step run). */
  stepExec(sr: StepRun): StepExec {
    if (sr.sx) return sr.sx;
    const frame = sr.frame;
    const env = this.env();
    const reentry = !!(sr as StepRun & { reentry?: boolean }).reentry;
    const sx: StepExec = {
      step: sr.step,
      sequenceFilePath: frame.file.path,
      workspacePath: this.engine.opts.workspacePath ?? null,
      stepProps: sr.props,
      ctx: frame.ctx,
      evaluate: (e) => exprApi().evaluate(e, frame.ctx, env),
      env,
      callModule: () => this.callModule(sr, sr.step.module ?? (sr.step.adapter !== 'None' ? { adapter: sr.step.adapter, params: [] } : undefined)),
      setStatus: (s) => setStatus(sr, s),
      addMeasurement: (m) => { sr.measurements.push(m); },
      markSimulated: () => { sr.simulated = true; },
      services: this.services(sr),
      signal: sr.controller.signal,
      typeDef: findTypeDef(frame.file, sr.step.type),
      callModuleWith: (m) => this.callModule(sr, m),
      flow: {
        steps: sr.steps, index: sr.index, blocks: sr.blocks, state: sr.gr.state, reentry,
        jump: (n) => { sr.jump = n; },
        markReentry: (i) => { sr.gr.reentry.add(i); },
      },
    };
    sr.sx = sx;
    return sx;
  }

  private services(sr: StepRun): StepServices {
    const exec = this.exec;
    const frame = sr.frame;
    return {
      sync: this.sync,
      sessions: exec.sessions,
      dialog: (kind, payload) => this.engine.dialog(exec, kind, payload),
      output: (message, severity) => this.engine.emit({ t: 'output', executionId: exec.id, message, severity }),
      callSequence: (call, args) => callSequenceFromStep(this, sr, call, args),
      station: this.engine.station,
      executionId: exec.id,
      threadId: this.id,
      ...(exec.socket !== undefined ? { socket: exec.socket } : {}),
      onExit: (scope, fn) => {
        if (scope === 'sequence') frame.onExit.push(fn);
        else if (scope === 'thread') this.onExit.push(fn);
        else exec.onExit.push(fn);
      },
      ...(exec.batch() ? { batch: exec.batch() } : {}),
      waitFor: (target, signal, timeoutMs) => waitForAsync(this, frame, target, signal, timeoutMs),
      // Run-time copies (Property Loader targets): the current sequence's steps carry this frame's run-time
      // step properties; other sequences are the execution's copy of the file. The document is never written.
      get currentFile() { return runtimeView(exec, frame); },
      currentSequence: frame.seq.name,
    };
  }

  /** Calls a code module through its adapter, mapping parameters (action 16, substeps, callModuleWith). */
  async callModule(sr: StepRun, module: ModuleCall | undefined): Promise<void> {
    if (!module) return;
    const id = module.adapter ?? sr.step.adapter ?? 'None';
    if (id === 'None') return;
    if (id === 'Sequence') {
      const r = await callSequenceFromStep(this, sr, module, container('Arguments'));
      if (r.error) throw new RuntimeError(r.error.msg, r.error.code);
      if (!getStatus(sr) || getStatus(sr) === 'Done') setStatus(sr, r.status);
      return;
    }
    // The adapters lane's framework evaluates inputs, calls the adapter, writes outputs and applies the
    // unload option; substeps and callModuleWith pass their own module through a step view.
    const base = this.stepExec(sr);
    const sx: StepExec = module === sr.step.module ? base : { ...base, step: { ...sr.step, module, adapter: id } };
    const t0 = performance.now();
    const res = await runModuleCall(sx, (a) => this.engine.findAdapter(a) ?? unsupportedAdapter(a), this.engine.platform);
    if (res) sr.moduleTimeMs += res.moduleTimeMs ?? performance.now() - t0;
  }

  /** Pre-Step / Post-Step substeps of a custom step type (Using_Substeps.txt). */
  async runSubsteps(sr: StepRun, kind: 'PreStep' | 'PostStep'): Promise<void> {
    // Same rules as src/engine/steps/custom.ts: the type's substeps of this kind, in the listed order.
    for (const sub of substepsOf(this.stepExec(sr).typeDef, kind)) await this.callModule(sr, sub.module);
  }

  engineCallbacks(kind: EngineCallbackKind, frame: Frame, sr: StepRun, resultEntry?: PropertyObject): Promise<void> {
    return runEngineCallbacks(this, kind, frame, sr, resultEntry);
  }

  /** Records a finished step (action 35) and tells the UI. */
  finishRecord(sr: StepRun, rec: ResultRecord): void {
    if (sr.record) sr.frame.records.push(rec);
    this.engine.emit({ t: 'stepFinished', executionId: this.exec.id, threadId: this.id, result: rec });
  }

  /**
   * Post-Results (actions 25 and 37): when the thread's collected results reach the threshold, the
   * PostResults engine callbacks run and on-the-fly model plug-ins get them (ProcessModelPostResults).
   */
  async postResults(sr: StepRun, rec: ResultRecord | undefined): Promise<void> {
    if (rec) this.postBuffer.push(rec);
    const count = stationOpt(this.engine.station, 'PostResultsCallbackCount', 1);
    const intervalMs = stationOpt(this.engine.station, 'PostResultsCallbackIntervalMs', 0);
    if (this.postBuffer.length < count && (intervalMs <= 0 || performance.now() - this.lastPost < intervalMs)) return;
    await this.flushPostResults(sr);
  }

  async flushPostResults(sr?: StepRun): Promise<void> {
    if (!this.postBuffer.length) return;
    const batch = this.postBuffer.splice(0);
    this.lastPost = performance.now();
    if (sr) await runEngineCallbacks(this, 'PostResults', sr.frame, sr);
    await this.exec.model?.onTheFly(this.exec, batch);
  }

  /** Post action "Call sequence": runs a sequence of the same file on this thread. */
  async callNamedSequence(sr: StepRun, name: string): Promise<void> {
    const seq = sr.frame.file.sequences.find((s) => s.name === name);
    if (!seq) throw new RuntimeError(`Sequence "${name}" not found.`);
    const out = await this.runSequence({ file: sr.frame.file, seq, params: clone(seq.parameters), caller: sr.frame, callingStep: sr.props, isProcessModel: sr.frame.isProcessModel });
    if (out.error) throw new RuntimeError(out.error.msg, out.error.code);
  }

  /** Runs a root sequence on this thread (new-thread calls) and resolves `finished` afterwards. */
  async runRoot(init: RunInit): Promise<AsyncOutcome> {
    try {
      const out = await this.runSequence(init);
      return { status: toStepStatus(out.status), ...(out.error ? { error: out.error } : {}), results: out.records };
    } catch (e) {
      if (e instanceof AbortExecution) return { status: 'Terminated', results: [] };
      return { status: 'Error', error: { code: -17000, msg: (e as Error).message }, results: [] };
    } finally {
      for (const fn of this.onExit.splice(0)) await Promise.resolve(fn()).catch(() => undefined);
      await this.flushPostResults();
      this.resolveFinished();
    }
  }

  pause(frame: Frame, stepId: string, reason: Extract<EngineEvent, { t: 'paused' }>['reason']): Promise<void> {
    return pauseThread(this, frame, stepId, reason);
  }
}

/**
 * The run-time copy of a step's properties in a frame, made on first use. Missing instance properties of a
 * built-in type (a step made without its type's defaults) are filled from the type's new-step defaults, so an
 * unconfigured Numeric Limit Test runs with the default limits and comparison instead of erroring.
 */
export function runtimeStepProps(frame: Frame, step: StepDoc): PropertyObject {
  let props = frame.stepProps.get(step.id);
  if (props) return props;
  props = clone(step.props);
  props.name = 'Step';
  props.fields ??= [];
  const info = getStepType(step.type);
  if (info) {
    try { fillMissing(props, info.create(step.name).props); } catch { /* a type without defaults */ }
  }
  if (!field(props, 'Result')) props.fields.push(baseResult());
  if (!field(props, 'CancelStepCallback')) props.fields.push(bool('CancelStepCallback', false));
  if (!field(props, 'TS')) props.fields.push(container('TS', [str('Id', step.id), str('StepName', step.name)]));
  frame.stepProps.set(step.id, props);
  return props;
}

/** Adds the fields of `from` that `to` lacks (recursively into containers both have); existing values stay. */
function fillMissing(to: PropertyObject, from: PropertyObject): void {
  if (to.kind !== 'Container' || from.kind !== 'Container') return;
  to.fields ??= [];
  for (const f of from.fields ?? []) {
    const have = field(to, f.name);
    if (!have) to.fields.push(clone(f));
    else fillMissing(have, f);
  }
}

/** The file as the running step sees it: the execution's copy, with the frame's run-time step properties. */
function runtimeView(exec: Execution, frame: Frame): SequenceFileDoc {
  const copy = exec.runtimeCopy(frame.file);
  const withProps = (steps: StepDoc[]) => steps.map((s) => ({ ...s, props: runtimeStepProps(frame, s) }));
  return {
    ...copy,
    sequences: copy.sequences.map((s) => (s.name === frame.seq.name
      ? { ...s, setup: withProps(frame.seq.setup), main: withProps(frame.seq.main), cleanup: withProps(frame.seq.cleanup), locals: frame.locals, parameters: frame.parameters }
      : s)),
  };
}

export function toStepStatus(s: ExecStatus): StepStatus {
  return s === 'Aborted' ? 'Terminated' : s;
}

/** The step type definition for a step: the file's own types first (custom step types). */
export function findTypeDef(file: SequenceFileDoc, type: string): TypeDef | undefined {
  return file.types.find((t) => t.kind === 'StepType' && t.name === type);
}

/** Writes a value to the property a lookup string names (module outputs). */
export function writeLookup(ctx: PropertyObject, lookup: string, v: ExprValue): void {
  let target: PropertyObject | undefined;
  try { target = resolve(ctx, parseLookup(lookup)); } catch { target = undefined; }
  if (!target) {
    // Not a plain lookup: let the expression language assign it.
    throw new RuntimeError(`Unknown property "${lookup}" for a module output.`);
  }
  storeValue(target, v);
}
