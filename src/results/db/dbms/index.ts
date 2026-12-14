// Opens a connection for a Data Link. Oracle and ODBC are flagged (see types.ts).
import { SqliteConnection } from './sqlite';
import { dbmsUnsupported, parseDataLink, type DbConnection } from './types';

export * from './types';

export async function connect(dataLink: string): Promise<DbConnection> {
  const link = parseDataLink(dataLink);
  const why = dbmsUnsupported(link.dbms);
  if (why) throw new Error(why);
  if (link.dbms === 'sqlite') return new SqliteConnection(link.file ?? ':memory:');
  const { connectServer } = await import('./servers');
  return connectServer(link);
}
