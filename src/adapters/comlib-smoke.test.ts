// Real Windows end-to-end smoke test against ComLIB.dll (.NET Framework 4.8 + ComLIB.xml).
// Skips automatically when ComLIB.dll is not present (e.g. GitHub Actions CI runners).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { inspectDotNet } from '../main/module-inspect';
import { DotNetAdapter } from './dotnet';
import { runModuleCall } from './framework';
import { fakeStep, refP, strP, type FakeStep } from './testing';
import { writeReportFile } from '../results/report/plugin';
import { defaultReportOptions } from '../results/report/options';
import type { ResultRecord, UutResult } from '../engine/contracts';
import type { ModuleParam } from '../shared/model/doc';
import type { PropertyObject } from '../shared/model/property';

const COMLIB_PATH = 'C:\\Users\\Alex\\Documents\\Code\\CanTools\\02_CanSimulation\\X-Core\\bin\\Debug\\ReleaseSW\\ComLIB.dll';
const HAS_COMLIB = process.platform === 'win32' && existsSync(COMLIB_PATH);

const net = new DotNetAdapter();
const tempDirs: string[] = [];

afterAll(() => {
  net.disposeAll();
  for (const d of tempDirs) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

const local = (sx: FakeStep, name: string): PropertyObject =>
  sx.ctx.fields![0].fields!.find((f) => f.name === name)!;

const p = (name: string, valueExpr: string, direction: ModuleParam['direction'] = 'in', type?: string): ModuleParam =>
  ({ name, valueExpr, direction, ...(type ? { type } : {}) });

describe.skipIf(!HAS_COMLIB)('ComLIB.dll real Windows smoke test (.NET Framework 4.8)', () => {
  it('reflects classes, inherited members, and sibling ComLIB.xml documentation', async () => {
    const info = await inspectDotNet({ path: COMLIB_PATH });
    expect(info.ok).toBe(true);
    expect(info.types.length).toBeGreaterThanOrEqual(100);
    expect(info.targetFramework).toContain('.NET Framework');

    const planType = info.types.find((c) => c.name === 'ComLIB.Automation.AutomationInitializationPlan');
    const mgrType = info.types.find((c) => c.name === 'ComLIB.Automation.AutomationManager');
    expect(planType).toBeDefined();
    expect(mgrType).toBeDefined();
    expect(mgrType?.doc || planType?.doc).toBeTruthy();

    const j2534 = info.types.find((c) => c.name === 'ComLIB.Adapters.J2534CanAdapter');
    if (j2534) {
      expect(j2534.members.length).toBeGreaterThan(20);
    }
  }, 30_000);

  it('instantiates ComLIB objects, invokes methods via bin-fx, and writes an HTML report', async () => {
    const t0 = Date.now();
    const runNet = async (sx: FakeStep): Promise<FakeStep> => {
      await runModuleCall(sx, () => net);
      return sx;
    };

    // Step 1: Create ComLIB.Automation.AutomationInitializationPlan
    const s1 = await runNet(fakeStep({
      adapter: 'DotNet',
      path: COMLIB_PATH,
      className: 'ComLIB.Automation.AutomationInitializationPlan',
      member: '.ctor',
      params: [p('return', 'Locals.Plan', 'return', 'ComLIB.Automation.AutomationInitializationPlan')],
      extra: { memberKind: 'constructor' },
    }, { locals: [refP('Plan')] }));
    expect(local(s1, 'Plan').value).toBeTruthy();
    const planHandle = local(s1, 'Plan');

    // Step 2: Create ComLIB.Automation.AutomationManager (parameterless ctor)
    const s2 = await runNet(fakeStep({
      adapter: 'DotNet',
      path: COMLIB_PATH,
      className: 'ComLIB.Automation.AutomationManager',
      member: '.ctor',
      params: [p('return', 'Locals.Mgr', 'return', 'ComLIB.Automation.AutomationManager')],
      extra: { memberKind: 'constructor' },
    }, { locals: [refP('Mgr')] }));
    expect(local(s2, 'Mgr').value).toBeTruthy();
    const mgrHandle = local(s2, 'Mgr');

    // Step 3: Invoke ToString() on AutomationInitializationPlan handle
    const s3 = await runNet(fakeStep({
      adapter: 'DotNet',
      path: COMLIB_PATH,
      className: 'ComLIB.Automation.AutomationInitializationPlan',
      member: 'ToString',
      params: [p('return', 'Locals.PlanText', 'return', 'string')],
      extra: { instance: 'Locals.Plan', memberKind: 'method', static: false },
    }, { locals: [planHandle, strP('PlanText', '')] }));
    const planText = String(local(s3, 'PlanText').value ?? '');
    expect(planText).toContain('AutomationInitializationPlan');

    // Step 4: Invoke ToString() on AutomationManager handle
    const s4 = await runNet(fakeStep({
      adapter: 'DotNet',
      path: COMLIB_PATH,
      className: 'ComLIB.Automation.AutomationManager',
      member: 'ToString',
      params: [p('return', 'Locals.MgrText', 'return', 'string')],
      extra: { instance: 'Locals.Mgr', memberKind: 'method', static: false },
    }, { locals: [mgrHandle, strP('MgrText', '')] }));
    expect(String(local(s4, 'MgrText').value ?? '')).toContain('AutomationManager');

    // Step 5: Generate real HTML report
    const results: ResultRecord[] = [
      { stepId: '1', stepName: 'Create AutomationInitializationPlan', stepType: 'Action', group: 'Main', status: 'Done', startedAt: t0, durationMs: 10, sequencePath: ['MainSequence'], sequenceFile: 'ComLIB_Smoke.seq', measurements: [], simulated: false },
      { stepId: '2', stepName: 'Create AutomationManager', stepType: 'Action', group: 'Main', status: 'Done', startedAt: t0 + 10, durationMs: 10, sequencePath: ['MainSequence'], sequenceFile: 'ComLIB_Smoke.seq', measurements: [], simulated: false },
      { stepId: '3', stepName: 'Plan.ToString()', stepType: 'StringValueTest', group: 'Main', status: 'Passed', startedAt: t0 + 20, durationMs: 5, sequencePath: ['MainSequence'], sequenceFile: 'ComLIB_Smoke.seq', reportText: planText, measurements: [], simulated: false },
      { stepId: '4', stepName: 'Mgr.ToString()', stepType: 'StringValueTest', group: 'Main', status: 'Passed', startedAt: t0 + 25, durationMs: 5, sequencePath: ['MainSequence'], sequenceFile: 'ComLIB_Smoke.seq', measurements: [], simulated: false },
    ];
    const uut: UutResult = {
      executionId: 'comlib-smoke-1',
      serialNumber: 'COMLIB-SMOKE-001',
      status: 'Passed',
      startedAt: t0,
      durationMs: Math.max(1, Date.now() - t0),
      stationId: 'WIN-BENCH',
      loginName: 'smoke',
      sequenceFile: 'ComLIB_Smoke.seq',
      entryPoint: 'Single Pass',
      results,
    };
    const dir = mkdtempSync(join(tmpdir(), 'staf-comlib-smoke-'));
    tempDirs.push(dir);
    const reportPath = join(dir, 'ComLIB_Smoke.html');
    const written = await writeReportFile(reportPath, [uut], { ...defaultReportOptions(), format: 'html' });
    expect(existsSync(written.path)).toBe(true);
    const html = readFileSync(written.path, 'utf8');
    expect(html).toContain('COMLIB-SMOKE-001');
    expect(html).toContain('Create AutomationInitializationPlan');
    expect(html).toContain('AutomationManager');
  }, 45_000);
});
