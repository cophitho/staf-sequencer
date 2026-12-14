// Database writer (Task 50): turns UutResult / ResultRecord into rows through a logging schema. Each column's
// "Value to Log" names a field of the logging context built here (Logging.UUTResult.*, Logging.StepResult.*,
// Logging.PropertyResult.*, Logging.Keys.*). Every value comes from the result records (provenance rule);
// simulated steps get a PROP_RESULT row named Simulated.
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';
import { compileFilter, type ResultFilter } from '../filter';
import { exactText } from '../format';
import { asAnalogWaveform, asDigitalWaveform, asNumericArray, calledSequence, loopCounts } from '../model';
import type { DbConnection } from './dbms/types';
import { dbFilterExpression, type DatabaseOptions } from './options';
import { createStatements, pkOf, type DbSchema, type StatementDef, type StatementKind } from './schema-default';

type Ctx = Record<string, unknown>;

/** Resolves a Value to Log: '' = NULL, "text" / 'text' / numbers / True / False literals, or a Logging.* path. */
export function resolveValue(expr: string, ctx: Ctx): unknown {
  const e = expr.trim();
  if (e === '') return null;
  if (/^"([\s\S]*)"$/.test(e) || /^'([\s\S]*)'$/.test(e)) return e.slice(1, -1);
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(e)) return Number(e);
  if (/^true$/i.test(e)) return true;
  if (/^false$/i.test(e)) return false;
  let cur: unknown = ctx;
  for (const part of e.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return null;
    cur = (cur as Ctx)[part];
  }
  return cur === undefined ? null : cur;
}

// ---- property rows ----------------------------------------------------------------------------------

/** TYPE_VALUE codes from the PROP_RESULT schema page: 0 container, 1 string, 2 Boolean, 3 number, 5 reference. */
const VT = { container: 0, string: 1, boolean: 2, number: 3, reference: 5 } as const;
/** CATEGORY codes: 0 unknown, 1 built-in, 2 custom, 3 additional, 4 parameter. */
const CAT = { builtIn: 1, custom: 2, additional: 3 } as const;

interface PropRow {
  name: string; path: string; category: number; valueType: number; typeName: string; displayFormat?: string; data: string | null;
  children?: PropRow[];
  special?:
    | { kind: 'NumericLimit'; m: Measurement }
    | { kind: 'Binary'; upper: string; lower: string; format: string; bytes: Uint8Array }
    | { kind: 'AnalogWaveform'; initialT: Date; dt: number; upper: string; lower: string; bytes: Uint8Array; attributes: string; t0: number }
    | { kind: 'DigitalWaveform'; initialT: Date; dt: number; upper: string; lower: string; transitions: Uint8Array; bytes: Uint8Array; attributes: string };
}

const f64 = (vals: number[]) => new Uint8Array(new Float64Array(vals).buffer);
const i32 = (vals: number[]) => new Uint8Array(new Int32Array(vals).buffer);
const i8 = (vals: number[]) => new Uint8Array(new Int8Array(vals).buffer);
const bounds = (arr: unknown[]) => (Array.isArray(arr[0]) ? { upper: `[${arr.length - 1}][${(arr[0] as unknown[]).length - 1}]`, lower: '[0][0]' } : { upper: `[${arr.length - 1}]`, lower: '[0]' });
const timeOf = (t0: number, rec: ResultRecord) => new Date(t0 > 1e9 ? t0 * 1000 : rec.startedAt + t0 * 1000);
const valueType = (v: unknown) => (typeof v === 'number' ? VT.number : typeof v === 'boolean' ? VT.boolean : VT.string);
const typeName = (v: unknown) => (typeof v === 'number' ? 'Number' : typeof v === 'boolean' ? 'Boolean' : 'String');
const isNumericComp = (m: Measurement) => typeof m.value === 'number' && (m.comp === undefined || !['IgnoreCase', 'CaseSensitive'].includes(m.comp));

function measurementRow(m: Measurement, name: string, path: string, o: DatabaseOptions): PropRow {
  const row: PropRow = { name, path, category: CAT.builtIn, valueType: valueType(m.value), typeName: typeName(m.value), displayFormat: m.format, data: exactText(m.value) };
  if (o.includeTestLimits && isNumericComp(m) && (m.low !== undefined || m.high !== undefined || m.comp)) row.special = { kind: 'NumericLimit', m };
  return row;
}

