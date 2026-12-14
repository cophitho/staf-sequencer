// Data Streams behaviours (Task 21) and the Sweep Loop (Task 18). Streams are objects kept in the
// execution's session map; steps hold their reference strings ("stream:<n>") in Object Reference
// variables. Named execution output streams live in the same map under "streams:execution".
import path from 'node:path';
import type { ExprValue } from '../../shared/expr/contracts';
import { field, type PropertyObject } from '../../shared/model/property';
import type { StepBehavior, StepExec } from '../contracts';
import {
  CsvFileInputRecordStream, CsvFileOutputRecordStream, ExecutionOutputRecordStream, FILE_OPEN_MODE, expandMapping, parseField,
  splitCsvLine, csvField, type InputRecordStream, type OutputRecordStream, type ProtoType,
} from './csvstream';
import { VectorPlan, arraySeq, constantSeq, iterationText, startStopCount, startStopStep, type Distribution, type SweepParam, type ValueSeq } from './sweep';
import {
  StepRuntimeError, assignAny, evalNum, evalStr, locate, newRef, onScopeExit, plainScalar, scratch, stepBool, stepProp, stepStr, store, toArray,
} from './util';

// ---- shared helpers -----------------------------------------------------------------------------

/** A file path from a literal or an expression; relative paths resolve against the sequence file. */
function filePath(sx: StepExec, prop: string, byExprProp: string): string {
  const raw = stepBool(sx, byExprProp) ? evalStr(sx, stepStr(sx, prop)) : stepStr(sx, prop);
  if (!raw.trim()) throw new StepRuntimeError('The CSV file path is empty.');
  const base = sx.services.currentFile?.path ? path.dirname(sx.services.currentFile.path) : process.cwd();
  return path.resolve(base, raw);
}

/** FileOpenMode_* constant names or their numbers. */
function openMode(sx: StepExec, expr: string): number {
  const m = /FileOpenMode_(NoOptions|Truncate|Append|Uniquify)/i.exec(expr);
  if (m) return FILE_OPEN_MODE[(m[1][0].toUpperCase() + m[1].slice(1)) as keyof typeof FILE_OPEN_MODE] ?? FILE_OPEN_MODE.Truncate;
  return expr.trim() ? Math.trunc(evalNum(sx, expr, FILE_OPEN_MODE.Truncate)) : FILE_OPEN_MODE.Truncate;
}

/** The execution's named output streams. Exported for the report view. */
export function executionStreams(sx: StepExec): Map<string, ExecutionOutputRecordStream> {
  return scratch(sx, 'streams:execution', () => new Map<string, ExecutionOutputRecordStream>());
}

function remember<T extends { close(): void }>(sx: StepExec, s: T): string {
  onScopeExit(sx, 'execution', () => s.close());
  return newRef(sx, 'stream', s);
}

/** Resolves a stream expression: an object reference, or the name of an execution output stream. */
function streamOf<K extends 'input' | 'output'>(sx: StepExec, expr: string, kind: K): K extends 'input' ? InputRecordStream : OutputRecordStream {
  if (!expr.trim()) throw new StepRuntimeError(`No ${kind} stream is specified.`);
  const v = sx.evaluate(expr);
  const key = v && typeof v === 'object' && !Array.isArray(v) && 'kind' in v ? String(v.value ?? '') : String(v ?? '');
  const obj = sx.services.sessions.get(key) as { kind?: string; closed?: boolean } | undefined;
  if (obj?.kind === kind) {
    if (obj.closed) throw new StepRuntimeError(`The ${kind} stream ${expr} is closed.`);
    return obj as never;
  }
  if (kind === 'output') {
    const named = executionStreams(sx).get(key);
    if (named) return named as never;
    throw new StepRuntimeError(`"${key}" is neither an output stream reference nor the name of a stream attached to this execution.`);
  }
  throw new StepRuntimeError(`${expr} does not refer to an input stream.`);
}

/** Clears an Object Reference location (auto close). */
function clearRef(sx: StepExec, expr: string): void {
  const p = locate(sx, expr);
  if (p) p.value = null;
}

const plain = (p: PropertyObject): unknown => (p.kind === 'Container' || p.kind === 'Array' ? p : plainScalar(p));

