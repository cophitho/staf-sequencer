// Engine contracts (Tasks 15-31). The engine lane implements the executor; the steps lane implements step
// type behaviours; the adapters lane implements Adapter; results/report lanes consume ResultRecord.
import type { PropertyObject } from '../shared/model/property';
import type { ModuleCall, SequenceFileDoc, StationDoc, StepDoc, StepStatus, TypeDef } from '../shared/model/doc';
import type { ExprEnv, ExprValue } from '../shared/expr/contracts';

export type { StepStatus };

// ---- results ------------------------------------------------------------------------------------

export type Comparison =
  | 'EQ' | 'NE' | 'GT' | 'GE' | 'LT' | 'LE' | 'GELE' | 'GELT' | 'GTLE' | 'GTLT' | 'LTGT' | 'LEGE' | 'LEGT' | 'LTGE' | 'LOG'
  /** EQ with a tolerance (== +/-): limits computed from a nominal value and thresholds (steps lane). */
  | 'EQT';

/** One measurement of a Numeric Limit / Multiple Numeric Limit / String Value test. */
export interface Measurement {
  name?: string;
  value: number | string | boolean;
  units?: string;
  comp?: Comparison | 'IgnoreCase' | 'CaseSensitive';
  low?: number | string;
  high?: number | string;
  status?: 'Passed' | 'Failed';
  /** Display format of value and limits, printf style ("%.13f", "%d", "%x"...). Steps lane. */
  format?: string;
  /** Nominal value of an EQT comparison. Steps lane. */
  nominal?: number;
}

/** Plain, JSON-safe result record. Reports, DB logging, the agent and the UI read only these (provenance rule). */
export interface ResultRecord {
  /** Step.TS.Id of the step, or '' for a sequence-level record. */
  stepId: string;
  stepName: string;
  stepType: string;
  status: StepStatus;
  /** Path of sequence names from the root of the execution, e.g. ['MainSequence', 'Measure'] */
  sequencePath: string[];
  sequenceFile: string;
  group: 'Setup' | 'Main' | 'Cleanup';
  error?: { code: number; msg: string };
  measurements?: Measurement[];
  passFail?: boolean;
  reportText?: string;
  startedAt: number;       // ms since epoch
  durationMs: number;
  loopIndex?: number;
  loopIterations?: ResultRecord[];
  socket?: number;
  /** True when any value came through a SIM:: session (plan A8 provenance). */
  simulated: boolean;
  additional?: { name: string; value: unknown }[];
  /** Child results of a Sequence Call step. */
  children?: ResultRecord[];
  /** Module timing (profiler) */
  moduleTimeMs?: number;
  /** Zero-based position of the step in its step group (DB STEP_RESULT.STEP_INDEX). Results lane. */
  stepIndex?: number;
  /** The step's failure caused its sequence to fail (DB CAUSED_SEQFAIL, report failure chain). Results lane. */
  causedSeqFail?: boolean;
  /** False when the step ran but result recording was off (the UI still shows its status). Engine lane. */
  recorded?: boolean;
  /** Block nesting level (TS.BlockLevel). Engine lane. */
  blockLevel?: number;
  /** Number of the interactive execution that produced this result (TS.InteractiveExeNum). Engine lane. */
  interactiveExeNum?: number;
  /** Remote station a Sequence Call ran on (TS.Server). Engine lane. */
  server?: string;
  /** Loop summary of a looping step (TS.NumLoops, NumPassed, NumFailed, EndingLoopIndex). Engine lane. */
  loop?: { numLoops: number; numPassed: number; numFailed: number; endingLoopIndex: number };
}

export interface UutResult {
  executionId: string;
  serialNumber: string;
  batchSerialNumber?: string;
  socket?: number;
  status: 'Passed' | 'Failed' | 'Error' | 'Terminated';
  startedAt: number;
  durationMs: number;
  stationId: string;
  loginName: string;
  sequenceFile: string;
  entryPoint: string;
  results: ResultRecord[];
  /** UUT part number (DB UUT_RESULT.PART_NUMBER, report header). Results lane. */
  partNumber?: string;
  /** UUT-level error when status is Error (DB UUT_ERROR_CODE / UUT_ERROR_MESSAGE). Results lane. */
  error?: { code: number; msg: string };
}

// ---- requests and events between the UI/main and the engine -----------------------------------

export type ExecutionId = string;

