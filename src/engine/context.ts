// Sequence contexts (Task 24): the run-time copy of a sequence invocation and the property roots expressions
// see (Sequence_Context.txt, Top-Level_Properties.txt, RunState_Subproperties.txt).
//
// The context is a plain PropertyObject container whose fields are the roots: Locals, Parameters,
// FileGlobals, StationGlobals, RunState, ThisContext and, while a step runs, Step. References to other
// contexts (RunState.Caller, Root, Main) only ever point up the call chain, so the tree has no cycles and
// stays structured-clone safe.
import {
  array, assign, bool, clone, container, errorContainer, field, num, str, type PropertyObject, type Scalar,
} from '../shared/model/property';
import type { SequenceDoc, SequenceFileDoc, StationDoc, StepGroupName } from '../shared/model/doc';
import type { ExprValue } from '../shared/expr/contracts';
import type { ResultRecord, StepStatus } from './contracts';

export interface AsyncOutcome { status: StepStatus; error?: { code: number; msg: string }; results: ResultRecord[] }

export interface FrameInit {
  file: SequenceFileDoc;
  seq: SequenceDoc;
  parameters: PropertyObject;
  fileGlobals: PropertyObject;
  stationGlobals: PropertyObject;
  caller?: Frame;
  callingStep?: PropertyObject;
  isProcessModel: boolean;
  isEngineCallback?: boolean;
  executionId: string;
  executionName: string;
  threadId: number;
  socket?: number;
  numSockets?: number;
  clientFile?: SequenceFileDoc | null;
  root?: Frame;
  recordResults: boolean;
}

const isProp = (v: unknown): v is PropertyObject => typeof v === 'object' && v !== null && !Array.isArray(v) && 'kind' in v && 'flags' in v;

export class Frame {
  readonly file: SequenceFileDoc;
  readonly seq: SequenceDoc;
  readonly ctx: PropertyObject;
  readonly thisContext: PropertyObject;
  readonly runState: PropertyObject;
  readonly locals: PropertyObject;
  readonly parameters: PropertyObject;
  readonly resultList: PropertyObject;
  readonly caller?: Frame;
  readonly isProcessModel: boolean;
  readonly isEngineCallback: boolean;
  readonly depth: number;
  readonly path: string[];
  readonly recordResults: boolean;
  /** Run-time copies of step properties, made on first execution in this invocation. */
  readonly stepProps = new Map<string, PropertyObject>();
  /** Flow-control state per step group (loop counters, If chains). */
  readonly flowState = new Map<string, Map<number, unknown>>();
  records: ResultRecord[] = [];
  group: StepGroupName = 'Setup';
  failed = false;
  error?: { code: number; msg: string };
  terminated = false;
  stepsExecuted = 0;
  /** Cleanup the steps lane registers for the end of this invocation (StepServices.onExit 'sequence'). */
  readonly onExit: (() => void | Promise<void>)[] = [];
  /** Asynchronous calls (new thread / new execution) this invocation started, by step name. */
  readonly asyncCalls = new Map<string, Promise<AsyncOutcome>>();

  constructor(init: FrameInit) {
    this.file = init.file;
    this.seq = init.seq;
    this.caller = init.caller;
    this.isProcessModel = init.isProcessModel;
    this.isEngineCallback = !!init.isEngineCallback || !!init.caller?.isEngineCallback;
    this.depth = init.caller ? init.caller.depth + 1 : 0;
    this.path = [...(init.caller?.path ?? []), init.seq.name];
    this.recordResults = init.recordResults;
    this.locals = clone(init.seq.locals);
    this.locals.name = 'Locals';
    // Each sequence has a ResultList local (Result_Collection.txt): an empty array of containers.
    this.resultList = array('ResultList', { kind: 'Container' }, []);
    this.resultList.upperBounds = [-1];
    const fields = (this.locals.fields ??= []);
    const i = fields.findIndex((f) => f.name.toLowerCase() === 'resultlist');
    if (i >= 0) fields[i] = this.resultList; else fields.push(this.resultList);
    this.parameters = init.parameters;
    this.parameters.name = 'Parameters';

    const rs = container('RunState', [
      str('StepGroup', 'Setup'), num('StepIndex', -1), num('PreviousStepIndex', -1), num('NextStepIndex', -1),
      num('LoopIndex', 0), num('LoopNumPassed', 0), num('LoopNumFailed', 0), num('LoopNumIterations', 0),
      num('NumStepsExecuted', 0), bool('SequenceFailed', false), bool('GotoCleanup', false),
      num('CallStackDepth', this.depth), errorContainer('SequenceError'), bool('ErrorReported', false),
      bool('IsProcessModel', init.isProcessModel), bool('Tracing', false), bool('IsEditor', false),
      container('Sequence', [str('Name', init.seq.name)]),
      container('SequenceFile', [str('Path', init.file.path ?? '')]),
      container('Execution', [str('Id', init.executionId), str('Name', init.executionName)]),
      container('Thread', [num('Id', init.threadId)]),
      container('TestSockets', [num('MyIndex', init.socket ?? -1), num('Count', init.numSockets ?? 1)]),
    ]);
    if (init.clientFile) rs.fields!.push(container('ProcessModelClient', [str('Path', init.clientFile.path ?? '')]));
    if (init.caller) rs.fields!.push({ ...init.caller.thisContext, name: 'Caller' });
    if (init.callingStep) rs.fields!.push({ ...init.callingStep, name: 'CallingStep' });
    if (init.root && init.root !== this) rs.fields!.push({ ...init.root.thisContext, name: 'Root' });
    // Main: the least-nested non-model sequence on the call chain (only when it is an ancestor).
    const main = this.findMain();
    if (main && main !== this) rs.fields!.push({ ...main.thisContext, name: 'Main' });
    this.runState = rs;

    const roots = [this.locals, this.parameters, init.fileGlobals, init.stationGlobals, rs];
    this.thisContext = container('ThisContext', [...roots]);
    this.ctx = container('Context', [...roots, this.thisContext]);
  }