/** The fields of a record expression: a container (named fields), an array, or a list value. */
function recordFields(sx: StepExec, expr: string): { values: unknown[]; names?: string[] } {
  const p = locate(sx, expr);
  if (p?.kind === 'Container') return { values: (p.fields ?? []).map(plain), names: (p.fields ?? []).map((f) => f.name) };
  if (p?.kind === 'Array') return { values: (p.elements ?? []).map(plain) };
  const v = p ? plainScalar(p) : sx.evaluate(expr);
  if (v && typeof v === 'object' && !Array.isArray(v) && 'kind' in (v as object)) return recordFields(sx, expr);
  if (typeof v === 'string') return { values: splitCsvLine(v) };
  return { values: toArray(v as ExprValue).map((x) => (x && typeof x === 'object' && 'kind' in (x as object) ? plain(x as PropertyObject) : x)) };
}

/** Applies a Write Record / Header mapping to a record's fields. */
function mapOut(rec: { values: unknown[]; names?: string[] }, mapping: string): unknown[] {
  return expandMapping(mapping, rec.values.length).map((id) => {
    if (typeof id === 'number') {
      if (id >= rec.values.length) throw new StepRuntimeError(`The mapping names element ${id}, but the record has ${rec.values.length}.`);
      return rec.values[id];
    }
    const i = rec.names?.findIndex((n) => n.toLowerCase() === id.toLowerCase()) ?? -1;
    if (i < 0) throw new StepRuntimeError(`The mapping names "${id}", which the record does not have.`);
    return rec.values[i];
  });
}

/** Converts a stream field for a property of a given kind. */
function coerce(v: unknown, target: PropertyObject): unknown {
  if (target.kind === 'Number') return typeof v === 'number' ? v : parseField(String(v ?? ''), 'Float64');
  if (target.kind === 'Boolean') return typeof v === 'boolean' ? v : parseField(String(v ?? ''), 'Boolean');
  if (target.kind === 'String') return v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v);
  return v;
}

/** Stores a record read from a stream into a container, array or string location. */
function storeRecord(sx: StepExec, location: string, fields: unknown[], mapping: string, streamNames?: string[]): void {
  const target = locate(sx, location);
  if (!target) throw new StepRuntimeError(`Unknown variable or property "${location}"`, -17306);
  if (target.kind === 'String') {
    if (mapping.trim()) throw new StepRuntimeError('A field mapping cannot be used when the record is a string.');
    target.value = fields.map((f) => csvField(f)).join(',');
    return;
  }
  if (target.kind === 'Container') {
    const own = target.fields ?? [];
    if (!mapping.trim() && streamNames) {
      // Prototype names match fields to subproperties by name.
      streamNames.forEach((n, i) => { const f = field(target, n); if (f && i < fields.length) assignAny(f, coerce(fields[i], f)); });
      return;
    }
    const ids = expandMapping(mapping, own.length);
    fields.forEach((v, k) => {
      const id = ids[k];
      if (id === undefined) return;
      const f = typeof id === 'number' ? own[id] : field(target, id);
      if (!f) throw new StepRuntimeError(`The record ${location} has no element ${id}.`);
      assignAny(f, coerce(v, f));
    });
    return;
  }
  if (target.kind === 'Array') {
    const ids = expandMapping(mapping, fields.length);
    const vals = toArray(target).map((x) => (x && typeof x === 'object' && 'kind' in (x as object) ? plainScalar(x as PropertyObject) : x)) as unknown[];
    const kind = target.elementType?.kind;
    fields.forEach((v, k) => {
      const id = ids[k];
      if (typeof id !== 'number') throw new StepRuntimeError('An array record takes only numeric mappings.');
      vals[id] = kind === 'Number' ? coerce(v, { kind: 'Number' } as PropertyObject) : kind === 'Boolean' ? coerce(v, { kind: 'Boolean' } as PropertyObject) : v;
    });
    for (let i = 0; i < vals.length; i++) if (vals[i] === undefined) vals[i] = kind === 'Number' ? 0 : kind === 'Boolean' ? false : '';
    assignAny(target, vals);
    return;
  }
  throw new StepRuntimeError(`The record ${location} must be a container, an array or a string.`);
}

/** Prototype type of a property (for Specify Prototype). */
function protoTypeOf(p: unknown): ProtoType {
  if (!p || typeof p !== 'object' || !('kind' in (p as object))) {
    return typeof p === 'number' ? 'Float64' : typeof p === 'boolean' ? 'Boolean' : 'String';
  }
  const prop = p as PropertyObject;
  if (prop.kind === 'Number') return prop.numRep === 'Int64' ? 'Int64' : prop.numRep === 'UInt64' ? 'UInt64' : 'Float64';
  if (prop.kind === 'Boolean') return 'Boolean';
  if (prop.typeName && prop.kind !== 'String') return `Enum:${prop.typeName}`;
  return 'String';
}