export type EngineRequest =
  | { t: 'start'; file: SequenceFileDoc; sequence: string; entryPoint?: string; modelPath?: string | null;
      breakOnFirstStep?: boolean; interactive?: { stepIds: string[]; loopCount?: number }; station?: StationDoc;
      user?: string; requestId?: string;
      /** Run Mode: run from this step to the end (interactive). Engine lane. */
      runFromStepId?: string;
      /** Result processing configuration for this run (plug-in instances). Engine lane. */
      resultProcessing?: ResultProcessingConfig }
  | { t: 'pause'; executionId: ExecutionId }
  | { t: 'resume'; executionId: ExecutionId }
  | { t: 'stepOver' | 'stepInto' | 'stepOut'; executionId: ExecutionId; threadId?: number }
  | { t: 'setNextStep'; executionId: ExecutionId; threadId: number; stepId: string }
  | { t: 'terminate' | 'abort'; executionId: ExecutionId }
  | { t: 'terminateAll' | 'abortAll' | 'breakAll' | 'resumeAll' }
  | { t: 'setBreakpoints'; breakpoints: Breakpoint[] }
  | { t: 'setWatches'; watches: { id: string; expr: string; breakWhenChanged?: boolean; breakCondition?: string }[] }
  | { t: 'evaluate'; executionId: ExecutionId; threadId?: number; frame?: number; expr: string; requestId: string }
  | { t: 'uutInfo'; executionId: ExecutionId; socket?: number; serialNumber: string | null; requestId: string }
  | { t: 'dialogReply'; dialogId: string; value: unknown }
  | { t: 'setTracing'; enabled: boolean; delayMs?: number }
  | { t: 'profiler'; enabled: boolean }
  | { t: 'setDebugOptions'; breakOnStepFailure?: boolean; breakOnSequenceFailure?: boolean }
  | { t: 'unloadAllModules' }
  // ---- engine lane additions ----
  /** Result processing configuration (plug-in instances) used by process model executions. */
  | { t: 'setResultProcessing'; config: ResultProcessingConfig }
  /** Runs a front-end callback (FrontEndCallbacks.seq), e.g. LoginLogout. Replies with 'reply'. */
  | { t: 'frontEndCallback'; name: string; requestId: string; params?: Record<string, unknown> }
  /** Replaces the station document (StationGlobals, options) the engine runs against. */
  | { t: 'setStation'; station: StationDoc };

/** Result processing configuration (Task 28): named plug-in instances, each enabled or not. */
export interface ResultProcessingConfig {
  name?: string;
  instances: { id: string; plugin: string; enabled: boolean; onTheFly?: boolean; options?: unknown }[];
}

export interface Breakpoint {
  file: string; sequence: string; stepId: string; enabled: boolean;
  condition?: string; passCount?: number;
}

