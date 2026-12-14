// Task 31: crash log and crash recovery sequences.
import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CrashManager } from './crash';
import { harness, action, sequence, file } from './testkit';
import type { SequenceFileDoc } from '../shared/model/doc';

describe('crash recovery', () => {
  it('recovery sequence runs after a killed engine', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-crash-'));
    const safe = file('Safe.seq', [sequence('PowerDown', [action('Off', 'log:outputs off')]), sequence('Broken', [action('X', 'fail')])]);
    const files = new Map<string, SequenceFileDoc>([['Safe.seq', safe]]);

    // First run: register, start the engine, then the process is killed (no markStopped).
    const before = new CrashManager(dir);
    const id1 = await before.register('Safe.seq', 'PowerDown');
    await before.register('Safe.seq', 'Broken');
    await before.markRunning({ pid: 4242 });

    // Next start: a fresh manager sees the marker, logs the crash and runs the recovery sequences in a new engine.
    const after = new CrashManager(dir);
    expect((await after.previousCrash())?.pid).toBe(4242);
    const logPath = await after.recordCrash({ message: 'Engine process exited unexpectedly.', exitCode: 9 });
    expect(await readFile(logPath, 'utf8')).toMatch(/exited unexpectedly/);

    const h = harness({ loadFile: async (p) => files.get(p)! });
    const out = await after.runRecovery(async (f, s) => {
      const doc = await h.engine.loadFile(f, null);
      const r = await h.engine.startExecution({ file: doc, sequence: s }).done;
      return { status: r.status, ...(r.error ? { error: r.error } : {}) };
    });
    expect(h.log).toEqual(['outputs off']);
    expect(out.ran.map((r) => [r.sequence, r.status])).toEqual([['PowerDown', 'Passed'], ['Broken', 'Error']]);
    expect(out.errors).toBe(1);
    expect(await readFile(out.logPath, 'utf8')).toMatch(/Broken/);
    await after.markStopped();
    expect(await after.previousCrash()).toBeNull();
    expect(await after.unregister(id1)).toBe(true);
    expect((await after.registered()).map((r) => r.sequence)).toEqual(['Broken']);
  });

  it('keeps the newest 100 crash logs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-crash-'));
    const m = new CrashManager(dir);
    for (let i = 0; i < 103; i++) await m.recordCrash({ message: `c${i}`, at: 1_700_000_000_000 + i * 1000 });
    const logs = (await readdir(m.logDir)).filter((f) => f.startsWith('crash-'));
    expect(logs).toHaveLength(100);
  });
});
