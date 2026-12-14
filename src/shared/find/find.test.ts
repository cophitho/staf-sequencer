import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import type { SequenceFileDoc } from '../model/doc';
import { newSequence, newSequenceFile, newStep } from '../model/factory';
import { container, num, path as pathProp, str } from '../model/property';
import { applyOpDraft } from '../ops/apply';
import type { SeqEditOp } from '../ops/seq-edit-op';
import { collectPaths, previewReplaceInPaths, applyPathChanges } from './paths';
import { defaultFindQuery, findInDoc, replaceMatches } from './find';
import { planSequenceRename, planStepRename, planUseUniqueIds, planVariableRename, rewriteLookup, type OpenFile } from './rename';

const apply = (doc: SequenceFileDoc, ops: SeqEditOp[]) => produce(doc, (d) => { for (const op of ops) applyOpDraft(d, op); });

function sequenceCall(name: string, file: string, seq: string, params: { name: string; valueExpr: string }[] = []) {
  return newStep('SequenceCall', name, {
    adapter: 'Sequence',
    module: { adapter: 'Sequence', path: file, entry: seq, params: params.map((p) => ({ ...p, direction: 'in' as const })) },
  });
}

function library(): SequenceFileDoc {
  const measure = newSequence('Measure', { parameters: container('Parameters', [num('Channel', 1)]) });
  return newSequenceFile({ path: '/proj/Lib.seq', sequences: [newSequence('MainSequence'), measure] });
}

function client(): SequenceFileDoc {
  const s = newStep('NumericLimitTest', 'Voltage', {
    adapter: 'Python',
    module: { adapter: 'Python', path: 'C:\\old\\tests\\volt.py', entry: 'measure', params: [{ name: 'x', valueExpr: 'Locals.Count + 1', direction: 'in' }] },
  });
  s.settings.precondition = 'Locals.Count > 0 && FileGlobals.Limit < 3';
  s.settings.postExpression = 'Locals.Count = Locals.Count + 1, Locals.Counter = 2, "Locals.Count"';
  s.props.fields!.push(container('Limits', [num('Low', 1), num('High', 5), str('LowExpr', 'Locals.Count')]));
  const main = newSequence('MainSequence', { locals: container('Locals', [num('Count'), num('Counter'), pathProp('DataFile', 'C:\\old\\data.csv')]) });
  main.main.push(s, sequenceCall('Call Measure', 'Lib.seq', 'Measure', [{ name: 'Channel', valueExpr: 'Locals.Count' }]));
  return newSequenceFile({ path: '/proj/Client.seq', fileGlobals: container('FileGlobals', [num('Limit', 3)]), sequences: [main] });
}

const files = (): OpenFile[] => [
  { docId: 'lib', path: '/proj/Lib.seq', name: 'Lib.seq', doc: library() },
  { docId: 'cli', path: '/proj/Client.seq', name: 'Client.seq', doc: client() },
];

describe('rewriteLookup', () => {
  it('renames whole lookups only, case-insensitively, and leaves strings alone', () => {
    expect(rewriteLookup('locals.count + Locals.Counter + Locals.Count.x', 'Locals.Count', 'N')).toBe('locals.N + Locals.Counter + Locals.N.x');
    expect(rewriteLookup('"Locals.Count" + Locals.Count', 'Locals.Count', 'N')).toBe('"Locals.Count" + Locals.N');
    expect(rewriteLookup('"Locals.Count"', 'Locals.Count', 'N', true)).toBe('"Locals.N"');
    expect(rewriteLookup('MyLocals.Count', 'Locals.Count', 'N')).toBe('MyLocals.Count');
  });
});

