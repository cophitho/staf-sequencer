// Task 30: profiler samples per thread, with lock waits.
import { describe, expect, it } from 'vitest';
import { harness, action, seqCall, sequence, file } from './testkit';
import { summarize } from './profiler';

describe('profiler', () => {
  it('parallel run shows threads and lock waits', async () => {
    const h = harness();
    await h.engine.handle({ t: 'profiler', enabled: true });
    const locked = { lock: { name: 'Shared', lockType: 'useLockName' as const } };
    await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('T1', 'Worker', { mode: 'newThread' }), seqCall('T2', 'Worker', { mode: 'newThread' })]),
      sequence('Worker', [action('Hold', 'sleep:30', locked)]),
    ]));
    const ev = h.events.find((e) => e.t === 'profile');
    expect(ev && ev.t === 'profile').toBe(true);
    const sum = summarize(ev && ev.t === 'profile' ? ev.samples : []);
    const workers = sum.threads.filter((t) => t.samples.some((s) => s.kind === 'step' && s.name === 'Hold'));
    expect(workers).toHaveLength(2);
    const lock = sum.waits.find((w) => w.kind === 'lock' && w.name === 'Shared');
    expect(lock?.count).toBe(2);
    // One worker waited for the other to release the lock.
    expect(lock!.maxMs).toBeGreaterThan(15);
    expect(sum.rows.find((r) => r.kind === 'step' && r.name === 'Hold')?.count).toBe(2);
  });

  it('records nothing while off', async () => {
    const h = harness();
    await h.run(file('t.seq', [sequence('MainSequence', [action('A')])]));
    expect(h.events.some((e) => e.t === 'profile')).toBe(false);
  });
});
