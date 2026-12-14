// Database step behaviours (Task 20). Handles are numbers kept per execution in services.sessions; every
// connection and statement still open when the execution ends is closed then.
import type { ExprValue } from '../../shared/expr/contracts';
import type { PropertyObject } from '../../shared/model/property';
import { field, resolve } from '../../shared/model/property';
import { DATA_OP, PARAM_DIRECTION, PARAM_TYPE, RECORD } from '../../shared/steps/builtins/database';
import type { StepBehavior, StepExec } from '../contracts';
import { openConnection } from '../db/drivers';
import { Recordset, type FetchMode } from '../db/recordset';
import { DbError, type DbConnection, type DbValue } from '../db/types';
import { StepRuntimeError, evalNum, evalStr, onScopeExit, plainScalar, scratch, stepBool, stepNum, stepStr, store } from './util';

interface Statement { db: number; sql: string; rs: Recordset; executed: boolean; out: Map<string, DbValue> }
interface Handles { next: number; dbs: Map<number, DbConnection>; stmts: Map<number, Statement>; cleanup: boolean }

/** The execution's database handles. Exported for the Property Loader database source. */
export function dbHandles(sx: StepExec): Handles {
  const h = scratch<Handles>(sx, 'db:handles', () => ({ next: 1, dbs: new Map(), stmts: new Map(), cleanup: false }));
  if (!h.cleanup) {
    h.cleanup = true;
    onScopeExit(sx, 'execution', async () => {
      h.stmts.clear();
      for (const c of h.dbs.values()) await c.close().catch(() => undefined);
      h.dbs.clear();
    });
  }
  return h;
}

/** Runs a database call and turns its errors into step run-time errors with the database's message. */
async function guard<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof StepRuntimeError) throw e;
    const err = e as Error & { code?: number };
    throw new StepRuntimeError(`${what}: ${err.message}`, e instanceof DbError ? err.code : -17500);
  }
}

/** Value of a handle expression (a Number variable or property). */
function handle(sx: StepExec, prop: string, kind: 'database' | 'statement'): number {
  const expr = stepStr(sx, prop);
  if (!expr.trim()) throw new StepRuntimeError(`The ${kind} handle is not specified.`);
  return Math.trunc(evalNum(sx, expr, 0));
}

function statement(sx: StepExec, h = handle(sx, 'StatementHandle', 'statement')): Statement {
  const st = dbHandles(sx).stmts.get(h);
  if (!st) throw new StepRuntimeError(`Statement handle ${h} is not open. Use an Open SQL Statement step first.`, -17503);
  return st;
}

const openDatabase: StepBehavior = {
  type: 'OpenDatabase',
  async run(sx) {
    const cs = evalStr(sx, stepStr(sx, 'ConnectionString'));
    const conn = await guard('Could not open the database', () => openConnection(cs, { timeoutMs: 15000 }));
    const h = dbHandles(sx);
    const id = h.next++;
    h.dbs.set(id, conn);
    store(sx, stepStr(sx, 'DatabaseHandle'), id);
    sx.setStatus('Done');
  },
};

const openStatement: StepBehavior = {
  type: 'OpenSQLStatement',
  async run(sx) {
    const h = dbHandles(sx);
    const dbId = handle(sx, 'DatabaseHandle', 'database');
    const conn = h.dbs.get(dbId);
    if (!conn) throw new StepRuntimeError(`Database handle ${dbId} is not open. Use an Open Database step first.`, -17503);
    const sql = evalStr(sx, stepStr(sx, 'SQLStatement'));
    if (!sql.trim()) throw new StepRuntimeError('The SQL statement is empty.');
    const rs = new Recordset(conn, sql);
    const st: Statement = { db: dbId, sql, rs, executed: false, out: new Map() };
    if (!stepBool(sx, 'RequiresParameters')) {
      const timeoutMs = stepNum(sx, 'CommandTimeout', 30) > 0 ? stepNum(sx, 'CommandTimeout', 30) * 1000 : undefined;
      const r = await guard('The SQL statement failed', () => conn.query(sql, [], { timeoutMs }));
      rs.load(r.columns, r.rows, stepNum(sx, 'MaxRecordsToSelect'));
      st.executed = true;
    }
    store(sx, stepStr(sx, 'NumberOfRecordsSelected'), rs.count);
    const target = stepStr(sx, 'StatementHandle');
    if (target.trim()) {
      const id = h.next++;
      h.stmts.set(id, st);
      store(sx, target, id);
    } // no handle location: the statement is released right after the step (NI behaviour)
    sx.setStatus('Done');
  },
};

const closeStatement: StepBehavior = {
  type: 'CloseSQLStatement',
  run(sx) {
    const id = handle(sx, 'StatementHandle', 'statement');
    if (!dbHandles(sx).stmts.delete(id)) sx.services.output(`${sx.step.name}: statement handle ${id} was not open.`, 'warning');
    sx.setStatus('Done');
  },
};

const closeDatabase: StepBehavior = {
  type: 'CloseDatabase',
  async run(sx) {
    const h = dbHandles(sx);
    const id = handle(sx, 'DatabaseHandle', 'database');
    const conn = h.dbs.get(id);
    if (!conn) { sx.services.output(`${sx.step.name}: database handle ${id} was not open.`, 'warning'); sx.setStatus('Done'); return; }
    for (const [k, st] of h.stmts) if (st.db === id) h.stmts.delete(k);
    h.dbs.delete(id);
    await guard('Could not close the database', () => conn.close());
    sx.setStatus('Done');
  },
};

// ---- Data Operation -----------------------------------------------------------------------------

