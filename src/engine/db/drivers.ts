// Opens a DbConnection for a parsed connection string. SQLite uses node:sqlite (built in); the network
// databases load their client package on first use, so a station that never uses one never loads it.
import { DbError, type DbConnection, type DbValue, type QueryResult } from './types';
import { parseConnectionString, type ConnectionSpec } from './connection-string';

/** Rewrites ADO `?` markers (outside quotes and comments) with a database's own marker. */
export function translateParams(sql: string, marker: (i: number) => string): string {
  let out = '';
  let n = 0;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < sql.length && !(sql[j] === close && sql[j + 1] !== close)) j += sql[j] === close ? 2 : 1;
      out += sql.slice(i, j + 1);
      i = j;
    } else if (c === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i);
      out += j < 0 ? sql.slice(i) : sql.slice(i, j);
      i = j < 0 ? sql.length : j - 1;
    } else if (c === '?') out += marker(++n);
    else out += c;
  }
  return out;
}

const dq = (n: string) => `"${n.replace(/"/g, '""')}"`;

/** Loads an optional package by a computed name, so the type checker and bundler leave it alone. */
async function load<T>(name: string): Promise<T> {
  try {
    const mod = await import(/* @vite-ignore */ name);
    return (mod.default ?? mod) as T;
  } catch (e) {
    throw new DbError(`The ${name} database client could not be loaded: ${(e as Error).message}`);
  }
}

function normalize(v: unknown): DbValue {
  if (v === undefined) return null;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v;
  if (v instanceof Uint8Array || v instanceof Date) return v;
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return String(v);
}
const bindable = (v: DbValue) => (typeof v === 'boolean' ? (v ? 1 : 0) : v instanceof Date ? v.toISOString() : v);

// ---- SQLite (node:sqlite) -----------------------------------------------------------------------

interface SqliteStatement {
  columns(): { name: string }[];
  all(...p: unknown[]): Record<string, unknown>[];
  run(...p: unknown[]): { changes: number | bigint };
  setReturnArrays?(on: boolean): void;
}
interface SqliteDb { prepare(sql: string): SqliteStatement; close(): void }

async function openSqlite(spec: ConnectionSpec): Promise<DbConnection> {
  const { DatabaseSync } = await import('node:sqlite') as unknown as { DatabaseSync: new (path: string) => SqliteDb };
  const db = new DatabaseSync(spec.file ?? ':memory:');
  return {
    kind: 'sqlite',
    quoteIdent: dq,
    async query(sql, params = []) {
      const st = db.prepare(sql);
      const cols = st.columns().map((c) => c.name);
      const p = params.map((v) => bindable(v) as unknown);
      if (!cols.length) {
        const r = st.run(...p);
        return { columns: [], rows: [], rowsAffected: Number(r.changes) };
      }
      const rows = st.all(...p).map((r) => cols.map((c) => normalize(r[c])));
      return { columns: cols, rows, rowsAffected: 0 };
    },
    async close() { db.close(); },
  };
}

// ---- PostgreSQL (pg) ----------------------------------------------------------------------------

interface PgClient {
  connect(): Promise<void>;
  query(q: { text: string; values: unknown[]; rowMode: 'array'; query_timeout?: number }): Promise<{ fields: { name: string }[]; rows: unknown[][]; rowCount: number | null }>;
  end(): Promise<void>;
}

async function openPostgres(spec: ConnectionSpec, timeoutMs?: number): Promise<DbConnection> {
  const pg = await load<{ Client: new (cfg: object) => PgClient }>('pg');
  const client = new pg.Client(spec.url ? { connectionString: spec.url, connectionTimeoutMillis: timeoutMs } : {
    host: spec.host ?? 'localhost', port: spec.port, database: spec.database, user: spec.user, password: spec.password,
    connectionTimeoutMillis: timeoutMs,
  });
  await client.connect();
  return {
    kind: 'postgres',
    quoteIdent: dq,
    async query(sql, params = [], opts) {
      const r = await client.query({ text: translateParams(sql, (i) => `$${i}`), values: params, rowMode: 'array', query_timeout: opts?.timeoutMs });
      return { columns: (r.fields ?? []).map((f) => f.name), rows: (r.rows ?? []).map((row) => row.map(normalize)), rowsAffected: r.fields?.length ? 0 : r.rowCount ?? 0 };
    },
    async close() { await client.end(); },
  };
}

