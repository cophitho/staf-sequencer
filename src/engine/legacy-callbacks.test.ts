// End-to-end tests for real legacy process model callback invocation (Issue #3):
// ReportOptions, DatabaseOptions, GetReportFilePath, ModifyReportHeader, ModifyReportEntry,
// ModifyReportFooter, TestReport, LogToDatabase.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bool, container, str, type PropertyObject } from '../shared/model/property';
import { registerWithEngine, setPluginHost, toEngineConfig } from '../results/engine-plugins';
import { newInstance, type PluginOutput } from '../results/plugins';
import { defaultReportOptions } from '../results/report/options';
import { action, file, harness, sequence, statement } from './testkit';

const dirs: string[] = [];
const out: PluginOutput[] = [];

beforeAll(() => {
  registerWithEngine();
});

afterEach(() => {
  while (dirs.length) {
    try { rmSync(dirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  out.length = 0;
});

function makeTemp(): string {
  const d = mkdtempSync(join(tmpdir(), 'staf-legacy-cb-'));
  dirs.push(d);
  setPluginHost({ tempDir: d, emit: (o) => out.push(o) });
  return d;
}

function callbackSeq(name: string, expr: string, params: PropertyObject[]) {
  const s = sequence(name, [statement(name, expr)], { params });
  s.kind = 'Callback';
  return s;
}

describe('Legacy process model callbacks (Issue #3)', () => {
  it('invokes ReportOptions to disable report generation for the execution', async () => {
    const dir = makeTemp();
    const reportInst = newInstance('report', {
      options: { ...defaultReportOptions(), format: 'html', path: { ...defaultReportOptions().path, directory: 'specific', specificDirectory: dir } },
    });
    const rp = toEngineConfig({ name: 'Test', purpose: 'inline', instances: [reportInst] });

    const client = file('disable-report.seq', [
      sequence('MainSequence', [action('Step 1', 'ok')]),
      callbackSeq(
        'ReportOptions',
        'Parameters.ReportOptions.DisableReportGeneration = True',
        [container('ReportOptions', [bool('DisableReportGeneration', false), str('Format', ''), bool('GeneratePdf', false), bool('AppendIfExists', false), str('ReportFilePath', '')])],
      ),
    ]);

    const h = harness({ resultProcessing: rp });
    const ex = await h.engine.start({ t: 'start', file: client, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(out.filter((o) => o.t === 'report')).toHaveLength(0);
  });

  it('invokes GetReportFilePath, ModifyReportHeader, ModifyReportEntry, and ModifyReportFooter', async () => {
    const dir = makeTemp();
    const customPath = join(dir, 'custom_legacy_output.html').replace(/\\/g, '/');
    const reportInst = newInstance('report', {
      options: { ...defaultReportOptions(), format: 'html', path: { ...defaultReportOptions().path, directory: 'specific', specificDirectory: dir } },
    });
    const rp = toEngineConfig({ name: 'Test', purpose: 'inline', instances: [reportInst] });

    const client = file('modify-report.seq', [
      sequence('MainSequence', [action('Check Rail', 'ok')]),
      callbackSeq('GetReportFilePath', `Parameters.ReportFilePath = "${customPath}"`, [str('ReportFilePath', '')]),
      callbackSeq('ModifyReportHeader', 'Parameters.ReportHeader = "CUSTOM-HEADER-STAF"', [str('ReportHeader', '')]),
      callbackSeq('ModifyReportEntry', 'Parameters.ReportEntry = "ENTRY-ANNOTATED"', [str('ReportEntry', ''), str('StepName', ''), str('Status', '')]),
      callbackSeq('ModifyReportFooter', 'Parameters.ReportFooter = "CUSTOM-FOOTER-STAF"', [str('ReportFooter', '')]),
    ]);

    const h = harness({ resultProcessing: rp });
    const ex = await h.engine.start({ t: 'start', file: client, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(existsSync(customPath)).toBe(true);
    const html = readFileSync(customPath, 'utf8');
    expect(html).toContain('CUSTOM-HEADER-STAF');
    expect(html).toContain('ENTRY-ANNOTATED');
    expect(html).toContain('CUSTOM-FOOTER-STAF');
  });

  it('invokes TestReport, DatabaseOptions, and LogToDatabase callbacks with UUT metadata', async () => {
    makeTemp();
    const client = file('hooks.seq', [
      sequence('MainSequence', [action('Measure', 'ok')]),
      callbackSeq(
        'DatabaseOptions',
        'Parameters.DatabaseOptions.DisableDatabaseLogging = True',
        [container('DatabaseOptions', [bool('DisableDatabaseLogging', false), str('DataLink', ''), str('SchemaName', '')])],
      ),
      callbackSeq('TestReport', 'FileGlobals.Seen = FileGlobals.Seen + "TR:" + Parameters.UUT.Status + ";"', [container('UUT', [str('SerialNumber', ''), str('Status', '')]), str('ReportText', '')]),
      callbackSeq('LogToDatabase', 'FileGlobals.Seen = FileGlobals.Seen + "LOGDB:" + Parameters.UUT.Status + ";"', [container('UUT', [str('SerialNumber', ''), str('Status', '')])]),
    ]);
    client.fileGlobals = container('FileGlobals', [str('Seen', '')]);

    const cbNames: string[] = [];
    const h = harness({
      resultProcessing: { name: 'Empty', instances: [] },
      emit: (e) => { if (e.t === 'executionStarted' && e.name.startsWith('Callback: ')) cbNames.push(e.name); },
    });
    const ex = await h.engine.start({ t: 'start', file: client, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(cbNames).toContain('Callback: DatabaseOptions');
    expect(cbNames).toContain('Callback: TestReport');
    expect(cbNames).toContain('Callback: LogToDatabase');
  });
});
