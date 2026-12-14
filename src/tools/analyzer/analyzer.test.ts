import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { container, num, str } from '../../shared/model/property';
import type { SequenceFileDoc, StepDoc } from '../../shared/model/doc';
import { jsonFiles, writeDocFile } from '../common/testing';
import { runAnalyze } from '../../cli/sq-analyze';
import { analyze, newProject, R, RF, RO, setRule, toJUnit, writeProject, configForm, configApply, builtinRuleDefs } from './index';
import type { AnalyzerDeps, Message } from './types';

const tmp = () => mkdtempSync(join(tmpdir(), 'sq-analyzer-'));
const deps: AnalyzerDeps = { files: jsonFiles };
const ids = (ms: Message[], rule: string) => ms.filter((m) => m.ruleId === rule);

function flow(type: string, name: string, props: Record<string, string> = {}): StepDoc {
  const s = newStep(type, name);
  for (const [k, v] of Object.entries(props)) s.props.fields!.push(str(k, v));
  return s;
}

function sample(dir: string): { path: string; doc: SequenceFileDoc } {
  const doc = newSequenceFile();
  const main = doc.sequences[0];
  main.locals.fields!.push(num('Used'), num('Unused'));
  const a = newStep('Action', 'Set used', { settings: { ...newStep('Action', 'x').settings, postExpression: 'Locals.Used = Locals.Missing + 1' } });
  const py = newStep('Action', 'Call python', { adapter: 'Python', module: { adapter: 'Python', path: 'mod.py', entry: 'measure', params: [{ name: 'a', valueExpr: '1', direction: 'in' }] } });
  const gone = newStep('Action', 'Missing module', { adapter: 'Python', module: { adapter: 'Python', path: 'nope.py', entry: 'f', params: [] } });
  const call = newStep('SequenceCall', 'Call sub', { adapter: 'Sequence', module: { adapter: 'Sequence', entry: 'NoSuchSeq', params: [] } });
  const iff = flow('If', 'If', { ConditionExpr: 'True' });
  const target = newStep('Action', 'Inside if');
  const goto = flow('Goto', 'Jump in', { Target: target.id });
  const dup = newStep('Action', 'Dup');
  const dup2 = { ...newStep('Action', 'Dup again'), id: dup.id };
  const esc = newStep('Action', 'Escapes', { settings: { ...newStep('Action', 'x').settings, preExpression: 'Locals.Used = Len("C:\\Temp")' } });
  main.main.push(a, py, gone, call, goto, iff, target, flow('End', 'End'), flow('End', 'Stray End'), dup, dup2, esc);
  doc.sequences.push(newSequence('Orphan'));
  const path = join(dir, 'sample.seq');
  writeFileSync(join(dir, 'mod.py'), 'def measure(a, b):\n    return a\n');
  writeDocFile(path, doc);
  return { path, doc };
}

