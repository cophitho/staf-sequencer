// Database layer for the Database step types and the Property Loader database source (Task 20).
// One small interface over SQLite (node:sqlite), PostgreSQL (pg), SQL Server (mssql) and MySQL (mysql2).

export type DbValue = string | number | boolean | null | Date | Uint8Array | bigint;
export type DbKind = 'sqlite' | 'postgres' | 'mssql' | 'mysql' | 'odbc';

export interface QueryResult {
  columns: string[];
  rows: DbValue[][];
  /** Rows changed by INSERT / UPDATE / DELETE (0 for SELECT where the driver does not say). */
  rowsAffected: number;
}

export interface DbConnection {
  kind: DbKind;
  /** Runs one statement. `params` bind to `?` markers in order (ADO style); the driver translates them. */
  query(sql: string, params?: DbValue[], opts?: { timeoutMs?: number }): Promise<QueryResult>;
  close(): Promise<void>;
  /** Quotes an identifier the way this database expects. */
  quoteIdent(name: string): string;
}

export class DbError extends Error {
  constructor(message: string, readonly code = -17500) { super(message); this.name = 'DbError'; }
}
