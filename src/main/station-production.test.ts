import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UutResult } from '../engine/contracts';
import type { ExecutionView } from '../shared/ipc/station';
import { computeExecutionProgress } from './station-engine';
import { StationMetricsStore } from './station-metrics';
import { StationTaskStore, UiProfileStore, validateBarcode } from './station-tasks';
import { StationCore } from './station-core';
import { SeqDocStore } from '../shared/store/doc-store';
import { newSequence, newSequenceFile } from '../shared/model/factory';
import { container, field } from '../shared/model/property';
import { defaultStationOptions, readStationOptions, writeStationOptions } from '../shared/ipc/editor';
import { UserManager } from './users';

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

function uut(
  serialNumber: string,
  status: UutResult['status'],
  durationMs = 1500,
  failingStep?: string,
  socket?: number,
): UutResult {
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
    ...(socket !== undefined ? { socket } : {}),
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
  it('excludes End markers, computes percent + current step, and preserves partial progress on Terminated', () => {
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

    // Terminated mid-way must NOT report 100%
    v.state = 'Completed';
    v.result = 'Terminated';
    v.endedAt = v.startedAt + 2500;
    const term = computeExecutionProgress(v);
    expect(term.percent).toBe(50);
    expect(term.completedSteps).toBe(2);

    // Normal Passed/Failed completes at 100%
    v.result = 'Passed';
    const done = computeExecutionProgress(v);
    expect(done.percent).toBe(100);
    expect(done.completedSteps).toBe(4);
    expect(done.estimatedRemainingMs).toBeUndefined();
  });
});

describe('StationMetricsStore', () => {
  it('computes unique-unit Final Yield (100%) vs FPY (50%), protects FPY from Error/Terminated/empty serials, and tracks sockets', () => {
    const dir = tempDir('sq-metrics-');
    const store = new StationMetricsStore(dir);

    // UUT 1 passes on first try (Socket 0)
    store.recordUut(uut('SN-001', 'Passed', 1200, undefined, 0), 'task-a');
    // Error & Terminated & empty serial must NOT burn SN-002's first-pass attempt or inflate denominator
    store.recordUut(uut('SN-002', 'Error', 400, 'FixtureComms', 1), 'task-a');
    store.recordUut(uut('', 'Passed', 300), 'task-a');
    // SN-002 now fails on first real test -> FPY 1/2 (50%), then passes on retest -> FPY stays 50%, unique Final Yield becomes 100%
    store.recordUut(uut('SN-002', 'Failed', 1800, 'Check_3V3', 1), 'task-a');
    const view = store.recordUut(uut('SN-002', 'Passed', 1500, undefined, 1), 'task-a');

    expect(view.totalTested).toBe(5);
    expect(view.unserializedCount).toBe(1);
    expect(view.passCount).toBe(3);
    expect(view.failCount).toBe(1);
    expect(view.errorCount).toBe(1);
    expect(view.firstPassCount).toBe(1);
    expect(view.firstPassTotal).toBe(2);
    expect(view.fpyPercent).toBe(50);
    expect(view.finalYieldPercent).toBe(100);
    expect(view.retestCount).toBe(1);
    expect(view.bySocket).toHaveLength(2);
    expect(view.bySocket[0]?.fpyPercent).toBe(100);
    expect(view.bySocket[1]?.fpyPercent).toBe(0);
    expect(view.recentUuts[1]?.failingStep).toBe('Check_3V3');

    // CSV formula-injection neutralization
    store.recordUut(uut('=CMD("calc")', 'Passed', 500), 'task-a');
    const csv = store.toCsv('task-a');
    expect(csv).toContain("'=CMD");
    expect(csv).toContain('SN-001');
    expect(csv).toContain('Check_3V3');

    // Reload from disk verifies atomic persistence
    const reloaded = new StationMetricsStore(dir);
    expect(reloaded.view('task-a').firstPassTotal).toBe(3);

    const afterReset = reloaded.reset('task-a');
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

  it('seeds default UI profiles, sanitizes export paths/HTML, and exports into a dedicated subfolder', () => {
    const dir = tempDir('sq-uiprof-');
    const outDir = tempDir('sq-uiexport-');
    const ui = new UiProfileStore(dir);

    const initial = ui.list();
    expect(initial.length).toBeGreaterThanOrEqual(3);
    const created = ui.save({
      ...initial[0],
      id: 'bad;rm -rf /',
      name: '<script>alert(1)</script>Cell A',
      stationTitle: '<b>Station</b> & Line',
    });

    const dest = ui.exportProject(created.id, outDir);
    expect(dest.startsWith(outDir)).toBe(true);
    expect(dest).not.toBe(outDir);
    expect(existsSync(join(dest, 'profile.stafui.json'))).toBe(true);
    const pkg = readFileSync(join(dest, 'package.json'), 'utf8');
    expect(pkg).not.toContain(';');
    expect(pkg).toContain('--ui-profile=bad-rm-rf');
    const html = readFileSync(join(dest, 'index.html'), 'utf8');
    expect(html).not.toContain('<b>Station</b>');
    expect(html).toContain('&lt;b&gt;Station&lt;/b&gt; &amp; Line');
  });

  it('enforces active StationTask overrides (model, sockets, StationGlobals) at execution start', async () => {
    const dir = tempDir('sq-core-');
    const store = new SeqDocStore();
    const doc = newSequenceFile({ path: join(dir, 'Board.seq'), sequences: [newSequence('MainSequence')] });
    const fileId = store.open(doc, doc.path);

    const users = new UserManager(dir);
    await users.login('administrator', '');

    const sent: unknown[] = [];
    const baseStation = writeStationOptions(
      { stationGlobals: container('StationGlobals'), options: container('StationOptions'), searchDirectories: [], typePalettes: [], modelPath: 'SequentialModel.seq' },
      defaultStationOptions(),
    );
    const core = new StationCore({
      dataDir: dir,
      store,
      users,
      station: () => baseStation,
      engine: { name: 'Mock', simulated: false, send: (r) => { sent.push(r); }, onEvent: () => () => {} },
    });

    const tk = core.tasks.save({
      id: 'task-parallel',
      name: 'Dual Fixture EOL',
      productCode: 'DUAL-2',
      sequenceFile: doc.path!,
      sequence: 'MainSequence',
      entryPoint: 'Test UUTs',
      processModelOverride: 'Parallel',
      numTestSockets: 4,
      enabledSockets: [true, false, true, false],
      stationGlobalsOverrides: { FixtureId: 'BAY-42', LineVoltage: 24 },
    });
    core.tasks.setActive(tk.id);

    core.start({ fileId, sequence: 'MainSequence', entryPoint: 'Test UUTs' });
    expect(sent).toHaveLength(1);
    const req = sent[0] as { modelPath?: string; station?: typeof baseStation };
    expect(req.modelPath).toBe('ParallelModel.seq');
    expect(readStationOptions(req.station!).model.numTestSockets).toBe(4);
    expect(field(req.station!.stationGlobals, 'FixtureId')?.value).toBe('BAY-42');
    expect(field(req.station!.stationGlobals, 'LineVoltage')?.value).toBe(24);
    expect(field(req.station!.options, 'TaskEnabledSockets')?.elements?.map((e) => e.value)).toEqual([true, false, true, false]);
  });
});
