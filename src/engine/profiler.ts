// Profiler (Task 30, Types_of_Information_the_Profiler_Records.txt): the engine records step, sequence,
// module, lock and wait samples per thread while the profiler is on and sends them with { t: 'profile' }
// when the execution ends. This turns the samples into what the Profiler window shows: one lane per thread,
// time per step and sequence, and the time threads spent waiting for locks and other synchronization.
import type { ProfileSample } from './contracts';

export interface ProfileRow { name: string; kind: ProfileSample['kind']; count: number; totalMs: number; maxMs: number }
export interface ThreadLane { threadId: number; start: number; end: number; busyMs: number; waitMs: number; samples: ProfileSample[] }
export interface ProfileSummary {
  threads: ThreadLane[];
  /** By (kind, name), heaviest first. */
  rows: ProfileRow[];
  /** Lock and synchronization waits, heaviest first. */
  waits: ProfileRow[];
  wallMs: number;
}

export function summarize(samples: ProfileSample[]): ProfileSummary {
  const lanes = new Map<number, ThreadLane>();
  const rows = new Map<string, ProfileRow>();
  let t0 = Infinity; let t1 = -Infinity;
  for (const s of samples) {
    const d = Math.max(0, s.end - s.start);
    t0 = Math.min(t0, s.start); t1 = Math.max(t1, s.end);
    let lane = lanes.get(s.threadId);
    if (!lane) { lane = { threadId: s.threadId, start: s.start, end: s.end, busyMs: 0, waitMs: 0, samples: [] }; lanes.set(s.threadId, lane); }
    lane.start = Math.min(lane.start, s.start);
    lane.end = Math.max(lane.end, s.end);
    lane.samples.push(s);
    if (s.kind === 'lock' || s.kind === 'wait') lane.waitMs += d;
    else if (s.kind === 'step') lane.busyMs += d;
    const key = `${s.kind}\u0000${s.name}`;
    const r = rows.get(key) ?? { name: s.name, kind: s.kind, count: 0, totalMs: 0, maxMs: 0 };
    r.count++; r.totalMs += d; r.maxMs = Math.max(r.maxMs, d);
    rows.set(key, r);
  }
  const all = [...rows.values()].sort((a, b) => b.totalMs - a.totalMs);
  return {
    threads: [...lanes.values()].sort((a, b) => a.threadId - b.threadId),
    rows: all.filter((r) => r.kind !== 'lock' && r.kind !== 'wait'),
    waits: all.filter((r) => r.kind === 'lock' || r.kind === 'wait'),
    wallMs: samples.length ? t1 - t0 : 0,
  };
}
