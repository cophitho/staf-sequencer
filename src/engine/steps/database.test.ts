import { mkdtempSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { StepDoc } from '../../shared/model/doc';
import { array, num, resolve, setValue, str, type PropertyObject } from '../../shared/model/property';
import {
  CLOSE_DATABASE, CLOSE_SQL_STATEMENT, DATA_OP, DATA_OPERATION, OPEN_DATABASE, OPEN_SQL_STATEMENT, PARAM_DIRECTION, RECORD, columnValue,
} from '../../shared/steps/builtins/database';
import { parseConnectionString } from '../db/connection-string';
import { translateParams } from '../db/drivers';
import { tableOf } from '../db/recordset';
import { databaseBehaviors } from './database';
import { fakeExec, runBehavior, type FakeExec } from './testing';

const B = (t: string) => databaseBehaviors.find((b) => b.type === t)!;

describe('connection strings', () => {
  it.each([
    ['C:\\data\\results.db', { kind: 'sqlite', file: 'C:\\data\\results.db' }],
    ['sqlite:/tmp/x.sqlite', { kind: 'sqlite', file: '/tmp/x.sqlite' }],
    ['Provider=SQLite;Data Source=/tmp/a.db', { kind: 'sqlite', file: '/tmp/a.db' }],
    ['postgres://u:p%40ss@db.local:5433/tests', { kind: 'postgres', host: 'db.local', port: 5433, user: 'u', password: 'p@ss', database: 'tests' }],
    ['Provider=PostgreSQL OLE DB Provider;Data Source=db;Location=x;User ID=u;Password=p;Initial Catalog=tests', { kind: 'postgres', host: 'db', user: 'u', database: 'tests' }],
    ['Provider=SQLOLEDB.1;Integrated Security=SSPI;Initial Catalog=TestStand;Data Source=srv\\SQLEXPRESS,1444', { kind: 'mssql', host: 'srv\\SQLEXPRESS', port: 1444, database: 'TestStand', integratedSecurity: true }],
    ['Driver={MySQL ODBC 8.0 Driver};Server=localhost;Database=ts;Uid=root;Pwd={a;b}', { kind: 'mysql', host: 'localhost', database: 'ts', user: 'root', password: 'a;b' }],
    ['DSN=TestStandDB', { kind: 'odbc' }],
  ])('%s', (cs, want) => {
    expect(parseConnectionString(cs)).toMatchObject(want);
  });

  it('reads a Microsoft Data Link file and rejects Access', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sq-udl-'));
    const udl = path.join(dir, 'x.udl');
    const body = '[oledb]\r\n; Everything after this line is an OLE DB initstring\r\nProvider=SQLite;Data Source=/tmp/u.db\r\n';
    writeFileSync(udl, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]));
    expect(parseConnectionString(`FILE NAME=${udl}`)).toMatchObject({ kind: 'sqlite', file: '/tmp/u.db' });
    expect(() => parseConnectionString('Provider=Microsoft.ACE.OLEDB.12.0;Data Source=c:\\x.accdb')).toThrow(/Access/);
  });

  it('translates ? markers outside literals, and finds the table of a simple select', () => {
    expect(translateParams("SELECT '?' , x FROM t WHERE a = ? AND b = ? -- ?", (i) => `$${i}`)).toBe("SELECT '?' , x FROM t WHERE a = $1 AND b = $2 -- ?");
    expect(tableOf('SELECT * FROM UUT_RESULT WHERE x = 1')).toBe('UUT_RESULT');
    expect(tableOf('select a from "My Table" order by a')).toBe('"My Table"');
    expect(tableOf('SELECT a FROM t1, t2')).toBeUndefined();
    expect(tableOf('SELECT a FROM t1 JOIN t2 ON 1=1')).toBeUndefined();
  });
});

// ---- round trip ---------------------------------------------------------------------------------

function step(info: { create(n?: string): StepDoc }, values: Record<string, string | number | boolean>, columns?: PropertyObject[]): StepDoc {
  const s = info.create();
  for (const [k, v] of Object.entries(values)) setValue(s.props, k, v);
  if (columns) Object.assign(resolve(s.props, 'ColumnList')!, array('ColumnList', { kind: 'Container', typeName: 'DatabaseColumnValue' }, columns));
  return s;
}