describe('Sequence Analyzer built-in rules', () => {
  it('finds the documented problems in a sample file', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    const r = await analyze([path], newProject(), deps);
    const m = r.messages;
    expect(ids(m, R.undefinedVars).map((x) => x.text).join()).toMatch(/Locals\.Missing is not defined/);
    expect(ids(m, RO.varsUsed).map((x) => x.text).join()).toMatch(/Locals\.Unused is never used/);
    expect(ids(m, RO.varsUsed).map((x) => x.text).join()).not.toMatch(/Locals\.Used/);
    expect(ids(m, RF.filesFound).map((x) => x.text).join()).toMatch(/nope\.py/);
    expect(ids(m, RF.modulesLoad).map((x) => x.text).join()).toMatch(/NoSuchSeq/);
    expect(ids(m, RF.prototype).map((x) => x.text).join()).toMatch(/needs 2 argument/);
    expect(ids(m, R.blocks).map((x) => x.text).join()).toMatch(/Stray End/);
    expect(ids(m, R.gotoIntoBlock)).toHaveLength(1);
    expect(ids(m, R.duplicateIds)).toHaveLength(1);
    expect(ids(m, R.escapes).map((x) => x.text).join()).toMatch(/\\T/);
    expect(ids(m, RO.seqsUsed).map((x) => x.text).join()).toMatch(/Orphan/);
    expect(ids(m, RO.countSteps).length).toBeGreaterThan(0);
    expect(m.every((x) => x.key.length === 16)).toBe(true);
  });

  it('honours disabled rules, severity overrides, settings and ignored messages', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    let p = setRule(newProject(), RO.varsUsed, { settings: { ignoreNames: 'Unused' } });
    p = setRule(p, R.duplicateIds, { enabled: false });
    p = setRule(p, R.escapes, { severity: 'warning' });
    const first = await analyze([path], p, deps);
    expect(ids(first.messages, RO.varsUsed)).toHaveLength(0);
    expect(ids(first.messages, R.duplicateIds)).toHaveLength(0);
    expect(ids(first.messages, R.escapes)[0].severity).toBe('warning');
    const ignore = ids(first.messages, R.blocks)[0];
    const second = await analyze([path], { ...p, ignored: [ignore.key] }, deps);
    expect(second.messages.some((x) => x.key === ignore.key)).toBe(false);
    expect(second.ignored.map((x) => x.key)).toContain(ignore.key);
  });

  it('cannot disable the Analysis Errors rules', async () => {
    const p = setRule(newProject(), RO.openError, { enabled: false });
    const r = await analyze([join(tmp(), 'missing.seq')], p, deps);
    expect(r.files[0].ok).toBe(false);
  });

  it('reports expression diagnostics from the expression checker', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    const expr = { check: (src: string) => (src.includes('Len(') ? [{ message: 'Len expects a string', start: 0, end: 3, severity: 'error' as const }] : []) };
    const r = await analyze([path], newProject(), { ...deps, expr });
    expect(ids(r.messages, R.expressions).map((x) => x.text).join()).toMatch(/Len expects a string/);
  });

  it('exports every documented rule as a plain definition', () => {
    const names = builtinRuleDefs().map((r) => r.name);
    for (const n of ['Files must be found on disk', 'Variables should be used', 'Sequences should be used', 'Steps must have expected block structure', 'Avoid using absolute paths', 'Count steps', 'File Open Error', 'Watch expressions are enabled', 'Feature is not supported']) {
      expect(names).toContain(n);
    }
  });
});

