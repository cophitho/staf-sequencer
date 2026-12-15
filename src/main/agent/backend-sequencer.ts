// SequencerBackend (Task 62): the TestStand gateway's operation dispatch (desktop/teststand-gateway/src/Gateway.cs,
// Ops.cs, RunOps.cs, DebugOps.cs, CfgOps.cs, WorkOps.cs) on STAF Sequencer's own documents and engine. Each gateway
// operation is a method here; request(op, args) dispatches by the same names, so tools.ts (the add-on's 39 tools)
// works unchanged.
//
// Edits: only SeqEditOps through SeqDocStore, source 'agent', grouped by the turn's change id (the store's agent
// group): Keep leaves them, Undo all reverts the group. Each tool call is one store.apply, so a refused call (a run
// holds the file, a bad property) applies nothing at all.
// Runs: EngineRequest / EngineEvent through an injected EngineLike; results come only from ResultRecords.
import path from 'node:path';
import type { EngineEvent, ResultRecord, UutResult } from '../../engine/contracts';
import type { ModelOption, ModuleCall, ModuleParam, SequenceDoc, SequenceFileDoc, StationDoc, StepDoc, StepGroupName, TypeDef, WorkspaceDoc, WorkspaceItem } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { assign, bool, clone, container, field, num, resolve, str, type PropertyObject, type Scalar } from '../../shared/model/property';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';
import { OpError, type SeqDocStore } from '../../shared/store/doc-store';
import type { EngineLike } from './backend/engine';
import { GatewayError, NOT_ATTACHED_MSG, RUNNING_MSG } from './backend/errors';
import { searchHelp, type HelpEntry } from './backend/help';
import { flatten, flattenLive, overall, type ResultRow } from './backend/results';
import { ADAPTERS, adapterId, emptyModule, knownStepTypes, resolveStepType } from './backend/step-types';
import { MAX_FILE_STEPS, MAX_NODES, cap, fmt, jsonScalar, node, outline, stepApi, stepsIn, tsTypeName, vars, type JsonNode } from './backend/tree';

export { GatewayError } from './backend/errors';
export type { EngineLike } from './backend/engine';

type Args = Record<string, any>;

/** What the renderer shows: the document, the sequence and group on screen, the selected steps. */
export interface ViewState { docId: string | null; sequence?: string | null; group?: StepGroupName; stepIds?: string[] }

export interface AnalyzerMessage { rule: string; severity: 'Error' | 'Warning' | 'Information' | string; text: string; where?: unknown }

export interface BackendDeps {
  store: SeqDocStore;
  station(): StationDoc;
  setStation(s: StationDoc): void;
  /** The engine host, or a getter that finds it once the engine lane has started it. */
  engine?: EngineLike | null | (() => EngineLike | null | undefined);
  /** Opens a .seq from disk into the store (handlers/doc.ts openPath). Returns the docId. */
  openFile?(filePath: string): Promise<string>;
  /** Writes a document to its path (handlers/doc.ts saveDoc). */
  saveFile?(docId: string, filePath?: string): Promise<void>;
  exists?(p: string): boolean;
  /** The Sequence Analyzer (tools lane), when it is in the build. */
  analyze?(doc: SequenceFileDoc, station: StationDoc, filePath: string | null): AnalyzerMessage[] | Promise<AnalyzerMessage[]>;
  /** Reads a report file (results lane), when it is in the build. */
  readReport?(filePath: string): Promise<unknown> | unknown;
  /** The workspace open in the editor, and a reader for .tsw files (files lane). */
  workspace?(): WorkspaceDoc | null;
  readWorkspace?(filePath: string): Promise<WorkspaceDoc>;
  /** Asks the renderer to show a document (after file.attach / file.new). */
  show?(docId: string): void;
  /** Extra ts_help entries (e.g. the expression lane's function list). */
  helpEntries?: () => HelpEntry[];
  version?: string;
  now?(): number;
  /** How long to wait for the engine to start a run or answer an evaluate. */
  engineTimeoutMs?: number;
}

/**
 * The turn's change. `group` is the store's agent group its edits go into. When the engineer edits the file mid-turn,
 * the store closes that group as kept (a user edit always does); the change then keeps going in a fresh group, and
 * Undo all reverts only the edits made since (`keptAt` counts the ones the engineer's edit kept).
 */
interface Change { id: string; docId: string; edits: string[]; group: string; segment: number; keptAt: number; closing: boolean }

type RunState = 'Running' | 'Paused' | 'Stopped';
interface Exec {
  id: number;
  engineId: string;
  name: string;
  docId: string | null;
  file: string;
  startedHere: boolean;
  state: RunState;
  termination: 'Normal' | 'Terminating' | 'Aborting' | 'Terminated' | 'Aborted';
  status?: string;
  live: ResultRecord[];
  final?: ResultRecord[];
  uuts: UutResult[];
  at?: { stepId: string; sequence?: string; step?: string | null; group?: StepGroupName; index?: number };
  startedAt: number;
  endedAt?: number;
  error?: string;
  locked: boolean;
}

interface Breakpoint { docId: string; sequence: string; stepId: string; condition: string; passCount: number; enabled: boolean }

/** Model callbacks of the Sequential process model a file can override (plan A8). */
export const MODEL_CALLBACKS = [
  'MainSequence', 'PreMainSequence', 'PostMainSequence', 'PreUUT', 'PostUUT', 'PreUUTLoop', 'PostUUTLoop', 'ProcessSetup', 'ProcessCleanup',
  'ReportOptions', 'DatabaseOptions', 'TestReport', 'ModifyReportHeader', 'ModifyReportEntry', 'ModifyReportFooter', 'LogToDatabase',
  'PreBatch', 'PostBatch', 'SequenceFilePreStep', 'SequenceFilePostStep', 'SequenceFilePostResultListEntry', 'SequenceFilePostStepFailure',
  'SequenceFilePostStepRuntimeError', 'SequenceFileLoad', 'SequenceFileUnload',
];
const ENTRY_POINTS = ['Test UUTs', 'Single Pass'];
const OPTION_NAMES: Record<ModelOption['kind'], string> = { station: 'UseStationModel', none: 'NoModel', file: 'RequireSpecificModel' };
const REQ_LOOKUPS = /^(ts\.)?requirements(\.links)?$/i;
const LOOP_SETTINGS: Record<string, 'initExpr' | 'incrementExpr' | 'whileExpr' | 'statusExpr'> = {
  loopInitExpression: 'initExpr', loopIncExpression: 'incrementExpr', loopWhileExpression: 'whileExpr', loopStatusExpression: 'statusExpr',
};

const show = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return s.length === 0 ? '(empty)' : `"${cap(s, 80)}"`;
};
const groupArg = (a: Args, key = 'group'): StepGroupName => {
  const g = a[key];
  if (g === undefined || g === null || g === '' || String(g).toLowerCase() === 'main') return 'Main';
  if (String(g).toLowerCase() === 'setup') return 'Setup';
  if (String(g).toLowerCase() === 'cleanup') return 'Cleanup';
  throw new GatewayError('bad_request', 'group must be Setup, Main or Cleanup.');
};
const reqStr = (a: Args, key: string): string => {
  const v = a?.[key];
  if (typeof v === 'string' && v.length > 0) return v;
  throw new GatewayError('bad_request', `Missing "${key}".`);
};
const optStr = (a: Args, key: string): string | undefined => (typeof a?.[key] === 'string' && a[key].length > 0 ? a[key] : undefined);
/** The file name of a Windows or POSIX path: files made on a TestStand PC keep their C:\ paths. */
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const nameOf = (doc: { path: string | null }, docId: string) => (doc.path ? fileName(doc.path) : `SequenceFile${docId.replace(/\D/g, '')}.seq`);

/** Sets a property value by lookup string, converting the JSON value to the property's own kind (Ops.cs SetProp). */
function coerce(p: PropertyObject, lookup: string, value: unknown): Scalar {
  if (p.kind === 'Container' || p.kind === 'Array') throw new GatewayError('bad_request', `${lookup} is a ${p.kind === 'Array' ? 'array' : 'container'}: set its fields one by one.`);
  if (p.kind === 'Number') {
    const d = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : NaN;
    if (!Number.isFinite(d)) throw new GatewayError('bad_request', `${lookup} is a number.`);
    return d;
  }
  if (p.kind === 'Boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string' && /^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
    throw new GatewayError('bad_request', `${lookup} is true or false.`);
  }
  if (p.kind === 'Reference') throw new GatewayError('bad_request', `${lookup} is an Object Reference, which the agent does not set.`);
  if (p.kind === 'Enum') return typeof value === 'number' ? value : String(value);
  return typeof value === 'string' ? value : JSON.stringify(value);
}
const oldText = (p: PropertyObject) => (p.kind === 'Number' ? fmt((p.value ?? 0) as number | bigint) : p.kind === 'Boolean' ? String(Boolean(p.value)) : show(p.value));
const newText = (p: PropertyObject, v: Scalar) => (p.kind === 'Number' ? fmt(v as number) : p.kind === 'Boolean' ? String(v) : show(v));

