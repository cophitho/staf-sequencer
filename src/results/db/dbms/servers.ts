// Server DBMS drivers: PostgreSQL (pg), SQL Server (mssql), MySQL (mysql2). Loaded on first use so a
// station that only logs to SQLite never loads them.
import { param, quoteId, type DataLink, type DbConnection, type Dbms, type QueryResult } from './types';

const norm = (v: unknown) => (v === undefined ? null : v instanceof Uint8Array && !(v instanceof Buffer) ? Buffer.from(v) : v);

abstract class ServerConnection implements DbConnection {
  abstract readonly dbms: Dbms;
  abstract query(sql: string, params?: unknown[]): Promise<QueryResult>;
  abstract exec(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  abstract close(): Promise<void>;
  protected abstract insertSql(table: string, cols: string[], pk?: string): string;
  protected abstract insertedId(r: unknown): number | null;
  protected abstract raw(sql: string, params: unknown[]): Promise<unknown>;

  async insert(table: string, row: Record<string, unknown>, pk?: string): Promise<number | null> {
    const keys = Object.keys(row);
    return this.insertedId(await this.raw(this.insertSql(table, keys, pk), keys.map((k) => norm(row[k]))));
  }

  async update(table: string, row: Record<string, unknown>, pk: string, id: unknown): Promise<void> {
    const keys = Object.keys(row);
    if (!keys.length) return;
    const q = (s: string) => quoteId(this.dbms, s);
    await this.raw(`UPDATE ${q(table)} SET ${keys.map((k, i) => `${q(k)} = ${param(this.dbms, i + 1)}`).join(', ')} WHERE ${q(pk)} = ${param(this.dbms, keys.length + 1)}`,
      [...keys.map((k) => norm(row[k])), id]);
  }

  abstract listTables(): Promise<string[]>;
}

class PgConnection extends ServerConnection {
  readonly dbms = 'postgres' as const;
  constructor(private client: import('pg').Client) { super(); }
  protected raw(sql: string, params: unknown[]) { return this.client.query(sql, params); }
  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const r = await this.client.query({ text: sql, values: params, rowMode: 'array' });
    return { columns: r.fields.map((f) => f.name), rows: r.rows as unknown[][] };
  }
  async exec(sql: string, params: unknown[] = []) { const r = await this.client.query(sql, params); return { changes: r.rowCount ?? 0 }; }
  protected insertSql(table: string, cols: string[], pk?: string) {
    const q = (s: string) => quoteId('postgres', s);
    return `INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})${pk ? ` RETURNING ${q(pk)}` : ''}`;
  }
  protected insertedId(r: unknown) { const row = (r as { rows: Record<string, unknown>[] }).rows[0]; return row ? Number(Object.values(row)[0]) : null; }
  async listTables() {
    const r = await this.query("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name");
    return r.rows.map((x) => String(x[0]));
  }
  async close() { await this.client.end(); }
}

class MssqlConnection extends ServerConnection {
  readonly dbms = 'mssql' as const;
  constructor(private pool: import('mssql').ConnectionPool) { super(); }
  private req(params: unknown[]) {
    const rq = this.pool.request();
    params.forEach((p, i) => rq.input(`p${i + 1}`, p as never));
    return rq;
  }
  protected raw(sql: string, params: unknown[]) { return this.req(params).query(sql); }
  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const r = await this.req(params).query(sql);
    const rs = r.recordset as unknown as (Record<string, unknown>[] & { columns?: Record<string, unknown> }) | undefined;
    const columns = rs?.columns ? Object.keys(rs.columns) : rs?.[0] ? Object.keys(rs[0]) : [];
    return { columns, rows: (rs ?? []).map((row) => columns.map((c) => row[c])) };
  }
  async exec(sql: string, params: unknown[] = []) { const r = await this.req(params).query(sql); return { changes: (r.rowsAffected ?? []).reduce((a, b) => a + b, 0) }; }
  protected insertSql(table: string, cols: string[], pk?: string) {
    const q = (s: string) => quoteId('mssql', s);
    return `INSERT INTO ${q(table)} (${cols.map(q).join(', ')})${pk ? ` OUTPUT INSERTED.${q(pk)}` : ''} VALUES (${cols.map((_, i) => `@p${i + 1}`).join(', ')})`;
  }
  protected insertedId(r: unknown) { const row = (r as { recordset?: Record<string, unknown>[] }).recordset?.[0]; return row ? Number(Object.values(row)[0]) : null; }
  async listTables() {
    const r = await this.query("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
    return r.rows.map((x) => String(x[0]));
  }
  async close() { await this.pool.close(); }
}

