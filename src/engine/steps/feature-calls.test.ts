// End-to-end tests for STAF Feature Calls (built-in HAL, Automotive, MES TestRun export, and custom calls).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { field } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import {
  BUILTIN_FEATURE_CALLS,
  featureCallStepTypeId,
  listFeatureCalls,
  replaceCustomFeatureCalls,
} from '../../shared/steps/feature-calls';
import { file, harness, num, sequence } from '../testkit';

function makeFcStep(type: string, name: string, values: Record<string, string | number | boolean>) {
  const s = getStepType(type)!.create(name);
  for (const [k, v] of Object.entries(values)) {
    const f = field(s.props, k);
    if (f) f.value = v;
  }
  return s;
}

describe('feature calls', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    replaceCustomFeatureCalls([]);
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  it('registers all 6 built-in Feature Calls in the catalog under Feature Calls', () => {
    expect(BUILTIN_FEATURE_CALLS.length).toBe(6);
    for (const fc of BUILTIN_FEATURE_CALLS) {
      const def = getStepType(featureCallStepTypeId(fc.id));
      expect(def?.category).toBe('Feature Calls');
      expect(def?.editTabs).toContain('Feature Call');
    }
  });

  it('executes built-in HAL, Automotive, and MES TestRun export calls with simulated provenance', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'staf-fc-mes-'));
    tempDirs.push(outDir);

    const records: { stepName: string; status: string; simulated: boolean; reportText?: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') {
          records.push({ stepName: e.result.stepName, status: e.result.status, simulated: e.result.simulated, reportText: e.result.reportText });
        }
      },
    });
    const doc = file('fc-suite.seq', [
      sequence('MainSequence', [
        makeFcStep('STAF_FC_hal_psu_set', 'PSU On', { Resource: 'SIM::PSU', Voltage: 5.0, CurrentLimit: 1.5, OutputEnable: true }),
        makeFcStep('STAF_FC_hal_switch_route', 'Switch Connect', { Device: 'SIM::SWITCH', ChannelA: 'ch0', ChannelB: 'com0', Action: 'Connect' }),
        makeFcStep('STAF_FC_hal_dmm_measure', 'DMM Read', { Resource: 'SIM::DMM', Function: 'DCV', Destination: 'Locals.MeasuredV' }),
        makeFcStep('STAF_CanInit', 'CAN Open', { SessionName: 'CAN0', Interface: 'SIM::CAN0', Bitrate: 500000, CanFd: false }),
        makeFcStep('STAF_FC_auto_uds_read_did', 'UDS VIN', { SessionName: 'CAN0', TxId: '0x7E0', RxId: '0x7E8', Did: '0xF190' }),
        makeFcStep('STAF_XcpCommand', 'XCP Connect', { SessionName: 'CAN0', Operation: 'Connect' }),
        makeFcStep('STAF_FC_auto_xcp_read', 'XCP Read', { SessionName: 'CAN0', AddressHex: '0x08001000', DataType: 'float32' }),
        makeFcStep('STAF_CanClose', 'CAN Close', { SessionName: 'CAN0' }),
        makeFcStep('STAF_FC_mes_export_testrun', 'MES JSON', {
          OutputDir: outDir, Format: 'json', PlanGroup: 'Lab', PlanName: 'FcSuite', SerialNumber: 'SN-FC-01', Status: 'Passed',
        }),
        makeFcStep('STAF_FC_mes_export_testrun', 'MES XML', {
          OutputDir: outDir, Format: 'xml', PlanGroup: 'Lab', PlanName: 'FcSuite', SerialNumber: 'SN-FC-02', Status: 'Passed',
        }),
      ], { locals: [num('MeasuredV', 0)] }),
    ]);

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const res = await ex.done;
    expect(res.status).toBe('Passed');
    expect(records.find((r) => r.stepName === 'PSU On')?.simulated).toBe(true);
    expect(records.find((r) => r.stepName === 'DMM Read')?.simulated).toBe(true);
    expect(records.find((r) => r.stepName === 'UDS VIN')?.simulated).toBe(true);
    expect(records.find((r) => r.stepName === 'XCP Read')?.simulated).toBe(true);

    const exported = readdirSync(outDir).sort();
    expect(exported.length).toBe(2);
    const jsonFile = exported.find((f) => f.endsWith('.json'))!;
    const xmlFile = exported.find((f) => f.endsWith('.xml'))!;
    const parsed = JSON.parse(readFileSync(join(outDir, jsonFile), 'utf8'));
    expect(parsed).toMatchObject({
      schema: 'staf.testrun.v1',
      planGroup: 'Lab',
      planName: 'FcSuite',
      serialNumber: 'SN-FC-01',
      status: 'Passed',
    });
    expect(readFileSync(join(outDir, xmlFile), 'utf8')).toContain('<TestRun schema="staf.testrun.v1"');
  });

  it('registers and executes custom user-defined Feature Calls', async () => {
    replaceCustomFeatureCalls([{
      id: 'chamber_set',
      name: 'Lab: Chamber Set Temp',
      category: 'Environmental',
      description: 'Sets thermal chamber temperature.',
      kind: 'python',
      targetPath: 'chamber.py',
      entry: 'set_temp',
      params: [{ name: 'SetpointC', type: 'number', defaultValue: 25 }],
    }]);

    expect(listFeatureCalls().some((c) => c.id === 'chamber_set')).toBe(true);
    const stepType = featureCallStepTypeId('chamber_set');
    const records: { stepName: string; simulated: boolean; reportText?: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') {
          records.push({ stepName: e.result.stepName, simulated: e.result.simulated, reportText: e.result.reportText });
        }
      },
    });
    const doc = file('fc-custom.seq', [
      sequence('MainSequence', [makeFcStep(stepType, 'Heat Chamber', { SetpointC: 85 })]),
    ]);

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const res = await ex.done;
    expect(res.status).toBe('Passed');
    const rec = records.find((r) => r.stepName === 'Heat Chamber');
    expect(rec?.simulated).toBe(true);
    expect(rec?.reportText).toContain('chamber.py');
  });
});