// ---- New CSV Input Stream / New CSV Output Stream / Write Record --------------------------------

const newCsvInput: StepBehavior = {
  type: 'NI_NewCsvInputRecordStream',
  run(sx) {
    const file = filePath(sx, 'FilePath', 'FilePathByExpr');
    let s: CsvFileInputRecordStream;
    try {
      s = new CsvFileInputRecordStream(file, {
        separator: stepStr(sx, 'Separator', ',') || ',',
        tag: stepBool(sx, 'ScanForTag') ? evalStr(sx, stepStr(sx, 'Tag')) : undefined,
        ignoreCase: stepBool(sx, 'IgnoreCase'),
        skipLines: stepBool(sx, 'SkipLinesEnabled') ? Math.trunc(evalNum(sx, stepStr(sx, 'SkipLines'), 0)) : 0,
        parsePrototype: stepBool(sx, 'ParsePrototype'),
      });
    } catch (e) { throw new StepRuntimeError((e as Error).message); }
    if (s.prototype && stepStr(sx, 'Prototype').trim()) {
      const proto = locate(sx, stepStr(sx, 'Prototype'));
      if (!proto || proto.kind !== 'Container') throw new StepRuntimeError(`The prototype ${stepStr(sx, 'Prototype')} must be a container.`);
      const names = (proto.fields ?? []).map((f) => f.name.toLowerCase());
      const missing = s.prototype.names.filter((n) => !names.includes(n.toLowerCase()));
      if (missing.length) throw new StepRuntimeError(`The file prototype has fields the container does not: ${missing.join(', ')}.`);
      const extra = names.filter((n) => !s.prototype!.names.some((p) => p.toLowerCase() === n));
      if (extra.length && !stepBool(sx, 'AllowExtraFields')) throw new StepRuntimeError(`The container has fields the file prototype does not: ${extra.join(', ')}. Check Allow Extra Fields in Record to accept them.`);
    }
    const fm = stepStr(sx, 'FieldMapping');
    if (fm.trim()) s.fieldMapping = evalStr(sx, fm);
    store(sx, stepStr(sx, 'StreamRef'), remember(sx, s));
    sx.setStatus('Done');
  },
};

const newCsvOutput: StepBehavior = {
  type: 'NI_NewCsvOutputRecordStream',
  run(sx) {
    const file = filePath(sx, 'FilePath', 'FilePathByExpr');
    let s: CsvFileOutputRecordStream;
    try {
      s = new CsvFileOutputRecordStream(file, openMode(sx, stepStr(sx, 'FileOpenMode')), { autoFlush: stepBool(sx, 'AutoFlush'), separator: stepStr(sx, 'Separator', ',') || ',' });
    } catch (e) { throw new StepRuntimeError((e as Error).message); }
    const tag = stepStr(sx, 'Tag');
    if (tag.trim()) s.writeLine(evalStr(sx, tag));
    let exec: ExecutionOutputRecordStream | undefined;
    if (stepBool(sx, 'AttachToExecution')) {
      const name = evalStr(sx, stepStr(sx, 'StreamName'));
      if (!name) throw new StepRuntimeError('Attach to Execution needs a stream name.');
      const streams = executionStreams(sx);
      exec = streams.get(name) ?? new ExecutionOutputRecordStream(name, stepProp(sx, 'RecordsToDisplay') ? Number(plainScalar(stepProp(sx, 'RecordsToDisplay'))) : 0);
      streams.set(name, exec);
      exec.targets.push(s);
      store(sx, stepStr(sx, 'ExecutionStreamRef'), newRef(sx, 'stream', exec));
    }
    const hdr = stepStr(sx, 'FieldHeaders');
    if (hdr.trim()) {
      const p = locate(sx, hdr);
      const rec = p?.kind === 'Container'
        ? { values: (p.fields ?? []).map((f) => f.name), names: (p.fields ?? []).map((f) => f.name), protos: (p.fields ?? []).map(protoTypeOf) }
        : { ...recordFields(sx, hdr), protos: undefined };
      const map = evalStr(sx, stepStr(sx, 'HeaderMapping'));
      const names = mapOut(rec, map).map(String);
      const types = stepBool(sx, 'SpecifyPrototype')
        ? (rec.protos ? mapOut({ values: rec.protos, names: rec.names }, map) as ProtoType[] : names.map(() => 'String' as ProtoType))
        : undefined;
      s.writeHeaders(names, types);
      if (exec) exec.headers = names;
    }
    store(sx, stepStr(sx, 'StreamRef'), remember(sx, s));
    sx.setStatus('Done');
  },
};