const FETCH: Record<number, FetchMode> = { [RECORD.New]: 'new', [RECORD.Current]: 'current', [RECORD.Next]: 'next', [RECORD.Previous]: 'previous', [RECORD.Index]: 'index' };

interface Mapping { el: PropertyObject; column: string | number; data: string; writeNull: boolean; format: string; direction: number; type: number }

function mappings(sx: StepExec): Mapping[] {
  const src = stepStr(sx, 'ColumnListSource', 'Step.ColumnList') || 'Step.ColumnList';
  const list = src === 'Step.ColumnList' ? resolve(sx.stepProps, 'ColumnList') : resolve(sx.ctx, src) ?? resolve(sx.stepProps, src.replace(/^Step\./, ''));
  if (!list) throw new StepRuntimeError(`The column list ${src} does not exist.`);
  return (list.elements ?? []).map((el) => {
    const s = (n: string) => String(plainScalar(field(el, n)) ?? '');
    const raw = s('ColumnName').trim();
    // A bare number is a one-based column position; anything else is an expression for the name.
    const column = /^\d+$/.test(raw) ? Number(raw) : toColumn(sx.evaluate(raw || '""'));
    return { el, column, data: s('Data'), writeNull: !!plainScalar(field(el, 'WriteNull')), format: s('FormatString'), direction: Number(plainScalar(field(el, 'Direction')) ?? 0), type: Number(plainScalar(field(el, 'Type')) ?? 0) };
  });
}
const toColumn = (v: ExprValue): string | number => (typeof v === 'number' ? v : String(v));

function setStatusOf(m: Mapping, code: number): void {
  const st = field(m.el, 'Status');
  if (st) st.value = code;
}

/** Converts a value from an expression to what the column or parameter takes. */
function toDb(v: ExprValue, type?: number): DbValue {
  if (v === null || v === undefined) return null;
  if (type === PARAM_TYPE.Number) return Number(v);
  if (type === PARAM_TYPE.Boolean) return !!v;
  if (type === PARAM_TYPE.DateTime) return new Date(String(v));
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return String(v);
}
/** Converts a column value for a TestStand variable (dates become strings, big integers numbers). */
function fromDb(v: DbValue): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return Array.from(v);
  return v;
}

async function execute(sx: StepExec, st: Statement): Promise<void> {
  const conn = dbHandles(sx).dbs.get(st.db);
  if (!conn) throw new StepRuntimeError(`Database handle ${st.db} was closed.`, -17503);
  const params: DbValue[] = [];
  for (const m of mappings(sx)) {
    if (m.direction === PARAM_DIRECTION.In || m.direction === PARAM_DIRECTION.InOut) {
      params.push(m.writeNull ? null : toDb(m.data.trim() ? sx.evaluate(m.data) : null, m.type));
      setStatusOf(m, 0);
    }
  }
  const r = await guard('Execute failed', () => conn.query(st.sql, params));
  st.rs.load(r.columns, r.rows);
  st.executed = true;
  // Output and return values: drivers report them as the first row of the result (SELECT @out / RETURNING).
  st.out.clear();
  if (r.rows.length) r.columns.forEach((c, i) => st.out.set(c.toLowerCase(), r.rows[0][i]));
}

const dataOperation: StepBehavior = {
  type: 'DataOperation',
  async run(sx) {
    const st = statement(sx);
    const op = stepNum(sx, 'Operation', DATA_OP.Fetch);
    if (op === DATA_OP.Execute) { await execute(sx, st); sx.setStatus('Done'); return; }
    if (op === DATA_OP.Close) {
      // Close: copy output parameters to their variables.
      for (const m of mappings(sx)) {
        if (m.direction === PARAM_DIRECTION.In) continue;
        const key = typeof m.column === 'number' ? [...st.out.keys()][m.column - 1] : m.column.replace(/^@/, '').toLowerCase();
        const v = key !== undefined ? st.out.get(key) : undefined;
        if (v === undefined) { setStatusOf(m, -17504); continue; }
        store(sx, m.data, fromDb(v));
        setStatusOf(m, 0);
      }
      sx.setStatus('Done');
      return;
    }
    if (!st.executed) throw new StepRuntimeError('The statement requires parameters: run a Data Operation step with the Execute operation first.', -17503);
    const mode = FETCH[stepNum(sx, 'RecordToOperateOn', RECORD.Next)] ?? 'next';
    await guard('Fetch failed', async () => st.rs.fetch(mode, mode === 'index' ? Math.trunc(evalNum(sx, stepStr(sx, 'RecordIndex'), 0)) : 0));

    if (op === DATA_OP.Set || op === DATA_OP.SetAndPut) {
      for (const m of mappings(sx)) {
        try {
          st.rs.set(m.column, m.writeNull ? null : toDb(sx.evaluate(m.data || 'Nothing')));
          setStatusOf(m, 0);
        } catch (e) { setStatusOf(m, -17505); throw new StepRuntimeError(`Set column ${m.column}: ${(e as Error).message}`); }
      }
    }
    if (op === DATA_OP.Get) {
      for (const m of mappings(sx)) {
        try {
          store(sx, m.data, fromDb(st.rs.get(m.column)));
          setStatusOf(m, 0);
        } catch (e) { setStatusOf(m, -17505); throw new StepRuntimeError(`Get column ${m.column}: ${(e as Error).message}`); }
      }
    }
    if (op === DATA_OP.Put || op === DATA_OP.SetAndPut) await guard('Put failed', () => st.rs.put());
    if (op === DATA_OP.Delete) await guard('Delete failed', () => st.rs.delete());
    sx.setStatus('Done');
  },
};

export const databaseBehaviors: StepBehavior[] = [openDatabase, openStatement, closeStatement, closeDatabase, dataOperation];
