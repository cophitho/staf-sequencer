import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { instantiate, PluginRegistry, type PluginContext as EngineCtx } from '../engine/plugins';
import { sampleUut } from './__fixtures__/uut';
import { registerWithEngine, setPluginHost, toEngineConfig } from './engine-plugins';
import { newInstance, type PluginOutput } from './plugins';
import { defaultReportOptions } from './report/options';
import { generateXml } from './report/xml';

describe('engine plug-in bridge', () => {
  it('the engine model drives our report and offline plug-ins through its registry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-eng-'));
    const out: PluginOutput[] = [];
    setPluginHost({ tempDir: dir, emit: (o) => out.push(o) });
    const reg = new PluginRegistry();
    registerWithEngine(reg);
    expect(reg.list().map((f) => f.name).sort()).toEqual(['Database', 'OfflineResults', 'Report']);

    const opts = { ...defaultReportOptions(), format: 'xml' as const, path: { ...defaultReportOptions().path, directory: 'specific' as const, specificDirectory: dir } };
    const cfg = toEngineConfig({ name: 'x', purpose: 'inline', instances: [
      newInstance('report', { id: 'rep', options: opts }),
      newInstance('offline', { id: 'off', options: { directory: join(dir, 'inbox') } }),
      newInstance('database', { id: 'db', enabled: false }),
    ] });
    expect(cfg.instances.map((i) => [i.plugin, i.enabled, i.onTheFly])).toEqual([['Report', true, false], ['OfflineResults', true, false], ['Database', false, false]]);
    const warn: string[] = [];
    const insts = instantiate(reg, cfg, (m) => warn.push(m));
    expect(insts.map((i) => i.name)).toEqual(['Report', 'OfflineResults']);

    // The call order of the engine's Sequential model (src/engine/models.ts).
    const uut = sampleUut();
    const ctx: EngineCtx = {
      executionId: uut.executionId, threadType: 'sequential', numSockets: 1, modelName: 'SequentialModel.seq', clientPath: uut.sequenceFile,
      stationId: uut.stationId, loginName: uut.loginName, entryPoint: 'Test UUTs', data: {},
    };
    for (const i of insts) await i.plugin.begin?.(ctx);
    for (const i of insts) await i.plugin.preUUT?.(ctx, { serialNumber: uut.serialNumber, uutIndex: 0 });
    for (const i of insts) await i.plugin.uutStart?.(ctx, { serialNumber: uut.serialNumber, uutIndex: 0 });
    for (const i of insts) await i.plugin.uutDone?.(ctx, uut);
    for (const i of insts) await i.plugin.postUUT?.(ctx, uut);
    for (const i of insts) await i.plugin.end?.(ctx);

    const report = out.find((o) => o.t === 'report');
    expect(report).toBeDefined();
    const xml = readFileSync((report as { path: string }).path, 'utf8');
    expect(xml).toBe(generateXml([uut], opts, 'horizontal.xsl'));
    expect(readdirSync(join(dir, 'inbox'))).toHaveLength(1);
  });
});
