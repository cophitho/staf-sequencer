// End-to-end tests for the clean-room 2-tier STAF Reference Test Framework generator
// and the shipped examples/framework/STAF_Reference_Framework project.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSequenceFile } from '../../files';
import { field } from '../../shared/model/property';
import { harness } from '../../engine/testkit';
import { scaffoldReferenceFramework } from './scaffold';

const SHIPPED_ROOT = resolve(__dirname, '..', '..', '..', 'examples', 'framework', 'STAF_Reference_Framework');

describe('STAF Reference Test Framework', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('generates a complete 2-tier framework and executes MainTest.seq end-to-end', async () => {
    const targetDir = mkdtempSync(join(tmpdir(), 'staf-fw-test-'));
    const mesOutDir = mkdtempSync(join(tmpdir(), 'staf-fw-mes-'));
    dirs.push(targetDir, mesOutDir);

    const res = await scaffoldReferenceFramework({
      targetDir,
      projectName: 'DemoUnit',
      stationId: 'LINE-A-01',
      includeAutomotive: true,
      includeMesPlugin: true,
    });

    expect(existsSync(join(targetDir, '01_Library', '01_HAL', 'hal_power_supply.py'))).toBe(true);
    expect(existsSync(join(targetDir, '01_Library', '01_HAL', 'DeviceConfig.json'))).toBe(true);
    expect(existsSync(join(targetDir, '01_Library', '02_Plugins', 'STAF_MES_TestRun_Plugin.seq'))).toBe(true);
    expect(existsSync(join(targetDir, '01_Library', '03_Public', 'FeatureCalls.json'))).toBe(true);
    expect(existsSync(join(targetDir, '01_Library', '04_OperatorUI', 'ProductionProfile.json'))).toBe(true);
    expect(existsSync(res.envPath)).toBe(true);
    expect(existsSync(res.mainSeqPath)).toBe(true);
    expect(readFileSync(res.envPath, 'utf8')).toContain('StationId = LINE-A-01');

    // Execute generated MainTest.seq with MES output redirected to temp folder
    const { doc } = await readSequenceFile(res.mainSeqPath);
    const main = doc.sequences.find((s) => s.name === 'MainSequence')!;
    const mesStep = main.main.find((s) => s.type === 'STAF_FC_mes_export_testrun')!;
    const outField = field(mesStep.props, 'OutputDir');
    if (outField) outField.value = mesOutDir;

    let sawSimulated = false;
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished' && e.result.simulated) sawSimulated = true;
      },
    });
    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const run = await ex.done;
    expect(run.status).toBe('Passed');
    expect(sawSimulated).toBe(true);

    const mesFiles = readdirSync(mesOutDir).filter((f) => f.endsWith('.json'));
    expect(mesFiles.length).toBe(1);
    const payload = JSON.parse(readFileSync(join(mesOutDir, mesFiles[0]!), 'utf8'));
    expect(payload).toMatchObject({
      schema: 'staf.testrun.v1',
      planGroup: 'ReferenceFramework',
      planName: 'DemoUnit',
      status: 'Passed',
    });

    // Ensure plug-in sequence also round-trips cleanly
    const { doc: pluginDoc } = await readSequenceFile(res.pluginSeqPath!);
    expect(pluginDoc.sequences.map((s) => s.name)).toContain('Model Plugin - UUT Done');
  });

  it('ships a valid ready-to-run SampleECU framework under examples/framework/', async () => {
    if (!existsSync(SHIPPED_ROOT)) {
      await scaffoldReferenceFramework({
        targetDir: SHIPPED_ROOT,
        projectName: 'SampleECU',
        stationId: 'STAF-STATION-01',
        includeAutomotive: true,
        includeMesPlugin: true,
      });
    }
    const mainSeq = join(SHIPPED_ROOT, '02_Projects', 'SampleECU', 'Sequences', 'MainTest.seq');
    const pluginSeq = join(SHIPPED_ROOT, '01_Library', '02_Plugins', 'STAF_MES_TestRun_Plugin.seq');
    expect(existsSync(mainSeq)).toBe(true);
    expect(existsSync(pluginSeq)).toBe(true);
    const { doc } = await readSequenceFile(mainSeq);
    expect(doc.sequences[0]?.name).toBe('MainSequence');
    const { doc: pluginDoc } = await readSequenceFile(pluginSeq);
    expect(pluginDoc.sequences.map((s) => s.name)).toContain('Model Plugin - UUT Done');
  });
});