export type EngineEvent =
  | { t: 'executionStarted'; executionId: ExecutionId; name: string; file: string; socket?: number; requestId?: string; parentId?: ExecutionId; interactive?: boolean }
  | { t: 'stepStarted'; executionId: ExecutionId; threadId: number; stepId: string; sequence: string; file: string; loopIndex?: number }
  | { t: 'stepFinished'; executionId: ExecutionId; threadId: number; result: ResultRecord }
  | { t: 'paused'; executionId: ExecutionId; threadId: number; stepId: string; reason: 'breakpoint' | 'step' | 'break' | 'error' | 'firstStep' | 'watch' | 'failure' }
  | { t: 'resumed'; executionId: ExecutionId }
  | { t: 'callStack'; executionId: ExecutionId; threadId: number; frames: { file: string; sequence: string; stepId: string }[] }
  | { t: 'output'; executionId?: ExecutionId; message: string; category?: string; severity?: 'info' | 'warning' | 'error' }
  | { t: 'runtimeError'; executionId: ExecutionId; stepId: string; code: number; msg: string; dialogId: string }
  | { t: 'dialog'; executionId: ExecutionId; dialogId: string; kind: 'messagePopup' | 'uutInfo' | 'uutBanner' | 'input' | 'batchInfo' | 'resultProcessing' | 'modelOptions'; payload: unknown }
  | { t: 'uutDone'; executionId: ExecutionId; uut: UutResult }
  /** A UUT began (after the serial number is known). Lets result processing log on the fly. Results lane. */
  | { t: 'uutStarted'; executionId: ExecutionId; serialNumber: string; socket?: number; batchSerialNumber?: string; startedAt: number }
  | { t: 'executionFinished'; executionId: ExecutionId; status: 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted'; results: ResultRecord[] }
  | { t: 'evalResult'; requestId: string; value?: unknown; error?: string }
  | { t: 'watch'; executionId: ExecutionId; values: { id: string; value: unknown; error?: string }[] }
  | { t: 'profile'; executionId: ExecutionId; samples: ProfileSample[] }
  | { t: 'error'; message: string }
  /** Generic reply to a request that carries a requestId (frontEndCallback). Engine lane. */
  | { t: 'reply'; requestId: string; ok: boolean; value?: unknown; error?: string }
  /** A configuration entry point changed station options (ModelOptions, ResultProcessing). Main persists it. */
  | { t: 'stationOptions'; path: string; value: unknown };

export interface ProfileSample { threadId: number; kind: 'step' | 'sequence' | 'module' | 'wait' | 'lock'; name: string; start: number; end: number }

// ---- step behaviours (steps lane) ---------------------------------------------------------------

/** Services the executor offers a running step. */
export interface StepServices {
  /** Synchronization objects (Lock, Rendezvous, Queue, Notification, Semaphore, Batch). */
  sync: SyncRegistry;
  /** Sessions (instrument sessions, DB connections, streams) keyed by name, scoped to the execution. */
  sessions: Map<string, unknown>;
  /** Shows a dialog in the UI (Message Popup, input) and waits for the reply. */
  dialog(kind: 'messagePopup' | 'input', payload: unknown): Promise<unknown>;
  output(message: string, severity?: 'info' | 'warning' | 'error'): void;
  /** Runs a sequence (Sequence Call step); returns its results and status. */
  callSequence(call: ModuleCall, args: PropertyObject): Promise<{ status: StepStatus; results: ResultRecord[]; error?: { code: number; msg: string } }>;
  station: StationDoc;
  executionId: ExecutionId;
  threadId: number;
  socket?: number;
  // ---- optional services the steps lane uses when the executor offers them (each has a fallback) ----
  /**
   * Runs `fn` when the scope ends: the calling sequence invocation returns, the thread ends, or the
   * execution ends. Lock/Semaphore lifetimes, switching lifetimes and sweep/stream auto close use it.
   */
  onExit?(scope: 'sequence' | 'thread' | 'execution', fn: () => void | Promise<void>): void;
  /** The batch this thread belongs to (Batch process model), for Batch Synchronization steps. */
  batch?: { name: string; size: number };
  /** Waits for an asynchronous thread or execution a Sequence Call step started (Wait step). */
  waitFor?(target: { kind: 'thread' | 'execution'; ref?: unknown; seqCallStep?: { name: string; group: 'Setup' | 'Main' | 'Cleanup' } },
    signal: AbortSignal, timeoutMs?: number): Promise<{ status: StepStatus; error?: { code: number; msg: string }; results: ResultRecord[] }>;
  /** Run-time copies of the file and sequence the step runs in (Property Loader targets). */
  currentFile?: SequenceFileDoc;
  currentSequence?: string;
}

/** What a step type's behaviour gets at action 16 (call module). */
export interface StepExec {
  step: StepDoc;
  /** Path of the sequence file the step belongs to (adapters resolve relative module paths). Engine lane. */
  sequenceFilePath?: string | null;
  /** Workspace file path, when the run came from a workspace (adapters search it). Engine lane. */
  workspacePath?: string | null;
  /** Run-time copy of the step's properties (Step.*). Step.Result lives here. */
  stepProps: PropertyObject;
  /** The context container (ThisContext roots) expressions evaluate against. */
  ctx: PropertyObject;
  evaluate(expr: string): ExprValue;
  env: ExprEnv;
  /** Calls the step's code module through its adapter, mapping parameters. No-op when adapter is 'None'. */
  callModule(): Promise<void>;
  /** Sets Step.Result.Status. The executor still applies the Status expression afterwards. */
  setStatus(s: StepStatus): void;
  /** Adds a measurement to the step's result record. */
  addMeasurement(m: Measurement): void;
  /** Marks values as coming from a simulated session. */
  markSimulated(): void;
  services: StepServices;
  signal: AbortSignal;
  // ---- optional (steps lane); the executor fills them when it can ----
  /** The step's type definition when it is a custom (file or palette) step type: substeps, templates. */
  typeDef?: TypeDef;
  /** Calls another module (a substep's) through its adapter, with the same parameter mapping as callModule. */
  callModuleWith?(module: ModuleCall): Promise<void>;
  /** The step list of the running step group and this step's index, for block steps that look ahead. */
  flow?: {
    steps: StepDoc[]; index: number;
    // ---- engine lane: the full flow context (src/engine/flow-blocks.ts FlowContext) ----
    blocks?: import('./flow-blocks').BlockInfo;
    state?: Map<number, unknown>;
    reentry?: boolean;
    jump?(next: number): void;
    markReentry?(index: number): void;
  };
}

/**
 * Block steps that loop (Sweep Loop, Stream Loop, Auto Schedule, Use Auto Scheduled Resource) implement this.
 * The executor calls begin when it reaches the step (false: skip to after the matching End), next when it
 * reaches the matching End (true: jump back to the first step of the block), and end when the loop finishes
 * normally ('complete'), through a Break ('break'), or when flow leaves the block another way ('exit').
 */
export interface LoopBehavior {
  begin(sx: StepExec): Promise<boolean> | boolean;
  next(sx: StepExec): Promise<boolean> | boolean;
  end(sx: StepExec, how: 'complete' | 'break' | 'exit'): Promise<void> | void;
}

export interface StepBehavior {
  /** Step type name as in files. */
  type: string;
  /** Runs the type-specific part. Default for unknown types: callModule then Done. */
  run(sx: StepExec): Promise<void> | void;
  /** Present on looping block steps; see LoopBehavior. run() is not called for them. */
  loop?: LoopBehavior;
}

export interface SyncRegistry {
  lock(name: string, signal: AbortSignal, timeoutMs?: number): Promise<() => void>;
  semaphore(name: string, initial: number): {
    acquire(signal: AbortSignal, timeoutMs?: number): Promise<() => void>; count(): number;
    /** Optional: increments the count without a matching acquire (Semaphore step Release operation). */
    release?(): void;
  };
  rendezvous(name: string, count: number): { arrive(signal: AbortSignal, timeoutMs?: number): Promise<void> };
  queue(name: string, maxSize?: number): {
    enqueue(v: unknown, signal: AbortSignal, timeoutMs?: number): Promise<void>;
    dequeue(signal: AbortSignal, timeoutMs?: number): Promise<unknown>;
    size(): number; flush(): unknown[];
    /** Optional (Queue step): front/back placement and the If the Queue is Full option. Resolves false when not enqueued. */
    enqueueAt?(v: unknown, where: 'front' | 'back', whenFull: 'wait' | 'discardFront' | 'discardBack' | 'doNotEnqueue',
      signal: AbortSignal, timeoutMs?: number): Promise<boolean>;
    /** Optional (Queue step): dequeue from front or back, or peek when remove is false. */
    dequeueAt?(where: 'front' | 'back', remove: boolean, signal: AbortSignal, timeoutMs?: number): Promise<unknown>;
    /** Optional: the elements without removing them (Get Status). */
    peekAll?(): unknown[];
  };
  notification(name: string): {
    /** `all` (Notification step Pulse option): notify every waiting thread instead of the first. */
    set(data?: unknown, autoClear?: boolean): void; pulse(data?: unknown, all?: boolean): void; clear(): void;
    wait(signal: AbortSignal, timeoutMs?: number): Promise<unknown>;
  };
  batch(name: string, size: number): {
    enterSection(kind: 'serial' | 'parallel' | 'oneThreadOnly', socket: number, signal: AbortSignal): Promise<{ run: boolean; exit: () => void }>;
  };
  /**
   * Optional status query for Get Status operations (steps lane). `exists` is false when no object of that
   * kind and name was created; the other fields are filled where the kind has them.
   */
  status?(kind: 'lock' | 'semaphore' | 'rendezvous' | 'queue' | 'notification', name: string): {
    exists: boolean; waiting?: number; count?: number; initial?: number; maxSize?: number; size?: number;
    elements?: unknown[]; isSet?: boolean; autoClear?: boolean; data?: unknown; waitingEnqueue?: number; waitingDequeue?: number;
  };
}

// ---- adapters (adapters lane) -------------------------------------------------------------------

export interface AdapterCallResult {
  /** Values for out/inout/return params, keyed by param name. */
  outputs: Record<string, ExprValue>;
  /** Wall time inside the module. */
  moduleTimeMs: number;
  simulated?: boolean;
}

export interface Adapter {
  id: string;
  displayName: string;
  /** null when supported here; otherwise the reason shown in the run-time error (plan A4). */
  unsupportedReason(platform: NodeJS.Platform): string | null;
  /**
   * Calls a module. `inputs` holds evaluated in/inout params by name.
   * Throws AdapterError on a module error; the executor turns it into a run-time error.
   */
  call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult>;
  /** Releases anything loaded for this execution. */
  unload?(executionId: ExecutionId): Promise<void>;
  /** Kills a hung host (Abort). */
  abort?(executionId: ExecutionId): void;
}

export class AdapterError extends Error {
  constructor(message: string, public code = -17000) { super(message); }
}