export function propRows(rec: ResultRecord, o: DatabaseOptions): PropRow[] {
  const rows: PropRow[] = [];
  const ms = rec.measurements ?? [];
  if (o.includeMeasurements) {
    if (ms.length === 1) {
      const m = ms[0];
      const name = typeof m.value === 'string' ? 'String' : typeof m.value === 'boolean' ? 'PassFail' : 'Numeric';
      rows.push(measurementRow(m, name, name, o));
    } else if (ms.length > 1) {
      rows.push({
        name: 'Measurement', path: 'Measurement', category: CAT.builtIn, valueType: VT.container, typeName: 'Array of NI_LimitMeasurement', data: null,
        children: ms.map((m, i) => measurementRow(m, m.name ?? `Measurement${i}`, `Measurement[${i}]`, o)),
      });
    } else if (rec.passFail !== undefined) {
      rows.push({ name: 'PassFail', path: 'PassFail', category: CAT.builtIn, valueType: VT.boolean, typeName: 'Boolean', data: exactText(rec.passFail) });
    }
  }
  for (const a of rec.additional ?? []) {
    const wf = asAnalogWaveform(a.value);
    if (wf) {
      const b = bounds(wf.Y);
      rows.push({
        name: a.name, path: a.name, category: CAT.additional, valueType: VT.container, typeName: 'AnalogWaveform', data: null,
        special: { kind: 'AnalogWaveform', initialT: timeOf(wf.t0, rec), dt: wf.dt, t0: wf.t0, ...b, bytes: f64(wf.Y), attributes: JSON.stringify(wf.attributes ?? {}) },
      });
      continue;
    }
    const dw = asDigitalWaveform(a.value);
    if (dw) {
      const b = bounds(dw.data as unknown[]);
      rows.push({
        name: a.name, path: a.name, category: CAT.additional, valueType: VT.container, typeName: 'DigitalWaveform', data: null,
        special: { kind: 'DigitalWaveform', initialT: timeOf(dw.t0, rec), dt: dw.dt, ...b, transitions: i32(dw.transitions), bytes: i8((dw.data as unknown[]).flat() as number[]), attributes: JSON.stringify(dw.attributes ?? {}) },
      });
      continue;
    }
    const arr = asNumericArray(a.value);
    if (arr) {
      const b = bounds(arr as unknown[]);
      rows.push({
        name: a.name, path: a.name, category: CAT.additional, valueType: VT.number, typeName: Array.isArray(arr[0]) ? '2D Array of Numbers' : 'Array of Numbers', data: null,
        special: { kind: 'Binary', ...b, format: 'F64LE', bytes: f64((arr as unknown[]).flat() as number[]) },
      });
      continue;
    }
    const v = a.value;
    rows.push({
      name: a.name, path: a.name, category: CAT.additional,
      valueType: v !== null && typeof v === 'object' ? VT.string : valueType(v), typeName: v !== null && typeof v === 'object' ? 'String' : typeName(v),
      data: exactText(v),
    });
  }
  if (rec.simulated) rows.push({ name: 'Simulated', path: 'Simulated', category: CAT.additional, valueType: VT.boolean, typeName: 'Boolean', data: 'True' });
  return rows;
}

// ---- contexts ------------------------------------------------------------------------------------

export interface TsrInfo { fileName: string; fileId: string; closed: boolean }

function uutCtx(u: UutResult, tsr?: TsrInfo): Ctx {
  return {
    Logging: {
      UUTResult: {
        StationID: u.stationId, BatchSerialNumber: u.batchSerialNumber ?? null, TestSocketIndex: u.socket ?? null,
        UUT: { SerialNumber: u.serialNumber, PartNumber: u.partNumber ?? null }, LoginName: u.loginName,
        StartDateTime: new Date(u.startedAt), ExecutionTime: u.durationMs / 1000, Status: u.status,
        Error: { Code: u.error?.code ?? null, Msg: u.error?.msg ?? null },
        TSRFileName: tsr?.fileName ?? null, TSRFileID: tsr?.fileId ?? null, TSRFileClosed: tsr ? tsr.closed : null,
      },
    },
  };
}

/** Engine-lane optional fields, read defensively so this file does not depend on their landing order. */
type EngineExtras = { loop?: { numLoops: number; numPassed: number; numFailed: number; endingLoopIndex: number }; interactiveExeNum?: number };

