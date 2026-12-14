import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleUut } from '../__fixtures__/uut';
import { ResultProcessor, newInstance, type PluginContext } from '../plugins';
import { connect } from './dbms/index';
import { parseDataLink } from './dbms/types';
import { defaultDatabaseOptions } from './options';
import './plugin';
import { createStatements, DEFAULT_TABLES } from './schema-default';
import { browseTable, createDefaultTables, runSql, toCsv } from './viewer';
import { DbLogger } from './writer';
import { defaultSchema } from './schema-default';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'sqdb-')), 'results.db');
const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

describe('database logging', () => {
  it('one UUT writes the documented rows in each table', async () => {
    const file = tmp();
    const c = await connect(`Provider=SQLite;Data Source=${file}`);
    const lg = new DbLogger(c, defaultSchema(), defaultDatabaseOptions());
    expect(await lg.ensureTables()).toEqual(DEFAULT_TABLES);
    const uut = sampleUut();
    await lg.logUut(uut);
    await c.close();

    const db = new DatabaseSync(file);
    const uutRows = rows(db, 'SELECT * FROM UUT_RESULT');
    expect(uutRows).toHaveLength(1);
    expect(uutRows[0]).toMatchObject({
      STATION_ID: 'BENCH-7', UUT_SERIAL_NUMBER: 'SN-0042', USER_LOGIN_NAME: 'administrator', UUT_STATUS: 'Failed',
      EXECUTION_TIME: 1.234, PART_NUMBER: 'PN-100', START_DATE_TIME: '2026-12-14T09:30:00.000Z', TSR_FILE_NAME: null,
    });
    // Every documented column exists, in the documented order.
    expect(Object.keys(uutRows[0])).toEqual(['ID', 'STATION_ID', 'BATCH_SERIAL_NUMBER', 'TEST_SOCKET_INDEX', 'UUT_SERIAL_NUMBER', 'USER_LOGIN_NAME',
      'START_DATE_TIME', 'EXECUTION_TIME', 'UUT_STATUS', 'UUT_ERROR_CODE', 'UUT_ERROR_MESSAGE', 'PART_NUMBER', 'TSR_FILE_NAME', 'TSR_FILE_ID', 'TSR_FILE_CLOSED']);

    const steps = rows(db, 'SELECT * FROM STEP_RESULT ORDER BY ORDER_NUMBER');
    expect(steps.map((s) => s.STEP_NAME)).toEqual([
      'Simulation Dialog', 'Powerup Test', 'Video Test', 'CPU Test', 'Cache Test', 'RAM Test', 'FPU Test', 'Rail Voltages', 'Firmware Version', 'Capture', 'Power Off',
    ]);
    const byName = Object.fromEntries(steps.map((s) => [s.STEP_NAME, s]));
    expect(byName['RAM Test']).toMatchObject({ STATUS: 'Failed', STEP_TYPE: 'NumericLimitTest', STEP_GROUP: 'Main', STEP_INDEX: 1, CAUSED_SEQFAIL: 1, STEP_PARENT: byName['CPU Test'].ID, UUT_RESULT: uutRows[0].ID });
    expect(byName['FPU Test']).toMatchObject({ STATUS: 'Error', ERROR_CODE: -17502, ERROR_MESSAGE: 'Module not found: fpu.dll' });
    expect(byName['Video Test']).toMatchObject({ STEP_PARENT: null, TOTAL_TIME: 0.01, ERROR_CODE: null });
    expect(byName['Capture'].REPORT_TEXT).toBe('Captured the ramp.');
    expect(Object.keys(steps[0])).toEqual(['ID', 'UUT_RESULT', 'STEP_PARENT', 'STEP_NAME', 'STEP_TYPE', 'STEP_GROUP', 'STEP_INDEX', 'STEP_ID', 'STATUS',
      'REPORT_TEXT', 'ERROR_CODE', 'ERROR_MESSAGE', 'CAUSED_SEQFAIL', 'MODULE_TIME', 'TOTAL_TIME', 'NUM_LOOPS', 'NUM_PASSED', 'NUM_FAILED',
      'ENDING_LOOP_INDEX', 'LOOP_INDEX', 'INTERACTIVE_EXENUM', 'ORDER_NUMBER']);

    const calls = rows(db, 'SELECT * FROM STEP_SEQCALL');
    expect(calls).toEqual([{ ID: 1, STEP_RESULT: byName['CPU Test'].ID, SEQUENCE_NAME: 'CPU Test', SEQUENCE_FILE_PATH: '/tests/Computer Motherboard Test.seq' }]);

    const props = rows(db, 'SELECT * FROM PROP_RESULT ORDER BY ID');
    const prop = (step: string, name: string) => props.find((p) => p.STEP_RESULT === byName[step].ID && p.NAME === name)!;
    // Values exactly as recorded; simulated steps carry Simulated = True.
    expect(prop('RAM Test', 'Numeric')).toMatchObject({ CATEGORY: 1, TYPE_VALUE: 3, TYPE_NAME: 'Number', DATA: '0.30000000000000004', PATH: 'Numeric' });
    expect(prop('RAM Test', 'Simulated')).toMatchObject({ CATEGORY: 3, TYPE_VALUE: 2, DATA: 'True' });
    expect(prop('Powerup Test', 'PassFail')).toMatchObject({ TYPE_VALUE: 2, DATA: 'True' });
    expect(prop('Firmware Version', 'String')).toMatchObject({ TYPE_VALUE: 1, DATA: 'v2.1 <beta> & "rc"' });
    const meas = prop('Rail Voltages', 'Measurement');
    expect(props.filter((p) => p.PROP_PARENT === meas.ID).map((p) => [p.NAME, p.DATA])).toEqual([['3V3', '3.3000000000000003'], ['5V', '5.01']]);
    expect(prop('Capture', 'Operator Note')).toMatchObject({ CATEGORY: 3, DATA: 'ok' });

    const limits = rows(db, 'SELECT * FROM PROP_NUMERICLIMIT ORDER BY ID');
    expect(limits).toHaveLength(4); // Video, RAM, 3V3, 5V
    expect(limits.find((l) => l.PROP_RESULT === prop('RAM Test', 'Numeric').ID)).toMatchObject({ COMP_OPERATOR: 'GELE', LOW_LIMIT: '1.5', HIGH_LIMIT: '3.3', UNITS: 'V', STATUS: 'Failed' });
    expect(limits.find((l) => l.NOMINAL_VALUE === '5')).toMatchObject({ COMP_OPERATOR: 'EQT', THRESHOLD_TYPE: 'Delta Value', LOWER_THRESHOLD: '0.25', UPPER_THRESHOLD: '0.25' });

    const bin = rows(db, 'SELECT * FROM PROP_BINARY');
    expect(bin).toHaveLength(1);
    expect(bin[0]).toMatchObject({ PROP_RESULT: prop('Capture', 'Samples').ID, UPPER_BOUNDS: '[3]', LOWER_BOUNDS: '[0]', DATA_FORMAT: 'F64LE' });
    expect([...new Float64Array(new Uint8Array(bin[0].DATA as Uint8Array).buffer)]).toEqual([1, 2.5, 4, 8.25]);

    const aw = rows(db, 'SELECT * FROM PROP_ANALOGWAVEFORM');
    expect(aw).toHaveLength(1);
    expect(aw[0]).toMatchObject({ PROP_RESULT: prop('Capture', 'Ramp').ID, DELTA_T: 0.001, UPPER_BOUNDS: '[4]', DATA_FORMAT: 'F64LE' });
    expect([...new Float64Array(new Uint8Array(aw[0].DATA as Uint8Array).buffer)]).toEqual([0, 0.5, 1, 1.5, 2]);

    const dw = rows(db, 'SELECT * FROM PROP_DIGITALWAVEFORM');
    expect(dw).toHaveLength(1);
    expect(dw[0]).toMatchObject({ PROP_RESULT: prop('Capture', 'Bus').ID, UPPER_BOUNDS: '[1][1]', LOWER_BOUNDS: '[0][0]' });
    expect([...new Int32Array(new Uint8Array(dw[0].TRANSITIONS as Uint8Array).buffer)]).toEqual([0, 3]);
    expect([...new Int8Array(new Uint8Array(dw[0].DATA as Uint8Array).buffer)]).toEqual([0, 1, 1, 0]);
    db.close();
  });

  it('on-the-fly logging survives an abort', async () => {
    const file = tmp();
    const uut = sampleUut();
    const inst = newInstance('database', { options: { ...defaultDatabaseOptions(), onTheFly: true, dataLink: `Provider=SQLite;Data Source=${file}` } });
    const rp = new ResultProcessor(() => ({ name: 'x', purpose: 'inline', instances: [inst] }), (e) => ({
      executionId: e.executionId, clientFile: uut.sequenceFile, modelType: 'Sequential', tempDir: tmpdir(), now: () => uut.startedAt + 500, emit: () => undefined,
    }) satisfies PluginContext);
    await rp.handle({ t: 'executionStarted', executionId: 'e1', name: 'Test UUTs', file: uut.sequenceFile });
    await rp.handle({ t: 'uutStarted', executionId: 'e1', serialNumber: 'SN-0042', startedAt: uut.startedAt });
    await rp.handle({ t: 'stepFinished', executionId: 'e1', threadId: 1, result: uut.results[1] });
    await rp.handle({ t: 'stepFinished', executionId: 'e1', threadId: 1, result: uut.results[2] });
    // A child of CPU Test finished, then the operator aborted before CPU Test itself completed.
    await rp.handle({ t: 'stepFinished', executionId: 'e1', threadId: 1, result: uut.results[3].children![0] });

    // Rows are in the database while the execution is still open (a crash here loses nothing logged).
    const live = new DatabaseSync(file);
    expect(rows(live, 'SELECT STEP_NAME FROM STEP_RESULT ORDER BY ORDER_NUMBER').map((r) => r.STEP_NAME)).toEqual(['Powerup Test', 'Video Test']);
    expect(rows(live, 'SELECT UUT_STATUS FROM UUT_RESULT')[0].UUT_STATUS).toBe('Running');
    live.close();

    await rp.handle({ t: 'executionFinished', executionId: 'e1', status: 'Aborted', results: [] });
    await rp.idle();
    const db = new DatabaseSync(file);
    expect(rows(db, 'SELECT UUT_SERIAL_NUMBER, UUT_STATUS, EXECUTION_TIME FROM UUT_RESULT')).toEqual([{ UUT_SERIAL_NUMBER: 'SN-0042', UUT_STATUS: 'Aborted', EXECUTION_TIME: 0.5 }]);
    expect(rows(db, 'SELECT STEP_NAME FROM STEP_RESULT ORDER BY ORDER_NUMBER').map((r) => r.STEP_NAME)).toEqual(['Powerup Test', 'Video Test', 'Cache Test']);
    expect(rows(db, "SELECT DATA FROM PROP_RESULT WHERE NAME = 'Numeric'")[0].DATA).toBe('5');
    db.close();
  });

  it('on-the-fly logging ends with the same rows as logging at UUT Done', async () => {
    const uut = sampleUut();
    const dump = async (onTheFly: boolean) => {
      const file = tmp();
      const inst = newInstance('database', { options: { ...defaultDatabaseOptions(), onTheFly, dataLink: `Provider=SQLite;Data Source=${file}` } });
      const rp = new ResultProcessor(() => ({ name: 'x', purpose: 'inline', instances: [inst] }), (e) => ({
        executionId: e.executionId, clientFile: uut.sequenceFile, modelType: 'Sequential', tempDir: tmpdir(), now: () => 0, emit: () => undefined,
      }));
      await rp.handle({ t: 'executionStarted', executionId: 'e', name: 'n', file: uut.sequenceFile });
      await rp.handle({ t: 'uutStarted', executionId: 'e', serialNumber: uut.serialNumber, startedAt: uut.startedAt });
      for (const r of uut.results) {
        for (const c of r.children ?? []) await rp.handle({ t: 'stepFinished', executionId: 'e', threadId: 1, result: c });
        await rp.handle({ t: 'stepFinished', executionId: 'e', threadId: 1, result: r });
      }
      await rp.handle({ t: 'uutDone', executionId: 'e', uut });
      await rp.handle({ t: 'executionFinished', executionId: 'e', status: 'Failed', results: [] });
      const db = new DatabaseSync(file);
      const out = Object.fromEntries(DEFAULT_TABLES.map((t) => [t, rows(db, `SELECT * FROM ${t}`)]));
      db.close();
      return out;
    };
    expect(await dump(true)).toEqual(await dump(false));
  }, 30_000);

  it('parses data links for every DBMS and flags Oracle and ODBC', async () => {
    expect(parseDataLink('Provider=SQLite;Data Source=/r/x.db')).toMatchObject({ dbms: 'sqlite', file: '/r/x.db' });
    expect(parseDataLink('/r/x.sqlite')).toMatchObject({ dbms: 'sqlite', file: '/r/x.sqlite' });
    expect(parseDataLink('postgres://u:p@h/db').dbms).toBe('postgres');
    expect(parseDataLink('Provider=SQLOLEDB.1;Data Source=LAB\\SQLEXPRESS;Initial Catalog=TestResults;User ID=sa').dbms).toBe('mssql');
    expect(parseDataLink('Provider=MySQL;Server=h;Database=d;Uid=u;Pwd=p').dbms).toBe('mysql');
    expect(parseDataLink('Provider=OraOLEDB.Oracle;Data Source=ORCL').dbms).toBe('oracle');
    expect(parseDataLink('DSN=Results').dbms).toBe('odbc');
    await expect(connect('Provider=OraOLEDB.Oracle;Data Source=ORCL')).rejects.toThrow(/oracledb/);
    for (const d of ['sqlite', 'postgres', 'mssql', 'mysql', 'oracle'] as const) expect(createStatements(d)).toHaveLength(8);
    expect(createStatements('mssql')[0]).toContain('[ID] INT IDENTITY(1,1) PRIMARY KEY');
    expect(createStatements('postgres')[1]).toContain('FOREIGN KEY ("UUT_RESULT") REFERENCES "UUT_RESULT"("ID")');
  });

  it('Database Viewer creates tables, browses, runs SQL and exports CSV', async () => {
    const c = await connect(tmp());
    expect(await createDefaultTables(c)).toHaveLength(8);
    expect(await createDefaultTables(c)).toEqual([]);
    await new DbLogger(c, defaultSchema(), defaultDatabaseOptions()).logUut(sampleUut());
    const b = await browseTable(c, 'STEP_RESULT', 3);
    expect(b.total).toBe(11);
    expect(b.rows).toHaveLength(3);
    const q = await runSql(c, "SELECT STEP_NAME, STATUS FROM STEP_RESULT WHERE STATUS = 'Failed' ORDER BY ID");
    expect(q.rows).toEqual([['CPU Test', 'Failed'], ['RAM Test', 'Failed']]);
    expect(toCsv(q)).toBe('STEP_NAME,STATUS\r\nCPU Test,Failed\r\nRAM Test,Failed\r\n');
    expect((await runSql(c, "UPDATE STEP_RESULT SET STATUS = 'Passed' WHERE STATUS = 'Failed'")).changes).toBe(2);
    await c.close();
  }, 30_000);
});