// ---- SQL Server (mssql) -------------------------------------------------------------------------

interface MssqlRequest {
  input(name: string, value: unknown): MssqlRequest;
  query(sql: string): Promise<{ recordset?: Record<string, unknown>[] & { columns?: Record<string, { index: number; name: string }> }; rowsAffected: number[] }>;
}
interface MssqlPool { connect(): Promise<MssqlPool>; request(): MssqlRequest; close(): Promise<void> }

async function openMssql(spec: ConnectionSpec, timeoutMs?: number): Promise<DbConnection> {
  const mssql = await load<{ ConnectionPool: new (cfg: object) => MssqlPool }>('mssql');
  if (spec.integratedSecurity && process.platform !== 'win32') {
    throw new DbError('Windows authentication (Integrated Security) works only on Windows. Give a User ID and Password.');
  }
  const pool = new mssql.ConnectionPool({
    server: spec.host ?? 'localhost', port: spec.port, database: spec.database, user: spec.user, password: spec.password,
    connectionTimeout: timeoutMs, options: { trustServerCertificate: true, encrypt: false },
  });
  await pool.connect();
  return {
    kind: 'mssql',
    quoteIdent: (n) => `[${n.replace(/]/g, ']]')}]`,
    async query(sql, params = []) {
      const req = pool.request();
      params.forEach((v, i) => req.input(`p${i + 1}`, v));
      const r = await req.query(translateParams(sql, (i) => `@p${i}`));
      const rs = r.recordset;
      if (!rs) return { columns: [], rows: [], rowsAffected: r.rowsAffected.reduce((a, b) => a + b, 0) };
      const cols = rs.columns ? Object.values(rs.columns).sort((a, b) => a.index - b.index).map((c) => c.name) : Object.keys(rs[0] ?? {});
      return { columns: cols, rows: rs.map((row) => cols.map((c) => normalize(row[c]))), rowsAffected: 0 };
    },
    async close() { await pool.close(); },
  };
}

// ---- MySQL (mysql2) -----------------------------------------------------------------------------

interface MysqlConn {
  query(o: { sql: string; values: unknown[]; rowsAsArray: true; timeout?: number }): Promise<[unknown, { name: string }[] | undefined]>;
  end(): Promise<void>;
}

async function openMysql(spec: ConnectionSpec, timeoutMs?: number): Promise<DbConnection> {
  const mysql = await load<{ createConnection(cfg: object | string): Promise<MysqlConn> }>('mysql2/promise');
  const conn = await mysql.createConnection(spec.url ?? {
    host: spec.host ?? 'localhost', port: spec.port, database: spec.database, user: spec.user, password: spec.password, connectTimeout: timeoutMs,
  });
  return {
    kind: 'mysql',
    quoteIdent: (n) => `\`${n.replace(/`/g, '``')}\``,
    async query(sql, params = [], opts) {
      const [res, fields] = await conn.query({ sql, values: params, rowsAsArray: true, timeout: opts?.timeoutMs });
      if (!fields) return { columns: [], rows: [], rowsAffected: (res as { affectedRows?: number }).affectedRows ?? 0 };
      return { columns: fields.map((f) => f.name), rows: (res as unknown[][]).map((r) => r.map(normalize)), rowsAffected: 0 };
    },
    async close() { await conn.end(); },
  };
}

/** Opens a connection from a connection string (see parseConnectionString). */
export async function openConnection(connectionString: string | ConnectionSpec, opts: { timeoutMs?: number } = {}): Promise<DbConnection> {
  const spec = typeof connectionString === 'string' ? parseConnectionString(connectionString) : connectionString;
  switch (spec.kind) {
    case 'sqlite': return openSqlite(spec);
    case 'postgres': return openPostgres(spec, opts.timeoutMs);
    case 'mssql': return openMssql(spec, opts.timeoutMs);
    case 'mysql': return openMysql(spec, opts.timeoutMs);
    case 'odbc':
      throw new DbError(process.platform === 'win32'
        ? 'ODBC data sources are not supported yet: this application ships no ODBC driver manager binding. Use a native connection string for SQLite, PostgreSQL, SQL Server or MySQL.'
        : 'ODBC data sources work only on Windows, and this build ships no ODBC binding. Use a native connection string for SQLite, PostgreSQL, SQL Server or MySQL.');
  }
}

export type { QueryResult };
