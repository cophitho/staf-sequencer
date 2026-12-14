// Database Viewer operations (NI "Database Viewer Application"): create the default result tables, browse
// tables, run SQL, export a table or query to CSV. Main runs these for the Database Viewer window.
import { connect } from './dbms/index';
import type { DbConnection, QueryResult } from './dbms/types';
import { quoteId } from './dbms/types';
import { createStatements, defaultSchema, type DbSchema } from './schema-default';

export async function withConnection<T>(dataLink: string, fn: (c: DbConnection) => Promise<T>): Promise<T> {
  const c = await connect(dataLink);
  try { return await fn(c); } finally { await c.close().catch(() => undefined); }
}

/** Creates the schema's tables; skips the ones that exist. Returns the tables it created. */
export async function createDefaultTables(c: DbConnection, schema: DbSchema = defaultSchema()): Promise<string[]> {
  const have = new Set((await c.listTables()).map((t) => t.toUpperCase()));
  const tables = [...new Set(schema.statements.map((s) => s.table))];
  const sql = createStatements(c.dbms, schema);
  const made: string[] = [];
  for (let i = 0; i < tables.length; i++) {
    if (have.has(tables[i].toUpperCase())) continue;
    await c.exec(sql[i]);
    made.push(tables[i]);
  }
  return made;
}

/** First `limit` rows of a table, newest last. */
export async function browseTable(c: DbConnection, table: string, limit = 500, offset = 0): Promise<QueryResult & { total: number }> {
  const q = quoteId(c.dbms, table);
  const total = Number((await c.query(`SELECT COUNT(*) FROM ${q}`)).rows[0]?.[0] ?? 0);
  const lim = Math.max(1, Math.min(limit, 10000));
  const sql = c.dbms === 'mssql'
    ? `SELECT * FROM ${q} ORDER BY 1 OFFSET ${Math.max(0, offset)} ROWS FETCH NEXT ${lim} ROWS ONLY`
    : `SELECT * FROM ${q} LIMIT ${lim} OFFSET ${Math.max(0, offset)}`;
  return { ...(await c.query(sql)), total };
}

/** Execute SQL tab: a statement that returns rows shows them; others report the rows changed. */
export async function runSql(c: DbConnection, sql: string): Promise<QueryResult & { changes?: number }> {
  const s = sql.trim();
  if (/^(select|with|pragma|show|explain|values)\b/i.test(s)) return c.query(s);
  const r = await c.exec(s);
  return { columns: [], rows: [], changes: r.changes };
}

/** Binary and date cells shown as text: bytes as hex, dates as ISO. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Uint8Array) return `0x${Buffer.from(v).toString('hex')}`;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** RFC 4180 CSV. */
export function toCsv(r: QueryResult): string {
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [r.columns.map(esc).join(','), ...r.rows.map((row) => row.map((v) => esc(cellText(v))).join(','))].join('\r\n') + '\r\n';
}

/** Rows made JSON safe for IPC (bytes become hex text). */
export function plainRows(r: QueryResult): { columns: string[]; rows: (string | number | boolean | null)[][] } {
  return {
    columns: r.columns,
    rows: r.rows.map((row) => row.map((v) => (v === null || v === undefined ? null : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : typeof v === 'bigint' ? Number(v) : cellText(v)))),
  };
}