const writeRecord: StepBehavior = {
  type: 'NI_WriteRecord',
  run(sx) {
    const out = streamOf(sx, stepStr(sx, 'Stream'), 'output');
    const map = stepStr(sx, 'Mapping').trim() ? evalStr(sx, stepStr(sx, 'Mapping')) : '';
    out.writeRecord(mapOut(recordFields(sx, stepStr(sx, 'Record')), map));
    sx.setStatus('Done');
  },
};

// ---- Stream Loop --------------------------------------------------------------------------------

interface StreamLoopState { input: InputRecordStream; iteration: number }
const loopKey = (sx: StepExec, kind: string) => `${kind}:${sx.services.threadId}:${sx.step.id}`;
function loopStack<T>(sx: StepExec, kind: string): T[] { return scratch(sx, loopKey(sx, kind), () => [] as T[]); }

function readInto(sx: StepExec, st: StreamLoopState): boolean {
  let rec: unknown[] | undefined;
  try { rec = st.input.readRecord(); } catch (e) { throw new StepRuntimeError((e as Error).message); }
  if (!rec) return false;
  const map = stepStr(sx, 'Input.Mapping').trim() ? evalStr(sx, stepStr(sx, 'Input.Mapping')) : st.input.fieldMapping ?? '';
  storeRecord(sx, stepStr(sx, 'Input.Record'), rec, map, st.input.prototype?.names);
  store(sx, stepStr(sx, 'Input.Iteration'), st.iteration);
  return true;
}

function closeStreams(sx: StepExec, prefix: 'Input' | 'Output', s?: { close(): void }): void {
  if (!stepBool(sx, `${prefix}.AutoClose`, true)) return;
  s?.close();
  clearRef(sx, stepStr(sx, `${prefix}.Stream`));
}

const streamLoop: StepBehavior = {
  type: 'NI_StreamLoop',
  run() { /* driven through loop */ },
  loop: {
    begin(sx) {
      const st: StreamLoopState = { input: streamOf(sx, stepStr(sx, 'Input.Stream'), 'input'), iteration: 0 };
      loopStack<StreamLoopState>(sx, 'streamloop').push(st);
      return readInto(sx, st);
    },
    next(sx) {
      const st = loopStack<StreamLoopState>(sx, 'streamloop').at(-1)!;
      if (stepBool(sx, 'Output.Enabled')) {
        const out = streamOf(sx, stepStr(sx, 'Output.Stream'), 'output');
        const recExpr = stepBool(sx, 'Output.UseInputRecord', true) ? stepStr(sx, 'Input.Record') : stepStr(sx, 'Output.Record');
        const map = stepStr(sx, 'Output.Mapping').trim() ? evalStr(sx, stepStr(sx, 'Output.Mapping')) : '';
        out.writeRecord(mapOut(recordFields(sx, recExpr), map));
      }
      st.iteration++;
      return readInto(sx, st);
    },
    end(sx, how) {
      const st = loopStack<StreamLoopState>(sx, 'streamloop').pop();
      if (how === 'exit' || !st) return; // a Goto out of the loop leaves the streams open (NI behaviour)
      closeStreams(sx, 'Input', st.input);
      if (stepBool(sx, 'Output.Enabled')) {
        let out: OutputRecordStream | undefined;
        try { out = streamOf(sx, stepStr(sx, 'Output.Stream'), 'output'); } catch { out = undefined; }
        closeStreams(sx, 'Output', out);
      }
    },
  },
};

// ---- Sweep Loop ---------------------------------------------------------------------------------

interface ParamInfo { name: string; value: string; strategy: string; log: boolean; fieldId: string; type: string }
interface SweepState {
  plan: VectorPlan<ParamInfo>;
  limit: number;
  offset: number;
  input?: InputRecordStream;
  record?: unknown[];
  output?: OutputRecordStream;
  logged: ParamInfo[];
}

const sub = (p: PropertyObject, n: string): string => String(plainScalar(field(p, n)) ?? '');
const INF = /^\s*([+-])?\s*inf(inity)?\s*$/i;
function num(sx: StepExec, expr: string, what: string): number {
  const m = INF.exec(expr);
  if (m) return m[1] === '-' ? -Infinity : Infinity;
  const v = evalNum(sx, expr, NaN);
  if (Number.isNaN(v)) throw new StepRuntimeError(`The sweep ${what} "${expr}" is not a number.`);
  return v;
}