class MysqlConnection extends ServerConnection {
  readonly dbms = 'mysql' as const;
  constructor(private conn: import('mysql2/promise').Connection) { super(); }
  protected raw(sql: string, params: unknown[]) { return this.conn.query(sql, params); }
  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const [rows, fields] = await this.conn.query({ sql, values: params, rowsAsArray: true });
    return { columns: (fields ?? []).map((f) => f.name), rows: Array.isArray(rows) ? (rows as unknown[][]) : [] };
  }
  async exec(sql: string, params: unknown[] = []) {
    const [r] = await this.conn.query(sql, params);
    return { changes: (r as { affectedRows?: number }).affectedRows ?? 0 };
  }
  protected insertSql(table: string, cols: string[]) {
    const q = (s: string) => quoteId('mysql', s);
    return `INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  }
  protected insertedId(r: unknown) { const id = (r as [{ insertId?: number }])[0]?.insertId; return id === undefined ? null : Number(id); }
  async listTables() { const r = await this.query('SHOW TABLES'); return r.rows.map((x) => String(x[0])).sort(); }
  async close() { await this.conn.end(); }
}

const pick = (p: Record<string, string>, ...keys: string[]) => keys.map((k) => p[k]).find((v) => v !== undefined);

export async function connectServer(link: DataLink): Promise<DbConnection> {
  const p = link.params;
  if (link.dbms === 'postgres') {
    const { Client } = (await import('pg')).default ?? (await import('pg'));
    const client = link.url ? new Client({ connectionString: link.url }) : new Client({
      host: pick(p, 'host', 'server', 'data source'), port: Number(pick(p, 'port') ?? 5432), database: pick(p, 'database', 'initial catalog'),
      user: pick(p, 'user id', 'username', 'user', 'uid'), password: pick(p, 'password', 'pwd'),
    });
    await client.connect();
    return new PgConnection(client);
  }
  if (link.dbms === 'mssql') {
    const mssql = (await import('mssql')).default ?? (await import('mssql'));
    const server = pick(p, 'data source', 'server', 'host') ?? 'localhost';
    const [host, inst] = server.split('\\');
    const cfg: import('mssql').config = link.url ? (link.url as unknown as import('mssql').config) : {
      server: host.replace(/^tcp:/, '').split(',')[0], port: server.includes(',') ? Number(server.split(',')[1]) : undefined,
      database: pick(p, 'initial catalog', 'database'), user: pick(p, 'user id', 'uid', 'user'), password: pick(p, 'password', 'pwd'),
      options: { instanceName: inst, encrypt: /true|yes|mandatory/i.test(pick(p, 'encrypt') ?? ''), trustServerCertificate: true },
    };
    const pool = await new mssql.ConnectionPool(cfg).connect();
    return new MssqlConnection(pool);
  }
  if (link.dbms === 'mysql') {
    const mysql = await import('mysql2/promise');
    const conn = link.url ? await mysql.createConnection(link.url) : await mysql.createConnection({
      host: pick(p, 'server', 'host', 'data source'), port: Number(pick(p, 'port') ?? 3306), database: pick(p, 'database', 'initial catalog'),
      user: pick(p, 'uid', 'user id', 'user'), password: pick(p, 'pwd', 'password'),
    });
    return new MysqlConnection(conn);
  }
  throw new Error(`No server driver for ${link.dbms}.`);
}
