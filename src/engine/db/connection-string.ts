// Connection strings as TestStand users write them: ADO/OLE DB "Provider=...;Data Source=..." strings,
// ODBC "Driver={...};Server=..." strings, Microsoft Data Link (.udl) files, and plain URLs
// (sqlite:, postgres://, mysql://, mssql://). The result says which driver to use and with what settings.
import { readFileSync } from 'node:fs';
import { DbError, type DbKind } from './types';

export interface ConnectionSpec {
  kind: DbKind;
  /** SQLite file path (or ":memory:"). */
  file?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  /** SQL Server Windows authentication. */
  integratedSecurity?: boolean;
  /** The URL for drivers that take one directly. */
  url?: string;
  /** Kept for ODBC, whose driver is not built in. */
  raw: string;
}

/** Splits "a=b; c = {d;e}; f='g'" into lower-case keys and unquoted values. */
export function parsePairs(s: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s;]/.test(s[i])) i++;
    const eq = s.indexOf('=', i);
    if (eq < 0) break;
    const key = s.slice(i, eq).trim().toLowerCase();
    i = eq + 1;
    while (i < s.length && s[i] === ' ') i++;
    let value = '';
    const q = s[i];
    if (q === '"' || q === "'" || q === '{') {
      const close = q === '{' ? '}' : q;
      i++;
      while (i < s.length) {
        if (s[i] === close) {
          if (s[i + 1] === close) { value += close; i += 2; continue; } // doubled quote = literal
          i++;
          break;
        }
        value += s[i++];
      }
      while (i < s.length && s[i] !== ';') i++;
    } else {
      const semi = s.indexOf(';', i);
      value = (semi < 0 ? s.slice(i) : s.slice(i, semi)).trim();
      i = semi < 0 ? s.length : semi;
    }
    if (key) out.set(key, value);
  }
  return out;
}

/** Reads a .udl file (UTF-16 LE with BOM, or ANSI) and returns its connection string line. */
export function readUdl(path: string): string {
  const buf = readFileSync(path);
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString('utf16le') : buf.toString('utf8');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith(';') && !l.startsWith('['));
  if (!lines.length) throw new DbError(`The data link file ${path} has no connection string.`);
  return lines[lines.length - 1];
}

const first = (m: Map<string, string>, ...keys: string[]) => {
  for (const k of keys) { const v = m.get(k); if (v !== undefined && v !== '') return v; }
  return undefined;
};

function fromUrl(cs: string): ConnectionSpec | undefined {
  const m = /^([a-z][a-z0-9+]*):(.*)$/i.exec(cs.trim());
  if (!m || /^[a-z]$/i.test(m[1])) return undefined; // "C:\..." is a drive letter, not a scheme
  const scheme = m[1].toLowerCase();
  if (scheme === 'sqlite' || scheme === 'file') {
    const file = m[2].replace(/^\/\/(?=\/|[a-z]:)/i, '').replace(/^\/\//, '');
    return { kind: 'sqlite', file: decodeURIComponent(file) || ':memory:', raw: cs };
  }
  const kinds: Record<string, DbKind> = { postgres: 'postgres', postgresql: 'postgres', mysql: 'mysql', mariadb: 'mysql', mssql: 'mssql', sqlserver: 'mssql' };
  const kind = kinds[scheme];
  if (!kind) return undefined;
  const u = new URL(cs.replace(/^mariadb:/i, 'mysql:'));
  return {
    kind, url: cs, raw: cs,
    host: u.hostname || 'localhost', port: u.port ? Number(u.port) : undefined,
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || undefined,
    user: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
  };
}

/** Parses a connection string. Unsupported providers raise a DbError that names the provider. */
export function parseConnectionString(input: string): ConnectionSpec {
  const cs = input.trim();
  if (!cs) throw new DbError('The connection string is empty.');
  const url = fromUrl(cs);
  if (url) return url;
  if (cs === ':memory:' || (/\.(db|sqlite3?|db3)$/i.test(cs) && !cs.includes('='))) return { kind: 'sqlite', file: cs, raw: cs };
  const p = parsePairs(cs);
  const udl = first(p, 'file name');
  if (udl && /\.udl$/i.test(udl) && p.size === 1) return parseConnectionString(readUdl(udl));

  const provider = (first(p, 'provider') ?? '').toLowerCase();
  const driver = (first(p, 'driver') ?? '').toLowerCase();
  const both = `${provider} ${driver}`;
  let server = first(p, 'data source', 'server', 'host', 'address', 'addr', 'network address');
  let port = first(p, 'port');
  if (server && /,\d+$/.test(server)) { port = server.split(',')[1]; server = server.split(',')[0]; } // SQL Server "host,port"
  const common = {
    raw: cs, host: server, port: port ? Number(port) : undefined,
    database: first(p, 'initial catalog', 'database', 'dbname'),
    user: first(p, 'user id', 'uid', 'user', 'username', 'user name'),
    password: first(p, 'password', 'pwd'),
  };

  if (/sqlite/.test(both)) return { kind: 'sqlite', file: first(p, 'data source', 'database', 'filename') ?? ':memory:', raw: cs };
  if (/postgres|pgnp|psql/.test(both)) return { kind: 'postgres', ...common };
  if (/mysql|mariadb/.test(both)) return { kind: 'mysql', ...common };
  if (/sqloledb|sqlncli|msoledbsql|sql server|sqlclient/.test(both)) {
    const integrated = /^(sspi|true|yes)$/i.test(first(p, 'integrated security', 'trusted_connection') ?? '');
    return { kind: 'mssql', ...common, integratedSecurity: integrated };
  }
  if (/jet|ace\.oledb|access/.test(both)) {
    throw new DbError('Microsoft Access (Jet/ACE) databases need the Windows OLE DB provider, which this application does not include. Use SQLite, PostgreSQL, SQL Server or MySQL.');
  }
  if (/msdasql/.test(provider) || first(p, 'dsn') || driver) {
    return { kind: 'odbc', ...common };
  }
  if (!provider && server && /\.(db|sqlite3?)$/i.test(server)) return { kind: 'sqlite', file: server, raw: cs };
  throw new DbError(`Unknown database provider "${first(p, 'provider') ?? '(none)'}". Use SQLite, PostgreSQL, SQL Server or MySQL.`);
}