  private findMain(): Frame | undefined {
    if (!this.isProcessModel && !this.caller) return this;
    let f: Frame | undefined = this.caller;
    let main: Frame | undefined = this.isProcessModel ? undefined : this;
    while (f) {
      if (!f.isProcessModel) main = f;
      f = f.caller;
    }
    return main;
  }

  /** Shallow copy fields share the same child objects, so these views stay live. */
  rs(name: string): PropertyObject {
    const p = field(this.runState, name);
    if (!p) throw new Error(`RunState.${name} missing`);
    return p;
  }

  setRS(name: string, value: Scalar): void {
    assign(this.rs(name), value);
  }

  rsNum(name: string): number {
    return Number(this.rs(name).value ?? 0);
  }

  rsBool(name: string): boolean {
    return Boolean(this.rs(name).value);
  }

  /** Installs (or removes) the Step root while a step runs. RunState.Step mirrors it. */
  setStep(stepProps: PropertyObject | undefined): void {
    for (const c of [this.ctx, this.thisContext, this.runState]) {
      const fs = c.fields!;
      const i = fs.findIndex((f) => f.name === 'Step');
      if (i >= 0) fs.splice(i, 1);
      if (stepProps) fs.push(stepProps);
    }
  }

  groupFlowState(group: StepGroupName): Map<number, unknown> {
    let m = this.flowState.get(group);
    if (!m) { m = new Map(); this.flowState.set(group, m); }
    return m;
  }

  /** Appends a container to Locals.ResultList and returns it (Result_Collection.txt). */
  appendResult(entry: PropertyObject): void {
    const els = (this.resultList.elements ??= []);
    entry.name = `[${els.length}]`;
    els.push(entry);
    this.resultList.upperBounds = [els.length - 1];
  }
}

// ---- values --------------------------------------------------------------------------------------

/** Stores an expression value into a property, converting kinds (used for outputs and parameters). */
export function storeValue(p: PropertyObject, v: ExprValue | undefined): void {
  if (v === undefined) return;
  if (p.kind === 'Container') {
    if (isProp(v) && v.kind === 'Container') { p.fields = clone(v.fields ?? []); return; }
    if (isProp(v)) throw new Error(`Cannot store ${v.kind} into container "${p.name}"`);
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return;
    throw new Error(`Cannot store a scalar into container "${p.name}"`);
  }
  if (p.kind === 'Array') {
    if (isProp(v) && v.kind === 'Array') {
      p.elements = clone(v.elements ?? []); p.lowerBounds = [...(v.lowerBounds ?? [0])]; p.upperBounds = [...(v.upperBounds ?? [-1])];
      if (v.elementType) p.elementType = { ...v.elementType };
      return;
    }
    if (Array.isArray(v)) {
      const et = p.elementType ?? { kind: 'Number' as const };
      p.elements = v.map((x, i) => {
        if (isProp(x)) return { ...clone(x), name: `[${i}]` };
        const e: PropertyObject = { name: `[${i}]`, kind: et.kind, flags: 0, ...(et.numRep ? { numRep: et.numRep } : {}) };
        assign(e, x as Scalar);
        return e;
      });
      p.lowerBounds = [0]; p.upperBounds = [v.length - 1];
      return;
    }
    throw new Error(`Cannot store a scalar into array "${p.name}"`);
  }
  if (p.kind === 'Reference') { p.value = isProp(v) ? (p.value ?? null) : (v as Scalar); return; }
  const s = isProp(v) ? (v.value ?? null) : v;
  if (Array.isArray(s)) throw new Error(`Cannot store an array into "${p.name}"`);
  if (p.kind === 'Number' && typeof s === 'string') { assign(p, Number(s)); return; }
  assign(p, s as Scalar);
}

/** A plain JS view of an expression value, for events and remote calls. */
export function plainValue(v: ExprValue): unknown {
  if (isProp(v)) {
    if (v.kind === 'Container') return Object.fromEntries((v.fields ?? []).map((f) => [f.name, plainValue(f)]));
    if (v.kind === 'Array') return (v.elements ?? []).map(plainValue);
    return typeof v.value === 'bigint' ? v.value.toString() : (v.value ?? null);
  }
  if (Array.isArray(v)) return v.map(plainValue);
  return typeof v === 'bigint' ? v.toString() : v;
}

// ---- station options ------------------------------------------------------------------------------

/** Reads a station option by lookup (Station Options, plus ModelOptions and Interactive sub-containers). */
export function stationOpt<T extends Scalar>(station: StationDoc | undefined, lookup: string, dflt: T): T {
  if (!station) return dflt;
  let cur: PropertyObject | undefined = station.options;
  for (const seg of lookup.split('.')) {
    cur = cur ? field(cur, seg) : undefined;
  }
  if (!cur || cur.value === undefined || cur.value === null) return dflt;
  if (typeof dflt === 'number') return Number(cur.value) as T;
  if (typeof dflt === 'boolean') return Boolean(cur.value) as T;
  return cur.value as T;
}

export { isProp };