describe('smart rename', () => {
  it('smart rename updates calls in other files', () => {
    const fs = files();
    const plan = planSequenceRename(fs, 'lib', 'Measure', 'MeasureVoltage');
    expect(plan.changes.map((c) => c.kind)).toEqual(['definition', 'call']);
    const libOps = plan.edits.find((e) => e.docId === 'lib')!.ops;
    const cliOps = plan.edits.find((e) => e.docId === 'cli')!.ops;
    const lib = apply(fs[0].doc, libOps);
    const cli = apply(fs[1].doc, cliOps);
    expect(lib.sequences.map((s) => s.name)).toContain('MeasureVoltage');
    const call = cli.sequences[0].main.find((s) => s.name === 'Call Measure')!;
    expect(call.module!.entry).toBe('MeasureVoltage');
  });

  it('parameter rename renames the argument in callers in other files', () => {
    const fs = files();
    const plan = planVariableRename(fs, 'lib', 'Parameters', 'Measure', 'Channel', 'Ch');
    const cli = apply(fs[1].doc, plan.edits.find((e) => e.docId === 'cli')!.ops);
    const lib = apply(fs[0].doc, plan.edits.find((e) => e.docId === 'lib')!.ops);
    expect(cli.sequences[0].main[1].module!.params[0].name).toBe('Ch');
    expect(lib.sequences[1].parameters.fields!.map((f) => f.name)).toEqual(['Ch']);
  });

  it('local rename updates every expression in the sequence and the definition', () => {
    const fs = files();
    const plan = planVariableRename(fs, 'cli', 'Locals', 'MainSequence', 'Count', 'N');
    const cli = apply(fs[1].doc, plan.edits[0].ops);
    const step = cli.sequences[0].main[0];
    expect(step.settings.precondition).toBe('Locals.N > 0 && FileGlobals.Limit < 3');
    expect(step.settings.postExpression).toBe('Locals.N = Locals.N + 1, Locals.Counter = 2, "Locals.Count"');
    expect(step.module!.params[0].valueExpr).toBe('Locals.N + 1');
    expect(step.props.fields!.find((f) => f.name === 'Limits')!.fields![2].value).toBe('Locals.N');
    expect(cli.sequences[0].main[1].module!.params[0].valueExpr).toBe('Locals.N');
    expect(cli.sequences[0].locals.fields!.map((f) => f.name)).toEqual(['N', 'Counter', 'DataFile']);
  });

  it('step rename updates name lookups; use unique ids converts them', () => {
    const fs = files();
    const doc = fs[1].doc;
    doc.sequences[0].main[1].settings.precondition = 'RunState.Sequence.Main["Voltage"].Result.Status == "Passed"';
    const plan = planStepRename(fs, 'cli', doc.sequences[0].main[0].id, 'Volts');
    const after = apply(doc, plan.edits[0].ops);
    expect(after.sequences[0].main[0].name).toBe('Volts');
    expect(after.sequences[0].main[1].settings.precondition).toBe('RunState.Sequence.Main["Volts"].Result.Status == "Passed"');
    const ids = planUseUniqueIds({ ...fs[1], doc: after });
    const final = apply(after, ids.edits[0].ops);
    expect(final.sequences[0].main[1].settings.precondition).toBe(`RunState.Sequence.Main["${after.sequences[0].main[0].id}"].Result.Status == "Passed"`);
  });
});

describe('paths', () => {
  it('replace in all paths previews before apply', () => {
    const fs = files();
    const refs = collectPaths(fs);
    expect(refs.map((r) => r.value)).toEqual(['C:\\old\\data.csv', 'C:\\old\\tests\\volt.py', 'Lib.seq']);
    const preview = previewReplaceInPaths(refs, 'c:\\OLD', 'D:\\new', false);
    expect(preview.map((p) => p.after)).toEqual(['D:\\new\\data.csv', 'D:\\new\\tests\\volt.py']);
    // Preview changed nothing.
    expect(fs[1].doc.sequences[0].main[0].module!.path).toBe('C:\\old\\tests\\volt.py');
    expect(previewReplaceInPaths(refs, 'c:\\OLD', 'D:\\new', true)).toEqual([]);
    const edits = applyPathChanges(fs, preview);
    const cli = apply(fs[1].doc, edits[0].ops);
    expect(cli.sequences[0].main[0].module!.path).toBe('D:\\new\\tests\\volt.py');
    expect(cli.sequences[0].locals.fields![2].value).toBe('D:\\new\\data.csv');
  });
});

describe('find and replace', () => {
  it('finds names, values and expressions and replaces selected matches', () => {
    const doc = client();
    const q = defaultFindQuery('count');
    const matches = findInDoc(doc, q, 'Client.seq');
    expect(matches.length).toBeGreaterThan(5);
    expect(matches.some((m) => m.foundIn === 'Name' && m.location.endsWith('Locals.Count'))).toBe(true);
    const whole = findInDoc(doc, { ...q, wholeWord: true, matchCase: true, text: 'Count' }, 'Client.seq');
    expect(whole.every((m) => m.site.text.slice(m.start, m.end) === 'Count')).toBe(true);
    const pre = whole.filter((m) => m.location.endsWith('TS.Precondition'));
    const after = apply(doc, replaceMatches(doc, pre, 'Total'));
    expect(after.sequences[0].main[0].settings.precondition).toBe('Locals.Total > 0 && FileGlobals.Limit < 3');
  });

  it('honours element and object filters and regex groups', () => {
    const doc = client();
    const q = { ...defaultFindQuery('Locals\\.(\\w+)'), regex: true };
    q.elements = { ...q.elements, names: false, comments: false };
    q.objects = { ...q.objects, stepModule: false, stepCustom: false };
    const ms = findInDoc(doc, q, 'Client.seq');
    expect(ms.every((m) => m.site.object === 'stepBuiltIn')).toBe(true);
    const pre = ms.filter((m) => m.location.endsWith('TS.Precondition'));
    const after = apply(doc, replaceMatches(doc, pre, 'Locals.my_$1', q));
    expect(after.sequences[0].main[0].settings.precondition).toBe('Locals.my_Count > 0 && FileGlobals.Limit < 3');
  });
});