describe('custom rules', () => {
  it('custom rule flags a pattern', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    writeFileSync(join(dir, 'names.mjs'), `
      export default function analyze(ctx) {
        const cfg = ctx.getRuleConfiguration('ACME_StepNames');
        if (!cfg.enabled) return;
        const re = new RegExp(cfg.settings.pattern, 'i');
        const data = ctx.getRuleAnalysisData('ACME_StepNames');
        data.seen = (data.seen ?? 0) + 1;
        if (re.test(ctx.object.name)) ctx.reportMessage('ACME_StepNames', 'Step "' + ctx.object.name + '" matches ' + cfg.settings.pattern, { sequence: ctx.sequence.name, stepId: ctx.object.id, stepName: ctx.object.name });
      }`);
    writeFileSync(join(dir, 'config.mjs'), `
      export function form(config) { return [{ name: 'words', label: 'Banned words', type: 'list', value: config.data?.words ?? [] }]; }
      export function apply(config, values) { return { words: values.words }; }`);
    writeFileSync(join(dir, 'acme.tsqarules'), JSON.stringify({
      format: 'tsqarules', version: 1,
      rules: [
        { id: 'ACME_StepNames', name: 'Step names must not say Dup', category: 'ACME', severity: 'warning', description: 'x', settings: [{ name: 'pattern', type: 'string', default: '^Dup' }] },
        { id: 'ACME_Config', name: 'Configured rule', category: 'ACME', severity: 'info', description: 'y', configModule: { path: 'config.mjs' } },
      ],
      modules: [{ path: 'names.mjs', objects: ['step'] }],
    }));
    const project = { ...newProject(), customRuleFiles: [join(dir, 'acme.tsqarules')] };
    const r = await analyze([path], project, deps);
    const hits = ids(r.messages, 'ACME_StepNames');
    expect(hits.map((h) => h.location?.stepName)).toEqual(['Dup', 'Dup again']);
    expect(hits[0].severity).toBe('warning');
    // Settings change what it flags; disabling discards the messages.
    const narrowed = await analyze([path], setRule(project, 'ACME_StepNames', { settings: { pattern: 'again$' } }), deps);
    expect(ids(narrowed.messages, 'ACME_StepNames').map((h) => h.location?.stepName)).toEqual(['Dup again']);
    const off = await analyze([path], setRule(project, 'ACME_StepNames', { enabled: false }), deps);
    expect(ids(off.messages, 'ACME_StepNames')).toHaveLength(0);
    // A rule configuration module describes its form and turns the answers into rule data.
    const rule = { id: 'ACME_Config', name: 'Configured rule', category: 'ACME', severity: 'info' as const, description: 'y', configModule: { path: join(dir, 'config.mjs') } };
    expect((await configForm(rule, { enabled: true }))[0].name).toBe('words');
    expect(await configApply(rule, { enabled: true }, { words: ['TODO'] })).toEqual({ words: ['TODO'] });
  });

  it('reports a failing analysis module as an internal error', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    writeFileSync(join(dir, 'bad.mjs'), 'export default function () { return "it broke"; }');
    writeFileSync(join(dir, 'bad.tsqarules'), JSON.stringify({ format: 'tsqarules', version: 1, rules: [], modules: [{ path: 'bad.mjs', objects: ['file'] }] }));
    const r = await analyze([path], { ...newProject(), customRuleFiles: [join(dir, 'bad.tsqarules')] }, deps);
    expect(ids(r.messages, RO.internal).map((m) => m.text).join()).toMatch(/it broke/);
  });
});

describe('sq-analyze', () => {
  const capture = () => { const o: string[] = []; const e: string[] = []; return { io: { out: (s: string) => o.push(s), err: (s: string) => e.push(s) }, o, e }; };

  it('CLI exit code non-zero on errors', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    const c = capture();
    const code = await runAnalyze([path, '--format', 'json'], c.io, deps);
    expect(code).toBe(1);
    const report = JSON.parse(c.o.join(''));
    expect(report.summary.error).toBeGreaterThan(0);

    const clean = newSequenceFile();
    clean.sequences[0].main.push(newStep('Action', 'Fine'));
    const cleanPath = join(dir, 'clean.seq');
    writeDocFile(cleanPath, clean);
    const c2 = capture();
    expect(await runAnalyze([cleanPath], c2.io, deps)).toBe(0);
    expect(await runAnalyze([cleanPath, '--fail-on', 'warning'], capture().io, deps)).toBe(0);
    expect(await runAnalyze([], capture().io, deps)).toBe(2);
  });

  it('writes JUnit and reads a .tsqa project', async () => {
    const dir = tmp();
    const { path } = sample(dir);
    const proj = setRule({ ...newProject('CI'), files: [{ path: 'sample.seq' }] }, R.blocks, { enabled: false });
    await writeProject(proj, join(dir, 'ci.tsqa'));
    const c = capture();
    const out = join(dir, 'out', 'junit.xml');
    const code = await runAnalyze([join(dir, 'ci.tsqa'), '--format', 'junit', '--out', out], c.io, deps);
    expect(code).toBe(1);
    const xml = (await import('node:fs')).readFileSync(out, 'utf8');
    expect(xml).toMatch(/<testsuites/);
    expect(xml).toMatch(/<failure/);
    expect(xml).not.toMatch(/Steps must have expected block structure/);
    const r = await analyze([path], newProject(), deps);
    expect(toJUnit(r)).toMatch(/testcase/);
  });
});

// Keep the container import used for fixture types.
void container;
