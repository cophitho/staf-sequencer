// A thin DBMS layer for result logging and the Database Viewer. One interface over SQLite (node:sqlite),
// PostgreSQL (pg), SQL Server (mssql) and MySQL (mysql2). Oracle and ODBC are recognised in Data Links and
// flagged: their drivers are not part of this build (oracledb is not installed; ODBC is Windows only).

export type Dbms = 'sqlite' | 'postgres' | 'mssql' | 'mysql' | 'oracle' | 'odbc';

export const DBMS_LABELS: Record<Dbms, string> = {
  sqlite: 'SQLite', postgres: 'PostgreSQL', mssql: 'Microsoft SQL Server', mysql: 'MySQL', oracle: 'Oracle', odbc: 'ODBC (Windows)',
};

/** null when usable here, else why not (shown in Database Options and the Viewer). */
export function dbmsUnsupported(d: Dbms, platform: string = typeof process !== 'undefined' ? process.platform : ''): string | null {
  if (d === 'oracle') return 'Oracle logging needs the oracledb driver, which this build does not include.';
  if (d === 'odbc') return platform === 'win32' ? 'ODBC data sources are not supported in this build yet.' : 'ODBC data sources work only on Windows.';
  return null;
}

export interface QueryResult { columns: string[]; rows: unknown[][] }

export interface DbConnection {
  readonly dbms: Dbms;
  /** Runs a statement that returns rows. */
  query(sql: string, params?: unknown[]): Promise<QueryResult>;
  /** Runs a statement that changes data or schema. */
  exec(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  /** Inserts a row; returns the generated value of `pk` (auto-increment / identity), if any. */
  insert(table: string, row: Record<string, unknown>, pk?: string): Promise<number | null>;
  update(table: string, row: Record<string, unknown>, pk: string, id: unknown): Promise<void>;
  listTables(): Promise<string[]>;
  close(): Promise<void>;
}

export interface DataLink {
  dbms: Dbms;
  /** Connection parameters, keys lower-cased ("data source", "initial catalog", "user id", ...). */
  params: Record<string, string>;
  /** URL form when given as a URL (postgres://, mysql://, mssql://). */
  url?: string;
  /** SQLite file path. */
  file?: string;
}

/**
 * Parses a Data Link (connection string). Accepts ADO/OLE DB style `Provider=...;Data Source=...`,
 * URLs (`postgres://`, `mysql://`, `mssql://`, `sqlite:`), and bare SQLite file paths.
 */
export function parseDataLink(text: string): DataLink {
  const s = text.trim();
  if (!s) throw new Error('The data link is empty. Choose a database.');
  const url = /^(postgres(?:ql)?|mysql|mssql|sqlserver|sqlite):(\/\/)?(.*)$/i.exec(s);
  if (url) {
    const scheme = url[1].toLowerCase();
    if (scheme === 'sqlite') return { dbms: 'sqlite', params: {}, file: url[3] || ':memory:' };
    const dbms: Dbms = scheme.startsWith('postgres') ? 'postgres' : scheme === 'mysql' ? 'mysql' : 'mssql';
    return { dbms, params: {}, url: s };
  }
  if (!s.includes('=') && /\.(db|sqlite|sqlite3)$/i.test(s)) return { dbms: 'sqlite', params: {}, file: s };
  const params: Record<string, string> = {};
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    params[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  const provider = (params.provider ?? params.driver ?? '').toLowerCase();
  let dbms: Dbms;
  if (/sqlite/.test(provider)) dbms = 'sqlite';
  else if (/postgres|pgsql|npgsql/.test(provider)) dbms = 'postgres';
  else if (/sqloledb|msoledbsql|sqlncli|sql server|mssql/.test(provider)) dbms = 'mssql';
  else if (/mysql|maria/.test(provider)) dbms = 'mysql';
  else if (/ora/.test(provider)) dbms = 'oracle';
  else if (/msdasql|odbc/.test(provider) || params.dsn) dbms = 'odbc';
  else if (params['data source'] && /\.(db|sqlite|sqlite3)$/i.test(params['data source'])) dbms = 'sqlite';
  else throw new Error(`The data link names a provider this build does not know: ${params.provider ?? '(none)'}.`);
  return { dbms, params, file: dbms === 'sqlite' ? params['data source'] ?? params.database ?? ':memory:' : undefined };
}

/** Quotes an identifier for the DBMS. */
export function quoteId(dbms: Dbms, id: string): string {
  if (dbms === 'mssql') return `[${id.replace(/]/g, ']]')}]`;
  if (dbms === 'mysql') return `\`${id.replace(/`/g, '``')}\``;
  return `"${id.replace(/"/g, '""')}"`;
}

/** Positional parameter marker n (1-based). */
export function param(dbms: Dbms, n: number): string {
  if (dbms === 'postgres') return `$${n}`;
  if (dbms === 'mssql') return `@p${n}`;
  if (dbms === 'oracle') return `:${n}`;
  return '?';
}
