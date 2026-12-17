import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UutResult } from '../engine/contracts';
import type { ExecutionView } from '../shared/ipc/station';
import { computeExecutionProgress } from './station-engine';
import { StationMetricsStore } from './station-metrics';
import { StationTaskStore, UiProfileStore, validateBarcode } from './station-tasks';

const dirs: string[] = [];
function tempDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

function uut(serialNumber: string, status: UutResult['status'], durationMs = 1500, failingStep?: string): UutResult {
  return {
    executionId: 'exec-1',
    serialNumber,
    status,
    startedAt: Date.now() - durationMs,
    durationMs,
    stationId: 'STATION-01',
    loginName: 'operator',
    sequenceFile: 'PowerBoard.seq',
    entryPoint: 'Test UUTs',
    results: failingStep
      ? [
          {
            stepId: 's1',
            stepName: failingStep,
            stepType: 'NumericLimitTest',
            status: status === 'Error' ? 'Error' : 'Failed',
            group: 'Main',
            sequencePath: ['MainSequence'],
            sequenceFile: 'PowerBoard.seq',
            startedAt: Date.now(),
            durationMs,
            simulated: true,
          },
        ]
      : [],
  };
}

describe('computeExecutionProgress', () => {
  it('excludes End markers and computes percent + current step', () => {
    const v: ExecutionView = {
      executionId: 'e1',
      name: 'Test UUTs - MainSequence',
      file: 'Board.seq',
      sequence: 'MainSequence',
      entryPoint: 'Test UUTs',
      state: 'Running',
      startedAt: Date.now() - 2000,
      currentStepId: 's3',
      simulated: true,
      errors: [],
      uuts: [],
      steps: [
        { stepId: 's1', name: 'Init PSU', type: 'Action', group: 'Setup', description: '', depth: 0, status: 'Done' },
        { stepId: 's2', name: 'Rail 5V', type: 'NumericLimitTest', group: 'Main', description: '', depth: 0, status: 'Passed' },
        { stepId: 's3', name: 'Rail 3V3', type: 'NumericLimitTest', group: 'Main', description: '', depth: 0, status: 'Running' },
        { stepId: 's4', name: 'End', type: 'End', group: 'Main', description: '', depth: 0 },
        { stepId: 's5', name: 'Power Off', type: 'Action', group: 'Cleanup', description: '', depth: 0 },
      ],
    };

    const p = computeExecutionProgress(v, 4000);
    expect(p.totalSteps).toBe(4);
    expect(p.completedSteps).toBe(2);
    expect(p.percent).toBe(50);
    expect(p.currentStepName).toBe('Rail 3V3');
    expect(p.currentGroup).toBe('Main');
    expect(p.estimatedRemainingMs).toBeGreaterThanOrEqual(0);

    v.state = 'Completed';
    v.result = 'Passed';
    v.endedAt = v.startedAt + 4000;
    const done = computeExecutionProgress(v);
    expect(done.percent).toBe(100);
    expect(done.completedSteps).toBe(4);
    expect(done.estimatedRemainingMs).toBeUndefined();
  });
});

describe('StationMetricsStore', () => {
  it('computes First Pass Yield separately from retests and persists to disk', () => {
    const dir = tempDir('sq-metrics-');
    const store = new StationMetricsStore(dir);

    // UUT 1 passes on first try
    store.recordUut(uut('SN-001', 'Passed', 1200));
    // UUT 2 fails on first try, then passes on retest -> FPY stays 1/2 (50%), Final Yield becomes 2/3 (66.7%)
    store.recordUut(uut('SN-002', 'Failed', 1800, 'Check_3V3'));
    const view = store.recordUut(uut('SN-002', 'Passed', 1500));

    expect(view.totalTested).toBe(3);
    expect(view.passCount).toBe(2);
    expect(view.failCount).toBe(1);
    expect(view.firstPassCount).toBe(1);
    expect(view.firstPassTotal).toBe(2);
    expect(view.fpyPercent).toBe(50);
    expect(view.finalYieldPercent).toBe(66.7);
    expect(view.retestCount).toBe(1);
    expect(view.recentUuts[1]?.failingStep).toBe('Check_3V3');
    expect(store.avgDurationFor('PowerBoard.seq', 'Test UUTs')).toBe(1500);

    const csv = store.toCsv();
    expect(csv).toContain('SN-001');
    expect(csv).toContain('Check_3V3');

    // Reload from disk verifies persistence
    const reloaded = new StationMetricsStore(dir);
    expect(reloaded.view().firstPassTotal).toBe(2);

    const afterReset = reloaded.reset();
    expect(afterReset.totalTested).toBe(0);
    expect(afterReset.fpyPercent).toBe(0);
  });
});

describe('StationTaskStore & UiProfileStore', () => {
  it('manages station tasks and validates barcode regex', () => {
    const dir = tempDir('sq-tasks-');
    const tasks = new StationTaskStore(dir);

    const saved = tasks.save({
      id: 'task-psu',
      name: 'Power Supply EOL',
      productCode: 'PSU-48V',
      sequenceFile: 'C:/tests/psu.seq',
      sequence: 'MainSequence',
      entryPoint: 'Test UUTs',
      barcodeRegex: '^PSU-[0-9]{4}$',
      targetLotQty: 50,
    });

    tasks.setActive(saved.id);
    expect(tasks.activeTaskId()).toBe('task-psu');
    expect(tasks.list()).toHaveLength(1);
    expect(validateBarcode(saved, 'PSU-1234').ok).toBe(true);
    expect(validateBarcode(saved, 'BAD-99').ok).toBe(false);

    tasks.delete(saved.id);
    expect(tasks.activeTaskId()).toBeNull();
    expect(tasks.list()).toHaveLength(0);
  });

  it('seeds default UI profiles, saves custom edits, and exports bundle files', () => {
    const dir = tempDir('sq-uiprof-');
    const outDir = tempDir('sq-uiexport-');
    const ui = new UiProfileStore(dir);

    const initial = ui.list();
    expect(initial.length).toBeGreaterThanOrEqual(3);
    const created = ui.save({
      ...initial[0],
      id: 'custom-cell-a',
      name: 'Cell A Line UI',
      stationTitle: 'Cell A Station',
    });

    expect(ui.get('custom-cell-a')?.stationTitle).toBe('Cell A Station');

    const dest = ui.exportProject(created.id, outDir);
    expect(existsSync(join(dest, 'profile.stafui.json'))).toBe(true);
    expect(existsSync(join(dest, 'index.html'))).toBe(true);
    expect(existsSync(join(dest, 'package.json'))).toBe(true);
    expect(existsSync(join(dest, 'README.md'))).toBe(true);
    expect(readFileSync(join(dest, 'package.json'), 'utf8')).toContain('--ui-profile=custom-cell-a');
  });
});
