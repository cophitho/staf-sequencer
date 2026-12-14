import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { container, num, str } from '../../shared/model/property';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { jsonFiles, readDocFile, writeDocFile } from '../common/testing';
import { runDiff } from '../../cli/sq-diff';
import { diffDocs, diffText, diffTypes, mergeDocs, getAt, parsePathKey } from './index';

function base(): SequenceFileDoc {
  const doc = newSequenceFile();
  const a = newStep('NumericLimitTest', 'Measure voltage');
  a.props.fields!.push(container('Limits', [num('Low', 1), num('High', 5)]), str('Comp', 'GELE'));
  const b = newStep('Action', 'Power on');
  doc.sequences[0].main.push(b, a);
  doc.fileGlobals.fields!.push(num('Port', 1));
  doc.types.push({ name: 'Calibration', version: '1.0.0.0', kind: 'DataType', root: container('Calibration', [num('Gain', 1)]), sourceFile: '' });
  return doc;
}
const clone = <T>(v: T): T => structuredClone(v);
const step = (d: SequenceFileDoc, name: string) => d.sequences[0].main.find((s) => s.name === name)!;
const limit = (d: SequenceFileDoc, n: string) => step(d, 'Measure voltage').props.fields!.find((f) => f.name === 'Limits')!.fields!.find((f) => f.name === n)!;

describe('semantic diff', () => {
  it('reports per-property changes with readable labels, and adds, removes and moves', () => {
    const a = base();
    const b = clone(a);
    limit(b, 'Low').value = 2;
    step(b, 'Power on').name = 'Power up';
    b.sequences[0].main.reverse();
    b.sequences[0].main.push(newStep('Action', 'Cool down'));
    b.sequences.push(newSequence('Extra'));
    b.fileGlobals.fields = [];
    const r = diffDocs(a, b);
    const labels = r.entries.map((e) => `${e.kind} ${e.label}`);
    expect(labels).toContain('changed Sequences › MainSequence › Main › "Measure voltage" › Limits.Low');
    expect(labels.some((l) => l.startsWith('changed') && l.endsWith('(name)') === false && l.includes('"Power on"') && l.includes('Name'))).toBe(true);
    expect(labels).toContain('added Sequences › MainSequence › Main › "Cool down"');
    expect(labels).toContain('added Sequences › Extra');
    expect(labels).toContain('removed File Globals › Port');
    expect(r.counts.moved).toBe(1);
    expect(diffText(r)).toMatch(/Limits\.Low: 1 -> 2/);
    expect(diffDocs(a, clone(a)).identical).toBe(true);
  });

  it('diffs types', () => {
    const a = base();
    const b = clone(a);
    b.types[0].version = '1.0.0.1';
    b.types[0].root.fields![0].value = 2;
    const r = diffTypes(a.types, b.types);
    expect(r.entries.map((e) => e.label)).toEqual(['Types › Calibration › Version', 'Types › Calibration › Gain']);
  });
});