function sequenceOf(sx: StepExec, p: PropertyObject, info: ParamInfo, st: SweepState): ValueSeq | undefined {
  const dist = (sub(p, 'Distribution') || 'Linear') as Distribution;
  try {
    switch (info.strategy) {
      case 'StartStopStep': return startStopStep(num(sx, sub(p, 'Start'), 'Start'), num(sx, sub(p, 'Stop'), 'Stop'), num(sx, sub(p, 'Step'), 'Step'), dist);
      case 'StartStopCount': return startStopCount(num(sx, sub(p, 'Start'), 'Start'), num(sx, sub(p, 'Stop'), 'Stop'), num(sx, sub(p, 'Count'), 'Count'), dist);
      case 'Array': return arraySeq(toArray(sx.evaluate(sub(p, 'Array') || '{}')).map((x) => (x && typeof x === 'object' && 'kind' in (x as object) ? plainScalar(x as PropertyObject) : x)));
      case 'Constant': return constantSeq(sx.evaluate(sub(p, 'Constant') || '0')); // evaluated once, before the first pass
      case 'CaptureValue': return undefined;
      case 'Stream': return { count: undefined, at: () => streamField(st, info) };
    }
  } catch (e) {
    if (e instanceof StepRuntimeError) throw e;
    throw new StepRuntimeError(`Sweep parameter ${info.name}: ${(e as Error).message}`);
  }
  throw new StepRuntimeError(`Sweep parameter ${info.name} has an unknown strategy "${info.strategy}".`);
}

function streamField(st: SweepState, info: ParamInfo): unknown {
  if (!st.record) throw new StepRuntimeError(`Sweep parameter ${info.name} reads the input stream, but input is not enabled.`);
  const id = info.fieldId.trim().replace(/^"(.*)"$/, '$1');
  const i = /^\d+$/.test(id) ? Number(id) : (st.input?.prototype?.names.findIndex((n) => n.toLowerCase() === id.toLowerCase()) ?? -1);
  if (i < 0 || i >= st.record.length) throw new StepRuntimeError(`Sweep parameter ${info.name}: the input record has no field ${info.fieldId}.`);
  return st.record[i];
}

function applyVector(sx: StepExec, st: SweepState): void {
  const v = st.plan.at(st.offset);
  for (const { param, value } of v.values) if (param.value.trim()) store(sx, param.value, value);
  store(sx, stepStr(sx, 'LoopInfo.Offset'), st.offset);
  store(sx, stepStr(sx, 'LoopInfo.Iteration'), iterationText(v));
}

function readSweepInput(st: SweepState): boolean {
  if (!st.input) return true;
  try { st.record = st.input.readRecord(); } catch (e) { throw new StepRuntimeError((e as Error).message); }
  return !!st.record;
}

function openSweepIO(sx: StepExec, st: SweepState): void {
  if (stepBool(sx, 'Input.Enabled')) {
    if (stepStr(sx, 'Input.Source', 'CSV') === 'Stream') st.input = streamOf(sx, stepStr(sx, 'Input.Stream'), 'input');
    else {
      const file = filePath(sx, 'Input.FilePath', 'Input.FilePathByExpr');
      const tag = stepStr(sx, 'Input.DataTag');
      try {
        st.input = new CsvFileInputRecordStream(file, {
          separator: stepStr(sx, 'Input.Separator', ',') || ',', tag: tag.trim() ? evalStr(sx, tag) : undefined,
          ignoreCase: stepBool(sx, 'Input.IgnoreCase'), skipLines: Math.trunc(evalNum(sx, stepStr(sx, 'Input.SkipLines'), 0)),
        });
      } catch (e) { throw new StepRuntimeError((e as Error).message); }
    }
  }
  if (stepBool(sx, 'Output.Enabled')) {
    if (!st.logged.length) throw new StepRuntimeError('Sweep Loop output is enabled, but no sweep parameter is set to Write to Output Stream.');
    if (stepStr(sx, 'Output.Dest', 'CSV') === 'Stream') st.output = streamOf(sx, stepStr(sx, 'Output.Stream'), 'output');
    else {
      const byExpr = stepBool(sx, 'Output.PathByExpr');
      const dir = byExpr ? evalStr(sx, stepStr(sx, 'Output.Directory')) : stepStr(sx, 'Output.Directory');
      const name = byExpr ? evalStr(sx, stepStr(sx, 'Output.FileName')) : stepStr(sx, 'Output.FileName');
      if (!name) throw new StepRuntimeError('The Sweep Loop output CSV file name is empty.');
      const base = sx.services.currentFile?.path ? path.dirname(sx.services.currentFile.path) : process.cwd();
      try {
        const out = new CsvFileOutputRecordStream(path.resolve(base, dir, name), openMode(sx, stepStr(sx, 'Output.FileOpenMode')), { separator: stepStr(sx, 'Output.Separator', ',') || ',' });
        const tag = stepStr(sx, 'Output.DataTag');
        if (tag.trim()) out.writeLine(evalStr(sx, tag));
        st.output = out;
      } catch (e) { throw new StepRuntimeError((e as Error).message); }
    }
    st.output.writeHeaders(st.logged.map((p) => p.name));
  }
}

