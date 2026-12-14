import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineEvent, ResultRecord } from '../../engine/contracts';
import { sampleUut, passingUut } from '../__fixtures__/uut';
import { compileFilter } from '../filter';
import { failureChain, walk } from '../model';
import { readReportFile, readReportText } from '../read-report';
import { ResultProcessor, newInstance, type PluginContext, type ResultProcessingConfig } from '../plugins';
import { generateAtml } from './atml';
import { generateHtml, renderUutBody } from './html';
import { defaultReportOptions, reportFilePath } from './options';
import './plugin';
import { generateText } from './text';
import { generateXml } from './xml';

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Every measurement value in execution order, as the result list holds it. */
function recordedValues(results: ResultRecord[]): string[] {
  const out: string[] = [];
  for (const { rec } of walk(results)) for (const m of rec.measurements ?? []) out.push(String(m.value));
  return out;
}

describe('reports', () => {
  it('report values equal ResultList exactly', () => {
    const uut = sampleUut();
    const want = recordedValues(uut.results);
    expect(want).toContain('0.30000000000000004');

    // HTML: the measurement cells, in order.
    const html = generateHtml([uut]);
    const htmlVals = [...html.matchAll(/<span class="sqr-mv">([\s\S]*?)<\/span>/g)].map((m) => unesc(m[1]));
    expect(htmlVals).toEqual(want);

    // XML: read back with the report reader; single and multiple measurements.
    const xml = readReportText(generateXml([uut]), 'r.xml');
    const xmlVals = xml.results!.flatMap((s) => (s.measurements ? s.measurements.map((m) => m.value!) : s.value !== undefined && s.type !== 'PassFailTest' ? [s.value] : []));
    expect(xmlVals).toEqual(want);
    // Limits are the recorded ones too.
    const ram = xml.results!.find((s) => s.step === 'RAM Test')!;
    expect(ram.limits).toBe('1.5 <= x <= 3.3 V (GELE)');
    expect(ram.simulated).toBe(true);
    expect(xml.overall).toBe('Failed');

    // ATML: first datum of each test.
    const atml = readReportText(generateAtml([uut]), 'r.xml');
    expect(atml.format).toBe('ATML');
    const atmlVals = atml.results!.filter((s) => s.value !== undefined && s.step !== 'Powerup Test' && s.step !== 'Cache Test').map((s) => s.value);
    expect(atmlVals).toEqual(['5', '0.30000000000000004', '3.3000000000000003', 'v2.1 <beta> & "rc"']);
    expect(atml.results!.find((s) => s.step === 'FPU Test')!.status).toBe('Error');
    expect(atml.overall).toBe('Failed');

    // Text: one Measurement line per single-measurement step.
    const txt = generateText([uut]);
    for (const v of ['5', '0.30000000000000004', '3.3000000000000003', '5.01', 'v2.1 <beta> & "rc"']) expect(txt).toContain(v);
    // Every status in the result list appears with its step.
    for (const { rec } of walk(uut.results)) expect(txt).toMatch(new RegExp(`${rec.stepName}\\s+${rec.status}`));
  });

  it('labels simulated values in every format', () => {
    const uut = sampleUut();
    expect(generateHtml([uut])).toContain('<span class="sqr-simtag">Simulated</span>');
    expect(generateText([uut])).toContain('[Simulated]');
    expect(generateXml([uut])).toContain('<Prop Name="Simulated" Type="Boolean" Flags="0x0">');
    expect(generateAtml([uut])).toContain('<ts:Simulated>true</ts:Simulated>');
  });

  it('failure chain lists the first failing step path', () => {
    const uut = sampleUut();
    const chain = failureChain(uut);
    expect(chain.map((c) => c.stepName)).toEqual(['RAM Test', 'CPU Test']);
    expect(chain[0].sequence).toBe('CPU Test');
    expect(chain[1].sequence).toBe('MainSequence');
    expect(chain[0].anchor).toBe('r-3-1');
    const html = renderUutBody(uut);
    expect(html).toContain('<caption>Failure Chain</caption>');
    expect(html).toContain('<a href="#r-3-1">RAM Test</a>');
    expect(html).toContain('id="r-3-1"');
    expect(generateText([uut])).toMatch(/Failure Chain:\n {2}Step: RAM Test {2}Sequence: CPU Test/);
    expect(failureChain(passingUut())).toEqual([]);
  });

  it('reads a TestStand XML report', async () => {
    const r = await readReportFile(join(__dirname, '../__fixtures__/teststand-report.xml'));
    expect(r.format).toBe('TestStand XML');
    expect(r.overall).toBe('Failed');
    expect(r.uutSerialNumber).toBe('A1B2C3');
    expect(r.stationID).toBe('LAB-PC-04');
    expect(r.results!.map((s) => [s.step, s.status])).toEqual([
      ['Powerup Test', 'Passed'], ['Video Test', 'Passed'], ['CPU Test', 'Failed'], ['RAM Test', 'Failed'], ['Init DMM', 'Error'], ['Firmware', 'Passed'],
    ]);
    expect(r.results![1]).toMatchObject({ value: '5', limits: '0 < x < 10 microseconds (GTLT)', type: 'NumericLimitTest' });
    expect(r.results![4].error).toBe('Instrument not found & timed out');
    expect(r.results![5].value).toBe('FW 2.1');
  });

  it('reads HTML reports as text', () => {
    const r = readReportText(generateHtml([sampleUut()]), 'r.html');
    expect(r.format).toBe('HTML');
    expect(r.text).toContain('UUT Result: Failed');
  });

  it('result filter keeps failing steps and their call path', () => {
    const o = { ...defaultReportOptions(), resultFilter: 'failed' };
    const html = renderUutBody(sampleUut(), o);
    expect(html).toContain('RAM Test');
    expect(html).toContain('CPU Test');
    expect(html).not.toContain('Video Test');
    expect(compileFilter('Result.Status == "Passed" && !Result.Error.Occurred')({ status: 'Passed' } as ResultRecord)).toBe(true);
    expect(() => compileFilter('Result.Status ==')).toThrow();
  });

  it('builds report file paths per the Report File Pathname options', () => {
    const o = defaultReportOptions();
    const ctx = { clientFile: '/t/auto.seq', tempDir: '/tmp/TS', now: Date.UTC(2026, 0, 2, 3, 4, 5), serialNumber: 'SN1', socket: 2 };
    expect(reportFilePath(o, ctx)).toBe('/t/auto_report.html');
    expect(reportFilePath({ ...o, path: { ...o.path, newFilePerUut: true } }, ctx)).toBe('/t/auto_report[SN1].html');
    expect(reportFilePath({ ...o, format: 'xml', path: { ...o.path, directory: 'temp', prefixSequenceFileName: false } }, ctx)).toBe('/tmp/TS/Reports/report.xml');
    expect(reportFilePath({ ...o, path: { ...o.path, expression: '$(ClientFileName)_$(SerialNumber)_$(TestSocket).$(FileExtension)' } }, ctx)).toBe('/t/auto_SN1_2.html');
    expect(reportFilePath(o, { ...ctx, exists: (p) => p === '/t/auto_report.html' })).toBe('/t/auto_report_00002.html');
  });

  it('two report instances with different formats both write, on the fly and at UUT Done', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sqr-'));
    const uut = sampleUut();
    const html = newInstance('report', { id: 'r1', options: { ...defaultReportOptions(), onTheFly: true, path: { ...defaultReportOptions().path, directory: 'specific', specificDirectory: dir } } });
    const xml = newInstance('report', { id: 'r2', options: { ...defaultReportOptions(), format: 'xml', path: { ...defaultReportOptions().path, directory: 'specific', specificDirectory: dir } } });
    const cfg: ResultProcessingConfig = { name: 'test', purpose: 'inline', instances: [html, xml] };
    const outputs: unknown[] = [];
    const rp = new ResultProcessor(() => cfg, (e) => ({
      executionId: e.executionId, clientFile: uut.sequenceFile, modelType: 'Sequential', tempDir: dir, now: () => uut.startedAt, emit: (o) => outputs.push(o),
    }) satisfies PluginContext);
    const ev: EngineEvent[] = [
      { t: 'executionStarted', executionId: 'exec-1', name: 'Single Pass', file: uut.sequenceFile },
      { t: 'uutStarted', executionId: 'exec-1', serialNumber: uut.serialNumber, startedAt: uut.startedAt },
    ];
    for (const e of ev) await rp.handle(e);
    await rp.handle({ t: 'stepFinished', executionId: 'exec-1', threadId: 1, result: uut.results[1] });
    const live = readFileSync(join(dir, 'Computer Motherboard Test_report.html'), 'utf8');
    expect(live).toContain('Powerup Test');
    expect(live).toContain('UUT Result:</th><td class="sqr-s sqr-s-running">Running');
    await rp.handle({ t: 'uutDone', executionId: 'exec-1', uut });
    await rp.handle({ t: 'executionFinished', executionId: 'exec-1', status: 'Failed', results: uut.results });
    await rp.idle();
    const files = readdirSync(dir).sort();
    expect(files).toEqual(['Computer Motherboard Test_report.html', 'Computer Motherboard Test_report.xml', 'horizontal.xsl']);
    expect(readFileSync(join(dir, files[0]), 'utf8')).toBe(generateHtml([uut], html.options as never));
    expect(readFileSync(join(dir, files[1]), 'utf8')).toContain('<?xml-stylesheet type="text/xsl" href="horizontal.xsl"?>');
    expect(outputs.filter((o) => (o as { t: string }).t === 'report')).toHaveLength(2);
  });

  it('writes a batch report linking each UUT', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sqb-'));
    const inst = newInstance('report', { options: { ...defaultReportOptions(), path: { ...defaultReportOptions().path, directory: 'specific', specificDirectory: dir, modelType: 'Batch', storeUutInBatchFile: true } } });
    const rp = new ResultProcessor(() => ({ name: 'b', purpose: 'inline', instances: [inst] }), (e) => ({
      executionId: e.executionId, clientFile: '/t/b.seq', modelType: 'Batch', tempDir: dir, now: () => 0, emit: () => undefined,
    }));
    await rp.handle({ t: 'executionStarted', executionId: 'e', name: 'Test UUTs', file: '/t/b.seq' });
    for (const s of [0, 1]) await rp.handle({ t: 'uutDone', executionId: 'e', uut: { ...passingUut(`SN${s}`), socket: s, batchSerialNumber: 'B10' } });
    await rp.handle({ t: 'executionFinished', executionId: 'e', status: 'Passed', results: [] });
    const html = readFileSync(join(dir, 'b_batch_report.html'), 'utf8');
    expect(html).toContain('Batch Report');
    expect(html).toContain('<a href="#uut-1">SN1</a>');
    expect(existsSync(join(dir, 'b_report.html'))).toBe(false);
  });

  it('writes a PDF copy when asked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sqp-'));
    const { writeReportFile } = await import('./plugin');
    const r = await writeReportFile(join(dir, 'x.html'), [sampleUut()], { ...defaultReportOptions(), generatePdf: true });
    expect(r.pdfPath).toBe(join(dir, 'x.pdf'));
    expect(readFileSync(r.pdfPath!).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
