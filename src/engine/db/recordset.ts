// A client-side recordset with an ADO-like cursor, as the Data Operation step uses it: fetch new, current,
// next, previous or by index; get and set column values on the current record; put (insert or update)
// and delete. Updates find the row by its original values (all columns), which works on any database
// without knowing its keys.
import { DbError, type DbConnection, type DbValue } from './types';

export type FetchMode = 'new' | 'current' | 'next' | 'previous' | 'index';

/** The table a simple SELECT reads from, for Put and Delete. Undefined for joins and other statements. */
export function tableOf(sql: string): string | undefined {
  const m = /^\s*select\s[\s\S]+?\sfrom\s+((?:"[^"]+"|\[[^\]]+\]|`[^`]+`|[\w$#@]+)(?:\.(?:"[^"]+"|\[[^\]]+\]|`[^`]+`|[\w$#@]+))*)\s*([\s\S]*)$/i.exec(sql);
  if (!m) return undefined;
  if (/^\s*(,|join\b|inner\b|left\b|right\b|full\b|cross\b|natural\b)/i.test(m[2])) return undefined;
  return m[1];
}

export class Recordset {
  columns: string[] = [];
  rows: DbValue[][] = [];
  /** Position of the current record; -1 before the first, rows.length after the last. */
  index = -1;
  private edits = new Map<number, DbValue>();
  private adding = false;

  constructor(readonly conn: DbConnection, readonly sql: string, readonly table = tableOf(sql)) {}

  load(columns: string[], rows: DbValue[][], max = 0): this {
    this.columns = columns;
    this.rows = max > 0 ? rows.slice(0, max) : rows;
    this.index = -1;
    this.edits.clear();
    this.adding = false;
    return this;
  }

  get count(): number { return this.rows.length; }
  get isNew(): boolean { return this.adding; }

  /** Column position from a name (case-insensitive) or a one-based number. */
  column(id: string | number): number {
    if (typeof id === 'number' || /^\d+$/.test(String(id).trim())) {
      const i = Number(id) - 1;
      if (i < 0 || i >= this.columns.length) throw new DbError(`Column number ${id} is out of range (the statement has ${this.columns.length} columns).`);
      return i;
    }
    const name = String(id).trim().toLowerCase();
    const i = this.columns.findIndex((c) => c.toLowerCase() === name);
    if (i < 0) throw new DbError(`The statement has no column "${id}". Columns: ${this.columns.join(', ') || '(none)'}.`);
    return i;
  }

  fetch(mode: FetchMode, index = 0): void {
    if (mode === 'current') { if (!this.adding) this.requireCurrent(); return; }
    this.edits.clear();
    this.adding = false;
    if (mode === 'new') { this.adding = true; return; }
    const next = mode === 'next' ? this.index + 1 : mode === 'previous' ? this.index - 1 : index;
    if (next < 0 || next >= this.rows.length) {
      this.index = next < 0 ? -1 : this.rows.length;
      throw new DbError(mode === 'index'
        ? `Record index ${index} is out of range (the statement has ${this.rows.length} records).`
        : `There is no ${mode} record: the cursor is at the ${next < 0 ? 'start' : 'end'} of the ${this.rows.length} records.`, -17501);
    }
    this.index = next;
  }

  private requireCurrent(): void {
    if (this.index < 0 || this.index >= this.rows.length) throw new DbError('There is no current record. Fetch a record first.', -17501);
  }

  get(id: string | number): DbValue {
    const c = this.column(id);
    if (this.edits.has(c)) return this.edits.get(c)!;
    if (this.adding) return null;
    this.requireCurrent();
    return this.rows[this.index][c];
  }

  set(id: string | number, v: DbValue): void {
    if (!this.adding) this.requireCurrent();
    this.edits.set(this.column(id), v);
  }

  private requireTable(op: string): string {
    if (!this.table) throw new DbError(`${op} needs a statement that selects from a single table; this one does not: ${this.sql}`);
    return this.table;
  }

  private where(row: DbValue[]): { sql: string; params: DbValue[] } {
    const parts: string[] = [];
    const params: DbValue[] = [];
    this.columns.forEach((c, i) => {
      const q = this.conn.quoteIdent(c);
      if (row[i] === null || row[i] === undefined) parts.push(`${q} IS NULL`);
      else { parts.push(`${q} = ?`); params.push(row[i]); }
    });
    return { sql: parts.join(' AND '), params };
  }

  /** Writes the pending values: INSERT for a new record, UPDATE of the current one otherwise. */
  async put(): Promise<void> {
    const table = this.requireTable('Put');
    if (this.adding) {
      const cols = [...this.edits.keys()];
      const sql = cols.length
        ? `INSERT INTO ${table} (${cols.map((c) => this.conn.quoteIdent(this.columns[c])).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
        : `INSERT INTO ${table} DEFAULT VALUES`;
      await this.conn.query(sql, cols.map((c) => this.edits.get(c)!));
      const row = this.columns.map((_, i) => (this.edits.has(i) ? this.edits.get(i)! : null));
      this.rows.push(row);
      this.index = this.rows.length - 1;
      this.adding = false;
      this.edits.clear();
      return;
    }
    this.requireCurrent();
    if (!this.edits.size) return;
    const row = this.rows[this.index];
    const w = this.where(row);
    const sets = [...this.edits.keys()];
    const r = await this.conn.query(
      `UPDATE ${table} SET ${sets.map((c) => `${this.conn.quoteIdent(this.columns[c])} = ?`).join(', ')} WHERE ${w.sql}`,
      [...sets.map((c) => this.edits.get(c)!), ...w.params],
    );
    if (r.rowsAffected === 0) throw new DbError('Put found no row to update: another client changed or deleted the record.', -17502);
    for (const c of sets) row[c] = this.edits.get(c)!;
    this.edits.clear();
  }

  /** Deletes the current record from the table and the recordset. */
  async delete(): Promise<void> {
    const table = this.requireTable('Delete');
    if (this.adding) { this.adding = false; this.edits.clear(); return; }
    this.requireCurrent();
    const w = this.where(this.rows[this.index]);
    await this.conn.query(`DELETE FROM ${table} WHERE ${w.sql}`, w.params);
    this.rows.splice(this.index, 1);
    this.index = Math.min(this.index, this.rows.length) - 1; // next fetch-next lands on the following row
    this.edits.clear();
  }
}
