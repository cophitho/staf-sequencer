// SQLite through Node's built-in node:sqlite (no native add-on to rebuild for Electron).
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { quoteId, type DbConnection, type QueryResult } from './types';

const toSql = (v: unknown): SQLInputValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'string') return v;
  if (v instanceof Uint8Array) return v;
  return JSON.stringify(v);
};

export class SqliteConnection implements DbConnection {
  readonly dbms = 'sqlite' as const;
  private db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON');
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const st = this.db.prepare(sql);
    const cols = (st as unknown as { columns?: () => { name: string }[] }).columns?.().map((c) => c.name);
    const rows = st.all(...params.map(toSql)) as Record<string, unknown>[];
    const columns = cols ?? (rows[0] ? Object.keys(rows[0]) : []);
    return { columns, rows: rows.map((r) => columns.map((c) => r[c])) };
  }

  async exec(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    if (params.length === 0 && /;\s*\S/.test(sql.trim().replace(/;\s*$/, ''))) {
      this.db.exec(sql); // several statements (a CREATE script)
      return { changes: 0 };
    }
    const r = this.db.prepare(sql).run(...params.map(toSql));
    return { changes: Number(r.changes) };
  }

  async insert(table: string, row: Record<string, unknown>, _pk?: string): Promise<number | null> {
    const keys = Object.keys(row);
    const sql = keys.length
      ? `INSERT INTO ${quoteId('sqlite', table)} (${keys.map((k) => quoteId('sqlite', k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
      : `INSERT INTO ${quoteId('sqlite', table)} DEFAULT VALUES`;
    const r = this.db.prepare(sql).run(...keys.map((k) => toSql(row[k])));
    return Number(r.lastInsertRowid);
  }

  async update(table: string, row: Record<string, unknown>, pk: string, id: unknown): Promise<void> {
    const keys = Object.keys(row);
    if (!keys.length) return;
    this.db.prepare(`UPDATE ${quoteId('sqlite', table)} SET ${keys.map((k) => `${quoteId('sqlite', k)} = ?`).join(', ')} WHERE ${quoteId('sqlite', pk)} = ?`)
      .run(...keys.map((k) => toSql(row[k])), toSql(id));
  }

  async listTables(): Promise<string[]> {
    const r = await this.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    return r.rows.map((x) => String(x[0]));
  }

  async close(): Promise<void> { this.db.close(); }
}