async function roundTrip(connectionString: string, opts: { createSql: (t: string) => string; dropSql?: (t: string) => string }) {
  const sessions = new Map<string, unknown>();
  const locals = [num('Db'), num('Stmt'), num('N'), num('I'), str('Serial'), num('Value'), str('Cs', connectionString)];
  const exits: FakeExec[] = [];
  const go = async (s: StepDoc) => { const sx = fakeExec(s, { sessions, locals }); exits.push(sx); await runBehavior(B(s.type), sx); return sx; };
  const L = (n: string) => resolve(exits[exits.length - 1].ctx, `Locals.${n}`)!.value;
  const table = `ts_roundtrip_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6)}`;

  await go(step(OPEN_DATABASE, { ConnectionString: 'Locals.Cs', DatabaseHandle: 'Locals.Db' }));
  const db = L('Db');
  expect(db).toBeGreaterThan(0);
  try {
    if (opts.dropSql) await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', SQLStatement: `"${opts.dropSql(table)}"` }));
    await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', SQLStatement: `"${opts.createSql(table)}"` }));
    const select = `"SELECT id, serial, value FROM ${table} ORDER BY id"`;
    await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', StatementHandle: 'Locals.Stmt', SQLStatement: select, NumberOfRecordsSelected: 'Locals.N' }));
    expect(L('N')).toBe(0);

    // Create: New record + Set and Put, three times.
    const insert = step(DATA_OPERATION, { StatementHandle: 'Locals.Stmt', RecordToOperateOn: RECORD.New, Operation: DATA_OP.SetAndPut }, [
      columnValue('"id"', 'Locals.I'), columnValue('"serial"', '"SN" + Str(Locals.I)'), columnValue('3', 'Locals.I * 1.5'),
    ]);
    for (const i of [1, 2, 3]) { locals[3].value = i; await go(insert); }
    await go(step(CLOSE_SQL_STATEMENT, { StatementHandle: 'Locals.Stmt' }));

    // Read back with next, index and previous.
    await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', StatementHandle: 'Locals.Stmt', SQLStatement: select, NumberOfRecordsSelected: 'Locals.N' }));
    expect(L('N')).toBe(3);
    const get = (rec: number, idx = 0) => step(DATA_OPERATION, { StatementHandle: 'Locals.Stmt', RecordToOperateOn: rec, RecordIndex: String(idx), Operation: DATA_OP.Get }, [
      columnValue('"serial"', 'Locals.Serial'), columnValue('"value"', 'Locals.Value'),
    ]);
    await go(get(RECORD.Next));
    expect([L('Serial'), L('Value')]).toEqual(['SN1', 1.5]);
    await go(get(RECORD.Index, 2));
    expect(L('Serial')).toBe('SN3');
    await go(get(RECORD.Previous));
    expect([L('Serial'), L('Value')]).toEqual(['SN2', 3]);

    // Update the current record, then delete the first one.
    await go(step(DATA_OPERATION, { StatementHandle: 'Locals.Stmt', RecordToOperateOn: RECORD.Current, Operation: DATA_OP.SetAndPut }, [columnValue('"value"', '99')]));
    await go(step(DATA_OPERATION, { StatementHandle: 'Locals.Stmt', RecordToOperateOn: RECORD.Index, RecordIndex: '0', Operation: DATA_OP.Delete }));
    await expect(go(get(RECORD.Index, 5))).rejects.toThrow(/out of range/);
    await go(step(CLOSE_SQL_STATEMENT, { StatementHandle: 'Locals.Stmt' }));

    // A parameterized statement: prepare, Execute with an input parameter, then fetch.
    await go(step(OPEN_SQL_STATEMENT, {
      DatabaseHandle: 'Locals.Db', StatementHandle: 'Locals.Stmt', RequiresParameters: true,
      SQLStatement: `"SELECT serial, value FROM ${table} WHERE id = ?"`,
    }));
    await expect(go(get(RECORD.Next))).rejects.toThrow(/requires parameters/);
    await go(step(DATA_OPERATION, { StatementHandle: 'Locals.Stmt', Operation: DATA_OP.Execute }, [columnValue('"id"', '2', { direction: PARAM_DIRECTION.In, type: 1 })]));
    await go(get(RECORD.Next));
    expect([L('Serial'), L('Value')]).toEqual(['SN2', 99]);
    await go(step(CLOSE_SQL_STATEMENT, { StatementHandle: 'Locals.Stmt' }));

    await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', StatementHandle: 'Locals.Stmt', SQLStatement: select, NumberOfRecordsSelected: 'Locals.N' }));
    expect(L('N')).toBe(2);
    await go(step(CLOSE_SQL_STATEMENT, { StatementHandle: 'Locals.Stmt' }));
  } finally {
    if (opts.dropSql) await go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', SQLStatement: `"${opts.dropSql(table)}"` })).catch(() => undefined);
    await go(step(CLOSE_DATABASE, { DatabaseHandle: 'Locals.Db' }));
  }
  await expect(go(step(OPEN_SQL_STATEMENT, { DatabaseHandle: 'Locals.Db', SQLStatement: '"SELECT 1"' }))).rejects.toThrow(/not open/);
}

const PG_URL = process.env.SQ_TEST_PG_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/postgres';
let pgReachable = false;
beforeAll(async () => {
  const u = new URL(PG_URL);
  pgReachable = await new Promise<boolean>((r) => {
    const s = net.connect(Number(u.port || 5432), u.hostname);
    s.setTimeout(500, () => { s.destroy(); r(false); });
    s.once('connect', () => { s.destroy(); r(true); });
    s.once('error', () => r(false));
  });
});

describe('Database steps', () => {
  it('data operation round-trips rows in sqlite and postgres (sqlite)', async () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'sq-db-')), 'results.db');
    await roundTrip(`Provider=SQLite;Data Source=${file}`, { createSql: (t) => `CREATE TABLE ${t} (id INTEGER, serial TEXT, value REAL)` });
  });

  it('data operation round-trips rows in sqlite and postgres (postgres)', async (ctx) => {
    if (!pgReachable) {
      console.warn(`skipped: no PostgreSQL server at ${new URL(PG_URL).host} (set SQ_TEST_PG_URL to run this test)`);
      ctx.skip();
    }
    await roundTrip(PG_URL, {
      createSql: (t) => `CREATE TABLE ${t} (id INTEGER, serial VARCHAR(32), value DOUBLE PRECISION)`,
      dropSql: (t) => `DROP TABLE IF EXISTS ${t}`,
    });
  });
});