function stepCtx(r: ResultRecord, o: DatabaseOptions, keys: Ctx, order: number): Ctx {
  const rec = r as ResultRecord & EngineExtras;
  const loops = rec.loop ? { loops: rec.loop.numLoops, passed: rec.loop.numPassed, failed: rec.loop.numFailed, ending: rec.loop.endingLoopIndex } : loopCounts(rec);
  const called = rec.children ? calledSequence(rec) : null;
  return {
    Logging: {
      Keys: keys,
      StepResult: {
        Status: rec.status, ReportText: rec.reportText ?? null,
        Error: { Code: rec.error?.code ?? null, Msg: rec.error?.msg ?? null },
        OrderNumber: order,
        TS: {
          StepName: rec.stepName, StepType: rec.stepType, StepGroup: rec.group, Index: rec.stepIndex ?? null, StepId: rec.stepId,
          StepCausedSequenceFailure: rec.causedSeqFail ?? (rec.status === 'Failed' || rec.status === 'Error'),
          ModuleTime: o.includeExecutionTimes && rec.moduleTimeMs !== undefined ? rec.moduleTimeMs / 1000 : null,
          TotalTime: o.includeExecutionTimes ? rec.durationMs / 1000 : null,
          NumLoops: loops?.loops ?? null, NumPassed: loops?.passed ?? null, NumFailed: loops?.failed ?? null, EndingLoopIndex: loops?.ending ?? null,
          LoopIndex: rec.loopIndex ?? null, InteractiveExeNum: rec.interactiveExeNum ?? null,
          SequenceCall: { Sequence: called?.name ?? null, SequenceFile: called?.file ?? null },
        },
      },
    },
  };
}

function propCtx(p: PropRow, keys: Ctx, order: number): Ctx {
  const s = p.special;
  const m = s?.kind === 'NumericLimit' ? s.m : undefined;
  return {
    Logging: {
      Keys: keys,
      PropertyResult: {
        OrderNumber: order, Name: p.name, Path: p.path, Category: p.category, Type: { ValueType: p.valueType, DisplayString: p.typeName },
        DisplayFormat: p.displayFormat ?? null, Data: p.data,
        UpperBounds: s && 'upper' in s ? s.upper : null, LowerBounds: s && 'lower' in s ? s.lower : null,
        DataFormat: s?.kind === 'Binary' ? s.format : s?.kind === 'AnalogWaveform' ? 'F64LE' : null,
        Binary: s && 'bytes' in s ? s.bytes : null,
        Waveform: s?.kind === 'AnalogWaveform'
          ? { InitialT: s.initialT, DeltaT: s.dt, InitialX: s.t0, DeltaX: s.dt, Attributes: s.attributes }
          : s?.kind === 'DigitalWaveform' ? { InitialT: s.initialT, DeltaT: s.dt, Transitions: s.transitions, Attributes: s.attributes } : null,
        Limit: m ? {
          Comp: m.comp ?? null, ThresholdType: m.comp === 'EQT' ? 'Delta Value' : null,
          Nominal: m.nominal === undefined ? null : exactText(m.nominal),
          UpperThreshold: m.comp === 'EQT' && m.nominal !== undefined && typeof m.high === 'number' ? exactText(m.high - m.nominal) : null,
          LowerThreshold: m.comp === 'EQT' && m.nominal !== undefined && typeof m.low === 'number' ? exactText(m.nominal - m.low) : null,
          High: m.high === undefined ? null : exactText(m.high), Low: m.low === undefined ? null : exactText(m.low),
          Units: m.units ?? null, Status: m.status ?? null,
        } : null,
      },
    },
  };
}

// ---- the logger ------------------------------------------------------------------------------------

export interface LoggerOptions { tsr?: TsrInfo }

/** Logs UUTs through one schema on one connection. Not reentrant: the plug-in serializes calls. */
export class DbLogger {
  private keep: ResultFilter;
  private order = new Map<number, number>();

  constructor(private conn: DbConnection, private schema: DbSchema, private o: DatabaseOptions, private lo: LoggerOptions = {}) {
    try { this.keep = compileFilter(dbFilterExpression(o)); } catch { this.keep = () => true; }
  }

