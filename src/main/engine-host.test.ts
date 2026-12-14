// Engine host: the utility process protocol, crash handling and recovery, with the engine process faked
// in-process (HostRuntime is what host-entry.ts runs inside the real utility process).
import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineHost, type ChildLike } from './engine-host';
import { RunLocks } from './engine-locks';
import { HostRuntime } from '../engine/host-runtime';
import type { HostIn, HostOut } from '../engine/protocol';
import type { EngineEvent } from '../engine/contracts';
import { action, fakeAdapter, file, sequence, station } from '../engine/testkit';
import type { SequenceFileDoc } from '../shared/model/doc';
import { SeqDocStore } from '../shared/store/doc-store';

class FakeChild implements ChildLike {
  private msg = new Set<(m: HostOut) => void>();
  private exit = new Set<(c: number | null) => void>();
  private dead = false;
  readonly runtime: HostRuntime;
  constructor(readonly pid: number, log: string[], files: Map<string, SequenceFileDoc>) {
    this.runtime = new HostRuntime({
      post: (m) => { if (!this.dead) setImmediate(() => { for (const f of this.msg) f(structuredClone(m)); }); },
      engine: { adapters: [fakeAdapter(log)], loadFile: async (p) => { const f = files.get(p); if (!f) throw new Error(`no ${p}`); return f; } },
    });
  }
  postMessage(m: HostIn): void {
    if (this.dead) return;
    setImmediate(() => void this.runtime.receive(structuredClone(m)).then(() => { if (m.k === 'stop') this.crash(0); }));
  }
  on(ev: 'message' | 'exit', fn: ((m: HostOut) => void) | ((c: number | null) => void)): void {
    if (ev === 'message') this.msg.add(fn as (m: HostOut) => void); else this.exit.add(fn as (c: number | null) => void);
  }
  /** The process dies: the engine inside it stops with no cleanup. */
  crash(code: number): void {
    this.dead = true;
    for (const ex of this.runtime.engine?.executions.values() ?? []) ex.abort();
    for (const f of this.exit) f(code);
  }
  kill(): boolean { this.crash(0); return true; }
}

const until = async (cond: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
};

describe('engine host', () => {
  it('recovery sequence runs after a killed engine', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-host-'));
    const log: string[] = [];
    const files = new Map<string, SequenceFileDoc>([['Safe.seq', file('Safe.seq', [sequence('PowerDown', [action('Off', 'log:outputs off')])])]]);
    const children: FakeChild[] = [];
    const host = new EngineHost({ dataDir: dir, station: () => station(), fork: async () => { const c = new FakeChild(100 + children.length, log, files); children.push(c); return c; } });
    const events: EngineEvent[] = [];
    host.onEvent((e) => events.push(e));
    await host.crash.register('Safe.seq', 'PowerDown');

    const run = file('run.seq', [sequence('MainSequence', [action('Long', 'sleep:5000')], { cleanup: [action('C', 'log:cleanup')] })]);
    await host.send({ t: 'start', file: run, sequence: 'MainSequence', requestId: 'r1' });
    await until(() => events.some((e) => e.t === 'stepStarted'));
    const exId = host.runningExecutions()[0];
    expect(exId).toBeTruthy();

    children[0].crash(139);
    await until(() => log.includes('outputs off'));
    expect(children).toHaveLength(2);
    expect(events.some((e) => e.t === 'executionFinished' && e.executionId === exId && e.status === 'Aborted')).toBe(true);
    expect(log).not.toContain('cleanup');
    const logs = (await readdir(join(dir, 'CrashLogs'))).filter((f) => f.startsWith('crash-'));
    expect(logs).toHaveLength(1);
    await until(() => !!host.lastRecovery);
    expect(host.lastRecovery?.ran.map((r) => [r.sequence, r.status])).toEqual([['PowerDown', 'Passed']]);

    // The restarted engine runs new work.
    await host.send({ t: 'start', file: file('b.seq', [sequence('MainSequence', [action('B', 'log:B')])]), sequence: 'MainSequence' });
    await until(() => log.includes('B'));
  });

  it('a crash marker from the previous session triggers recovery on start', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-host-'));
    const log: string[] = [];
    const files = new Map<string, SequenceFileDoc>([['Safe.seq', file('Safe.seq', [sequence('PowerDown', [action('Off', 'log:recovered')])])]]);
    const mk = () => new EngineHost({ dataDir: dir, station: () => station(), fork: async () => new FakeChild(7, log, files) });
    const first = mk();
    await first.crash.register('Safe.seq', 'PowerDown');
    await first.ensure();
    // The app is killed here: no stop(), the marker stays.
    const second = mk();
    await second.ensure();
    await until(() => log.includes('recovered'));
    await second.stop();
    expect(await second.crash.previousCrash()).toBeNull();
  });

  it('locks the running file in the document store until the run ends', () => {
    const store = new SeqDocStore();
    const doc = file('lock.seq', [sequence('MainSequence', [])]);
    const id = store.open(doc, 'lock.seq');
    const locks = new RunLocks(store);
    locks.starting({ t: 'start', file: doc, sequence: 'MainSequence', requestId: 'q' });
    expect(store.isLocked(id)).toBe(true);
    locks.onEvent({ t: 'executionStarted', executionId: 'E1', name: 'x', file: 'lock.seq', requestId: 'q' });
    expect(store.isLocked(id)).toBe(true);
    locks.onEvent({ t: 'executionFinished', executionId: 'E1', status: 'Passed', results: [] });
    expect(store.isLocked(id)).toBe(false);
  });
});