describe('three-way merge', () => {
  it('three-way merge of non-conflicting step edits', () => {
    const b = base();
    const o = clone(b);
    const t = clone(b);
    step(o, 'Measure voltage').settings.precondition = 'Locals.Ready';
    limit(o, 'High').value = 6;
    o.sequences[0].main.push(newStep('Action', 'Ours added'));
    step(t, 'Power on').name = 'Power up';
    limit(t, 'Low').value = 0.5;
    t.sequences[0].main.unshift(newStep('Action', 'Theirs added'));
    t.sequences[0].main.find((s) => s.name === 'Measure voltage')!.comment = 'checked';
    const r = mergeDocs(b, o, t);
    expect(r.conflicts).toEqual([]);
    const m = r.doc;
    expect(m.sequences[0].main.map((s) => s.name)).toEqual(['Theirs added', 'Power up', 'Measure voltage', 'Ours added']);
    expect(step(m, 'Measure voltage').settings.precondition).toBe('Locals.Ready');
    expect(step(m, 'Measure voltage').comment).toBe('checked');
    expect(limit(m, 'Low').value).toBe(0.5);
    expect(limit(m, 'High').value).toBe(6);
    expect(r.rows.some((x) => x.source === 'ours' && x.label.endsWith('Limits.High'))).toBe(true);
    expect(r.rows.some((x) => x.source === 'theirs' && x.label.endsWith('Limits.Low'))).toBe(true);
  });

  it('conflict shown per property', () => {
    const b = base();
    const o = clone(b);
    const t = clone(b);
    limit(o, 'Low').value = 1.5;
    limit(t, 'Low').value = 2.5;
    limit(o, 'High').value = 9;
    limit(t, 'High').value = 9;
    step(t, 'Measure voltage').settings.runMode = 'Skip';
    const r = mergeDocs(b, o, t);
    expect(r.conflicts).toHaveLength(1);
    const c = r.conflicts[0];
    expect(c.label).toBe('Sequences › MainSequence › Main › "Measure voltage" › Limits.Low');
    expect([c.baseText, c.oursText, c.theirsText]).toEqual(['1', '1.5', '2.5']);
    expect(limit(r.doc, 'Low').value).toBe(1.5);
    expect(step(r.doc, 'Measure voltage').settings.runMode).toBe('Skip');
    expect(limit(r.doc, 'High').value).toBe(9);
    expect(getAt(r.doc, parsePathKey(c.path))).toBe(1.5);
    const resolved = mergeDocs(b, o, t, { [c.path]: 'theirs' });
    expect(limit(resolved.doc, 'Low').value).toBe(2.5);
    expect(resolved.conflicts[0].resolution).toBe('theirs');
    expect(r.rows.find((x) => x.source === 'conflict')?.label).toBe(c.label);
  });

  it('conflicts when one side removes a step the other changed', () => {
    const b = base();
    const o = clone(b);
    const t = clone(b);
    o.sequences[0].main = o.sequences[0].main.filter((s) => s.name !== 'Power on');
    step(t, 'Power on').comment = 'keep me';
    const r = mergeDocs(b, o, t);
    expect(r.conflicts).toHaveLength(1);
    expect(r.doc.sequences[0].main.map((s) => s.name)).toEqual(['Measure voltage']);
    const kept = mergeDocs(b, o, t, { [r.conflicts[0].path]: 'theirs' });
    expect(kept.doc.sequences[0].main.map((s) => s.name)).toEqual(['Power on', 'Measure voltage']);
  });
});

describe('sq-diff', () => {
  const io = () => { const out: string[] = []; const err: string[] = []; return { io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err }; };

  it('works as a difftool and a mergetool', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-diff-'));
    const b = base();
    const o = clone(b);
    const t = clone(b);
    limit(o, 'High').value = 7;
    step(t, 'Power on').name = 'Power up';
    for (const [n, d] of [['base', b], ['ours', o], ['theirs', t]] as const) writeDocFile(join(dir, `${n}.seq`), d);
    const d1 = io();
    expect(await runDiff([join(dir, 'base.seq'), join(dir, 'ours.seq')], d1.io, jsonFiles)).toBe(1);
    expect(d1.out.join('')).toMatch(/Limits\.High: 5 -> 7/);
    expect(await runDiff([join(dir, 'base.seq'), join(dir, 'base.seq')], io().io, jsonFiles)).toBe(0);
    const m = io();
    expect(await runDiff(['--merge', join(dir, 'base.seq'), join(dir, 'ours.seq'), join(dir, 'theirs.seq'), '-o', join(dir, 'merged.seq')], m.io, jsonFiles)).toBe(0);
    const merged = readDocFile(join(dir, 'merged.seq'));
    expect(limit(merged, 'High').value).toBe(7);
    expect(step(merged, 'Power up')).toBeTruthy();
    limit(t, 'High').value = 8;
    writeDocFile(join(dir, 'theirs.seq'), t);
    expect(await runDiff(['--merge', join(dir, 'base.seq'), join(dir, 'ours.seq'), join(dir, 'theirs.seq'), '-o', join(dir, 'merged.seq')], io().io, jsonFiles)).toBe(1);
    expect(await runDiff(['--merge', join(dir, 'base.seq'), join(dir, 'ours.seq'), join(dir, 'theirs.seq'), '-o', join(dir, 'm2.seq'), '--prefer', 'theirs'], io().io, jsonFiles)).toBe(0);
    expect(limit(readDocFile(join(dir, 'm2.seq')), 'High').value).toBe(8);
  });

  it('sets up git difftool, mergetool and the merge driver', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-git-'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    expect(await runDiff(['--setup-git', dir, '--command', 'sq-diff'], io().io, jsonFiles)).toBe(0);
    const cfg = execFileSync('git', ['config', '--local', '--list'], { cwd: dir, encoding: 'utf8' });
    expect(cfg).toMatch(/difftool\.sqdiff\.cmd=sq-diff "\$LOCAL" "\$REMOTE"/);
    expect(cfg).toMatch(/merge\.testsequencer\.driver=sq-diff --merge %O %A %B -o %A/);
  });
});