export class SequencerBackend {
  private view: ViewState = { docId: null };
  private attached: string | null = null;
  private change: Change | null = null;
  private changeSeq = 0;
  private execs: Exec[] = [];
  private execSeq = 0;
  private pendingStarts: { resolve: (e: Exec) => void; docId: string; file: string; name: string; requestId: string }[] = [];
  private evals = new Map<string, (r: { value?: unknown; error?: string }) => void>();
  private evalSeq = 0;
  private breakpoints: Breakpoint[] = [];
  private analysis: { file: string; messages: AnalyzerMessage[]; unsaved: boolean } | null = null;
  private engineSub: { engine: EngineLike; off: () => void } | null = null;
  private now: () => number;

  constructor(private deps: BackendDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.engine();
    this.storeOff = deps.store.on((e) => this.onStore(e as never));
  }

  private storeOff: () => void;

  // ---------------------------------------------------------------- the dispatch (Gateway.cs)

  private readonly ops: Record<string, (a: Args) => unknown> = {
    'context.get': () => this.context(),
    'insert.list': () => this.insertList(),
    'file.read': () => this.fileRead(),
    'prop.get': (a) => this.propGet(a),
    'station.read': () => this.stationRead(),
    'change.begin': () => this.changeBegin(),
    'change.keep': (a) => this.changeEnd(a, false),
    'change.undo': (a) => this.changeEnd(a, true),
    'step.add': (a) => this.stepAdd(a),
    'step.set': (a) => this.stepSet(a),
    'step.delete': (a) => this.stepDelete(a),
    'step.move': (a) => this.stepMove(a),
    'prop.set': (a) => this.propSet(a),
    'var.add': (a) => this.varAdd(a),
    'sequence.add': (a) => this.sequenceAdd(a),
    'sequence.delete': (a) => this.sequenceDelete(a),
    'file.save': () => this.fileSave(),
    'exec.run': (a) => this.execRun(a),
    'exec.status': (a) => this.execStatus(a),
    'exec.results': (a) => this.execResults(a),
    'exec.control': (a) => this.execControl(a),
    'exec.eval': (a) => this.execEval(a),
    'breakpoint.set': (a) => this.breakpointSet(a),
    'breakpoint.list': () => this.breakpointList(),
    'module.get': (a) => this.moduleGet(a),
    'module.set': (a) => this.moduleSet(a),
    'type.add': (a) => this.typeAdd(a),
    'callback.list': () => this.callbackList(),
    'callback.override': (a) => this.callbackOverride(a),
    'steptype.add': (a) => this.stepTypeAdd(a),
    'station.set': (a) => this.stationSet(a),
    'files.list': () => this.filesList(),
    'workspace.read': (a) => this.workspaceRead(a),
    'file.attach': (a) => this.fileAttach(a),
    'file.new': (a) => this.fileNew(a),
    'model.get': () => this.modelGet(),
    'model.set': (a) => this.modelSet(a),
    'exec.list': () => this.execList(),
    'report.read': (a) => this.reportRead(a),
    'analyzer.run': () => this.analyzerRun(),
    'analyzer.results': () => this.analyzerResults(),
    'help.search': (a) => searchHelp(String(a.query ?? ''), a.max ?? 8, this.deps.helpEntries?.() ?? []),
  };

  /** The gateway contract: an operation name and its JSON arguments; a GatewayError on refusal. */
  async request(op: string, args: Args = {}): Promise<any> {
    const fn = this.ops[op];
    if (!fn) throw new GatewayError('bad_request', `Unknown operation ${op}.`);
    try {
      return await fn(args ?? {});
    } catch (e) {
      if (e instanceof GatewayError) throw e;
      const err = e as { code?: string; message?: string };
      if (err && err.message === 'Stop the run to edit this sequence file.') throw new GatewayError('file_executing', RUNNING_MSG);
      if (e instanceof OpError) throw new GatewayError('bad_request', e.message);
      if (err && err.code === 'bad_request') throw new GatewayError('bad_request', String(err.message));
      throw new GatewayError('internal', err?.message ?? String(e));
    }
  }

  /** The renderer's view: which file, sequence, group and steps are on screen. */
  setView(v: ViewState): void {
    const prevDoc = this.view.docId;
    this.view = { ...v };
    // The agent follows the engineer to another file, except while its change on the current one is open.
    if (v.docId && v.docId !== prevDoc && !this.change) this.attached = v.docId;
  }

  getView(): ViewState { return { ...this.view }; }

  /** The file the agent works on: the one it attached, else the one on screen, else the newest open. */
  docId(): string | null {
    const ids = this.deps.store.ids();
    if (this.attached && ids.includes(this.attached)) return this.attached;
    if (this.view.docId && ids.includes(this.view.docId)) return this.view.docId;
    return ids.length ? ids[ids.length - 1] : null;
  }

  private requireDoc(): { docId: string; doc: SequenceFileDoc } {
    const docId = this.docId();
    if (!docId) throw new GatewayError('not_attached', NOT_ATTACHED_MSG);
    return { docId, doc: this.deps.store.get(docId) };
  }

  /** True while a run uses the file: the store's run lock, or a run the backend started or saw start. */
  executing(docId: string): boolean {
    let locked = false;
    try { locked = this.deps.store.isLocked(docId); } catch { /* closed */ }
    return locked || this.execs.some((x) => x.docId === docId && x.state !== 'Stopped');
  }

  private requireEditable(docId: string): void {
    if (this.executing(docId)) throw new GatewayError('file_executing', RUNNING_MSG);
    const doc = this.deps.store.get(docId);
    if (doc.protection === 'lockedForEdit' || doc.protection === 'lockedForView') throw new GatewayError('read_only', 'This sequence file is locked. Unlock it, then try again.');
  }

  // ---------------------------------------------------------------- addressing (Ops.cs)

  private shownSequence(doc: SequenceFileDoc, docId: string): SequenceDoc {
    if (this.view.docId === docId && this.view.sequence) {
      const s = doc.sequences.find((q) => q.name === this.view.sequence);
      if (s) return s;
    }
    const main = doc.sequences.find((q) => q.name === 'MainSequence') ?? doc.sequences[0];
    if (!main) throw new GatewayError('not_found', 'This file has no sequences.');
    return main;
  }

  private sequenceArg(a: Args, doc: SequenceFileDoc, docId: string): SequenceDoc {
    const name = optStr(a, 'sequence');
    if (!name) return this.shownSequence(doc, docId);
    const s = doc.sequences.find((q) => q.name === name) ?? doc.sequences.find((q) => q.name.toLowerCase() === name.toLowerCase());
    if (!s) throw new GatewayError('not_found', `This file has no sequence named "${name}".`);
    return s;
  }

  /** A step by name (exact, then case-insensitive) or by index in its group. */
  private stepIndex(seq: SequenceDoc, g: StepGroupName, stepArg: unknown): number {
    const steps = stepsIn(seq, g);
    if (typeof stepArg === 'number') {
      if (!Number.isInteger(stepArg) || stepArg < 0 || stepArg >= steps.length) throw new GatewayError('not_found', `${seq.name} ${g} has no step ${stepArg} (it has ${steps.length}).`);
      return stepArg;
    }
    const name = typeof stepArg === 'string' ? stepArg : '';
    if (!name) throw new GatewayError('bad_request', 'step (a name or an index) is required.');
    let i = steps.findIndex((s) => s.name === name);
    if (i < 0) i = steps.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new GatewayError('not_found', `${seq.name} ${g} has no step named "${name}".`);
    return i;
  }

  private stepArg(a: Args, doc: SequenceFileDoc, docId: string): { seq: SequenceDoc; g: StepGroupName; index: number; step: StepDoc } {
    const seq = this.sequenceArg(a, doc, docId);
    const g = groupArg(a);
    const index = this.stepIndex(seq, g, a.step);
    return { seq, g, index, step: stepsIn(seq, g)[index] };
  }

  private placement(doc: SequenceFileDoc, docId: string) {
    const shown = this.shownSequence(doc, docId);
    const shownGroup = this.view.docId === docId && this.view.group ? this.view.group : 'Main';
    let selected: { step: StepDoc; index: number; group: StepGroupName } | null = null;
    if (this.view.docId === docId) {
      for (const id of this.view.stepIds ?? []) {
        for (const g of STEP_GROUPS) {
          const i = stepsIn(shown, g).findIndex((s) => s.id === id);
          if (i < 0) continue;
          if (!selected || (g === 'Main' && (selected.group !== 'Main' || i > selected.index))) selected = { step: stepsIn(shown, g)[i], index: i, group: g };
        }
      }
    }
    const main = shown.main.length;
    const index = selected && selected.group === 'Main' ? Math.min(selected.index + 1, main) : main;
    return { shown, shownGroup, selected, index };
  }

  // ---------------------------------------------------------------- reads

