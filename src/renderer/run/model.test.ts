import { describe, expect, it } from 'vitest';
import type { EngineEvent, ResultRecord } from '../../engine/contracts';
import { cellKey, closeCompleted, emptyRun, ingest, reportUuts, runningCount, seqKeyOf, tilesOf, type RunState } from './model';

const F = '/t/Board.seq';
const rec = (stepId: string, status: ResultRecord['status'], over: Partial<ResultRecord> = {}): ResultRecord => ({
  stepId, stepName: stepId.toUpperCase(), stepType: 'Action', status, sequencePath: ['MainSequence'], sequenceFile: F, group: 'Main', simulated: false,
  startedAt: 1000, durationMs: 5, ...over,
} as ResultRecord);
const run = (evs: EngineEvent[], s: RunState = emptyRun()) => evs.reduce(ingest, s);
const started = (stepId: string, sequence = 'MainSequence'): EngineEvent => ({ t: 'stepStarted', executionId: 'E1', threadId: 1, stepId, sequence, file: F });
const finished = (r: ResultRecord): EngineEvent => ({ t: 'stepFinished', executionId: 'E1', threadId: 1, result: r });

describe('execution window state', () => {
  it('statuses come from step results and the arrow follows the running step', () => {
    const key = seqKeyOf(F, 'MainSequence');
    let s = run([{ t: 'executionStarted', executionId: 'E1', name: 'MainSequence', file: F }, started('a')]);
    expect(s.active).toBe('E1');
    expect(s.execs.E1.current).toEqual({ seqKey: key, stepId: 'a', threadId: 1 });
    expect(runningCount(s)).toBe(1);
    s = run([finished(rec('a', 'Passed')), started('b')], s);
    expect(s.execs.E1.cells[cellKey(key, 'a')].status).toBe('Passed');
    expect(s.execs.E1.current?.stepId).toBe('b');
    s = run([finished(rec('b', 'Failed')), { t: 'executionFinished', executionId: 'E1', status: 'Failed', results: [rec('a', 'Passed'), rec('b', 'Failed')] }], s);
    expect(s.execs.E1).toMatchObject({ state: 'Completed', result: 'Failed', current: undefined });
    expect(s.execs.E1.seqRows[key]).toEqual(['a', 'b']);
    expect(runningCount(s)).toBe(0);
    // No model: the report is the execution's records, timed by the records.
    expect(reportUuts(s, 'E1')[0]).toMatchObject({ status: 'Failed', startedAt: 1000, durationMs: 5 });
    expect(closeCompleted(s).order).toEqual([]);
  });

  it('a new call of a sequence clears its status cells; returning moves the arrow back to the call step', () => {
    const main = seqKeyOf(F, 'MainSequence'), sub = seqKeyOf(F, 'Sub');
    let s = run([{ t: 'executionStarted', executionId: 'E1', name: 'x', file: F }, started('call'), started('s1', 'Sub'),
      finished(rec('s1', 'Passed', { sequencePath: ['MainSequence', 'Sub'] }))]);
    expect(s.execs.E1.current).toMatchObject({ seqKey: sub, stepId: 's1' });
    s = run([finished(rec('call', 'Passed'))], s);
    expect(s.execs.E1.current).toMatchObject({ seqKey: main, stepId: 'call' });
    s = run([started('s1', 'Sub')], s);
    expect(s.execs.E1.cells[cellKey(sub, 's1')]).toBeUndefined();
  });

  it('parallel sockets tile under their controller; pause, dialogs, output', () => {
    let s = run([
      { t: 'executionStarted', executionId: 'C', name: 'Test UUTs', file: F },
      { t: 'executionStarted', executionId: 'S1', name: 'Test Socket 1', file: F, socket: 1, parentId: 'C' },
      { t: 'executionStarted', executionId: 'S0', name: 'Test Socket 0', file: F, socket: 0, parentId: 'C' },
      { t: 'paused', executionId: 'S0', threadId: 3, stepId: 'a', reason: 'breakpoint' },
      { t: 'dialog', executionId: 'S1', dialogId: 'd1', kind: 'uutInfo', payload: {} },
      { t: 'output', message: 'hello', severity: 'warning' },
    ]);
    expect(s.active).toBe('C');
    expect(tilesOf(s, 'C').map((e) => e.id)).toEqual(['C', 'S0', 'S1']);
    expect(s.execs.S0.state).toBe('Paused');
    expect(s.dialogs.map((d) => d.dialogId)).toEqual(['d1']);
    expect(s.output.at(-1)).toMatchObject({ message: 'hello', severity: 'warning' });
    s = run([{ t: 'executionFinished', executionId: 'S1', status: 'Passed', results: [] }], s);
    expect(s.dialogs).toEqual([]);
    expect(runningCount(s)).toBe(1);
  });
});
