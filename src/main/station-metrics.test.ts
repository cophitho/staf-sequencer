// Tests for configurable production shift schedules and overnight shift rollover (Issue #4).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UutResult } from '../engine/contracts';
import { defaultStationOptions, readStationOptions, writeStationOptions } from '../shared/ipc/editor';
import type { StationDoc } from '../shared/model/doc';
import type { ShiftScheduleConfig } from '../shared/ipc/station';
import { container } from '../shared/model/property';
import { localShiftDate, resolveActiveShift, StationMetricsStore } from './station-metrics';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    try { rmSync(dirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'staf-shifts-'));
  dirs.push(d);
  return d;
}

function uut(serialNumber: string, status: UutResult['status'], durationMs = 1000): UutResult {
  return {
    executionId: 'E1',
    serialNumber,
    status,
    startedAt: Date.now(),
    durationMs,
    stationId: 'ST-1',
    loginName: 'op',
    sequenceFile: 'demo.seq',
    entryPoint: 'Test UUTs',
    results: [],
  };
}

function at(year: number, month1: number, day: number, hour: number, minute: number): number {
  return new Date(year, month1 - 1, day, hour, minute, 0, 0).getTime();
}

const THREE_SHIFTS: ShiftScheduleConfig = {
  mode: 'shifts',
  shifts: [
    { id: 'shift1', name: 'Shift 1 (Day)', startTime: '06:00', endTime: '14:00' },
    { id: 'shift2', name: 'Shift 2 (Swing)', startTime: '14:00', endTime: '22:00' },
    { id: 'shift3', name: 'Shift 3 (Night)', startTime: '22:00', endTime: '06:00' },
  ],
};

describe('Configurable production shifts (FPY / UPH)', () => {
  it('keeps calendar-day behavior by default', () => {
    const t = at(2026, 12, 30, 15, 30);
    const active = resolveActiveShift(t, { mode: 'calendar', shifts: THREE_SHIFTS.shifts });
    expect(active.key).toBe(localShiftDate(t));
    expect(active.name).toBe('2026-12-30');
  });

  it('resolves daytime shifts and handles overnight Shift 3 crossing midnight', () => {
    const d1Morning = at(2026, 12, 30, 8, 0);
    const d1Swing = at(2026, 12, 30, 15, 0);
    const d1Night = at(2026, 12, 30, 23, 30);
    const d2AfterMidnight = at(2026, 12, 31, 1, 30);
    const d2Morning = at(2026, 12, 31, 6, 1);

    expect(resolveActiveShift(d1Morning, THREE_SHIFTS)).toMatchObject({ key: '2026-12-30:shift1', name: 'Shift 1 (Day)' });
    expect(resolveActiveShift(d1Swing, THREE_SHIFTS)).toMatchObject({ key: '2026-12-30:shift2', name: 'Shift 2 (Swing)' });
    expect(resolveActiveShift(d1Night, THREE_SHIFTS)).toMatchObject({ key: '2026-12-30:shift3', name: 'Shift 3 (Night)' });
    // After midnight at 01:30 must still belong to 2026-12-30:shift3!
    expect(resolveActiveShift(d2AfterMidnight, THREE_SHIFTS)).toMatchObject({ key: '2026-12-30:shift3', name: 'Shift 3 (Night)' });
    // At 06:01 next day it rolls into 2026-12-31:shift1
    expect(resolveActiveShift(d2Morning, THREE_SHIFTS)).toMatchObject({ key: '2026-12-31:shift1', name: 'Shift 1 (Day)' });
  });

  it('accumulates overnight Shift 3 metrics across midnight and resets at next shift start', () => {
    const store = new StationMetricsStore(tempDir(), THREE_SHIFTS);
    const tNight = at(2026, 12, 30, 23, 30);
    const tAfterMid = at(2026, 12, 31, 1, 30);
    const tNextDay = at(2026, 12, 31, 6, 1);

    store.recordUut(uut('SN-1', 'Passed'), null, false, tNight);
    const afterMid = store.recordUut(uut('SN-2', 'Failed'), null, false, tAfterMid);
    expect(afterMid.shiftKey).toBe('2026-12-30:shift3');
    expect(afterMid.shiftName).toBe('Shift 3 (Night)');
    expect(afterMid.totalTested).toBe(2);
    expect(afterMid.passCount).toBe(1);
    expect(afterMid.failCount).toBe(1);
    expect(afterMid.fpyPercent).toBe(50);

    const nextShift = store.view(null, false, tNextDay);
    expect(nextShift.shiftKey).toBe('2026-12-31:shift1');
    expect(nextShift.totalTested).toBe(0);
    expect(nextShift.passCount).toBe(0);
  });

  it('round-trips shifts schedule through StationOptions read/write', () => {
    const doc: StationDoc = {
      modelPath: 'SequentialModel.seq',
      stationGlobals: container('StationGlobals', []),
      options: container('StationOptions', []),
      searchDirectories: [],
      typePalettes: [],
    };
    const opts = defaultStationOptions();
    opts.shifts = THREE_SHIFTS;
    const saved = writeStationOptions(doc, opts);
    const read = readStationOptions(saved);
    expect(read.shifts).toEqual(THREE_SHIFTS);
  });
});