  context(): JsonNode {
    const docId = this.docId();
    const o: JsonNode = { attached: docId !== null, stationExecuting: this.execs.some((x) => x.state !== 'Stopped') };
    if (!docId) return o;
    const doc = this.deps.store.get(docId);
    const filePath = this.deps.store.pathOf(docId);
    o.file = {
      path: filePath ?? '',
      name: nameOf({ path: filePath }, docId),
      saved: !!filePath,
      modified: this.deps.store.isDirty(docId),
      readOnly: doc.protection === 'lockedForEdit',
      executing: this.executing(docId),
    };
    const p = this.placement(doc, docId);
    o.sequence = p.shown.name;
    o.stepGroup = p.shownGroup;
    o.selectedStep = p.selected ? { name: p.selected.step.name, index: p.selected.index, group: p.selected.group } : null;
    o.insertAt = { sequence: p.shown.name, afterStep: p.index > 0 ? p.shown.main[p.index - 1].name : null, index: p.index };
    o.steps = outline(p.shown);
    return o;
  }

  fileRead(): JsonNode {
    const { docId, doc } = this.requireDoc();
    let steps = 0;
    const sequences = doc.sequences.map((s) => {
      const o: JsonNode = { name: s.name };
      if (s.kind !== 'Normal') o.kind = s.kind;
      if (s.comment && s.comment.trim()) o.comment = cap(s.comment, 300);
      o.parameters = vars(s.parameters);
      o.locals = vars(s.locals);
      if (steps < MAX_FILE_STEPS) {
        const list = outline(s, MAX_FILE_STEPS);
        steps += list.length;
        o.steps = list;
      } else o.steps = `not listed: the file has more than ${MAX_FILE_STEPS} steps; read this sequence with prop.get or context.get`;
      return o;
    });
    const r: JsonNode = {
      path: this.deps.store.pathOf(docId) ?? '',
      sequences,
      fileGlobals: vars(doc.fileGlobals),
      dataTypes: doc.types.filter((t) => t.kind === 'DataType').slice(0, 100).map((t) => node(t.root, t.name, 1)),
      stepTypes: doc.types.filter((t) => t.kind === 'StepType').map((t) => t.name),
      modelOption: OPTION_NAMES[doc.modelOption.kind],
      modelPath: doc.modelOption.path ?? '',
      modified: this.deps.store.isDirty(docId),
    };
    return r;
  }

  /** The object a prop.get or prop.set addresses (Ops.cs Target). */
  private target(a: Args, doc: SequenceFileDoc, docId: string): { root: PropertyObject; where: string; step?: StepDoc; tgt?: PropTarget; seq?: SequenceDoc } {
    const t = String(a.target ?? 'step').toLowerCase();
    switch (t) {
      case 'file': return { root: doc.props, where: 'the file', tgt: { tree: 'fileProps' } };
      case 'fileglobals': return { root: doc.fileGlobals, where: 'FileGlobals', tgt: { tree: 'fileGlobals' } };
      case 'stationglobals': return { root: this.deps.station().stationGlobals, where: 'StationGlobals' };
      case 'sequence': { const s = this.sequenceArg(a, doc, docId); return { root: s.props, where: `sequence ${s.name}`, tgt: { tree: 'seqProps', seq: s.name }, seq: s }; }
      case 'locals': { const s = this.sequenceArg(a, doc, docId); return { root: s.locals, where: `${s.name} Locals`, tgt: { tree: 'locals', seq: s.name }, seq: s }; }
      case 'parameters': { const s = this.sequenceArg(a, doc, docId); return { root: s.parameters, where: `${s.name} Parameters`, tgt: { tree: 'parameters', seq: s.name }, seq: s }; }
      case 'step': {
        const { step, seq } = this.stepArg(a, doc, docId);
        return { root: step.props, where: `step "${step.name}"`, step, tgt: { tree: 'step', stepId: step.id }, seq };
      }
      default: throw new GatewayError('bad_request', 'target must be step, sequence, locals, parameters, fileglobals, stationglobals or file.');
    }
  }

  propGet(a: Args): JsonNode {
    const { docId, doc } = this.requireDoc();
    const { root, where, step } = this.target(a, doc, docId);
    const lookup = optStr(a, 'lookup') ?? '';
    const depth = typeof a.depth === 'number' ? Math.max(0, Math.min(4, Math.trunc(a.depth))) : 1;
    let p: PropertyObject | undefined = root;
    if (lookup) {
      try { p = resolve(root, lookup); } catch { p = undefined; }
      if (!p) throw new GatewayError('not_found', `${where} has no property ${lookup}.`);
    }
    const count = { n: 0 };
    const tree = node(p, lookup || where, depth, count);
    if (step && !lookup) tree.step = stepApi(step);
    if (count.n >= MAX_NODES) tree.truncated = `more than ${MAX_NODES} properties: read a narrower lookup`;
    return tree;
  }

  stationRead(): JsonNode {
    const st = this.deps.station();
    const opts: JsonNode = {};
    for (const f of st.options.fields ?? []) if (f.kind !== 'Container' && f.kind !== 'Array') opts[f.name] = jsonScalar(f.value ?? null);
    opts.StationModelSequenceFilePath = st.modelPath;
    const docId = this.docId();
    return {
      teststand: `STAF Sequencer ${this.deps.version ?? ''}`.trim(),
      stationOptions: opts,
      adapters: ADAPTERS,
      stepTypes: knownStepTypes(docId ? this.deps.store.get(docId) : undefined),
      searchDirectories: st.searchDirectories.filter((d) => d.enabled).map((d) => d.path),
    };
  }

  insertList(): JsonNode {
    const { doc } = this.requireDoc();
    const inserts: JsonNode[] = [];
    for (const s of doc.sequences) {
      const tag = s.props.attributes ? field(s.props.attributes, 'TestFlow_InsertId') : undefined;
      if (!tag || typeof tag.value !== 'string') continue;
      const calls: JsonNode[] = [];
      for (const q of doc.sequences) for (const g of STEP_GROUPS) stepsIn(q, g).forEach((st, i) => {
        if (st.adapter === 'Sequence' && st.module?.entry === s.name) calls.push({ sequence: q.name, index: i, name: st.name });
      });
      inserts.push({ insertId: tag.value, sequenceName: s.name, comment: s.comment ?? '', calls });
    }
    return { inserts };
  }

  // ---------------------------------------------------------------- changes (Ops.cs ChangeBegin / ChangeEnd)

  changeBegin(): JsonNode {
    const { docId } = this.requireDoc();
    if (this.change) return { changeId: this.change.id, edits: [...this.change.edits] };
    this.requireEditable(docId);
    const id = `chg_${Date.now().toString(36)}_${++this.changeSeq}`;
    this.change = { id, docId, edits: [], group: id, segment: 0, keptAt: 0, closing: false };
    this.deps.store.beginGroup(docId, id);
    return { changeId: this.change.id, edits: [] };
  }

  /** The open change an edit names; refused when it is closed or the file is running. */
  private open(a: Args): { c: Change; doc: SequenceFileDoc } {
    const id = reqStr(a, 'changeId');
    if (!this.change || this.change.id !== id) throw new GatewayError('bad_request', 'That change is closed. Begin a new one.');
    this.requireEditable(this.change.docId);
    return { c: this.change, doc: this.deps.store.get(this.change.docId) };
  }

  /** One tool call = one atomic store.apply in the change's agent group. */
  private apply(c: Change, ops: SeqEditOp[], edit: string): void {
    this.requireEditable(c.docId);
    try {
      this.deps.store.apply(c.docId, ops, { label: edit, source: 'agent', group: c.group });
    } catch (e) {
      if (e instanceof OpError && e.message === 'Stop the run to edit this sequence file.') throw new GatewayError('file_executing', RUNNING_MSG);
      if (e instanceof OpError) throw new GatewayError('bad_request', e.message);
      throw e;
    }
    c.edits.push(edit);
  }

  changeEnd(a: Args, undo: boolean): JsonNode {
    const id = reqStr(a, 'changeId');
    if (!this.change || this.change.id !== id) return { changeId: id, closed: true, undone: false };
    const c = this.change;
    if (undo && this.executing(c.docId)) throw new GatewayError('file_executing', 'This sequence file is running. Undo when the execution ends.');
    this.change = null;
    c.closing = true;
    if (!undo) {
      try { this.deps.store.closeGroup(c.docId, c.group, true); } catch { /* the file was closed */ }
      return { changeId: id, kept: true, edits: [...c.edits] };
    }
    try {
      this.deps.store.closeGroup(c.docId, c.group, false);
    } catch (e) {
      c.closing = false;
      this.change = c;
      throw e;
    }
    const r: JsonNode = { changeId: id, undone: true, edits: c.edits.slice(c.keptAt) };
    if (c.keptAt > 0) r.kept = c.edits.slice(0, c.keptAt);
    return r;
  }

  /** The store closed our group without us: the engineer edited the file mid-turn (see Change). */
  private onStore(e: { t: string; docId?: string; group?: string; kept?: boolean }): void {
    const c = this.change;
    if (e.t !== 'group-closed' || !c || c.closing || e.docId !== c.docId || e.group !== c.group) return;
    c.keptAt = c.edits.length;
    c.group = `${c.id}#${++c.segment}`;
  }

