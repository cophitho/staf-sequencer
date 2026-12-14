import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '../engine/contracts';
import { passingUut, sampleUut } from './__fixtures__/uut';
import './db/plugin';
import { defaultDatabaseOptions } from './db/options';
import { defaultUtilitySettings, OfflineProcessor, readTsqr, readTsqrFile } from './offline';
import { newInstance, ResultProcessor, type ResultProcessingConfig } from './plugins';
import { defaultReportOptions } from './report/options';
import './report/plugin';

const T = Date.UTC(2026, 11, 14, 9, 30, 0);
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

async function runOnline(cfg: ResultProcessingConfig, onTheFlySteps = false) {
  const uut = sampleUut();
  const rp = new ResultProcessor(() => cfg, (e) => ({
    executionId: e.executionId, clientFile: uut.sequenceFile, modelType: 'Sequential', tempDir: tmpdir(), now: () => T, emit: () => undefined,
  }));
  const ev: EngineEvent[] = [
    { t: 'executionStarted', executionId: 'exec-1', name: 'Test UUTs', file: uut.sequenceFile },
    { t: 'uutStarted', executionId: 'exec-1', serialNumber: uut.serialNumber, startedAt: uut.startedAt },
    ...(onTheFlySteps ? uut.results.slice(0, 3).map((result) => ({ t: 'stepFinished' as const, executionId: 'exec-1', threadId: 1, result })) : []),
    { t: 'uutDone', executionId: 'exec-1', uut },
    { t: 'uutStarted', executionId: 'exec-1', serialNumber: 'SN-0001', startedAt: T },
    { t: 'uutDone', executionId: 'exec-1', uut: passingUut('SN-0001') },
    { t: 'executionFinished', executionId: 'exec-1', status: 'Failed', results: [] },
  ];
  for (const e of ev) await rp.handle(e);
  await rp.idle();
}

describe('offline results', () => {
  it('offline file processed later equals on-line report', async () => {
    const online = tmp('sq-on-'), inbox = tmp('sq-in-'), later = tmp('sq-later-');
    const reportOpts = (dir: string) => ({ ...defaultReportOptions(), format: 'html' as const, path: { ...defaultReportOptions().path, directory: 'specific' as const, specificDirectory: dir } });
    await runOnline({
      name: 'inline', purpose: 'inline', instances: [
        newInstance('report', { options: reportOpts(online) }),
        newInstance('offline', { options: { directory: inbox } }),
      ],
    });
    const tsqr = readdirSync(inbox);
    expect(tsqr).toHaveLength(1);
    expect(tsqr[0]).toMatch(/^Computer Motherboard Test\[.*\]\.tsqr$/);
    // It is gzip JSON lines.
    const lines = gunzipSync(readFileSync(join(inbox, tsqr[0]))).toString().trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.t)).toEqual(['header', 'uut', 'uut', 'closed']);

    const proc = new OfflineProcessor({ ...defaultUtilitySettings(inbox) }, () => ({
      name: 'offline', purpose: 'offline', instances: [newInstance('report', { options: reportOpts(later) })],
    }), { tempDir: tmpdir() });
    await proc.scan();
    const a = readFileSync(join(online, 'Computer Motherboard Test_report.html'), 'utf8');
    const b = readFileSync(join(later, 'Computer Motherboard Test_report.html'), 'utf8');
    expect(b).toBe(a);
    expect(proc.status.processed).toBe(1);
    // Processed files move to the outbox; the log records the run.
    expect(readdirSync(inbox).sort()).toEqual(['OfflineResultsProcessing.log', 'Processed']);
    expect(readFileSync(join(inbox, 'OfflineResultsProcessing.log'), 'utf8')).toMatch(/\[Info\] Report: .*Computer Motherboard Test_report\.html/);
  });

  it('a file cut short keeps its finished lines, and logs to the database as not closed', async () => {
    const inbox = tmp('sq-cut-');
    await runOnline({ name: 'inline', purpose: 'inline', instances: [newInstance('offline', { options: { directory: inbox, onTheFly: true } })] }, true);
    const file = join(inbox, readdirSync(inbox)[0]);
    const whole = readTsqr(readFileSync(file));
    expect(whole.closed).toBe(true);
    expect(whole.uuts.map((u) => u.serialNumber)).toEqual(['SN-0042', 'SN-0001']);
    expect(whole.uuts[0]).toEqual(sampleUut());

    // Simulate a crash: drop the last members (second UUT + closed).
    const buf = readFileSync(file);
    const cut = buf.subarray(0, buf.length - 400);
    const partial = readTsqr(cut);
    expect(partial.closed).toBe(false);
    writeFileSync(file, cut);

    const dbFile = join(tmp('sq-db-'), 'r.db');
    const proc = new OfflineProcessor({ ...defaultUtilitySettings(inbox), abandonAfterMs: -1 }, () => ({
      name: 'offline', purpose: 'offline', instances: [newInstance('database', { options: { ...defaultDatabaseOptions(), dataLink: dbFile } })],
    }), { tempDir: tmpdir() });
    await proc.scan();
    const db = new DatabaseSync(dbFile);
    const uuts = db.prepare('SELECT UUT_SERIAL_NUMBER, TSR_FILE_NAME, TSR_FILE_CLOSED, TSR_FILE_ID FROM UUT_RESULT').all() as Record<string, unknown>[];
    expect(uuts.length).toBeGreaterThanOrEqual(1);
    expect(uuts[0]).toMatchObject({ UUT_SERIAL_NUMBER: 'SN-0042', TSR_FILE_NAME: readdirSync(join(inbox, 'Processed'))[0], TSR_FILE_CLOSED: 0, TSR_FILE_ID: partial.header.fileId });
    db.close();
  });

  it('Delete Processed Files: immediately', async () => {
    const inbox = tmp('sq-del-');
    await runOnline({ name: 'inline', purpose: 'inline', instances: [newInstance('offline', { options: { directory: inbox } })] });
    const proc = new OfflineProcessor({ ...defaultUtilitySettings(inbox), deleteProcessed: { mode: 'immediately', days: 0, files: 0 }, minLogLevel: 'Disable' }, () => ({
      name: 'offline', purpose: 'offline', instances: [],
    }), { tempDir: tmpdir() });
    await proc.scan();
    expect(readdirSync(inbox)).toEqual([]);
    expect(existsSync(join(inbox, 'Processed'))).toBe(false);
  });

  it('rejects a file that is not .tsqr', async () => {
    const dir = tmp('sq-bad-');
    const p = join(dir, 'x.tsqr');
    writeFileSync(p, Buffer.from('not gzip'));
    await expect(readTsqrFile(p)).rejects.toThrow();
  });
});