const sweepLoop: StepBehavior = {
  type: 'NI_SweepLoop',
  run() { /* driven through loop */ },
  loop: {
    begin(sx) {
      const arr = stepProp(sx, 'Parameters');
      const rows = (arr?.elements ?? []).filter((p) => plainScalar(field(p, 'Enabled')) !== false);
      const infos = rows.map((p): ParamInfo => ({
        name: sub(p, 'Name'), value: sub(p, 'Value'), strategy: sub(p, 'Strategy'), log: !!plainScalar(field(p, 'Log')), fieldId: sub(p, 'FieldId'), type: sub(p, 'Type'),
      }));
      const io = infos.find((i) => i.type === 'IOSession' || i.type === 'I/O Session');
      if (io) throw new StepRuntimeError(`Sweep parameter ${io.name} sweeps an I/O session attribute; set the attribute in a step inside the loop instead.`);
      if (infos.some((i) => i.strategy === 'Stream') && rows.some((p) => Number(plainScalar(field(p, 'Level')) ?? 0) !== 0)) {
        throw new StepRuntimeError('A Sweep Loop that uses the Stream strategy must keep every parameter at nesting level 0.');
      }
      const st = { offset: 0, logged: infos.filter((i) => i.log) } as SweepState;
      const params: SweepParam<ParamInfo>[] = [];
      rows.forEach((p, i) => {
        const seq = sequenceOf(sx, p, infos[i], st);
        if (seq) params.push({ level: Number(plainScalar(field(p, 'Level')) ?? 0), seq, param: infos[i] });
      });
      try { st.plan = new VectorPlan(params); } catch (e) { throw new StepRuntimeError((e as Error).message); }
      const counted = params.some((p) => p.seq.count !== undefined);
      openSweepIO(sx, st);
      st.limit = counted ? st.plan.count : st.input ? Infinity : params.length ? 1 : 0;
      loopStack<SweepState>(sx, 'sweeploop').push(st);
      if (st.limit <= 0 || !readSweepInput(st)) return false;
      applyVector(sx, st);
      return true;
    },
    next(sx) {
      const st = loopStack<SweepState>(sx, 'sweeploop').at(-1)!;
      if (st.output) {
        const v = st.plan.at(st.offset);
        st.output.writeRecord(st.logged.map((p) => {
          if (p.strategy === 'CaptureValue') { const loc = locate(sx, p.value); return loc ? plainScalar(loc) : null; }
          return v.values.find((x) => x.param === p)?.value ?? null;
        }));
      }
      st.offset++;
      if (st.offset >= st.limit || !readSweepInput(st)) return false;
      applyVector(sx, st);
      return true;
    },
    end(sx, how) {
      const st = loopStack<SweepState>(sx, 'sweeploop').pop();
      if (!st || how === 'exit') return;
      if (st.input && stepBool(sx, 'Input.AutoClose', true)) {
        st.input.close();
        if (stepStr(sx, 'Input.Source', 'CSV') === 'Stream') clearRef(sx, stepStr(sx, 'Input.Stream'));
      }
      if (st.output && (stepStr(sx, 'Output.Dest', 'CSV') !== 'Stream' || stepBool(sx, 'Output.AutoClose', true))) {
        st.output.close();
        if (stepStr(sx, 'Output.Dest', 'CSV') === 'Stream') clearRef(sx, stepStr(sx, 'Output.Stream'));
      }
    },
  },
};

export const dataStreamBehaviors: StepBehavior[] = [newCsvInput, newCsvOutput, writeRecord, streamLoop, sweepLoop];