  // ---------------------------------------------------------------- edits

  /**
   * Applies settings and props to a step copy and returns the ops that make the same change, with the
   * "old -> new" lines the change card lists (Ops.cs ApplySettings). Nothing touches the store here.
   */
  private settingsOps(step: StepDoc, a: Args, applied: string[], where: string): { next: StepDoc; ops: SeqEditOp[] } {
    const next = clone(step);
    const ops: SeqEditOp[] = [];
    const settings: Partial<StepDoc['settings']> = {};
    if (a.settings && typeof a.settings === 'object') {
      for (const [k, raw] of Object.entries(a.settings as Record<string, unknown>)) {
        const v = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
        let old: unknown;
        switch (k) {
          case 'name': old = next.name; next.name = v; ops.push({ op: 'renameStep', stepId: step.id, name: v }); break;
          case 'comment': old = next.comment; next.comment = v; ops.push({ op: 'setStepComment', stepId: step.id, comment: v }); break;
          case 'precondition': case 'preExpression': case 'postExpression': case 'statusExpression':
            old = next.settings[k]; next.settings[k] = v; settings[k] = v; break;
          case 'runMode': {
            const mode = ['Normal', 'Skip', 'ForcePass', 'ForceFail'].find((m) => m.toLowerCase() === v.replace(/\s+/g, '').toLowerCase());
            if (!mode) throw new GatewayError('bad_request', 'runMode must be Normal, Skip, ForcePass or ForceFail.');
            old = next.settings.runMode; next.settings.runMode = mode as StepDoc['settings']['runMode']; settings.runMode = next.settings.runMode; break;
          }
          case 'loopInitExpression': case 'loopIncExpression': case 'loopWhileExpression': case 'loopStatusExpression': {
            const key = LOOP_SETTINGS[k];
            old = next.settings.looping[key];
            next.settings.looping = { ...next.settings.looping, type: 'Custom', [key]: v };
            settings.looping = next.settings.looping;
            break;
          }
          default: throw new GatewayError('bad_request', `Unknown step setting "${k}". Use props for lookup strings.`);
        }
        applied.push(`${k} ${show(old)} -> ${show(v)}`);
      }
    }
    if (a.props && typeof a.props === 'object') {
      for (const [lookup, value] of Object.entries(a.props as Record<string, unknown>)) {
        if (REQ_LOOKUPS.test(lookup)) {
          const links = String(value ?? '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
          applied.push(`requirements ${show(next.settings.requirements.join(', '))} -> ${show(links.join(', '))}`);
          next.settings.requirements = links;
          settings.requirements = links;
          continue;
        }
        let p: PropertyObject | undefined;
        try { p = resolve(next.props, lookup); } catch { p = undefined; }
        if (!p) throw new GatewayError('not_found', `${where} has no property ${lookup}. Read it with prop.get first.`);
        const v = coerce(p, lookup, value);
        applied.push(`${lookup} ${oldText(p)} -> ${newText(p, v)}`);
        assign(p, v);
        ops.push({ op: 'setValue', target: { tree: 'step', stepId: step.id }, path: lookup, value: v });
        // A For step given its custom loop expressions runs them (UseCustomLoop), as the engineer means.
        if (/^(InitializationExpr|IncrementExpr|ConditionExpr)$/i.test(lookup) && /^(NI_Flow_)?For$/.test(next.type)) {
          const use = field(next.props, 'UseCustomLoop');
          if (use && use.kind === 'Boolean' && use.value !== true) {
            use.value = true;
            ops.push({ op: 'setValue', target: { tree: 'step', stepId: step.id }, path: 'UseCustomLoop', value: true });
          }
        }
      }
    }
    if (Object.keys(settings).length) ops.push({ op: 'setStepSettings', stepId: step.id, settings });
    return { next, ops };
  }

  stepAdd(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const seq = this.sequenceArg(a, doc, c.docId);
    const g = groupArg(a);
    const type = resolveStepType(reqStr(a, 'type'), doc);
    const steps = stepsIn(seq, g);
    let index = steps.length;
    if (typeof a.index === 'number') index = Math.max(0, Math.min(steps.length, Math.trunc(a.index)));
    else if (a.after !== undefined && a.after !== null) index = this.stepIndex(seq, g, a.after) + 1;
    let name = optStr(a, 'name') ?? tsTypeName(type.name);
    const base = name;
    for (let k = 2; steps.some((s) => s.name === name); k++) name = `${base} (${k})`;
    let step = type.create(name);
    step.name = name;
    const applied: string[] = [];
    if (/^SequenceCall$/i.test(type.name)) {
      const callee = optStr(a, 'calls');
      step.adapter = 'Sequence';
      if (callee) {
        const target = doc.sequences.find((q) => q.name === callee) ?? doc.sequences.find((q) => q.name.toLowerCase() === callee.toLowerCase());
        const params: ModuleParam[] = (target?.parameters.fields ?? []).map((p) => ({ name: p.name, valueExpr: '', direction: 'in', useDefault: true }));
        step.module = { ...(step.module ?? { adapter: 'Sequence', params: [] }), adapter: 'Sequence', path: '', entry: target?.name ?? callee, params, seqCall: { ...(step.module?.seqCall ?? {}), useCurrentFile: true } };
        applied.push(`calls ${target?.name ?? callee}${target ? '' : ' (not in this file yet)'}`);
      }
    } else if (optStr(a, 'adapter')) {
      const ad = adapterId(a.adapter);
      if (ad !== 'None') {
        step.adapter = ad;
        step.module = emptyModule(ad);
        applied.push(`adapter ${ad}`);
      }
    }
    // Settings and props on the new step itself, so the insert is one op and nothing half-applies.
    const tmp = this.settingsOps(step, a, applied, `step "${name}"`);
    step = tmp.next;
    this.apply(c, [{ op: 'insertSteps', seq: seq.name, group: g, index, steps: [step] }],
      `+ ${g}[${index}] "${step.name}" (${tsTypeName(type.name)}) in ${seq.name}${applied.length ? ': ' + applied.join('; ') : ''}`);
    // The new step's own properties (not Result), so the agent sets the type's real fields instead of guessing.
    const count = { n: 0 };
    const own = (step.props.fields ?? []).filter((f) => f.name !== 'Result' && f.name !== 'TS').map((f) => node(f, f.name, 1, count));
    return { step: { name: step.name, sequence: seq.name, group: g, index, type: tsTypeName(type.name) }, properties: own };
  }

  stepSet(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const { seq, g, index, step } = this.stepArg(a, doc, c.docId);
    const applied: string[] = [];
    const { ops } = this.settingsOps(step, a, applied, `step "${step.name}"`);
    if (applied.length === 0) throw new GatewayError('bad_request', 'Nothing to change: give settings and/or props.');
    this.apply(c, ops, `~ "${step.name}" in ${seq.name} ${g}: ${applied.join('; ')}`);
    const after = stepsIn(this.deps.store.get(c.docId).sequences.find((q) => q.name === seq.name)!, g)[index];
    return { step: { name: after?.name ?? step.name, sequence: seq.name, group: g, index }, applied };
  }

  propSet(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const t = String(a.target ?? 'step').toLowerCase();
    if (t === 'stationglobals' || t === 'file') throw new GatewayError('bad_request', `${t} is changed by the engineer, with a confirmation (a later version).`);
    const { root, where, tgt, step } = this.target(a, doc, c.docId);
    const lookup = reqStr(a, 'lookup');
    if (step && REQ_LOOKUPS.test(lookup)) {
      const applied: string[] = [];
      const { ops } = this.settingsOps(step, { props: { [lookup]: a.value } }, applied, where);
      this.apply(c, ops, `~ ${where}: ${applied.join('; ')}`);
      return { applied: applied[0] };
    }
    let p: PropertyObject | undefined;
    try { p = resolve(root, lookup); } catch { p = undefined; }
    if (!p) throw new GatewayError('not_found', `${where} has no property ${lookup}. Read it with prop.get first.`);
    const v = coerce(p, lookup, a.value);
    const what = `${lookup} ${oldText(p)} -> ${newText(p, v)}`;
    this.apply(c, [{ op: 'setValue', target: tgt!, path: lookup, value: v }], `~ ${where}: ${what}`);
    return { applied: what };
  }

  varAdd(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const scope = optStr(a, 'scope') ?? 'Locals';
    const name = reqStr(a, 'name');
    const type = optStr(a, 'type') ?? 'Number';
    let prop: PropertyObject;
    let named: TypeDef | undefined;
    if (/^string$/i.test(type)) prop = str(name);
    else if (/^boolean$/i.test(type)) prop = bool(name);
    else if (/^number$/i.test(type)) prop = num(name);
    else {
      named = doc.types.find((t) => t.kind === 'DataType' && t.name.toLowerCase() === type.toLowerCase());
      if (!named) throw new GatewayError('not_found', `type must be Number, String, Boolean or a data type in this file (no type named ${type}).`);
      prop = { ...clone(named.root), name, typeName: named.name };
    }
    let tgt: PropTarget;
    let container_: PropertyObject;
    let where: string;
    if (/^fileglobals$/i.test(scope)) {
      tgt = { tree: 'fileGlobals' }; container_ = doc.fileGlobals; where = 'FileGlobals';
    } else {
      const s = this.sequenceArg(a, doc, c.docId);
      const pars = /^parameters$/i.test(scope);
      if (!pars && !/^locals$/i.test(scope)) throw new GatewayError('bad_request', 'scope must be Locals, Parameters or FileGlobals.');
      tgt = pars ? { tree: 'parameters', seq: s.name } : { tree: 'locals', seq: s.name };
      container_ = pars ? s.parameters : s.locals;
      where = `${s.name} ${pars ? 'Parameters' : 'Locals'}`;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || field(container_, name)) throw new GatewayError('bad_request', `${where} already has ${name}, or it is not a valid name.`);
    let shown = '';
    if (a.value !== undefined && a.value !== null && !named) {
      const v = coerce(prop, name, a.value);
      assign(prop, v);
      shown = ` = ${newText(prop, v)}`;
    }
    this.apply(c, [{ op: 'insertProperty', target: tgt, parentPath: '', prop }], `+ ${where}.${name} (${named?.name ?? type})${shown}`);
    return { variable: `${where}.${name}` };
  }

  stepDelete(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const { seq, g, step } = this.stepArg(a, doc, c.docId);
    this.apply(c, [{ op: 'deleteSteps', stepIds: [step.id] }], `- "${step.name}" from ${seq.name} ${g}`);
    return { removed: step.name };
  }

  stepMove(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const { seq, g, index: from, step } = this.stepArg(a, doc, c.docId);
    const to = a.toGroup !== undefined && a.toGroup !== null ? groupArg(a, 'toGroup') : g;
    const dest = stepsIn(seq, to).filter((s) => s.id !== step.id); // the group as it is once the step is out
    let index = dest.length;
    if (typeof a.toIndex === 'number') index = Math.max(0, Math.min(dest.length, Math.trunc(a.toIndex)));
    else if (a.after !== undefined && a.after !== null) {
      const tmp: SequenceDoc = { ...seq, [to === 'Setup' ? 'setup' : to === 'Main' ? 'main' : 'cleanup']: dest };
      index = this.stepIndex(tmp, to, a.after) + 1;
    }
    // The store's moveSteps counts the index before the step leaves its own group.
    const storeIndex = to === g && from <= index ? index + 1 : index;
    this.apply(c, [{ op: 'moveSteps', stepIds: [step.id], seq: seq.name, group: to, index: storeIndex }], `> "${step.name}" to ${seq.name} ${to}[${index}]`);
    return { step: { name: step.name, group: to, index } };
  }

  sequenceAdd(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const wanted = reqStr(a, 'name');
    let name = wanted;
    for (let k = 2; doc.sequences.some((s) => s.name === name); k++) name = `${wanted}_${k}`;
    const s = newSequence(name, optStr(a, 'comment') ? { comment: a.comment } : {});
    this.apply(c, [{ op: 'addSequence', sequence: s }], `+ sequence "${name}"`);
    return { sequence: name };
  }

  sequenceDelete(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const name = reqStr(a, 'sequence');
    const s = doc.sequences.find((q) => q.name === name) ?? doc.sequences.find((q) => q.name.toLowerCase() === name.toLowerCase());
    if (!s) throw new GatewayError('not_found', `This file has no sequence named "${name}".`);
    this.apply(c, [{ op: 'deleteSequence', name: s.name }], `- sequence "${s.name}"`);
    return { removed: s.name };
  }

  // ---------------------------------------------------------------- code modules and types (DebugOps.cs)

  private describeModule(step: StepDoc): JsonNode {
    const m = step.module;
    const o: JsonNode = { step: step.name, adapter: step.adapter };
    if (!m || step.adapter === 'None') { o.kind = 'none'; return o; }
    const params = (m.params ?? []).map((p) => ({ name: p.name, value: p.useDefault ? '(default)' : p.valueExpr, direction: p.direction, ...(p.type ? { type: p.type } : {}) }));
    if (step.adapter === 'Python') Object.assign(o, { kind: 'python', modulePath: m.path ?? '', function: m.entry ?? '', ...(m.className ? { className: m.className } : {}), parameters: params });
    else if (step.adapter === 'DotNet') Object.assign(o, { kind: 'dotnet', assembly: m.path ?? '', className: m.className ?? '', member: m.member ?? m.entry ?? '', parameters: params });
    else if (step.adapter === 'LabVIEW') Object.assign(o, { kind: 'labview', viPath: m.path ?? '', parameters: params });
    else if (step.adapter === 'Sequence') Object.assign(o, { kind: 'sequencecall', sequence: m.entry ?? '', currentFile: m.seqCall?.useCurrentFile !== false && !m.path, ...(m.path ? { file: m.path } : {}), parameters: params });
    else Object.assign(o, { kind: step.adapter, path: m.path ?? '', entry: m.entry ?? '', parameters: params });
    return o;
  }

  moduleGet(a: Args): JsonNode {
    const { docId, doc } = this.requireDoc();
    return this.describeModule(this.stepArg(a, doc, docId).step);
  }

  moduleSet(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const { seq, g, index, step } = this.stepArg(a, doc, c.docId);
    const m: ModuleCall = clone(step.module ?? emptyModule(step.adapter) ?? { adapter: step.adapter, params: [] });
    const applied: string[] = [];
    const wrong = (want: string, add: string) => new GatewayError('bad_request', `"${step.name}" uses the ${step.adapter} adapter, not the ${want} Adapter. Add a step with adapter ${add}.`);
    if (a.python && typeof a.python === 'object') {
      if (step.adapter !== 'Python') throw wrong('Python', 'Python');
      const py = a.python as Args;
      if (optStr(py, 'modulePath')) { m.path = py.modulePath; applied.push(`module ${py.modulePath}`); }
      if (optStr(py, 'function')) { m.entry = py.function; applied.push(`function ${py.function}`); }
      if (optStr(py, 'className')) { m.className = py.className; applied.push(`class ${py.className}`); }
      if (!m.params.some((p) => p.direction === 'return')) m.params.unshift({ name: 'Return Value', valueExpr: '', direction: 'return' });
      for (const p of Array.isArray(py.parameters) ? py.parameters : []) {
        const name = reqStr(p, 'name');
        const value = typeof p.value === 'string' ? p.value : '';
        const found = m.params.find((q) => q.name.toLowerCase() === name.toLowerCase() || (/^return/i.test(name) && q.direction === 'return'));
        if (found) {
          found.valueExpr = value;
          found.useDefault = false;
          if (optStr(p, 'category')) found.extra = { ...(found.extra ?? {}), category: p.category };
        } else m.params.push({ name, valueExpr: value, direction: 'in', ...(optStr(p, 'category') ? { extra: { category: p.category } } : {}) });
        applied.push(`${found?.name ?? name} = ${value || '(none)'}`);
      }
    } else if (a.dotnet && typeof a.dotnet === 'object') {
      if (step.adapter !== 'DotNet') throw wrong('.NET', 'DotNet');
      const dn = a.dotnet as Args;
      m.path = reqStr(dn, 'assembly');
      m.className = reqStr(dn, 'className');
      m.member = reqStr(dn, 'method');
      m.entry = m.member;
      applied.push(`${m.className}.${m.member} in ${m.path}`);
      if (dn.parameters && typeof dn.parameters === 'object') {
        for (const [name, expr] of Object.entries(dn.parameters as Record<string, string>)) {
          const found = m.params.find((q) => q.name === name);
          if (found) { found.valueExpr = expr; found.useDefault = false; } else m.params.push({ name, valueExpr: expr, direction: 'in' });
          applied.push(`${name} = ${expr}`);
        }
      }
    } else if (a.labview && typeof a.labview === 'object') {
      if (step.adapter !== 'LabVIEW') throw wrong('LabVIEW', 'LabVIEW');
      m.path = reqStr(a.labview, 'viPath');
      applied.push(`VI ${m.path}`);
    } else throw new GatewayError('bad_request', 'Give python, dotnet or labview settings.');
    m.adapter = step.adapter;
    this.apply(c, [{ op: 'setModule', stepId: step.id, adapter: step.adapter, module: m }], `~ "${step.name}" code module: ${applied.join('; ')}`);
    const after = stepsIn(this.deps.store.get(c.docId).sequences.find((q) => q.name === seq.name)!, g)[index];
    return this.describeModule(after ?? step);
  }

  typeAdd(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const name = reqStr(a, 'name');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new GatewayError('bad_request', `${name} is not a valid type name.`);
    if (doc.types.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new GatewayError('bad_request', `A type named ${name} already exists.`);
    const fields: PropertyObject[] = [];
    const listed: string[] = [];
    for (const f of Array.isArray(a.fields) ? a.fields : []) {
      const fname = reqStr(f, 'name');
      const ftype = optStr(f, 'type') ?? 'Number';
      fields.push(/^string$/i.test(ftype) ? str(fname) : /^boolean$/i.test(ftype) ? bool(fname) : num(fname));
      listed.push(`${fname} (${ftype})`);
    }
    const type: TypeDef = { name, version: '1.0.0.0', kind: 'DataType', root: container(name, fields, name), sourceFile: this.deps.store.pathOf(c.docId) ?? '', protection: 'none' };
    this.apply(c, [{ op: 'addType', type }], `+ type ${name}${listed.length ? ': ' + listed.join(', ') : ''}`);
    return { type: name, fields: listed };
  }

  // ---------------------------------------------------------------- callbacks, step types, station (CfgOps.cs)

  callbackList(): JsonNode {
    const { doc } = this.requireDoc();
    return { modelCallbacks: doc.modelOption.kind === 'none' ? [] : MODEL_CALLBACKS, overridden: doc.sequences.filter((s) => s.kind === 'Callback').map((s) => s.name) };
  }

  callbackOverride(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const wanted = reqStr(a, 'name');
    const name = MODEL_CALLBACKS.find((n) => n.toLowerCase() === wanted.toLowerCase());
    if (doc.sequences.some((s) => s.name.toLowerCase() === wanted.toLowerCase())) throw new GatewayError('bad_request', `This file already has a sequence named ${wanted}.`);
    if (!name || doc.modelOption.kind === 'none') throw new GatewayError('not_found', `The process model has no callback named ${wanted}. callback.list names them.`);
    this.apply(c, [{ op: 'overrideCallback', name, sequence: newSequence(name, { kind: 'Callback' }) }], `+ callback override "${name}"`);
    const r: JsonNode = { sequence: name, steps: [] };
    if (a.copyDefaultSteps) r.note = "The override starts empty: STAF Sequencer's models keep their default callback steps in the model file.";
    return r;
  }

  stepTypeAdd(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const name = reqStr(a, 'name');
    const base = resolveStepType(reqStr(a, 'basedOn'), doc);
    if (doc.types.some((t) => t.name.toLowerCase() === name.toLowerCase()) || knownStepTypes().some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      throw new GatewayError('bad_request', `A type named ${name} already exists.`);
    }
    const sample = base.create(name);
    const props = clone(sample.props);
    props.typeName = name;
    const type: TypeDef = {
      name,
      version: '1.0.0.0',
      kind: 'StepType',
      root: props,
      stepType: {
        defaultSettings: clone(sample.settings),
        menuName: name,
        description: optStr(a, 'description') ?? `Based on ${tsTypeName(base.name)}.`,
        adapter: sample.adapter !== 'None' ? sample.adapter : undefined,
        substeps: [],
        codeTemplates: [],
        // Which built-in type this one extends, so the engine can run it with that type's behaviour.
        classProps: container('ClassProps', [str('BasedOn', base.name)]),
      },
      protection: 'none',
      sourceFile: this.deps.store.pathOf(c.docId) ?? '',
    };
    this.apply(c, [{ op: 'addType', type }], `+ step type ${name} (based on ${tsTypeName(base.name)})`);
    return { stepType: name, basedOn: tsTypeName(base.name) };
  }

  stationSet(a: Args): JsonNode {
    const option = reqStr(a, 'option');
    const st = clone(this.deps.station());
    if (/^StationModelSequenceFilePath$/i.test(option)) {
      const was = st.modelPath;
      st.modelPath = String(a.value);
      this.deps.setStation(st);
      return { option, was, now: st.modelPath };
    }
    const p = (st.options.fields ?? []).find((f) => f.name.toLowerCase() === option.toLowerCase());
    if (!p || p.kind === 'Container' || p.kind === 'Array') throw new GatewayError('not_found', `There is no station option named ${option} that can be changed. station.read lists them.`);
    const was = jsonScalar(p.value ?? null);
    assign(p, coerce(p, option, a.value));
    this.deps.setStation(st);
    return { option: p.name, was: String(was), now: String(jsonScalar(p.value ?? null)) };
  }

  // ---------------------------------------------------------------- files, workspace, model (WorkOps.cs)

  filesList(): JsonNode {
    const attached = this.docId();
    const files = this.deps.store.ids().map((id) => {
      const doc = this.deps.store.get(id);
      return { path: this.deps.store.pathOf(id) ?? '', name: nameOf({ path: this.deps.store.pathOf(id) }, id), modified: this.deps.store.isDirty(id), attached: id === attached, sequences: doc.sequences.length };
    });
    const r: JsonNode = { files };
    const ws = this.deps.workspace?.();
    if (ws?.path) r.workspace = ws.path;
    return r;
  }

  async workspaceRead(a: Args): Promise<JsonNode> {
    const p = optStr(a, 'path');
    let ws: WorkspaceDoc | null | undefined;
    if (p) {
      if (!this.deps.readWorkspace) throw new GatewayError('not_available', 'Reading .tsw files is not in this build of STAF Sequencer yet.');
      if (this.deps.exists && !this.deps.exists(p)) throw new GatewayError('not_found', `There is no workspace file at ${p}.`);
      ws = await this.deps.readWorkspace(p);
    } else ws = this.deps.workspace?.() ?? null;
    if (!ws) return { workspace: null, note: 'No workspace is open (File > Open Workspace File). Give path to read a .tsw file.' };
    let count = 0;
    const walk = (items: WorkspaceItem[]): JsonNode[] => items.slice(0, 500).flatMap((it): JsonNode[] => {
      if (++count > 500) return [];
      return it.kind === 'file' ? [{ name: fileName(it.path), kind: 'File', path: it.path }] : [{ name: it.name, kind: 'Folder', items: walk(it.items) }];
    });
    const r: JsonNode = { workspace: ws.path, tree: ws.projects.map((pr) => ({ name: pr.name, kind: 'Project', path: pr.path, items: walk(pr.items) })) };
    if (count >= 500) r.truncated = 'more than 500 items';
    return r;
  }

  async fileAttach(a: Args): Promise<JsonNode> {
    if (this.change) throw new GatewayError('bad_request', `Keep or undo the open change on ${nameOf({ path: this.deps.store.pathOf(this.change.docId) }, this.change.docId)} first.`);
    const p = reqStr(a, 'path');
    const ids = this.deps.store.ids();
    const found = ids.find((id) => this.deps.store.pathOf(id) === p)
      ?? ids.find((id) => (this.deps.store.pathOf(id) ?? '').toLowerCase() === p.toLowerCase())
      ?? ids.find((id) => nameOf({ path: this.deps.store.pathOf(id) }, id).toLowerCase() === fileName(p).toLowerCase());
    let docId = found;
    if (!docId) {
      if (!path.isAbsolute(p)) throw new GatewayError('not_found', `No open file is named ${p}. Give the full path to open it.`);
      if (this.deps.exists && !this.deps.exists(p)) throw new GatewayError('not_found', `No open file is named ${p} and there is no file at ${p}.`);
      if (!/\.seq$/i.test(p)) throw new GatewayError('bad_request', 'Only sequence files (.seq) can be opened.');
      if (!this.deps.openFile) throw new GatewayError('not_available', 'Opening files from the agent is not available here.');
      docId = await this.deps.openFile(p);
    }
    this.attached = docId;
    this.deps.show?.(docId);
    return { attached: this.deps.store.pathOf(docId) ?? nameOf({ path: null }, docId), sequences: this.deps.store.get(docId).sequences.length };
  }

  async fileNew(a: Args): Promise<JsonNode> {
    if (this.change) throw new GatewayError('bad_request', 'Keep or undo the open change first.');
    const p = reqStr(a, 'path');
    if (!path.isAbsolute(p)) throw new GatewayError('bad_request', `"${p}" is not a full file path.`);
    const full = /\.seq$/i.test(p) ? p : `${p}.seq`;
    if (this.deps.exists?.(full)) throw new GatewayError('bad_request', `${full} already exists. Pick another name, or open it with file.attach.`);
    const dir = path.dirname(full);
    if (this.deps.exists && !this.deps.exists(dir)) throw new GatewayError('not_found', `The folder ${dir} does not exist.`);
    const doc = newSequenceFile({ path: full });
    if (optStr(a, 'comment')) doc.props = { ...doc.props, comment: a.comment };
    const docId = this.deps.store.open(doc, full);
    this.attached = docId;
    let saved = false;
    let note: string | undefined;
    if (this.deps.saveFile) {
      try {
        await this.deps.saveFile(docId, full);
        saved = true;
      } catch (e) {
        note = `It is open in STAF Sequencer, but saving it failed: ${(e as Error).message}`;
      }
    }
    this.deps.show?.(docId);
    return { created: full, attached: true, saved, sequences: 1, ...(note ? { note } : {}) };
  }

  async fileSave(): Promise<JsonNode> {
    const { docId } = this.requireDoc();
    this.requireEditable(docId);
    if (this.change) throw new GatewayError('bad_request', 'Keep or undo the open change first.');
    const p = this.deps.store.pathOf(docId);
    if (!p) throw new GatewayError('unsaved_file', 'This file has never been saved. Use File > Save As in STAF Sequencer to choose where.');
    if (!this.deps.saveFile) throw new GatewayError('not_available', 'Saving from the agent is not available here.');
    await this.deps.saveFile(docId);
    return { saved: p };
  }

  modelGet(): JsonNode {
    const { doc } = this.requireDoc();
    const st = this.deps.station();
    const opt = doc.modelOption;
    const resolvesTo = opt.kind === 'none' ? '' : opt.kind === 'file' ? opt.path ?? '' : st.modelPath;
    return {
      option: OPTION_NAMES[opt.kind],
      path: opt.kind === 'file' ? opt.path ?? '' : '',
      resolvesTo,
      stationModel: st.modelPath,
      entryPoints: opt.kind === 'none' ? [] : ENTRY_POINTS,
    };
  }

  modelSet(a: Args): JsonNode {
    const { c, doc } = this.open(a);
    const o = String(a.option ?? '').replace(/\s+/g, '').toLowerCase();
    const kind: ModelOption['kind'] | null = o === 'station' || o === 'usestationmodel' ? 'station' : o === 'none' || o === 'nomodel' ? 'none' : o === 'specific' || o === 'requirespecificmodel' ? 'file' : null;
    if (!kind) throw new GatewayError('bad_request', 'option must be station, none or specific.');
    const p = optStr(a, 'path');
    if (kind === 'file' && !p) throw new GatewayError('bad_request', 'A specific model needs path: the model file, e.g. SequentialModel.seq, BatchModel.seq or ParallelModel.seq.');
    const before = OPTION_NAMES[doc.modelOption.kind] + (doc.modelOption.path ? ' ' + doc.modelOption.path : '');
    const option: ModelOption = kind === 'file' ? { kind, path: p } : { kind };
    const now = OPTION_NAMES[kind] + (kind === 'file' ? ' ' + p : '');
    this.apply(c, [{ op: 'setModelOption', option }], `~ process model: ${before} -> ${now}`);
    const r: JsonNode = { was: before, now };
    if (kind === 'file' && !/^(Sequential|Parallel|Batch)(Model)?\.seq$/i.test(fileName(p!))) r.modelFile = p;
    return r;
  }

  // ---------------------------------------------------------------- runs (RunOps.cs) and debugging

  private engine(): EngineLike | null {
    const e = typeof this.deps.engine === 'function' ? this.deps.engine() ?? null : this.deps.engine ?? null;
    if (e && (!this.engineSub || this.engineSub.engine !== e)) {
      this.engineSub?.off();
      this.engineSub = { engine: e, off: e.on((ev) => this.onEngine(ev)) };
    }
    return e;
  }

  private requireEngine(): EngineLike {
    const e = this.engine();
    if (!e) throw new GatewayError('no_engine', "STAF Sequencer's engine is not running, so runs are not available yet.");
    return e;
  }

  private byEngineId(id: string): Exec | undefined {
    return this.execs.find((x) => x.engineId === id);
  }

  private stepWhere(x: Exec, stepId: string): Exec['at'] {
    const at: NonNullable<Exec['at']> = { stepId };
    if (!x.docId) return at;
    try {
      const doc = this.deps.store.get(x.docId);
      for (const s of doc.sequences) for (const g of STEP_GROUPS) {
        const i = stepsIn(s, g).findIndex((st) => st.id === stepId);
        if (i >= 0) return { stepId, sequence: s.name, step: stepsIn(s, g)[i].name, group: g, index: i };
      }
    } catch { /* closed */ }
    return at;
  }

  /** Engine events, for runs started here and the engineer's own. */
  private onEngine(ev: EngineEvent): void {
    switch (ev.t) {
      case 'executionStarted': {
        if (this.byEngineId(ev.executionId)) return;
        // A run started here: matched by its requestId, else (an engine that does not echo it) the first pending
        // start for this file. A child execution (parentId) is never one of ours.
        let i = ev.requestId ? this.pendingStarts.findIndex((p) => p.requestId === ev.requestId) : -1;
        if (i < 0 && !ev.requestId && !ev.parentId) {
          i = this.pendingStarts.findIndex((p) => p.file === ev.file || fileName(p.file) === fileName(ev.file));
          if (i < 0 && this.pendingStarts.length) i = 0;
        }
        const pending = i >= 0 ? this.pendingStarts.splice(i, 1)[0] : null;
        const docId = pending?.docId ?? this.deps.store.ids().find((id) => this.deps.store.pathOf(id) === ev.file) ?? null;
        const x: Exec = {
          id: ++this.execSeq, engineId: ev.executionId, name: ev.name || pending?.name || 'Execution', docId, file: ev.file,
          startedHere: !!pending, state: 'Running', termination: 'Normal', live: [], uuts: [], startedAt: this.now(), locked: false,
        };
        if (pending && docId) {
          // The run holds the file: edits are refused until it ends (Review Focus 6).
          try {
            if (!this.deps.store.isLocked(docId)) { this.deps.store.setLocked(docId, true); x.locked = true; }
          } catch { /* closed */ }
        }
        this.execs.push(x);
        pending?.resolve(x);
        return;
      }
      case 'stepStarted': {
        const x = this.byEngineId(ev.executionId);
        if (x) { x.at = this.stepWhere(x, ev.stepId); if (x.at && !x.at.sequence) x.at.sequence = ev.sequence; }
        return;
      }
      case 'stepFinished': {
        const x = this.byEngineId(ev.executionId);
        if (x) x.live.push(ev.result);
        return;
      }
      case 'paused': {
        const x = this.byEngineId(ev.executionId);
        if (x) { x.state = 'Paused'; x.at = this.stepWhere(x, ev.stepId); }
        return;
      }
      case 'resumed': {
        const x = this.byEngineId(ev.executionId);
        if (x && x.state !== 'Stopped') x.state = 'Running';
        return;
      }
      case 'runtimeError': {
        const x = this.byEngineId(ev.executionId);
        if (x) x.error = cap(ev.msg, 1500);
        return;
      }
      case 'uutDone': {
        const x = this.byEngineId(ev.executionId);
        if (x) x.uuts.push(ev.uut);
        return;
      }
      case 'executionFinished': {
        const x = this.byEngineId(ev.executionId);
        if (!x) return;
        x.state = 'Stopped';
        x.status = ev.status;
        x.termination = ev.status === 'Terminated' ? 'Terminated' : ev.status === 'Aborted' ? 'Aborted' : 'Normal';
        x.final = ev.results;
        x.endedAt = this.now();
        if (x.locked && x.docId && !this.execs.some((o) => o !== x && o.docId === x.docId && o.state !== 'Stopped')) {
          try { this.deps.store.setLocked(x.docId, false); } catch { /* closed */ }
        }
        x.locked = false;
        return;
      }
      case 'evalResult': {
        const r = this.evals.get(ev.requestId);
        if (r) { this.evals.delete(ev.requestId); r({ value: ev.value, error: ev.error }); }
        return;
      }
      default:
        return;
    }
  }

  private execArg(a: Args): Exec {
    if (typeof a.executionId === 'number') {
      const x = this.execs.find((e) => e.id === a.executionId);
      if (!x) throw new GatewayError('not_found', `There is no execution ${a.executionId} (exec.list shows them).`);
      return x;
    }
    if (!this.execs.length) throw new GatewayError('not_found', 'No execution has run in this session.');
    return this.execs[this.execs.length - 1];
  }

  async execRun(a: Args): Promise<JsonNode> {
    const { docId, doc } = this.requireDoc();
    const engine = this.requireEngine();
    if (this.executing(docId)) throw new GatewayError('file_executing', 'This sequence file is already running. Wait for the run to end, or stop it.');
    const entry = optStr(a, 'entryPoint');
    let sequence = 'MainSequence';
    let what: string;
    let modelPath: string | null = null;
    const file = this.deps.store.pathOf(docId) ?? nameOf({ path: null }, docId);
    if (entry) {
      if (doc.modelOption.kind === 'none') throw new GatewayError('not_found', `This file uses no process model, so it has no ${entry}. Run a sequence directly.`);
      if (!ENTRY_POINTS.includes(entry)) throw new GatewayError('not_found', `The process model has no entry point named "${entry}" (try Single Pass or Test UUTs).`);
      modelPath = doc.modelOption.kind === 'file' ? doc.modelOption.path ?? null : this.deps.station().modelPath;
      what = `${entry} of ${fileName(file)}`;
    } else {
      sequence = optStr(a, 'sequence') ?? 'MainSequence';
      if (!doc.sequences.some((s) => s.name === sequence)) throw new GatewayError('not_found', `This file has no sequence named "${sequence}".`);
      what = `${sequence} (no process model)`;
    }
    const requestId = `agent_run_${Date.now().toString(36)}_${this.execSeq + 1}`;
    const started = new Promise<Exec>((resolve, reject) => {
      const pending = { resolve, docId, file, name: what, requestId };
      this.pendingStarts.push(pending);
      const timer = setTimeout(() => {
        const i = this.pendingStarts.indexOf(pending);
        if (i >= 0) this.pendingStarts.splice(i, 1);
        reject(new GatewayError('internal', 'The engine did not start the run within 10 seconds.'));
      }, this.deps.engineTimeoutMs ?? 10_000);
      (timer as { unref?: () => void }).unref?.();
      const done = resolve;
      pending.resolve = (x) => { clearTimeout(timer); done(x); };
    });
    engine.send({
      t: 'start', file: doc, sequence, ...(entry ? { entryPoint: entry } : {}), modelPath, breakOnFirstStep: !!a.breakAtFirstStep,
      station: this.deps.station(), requestId,
    });
    this.sendBreakpoints();
    const x = await started;
    x.name = what;
    return { executionId: x.id, running: what };
  }

  async execStatus(a: Args): Promise<JsonNode> {
    const x = this.execArg(a);
    const end = x.endedAt ?? this.now();
    const o: JsonNode = { executionId: x.id, name: x.name, state: x.state, termination: x.termination, seconds: Math.round((end - x.startedAt) / 10) / 100 };
    if (x.status) o.resultStatus = x.status;
    if (x.state !== 'Stopped' && x.at) o.at = { sequence: x.at.sequence ?? null, group: x.at.group ?? null, step: x.at.step ?? null, index: x.at.index ?? null };
    if (x.state === 'Paused') {
      try {
        const r = await this.evaluate(x, 'Locals', 1500);
        if (r.value && typeof r.value === 'object' && (r.value as PropertyObject).kind === 'Container') o.locals = vars(r.value as PropertyObject);
      } catch { /* the engine may not answer a container */ }
    }
    if (x.error) o.error = x.error;
    return o;
  }

  execResults(a: Args): JsonNode {
    const x = this.execArg(a);
    const rows: ResultRow[] = x.final ? flatten(x.final) : flattenLive(x.live);
    const o: JsonNode = { executionId: x.id, state: x.state, resultStatus: x.status ?? null, results: rows };
    if (rows.length >= 300) o.truncated = 'more than 300 results';
    o.overall = overall(rows, x.status) ?? null;
    if (x.uuts.length) o.uuts = x.uuts.map((u) => ({ serialNumber: u.serialNumber, status: u.status, ...(u.socket !== undefined ? { socket: u.socket } : {}) }));
    if (rows.some((r) => r.simulated)) o.note = 'Rows marked simulated came through a SIM:: session, not a real instrument.';
    return o;
  }

  execControl(a: Args): JsonNode {
    const x = this.execArg(a);
    const engine = this.requireEngine();
    const action = String(a.action ?? '').toLowerCase();
    const t = action === 'break' ? 'pause' : action === 'resume' ? 'resume' : action === 'terminate' ? 'terminate' : action === 'abort' ? 'abort' : null;
    if (!t) throw new GatewayError('bad_request', 'action must be break, resume, terminate or abort.');
    if (x.state === 'Stopped') throw new GatewayError('bad_request', `Execution ${x.id} has already stopped.`);
    engine.send({ t, executionId: x.engineId });
    if (t === 'terminate') x.termination = 'Terminating';
    if (t === 'abort') x.termination = 'Aborting';
    return { executionId: x.id, done: action };
  }

  private evaluate(x: Exec, expr: string, timeoutMs = this.deps.engineTimeoutMs ?? 5000): Promise<{ value?: unknown; error?: string }> {
    const engine = this.requireEngine();
    const requestId = `agent_eval_${++this.evalSeq}`;
    return new Promise((resolveP) => {
      const timer = setTimeout(() => {
        if (this.evals.delete(requestId)) resolveP({ error: 'The engine did not answer.' });
      }, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      this.evals.set(requestId, (r) => { clearTimeout(timer); resolveP(r); });
      engine.send({ t: 'evaluate', executionId: x.engineId, expr, requestId });
    });
  }

  async execEval(a: Args): Promise<JsonNode> {
    const x = this.execArg(a);
    if (x.state !== 'Paused') throw new GatewayError('bad_request', `The run is ${x.state}: values are read while it is paused (a breakpoint, or break).`);
    const exprs: string[] = Array.isArray(a.expressions) ? a.expressions.map(String) : [reqStr(a, 'expression')];
    const values: JsonNode[] = [];
    for (const expr of exprs) {
      const r = await this.evaluate(x, expr);
      if (r.error) values.push({ expression: expr, error: r.error });
      else {
        const v = r.value;
        const shown = v && typeof v === 'object' && 'kind' in (v as object) ? node(v as PropertyObject, expr, 0).value ?? '(container)' : jsonScalar(v);
        values.push({ expression: expr, value: shown as unknown });
      }
    }
    return { at: x.at?.step ?? null, values };
  }

  private sendBreakpoints(): void {
    const e = this.engine();
    if (!e) return;
    e.send({
      t: 'setBreakpoints',
      breakpoints: this.breakpoints.map((b) => ({ file: this.deps.store.pathOf(b.docId) ?? b.docId, sequence: b.sequence, stepId: b.stepId, enabled: b.enabled, condition: b.condition || undefined, passCount: b.passCount || undefined })),
    });
  }

  breakpointSet(a: Args): JsonNode {
    const { docId, doc } = this.requireDoc();
    const { seq, step } = this.stepArg(a, doc, docId);
    const on = a.on !== false;
    const condition = optStr(a, 'condition') ?? '';
    const passCount = typeof a.passCount === 'number' ? Math.max(0, Math.trunc(a.passCount)) : 0;
    this.breakpoints = this.breakpoints.filter((b) => !(b.docId === docId && b.stepId === step.id));
    if (on) this.breakpoints.push({ docId, sequence: seq.name, stepId: step.id, condition, passCount, enabled: true });
    this.sendBreakpoints();
    return { step: step.name, sequence: seq.name, breakpoint: on, condition };
  }

  breakpointList(): JsonNode {
    const { docId, doc } = this.requireDoc();
    const list: JsonNode[] = [];
    for (const b of this.breakpoints.filter((x) => x.docId === docId)) {
      const seq = doc.sequences.find((s) => s.name === b.sequence);
      for (const g of STEP_GROUPS) {
        const st = seq ? stepsIn(seq, g).find((s) => s.id === b.stepId) : undefined;
        if (st) list.push({ sequence: b.sequence, group: g, step: st.name, enabled: b.enabled, condition: b.condition, passCount: b.passCount });
      }
    }
    return { breakpoints: list };
  }

  execList(): JsonNode {
    return {
      executions: this.execs.map((x) => ({
        executionId: x.id, name: x.name, startedHere: x.startedHere, state: x.state, termination: x.termination,
        ...(x.status ? { resultStatus: x.status } : {}),
      })),
    };
  }

  async reportRead(a: Args): Promise<JsonNode> {
    const p = optStr(a, 'path');
    if (p) {
      if (!this.deps.readReport) throw new GatewayError('not_available', 'Reading report files is not in this build of STAF Sequencer yet. Read a run of this session with executionId.');
      if (this.deps.exists && !this.deps.exists(p)) throw new GatewayError('not_found', `There is no report at ${p}.`);
      const r = await this.deps.readReport(p);
      return { path: p, ...(r && typeof r === 'object' ? (r as JsonNode) : { text: String(r) }) };
    }
    const x = this.execArg(a);
    const rows = x.final ? flatten(x.final) : flattenLive(x.live);
    const uut = x.uuts[x.uuts.length - 1];
    return {
      format: 'STAF Sequencer results',
      executionId: x.id,
      name: x.name,
      ...(uut ? { uutSerialNumber: uut.serialNumber, uutResult: uut.status } : {}),
      overall: overall(rows, x.status) ?? null,
      results: rows,
    };
  }

  async analyzerRun(): Promise<JsonNode> {
    const { docId, doc } = this.requireDoc();
    if (!this.deps.analyze) throw new GatewayError('not_available', 'The Sequence Analyzer is not in this build of STAF Sequencer yet.');
    const file = this.deps.store.pathOf(docId) ?? nameOf({ path: null }, docId);
    const messages = await this.deps.analyze(doc, this.deps.station(), this.deps.store.pathOf(docId));
    this.analysis = { file, messages: Array.isArray(messages) ? messages : [], unsaved: false };
    return { file, analyzing: false };
  }

  analyzerResults(): JsonNode {
    if (!this.analysis) throw new GatewayError('not_found', 'No analysis was started: call analyzer.run first.');
    const m = this.analysis.messages;
    return {
      file: this.analysis.file,
      analyzing: false,
      errors: m.filter((x) => x.severity === 'Error').length,
      warnings: m.filter((x) => x.severity === 'Warning').length,
      messages: m.slice(0, 300),
    };
  }

  /** Stops listening to the engine (the app is closing). */
  dispose(): void {
    this.storeOff();
    this.engineSub?.off();
    this.engineSub = null;
  }
}
