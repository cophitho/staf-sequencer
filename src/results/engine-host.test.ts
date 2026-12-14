import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineEvent, UutResult } from '../engine/contracts';
import { action, fakeAdapter, sequence } from '../engine/testkit';
import { newSequenceFile } from '../shared/model/factory';
import { LocalEngineHost } from './engine-host';
import { setPluginHost, toEngineConfig } from './engine-plugins';
import { newInstance, type PluginOutput } from './plugins';
import { readReportText } from './read-report';
import { defaultReportOptions } from './report/options';
import { generateXml } from './report/xml';

describe('local engine host', () => {
  it('Test UUTs on the real engine writes a report equal to the UUT results the engine sent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-host-'));
    const out: PluginOutput[] = [];
    setPluginHost({ tempDir: dir, emit: (o) => out.push(o) });
    const host = new LocalEngineHost({ adapters: [fakeAdapter([])] });
    const events: EngineEvent[] = [];
    const serials = ['A100', 'A101'];
    host.onEvent((e) => {
      events.push(e);
      if (e.t === 'dialog' && e.kind === 'uutInfo') void host.send({ t: 'dialogReply', dialogId: e.dialogId, value: { serialNumber: serials.shift() ?? null } });
    });
    const opts = { ...defaultReportOptions(), format: 'xml' as const, path: { ...defaultReportOptions().path, directory: 'specific' as const, specificDirectory: dir } };
    await host.send({ t: 'setResultProcessing', config: toEngineConfig({ name: 'x', purpose: 'inline', instances: [newInstance('report', { id: 'rep', options: opts })] }) });
    const file = newSequenceFile({ path: join(dir, 'Board.seq'), sequences: [sequence('MainSequence', [action('Power On'), action('Check Rail', 'out:5')])] });
    await host.send({ t: 'start', file, sequence: 'MainSequence', entryPoint: 'Test UUTs' });
    await host.idle();
    for (let i = 0; i < 50 && !events.some((e) => e.t === 'executionFinished' && !('parentId' in e && e.parentId)); i++) await new Promise((r) => setTimeout(r, 20));

    const uuts = events.filter((e): e is Extract<EngineEvent, { t: 'uutDone' }> => e.t === 'uutDone').map((e) => e.uut as UutResult);
    expect(uuts.map((u) => u.serialNumber)).toEqual(['A100', 'A101']);
    expect(events.filter((e) => e.t === 'uutStarted')).toHaveLength(2);
    const report = out.find((o) => o.t === 'report') as { path: string } | undefined;
    expect(report, JSON.stringify(out)).toBeDefined();
    const xml = readFileSync(report!.path, 'utf8');
    expect(xml).toBe(generateXml(uuts, opts, 'horizontal.xsl'));
    // Values in the file are the engine's: read them back.
    const read = readReportText(xml, report!.path);
    expect(read.uutSerialNumber).toBe('A100');
  });
});