  private statements(kind: StatementKind): StatementDef[] { return this.schema.statements.filter((s) => s.kind === kind); }

  private async run(kind: StatementKind, ctx: Ctx, rec?: ResultRecord): Promise<Record<string, number | null>> {
    const keys: Record<string, number | null> = {};
    for (const st of this.statements(kind)) {
      if (st.precondition && rec) {
        try { if (!compileFilter(st.precondition)(rec)) continue; } catch { /* a bad precondition logs everything */ }
      }
      const row: Record<string, unknown> = {};
      const pk = pkOf(st);
      for (const col of st.columns) if (col.type !== 'PrimaryKey') row[col.name] = resolveValue(col.value, ctx);
      keys[st.name] = await this.conn.insert(st.table, row, pk);
    }
    return keys;
  }

  /** Creates the schema's tables that do not exist yet. */
  async ensureTables(): Promise<string[]> {
    const have = new Set((await this.conn.listTables()).map((t) => t.toUpperCase()));
    const created: string[] = [];
    const tables = [...new Set(this.schema.statements.map((s) => s.table))];
    const stmts = createStatements(this.conn.dbms, this.schema);
    for (let i = 0; i < tables.length; i++) {
      if (have.has(tables[i].toUpperCase())) continue;
      await this.conn.exec(stmts[i]);
      created.push(tables[i]);
    }
    return created;
  }

  /** Inserts the UUT row (on the fly: before any step result). Returns its key. */
  async openUut(u: UutResult): Promise<number | null> {
    const keys = await this.run('UUT', uutCtx(u, this.lo.tsr));
    const id = keys[this.statements('UUT')[0]?.name ?? ''] ?? null;
    if (id !== null) this.order.set(id, 0);
    return id;
  }

  /** Updates the UUT row with its final values (on-the-fly logging, or a UUT closed by an abort). */
  async closeUut(uutId: number, u: UutResult): Promise<void> {
    const ctx = uutCtx(u, this.lo.tsr);
    for (const st of this.statements('UUT')) {
      const pk = pkOf(st);
      if (!pk) continue;
      const row: Record<string, unknown> = {};
      for (const col of st.columns) if (col.type !== 'PrimaryKey') row[col.name] = resolveValue(col.value, ctx);
      await this.conn.update(st.table, row, pk, uutId);
    }
  }

  /** Logs step results (with their children, properties and limits) under a UUT row. */
  async logRecords(uutId: number | null, recs: ResultRecord[], parentStep: number | null = null): Promise<void> {
    if (!this.o.includeStepResults) return;
    for (const rec of recs) {
      if (!this.included(rec)) continue;
      const order = (this.order.get(uutId ?? -1) ?? 0) + 1;
      this.order.set(uutId ?? -1, order);
      const stepKeys = await this.run('Step', stepCtx(rec, this.o, { UUT_RESULT: uutId, STEP_PARENT: parentStep }, order), rec);
      const stepId = stepKeys[this.statements('Step')[0]?.name ?? ''] ?? null;
      if (rec.children) await this.run('SequenceCall', stepCtx(rec, this.o, { UUT_RESULT: uutId, STEP_RESULT: stepId }, order), rec);
      await this.logProps(propRows(rec, this.o), stepId, null);
      if (rec.loopIterations?.length) await this.logRecords(uutId, rec.loopIterations, stepId);
      if (rec.children?.length) await this.logRecords(uutId, rec.children, stepId);
    }
  }

  private included(rec: ResultRecord): boolean {
    return this.keep(rec) || !!rec.children?.some((c) => this.included(c));
  }

  private async logProps(rows: PropRow[], stepId: number | null, parent: number | null): Promise<void> {
    let order = 0;
    for (const p of rows) {
      const keys0 = { STEP_RESULT: stepId, PROP_PARENT: parent };
      const k = await this.run('Property', propCtx(p, keys0, order++));
      const propId = k[this.statements('Property')[0]?.name ?? ''] ?? null;
      if (p.special) await this.run(p.special.kind, propCtx(p, { ...keys0, PROP_RESULT: propId }, order));
      if (p.children) await this.logProps(p.children, stepId, propId);
    }
  }

  /** Logs a whole UUT (after UUT Done). */
  async logUut(u: UutResult): Promise<number | null> {
    const id = await this.openUut(u);
    await this.logRecords(id, u.results);
    return id;
  }
}
