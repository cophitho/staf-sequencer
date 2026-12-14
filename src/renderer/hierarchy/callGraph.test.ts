// Sequence Hierarchy call graph (Task 45): calls across files, external and missing targets, recursion,
// dynamic calls and the callers view.
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import type { OpenFile } from '../../shared/find';
import { addFiles, addFolder, addProject, allFiles, emptyWorkspace, moveAt, removeAt, rows } from '../workspace/wsOps';
import { buildCallGraph } from './callGraph';

const call = (name: string, entry: string, path = '', mode?: 'newThread') =>
  newStep('SequenceCall', name, { adapter: 'Sequence', module: { adapter: 'Sequence', path, entry, params: [], seqCall: { useCurrentFile: path === '', executionMode: mode } } });

function files(): OpenFile[] {
  const main = newSequenceFile({ sequences: [
    newSequence('MainSequence', { main: [call('Do Setup', 'Setup'), call('Measure', 'Measure', 'C:\\tests\\Lib.seq', 'newThread'), call('Ext', 'Remote', 'Other.seq'), call('Gone', 'NoSuch')] }),
    newSequence('Setup', { main: [call('Back', 'MainSequence')] }),
  ] });
  const lib = newSequenceFile({ sequences: [newSequence('Measure', { main: [call('Dyn', 'x')] })] });
  lib.sequences[0].main[0].module!.seqCall = { sequenceExpr: 'Locals.Target' };
  return [
    { docId: 'a', path: 'C:\\tests\\Main.seq', name: 'Main.seq', doc: main },
    { docId: 'b', path: 'C:\\tests\\Lib.seq', name: 'Lib.seq', doc: lib },
  ];
}

describe('call graph', () => {
  it('follows calls across open files and marks external, missing, dynamic and recursive calls', () => {
    const g = buildCallGraph(files(), { docId: 'a', sequence: 'MainSequence' });
    const n = (label: string) => g.nodes.find((x) => x.label === label)!;
    expect(n('Setup').docId).toBe('a');
    expect(n('Measure').file).toBe('Lib.seq');
    expect(n('Measure').depth).toBe(1);
    expect(n('Remote').external).toBe(true);
    expect(n('NoSuch').missing).toBe(true);
    expect(n('Locals.Target').dynamic).toBe(true);
    expect(g.edges.find((e) => e.stepName === 'Back')?.recursive).toBe(true);
    expect(g.edges.find((e) => e.stepName === 'Measure')?.mode).toBe('newThread');
  });
  it('lists callers', () => {
    const g = buildCallGraph(files(), { docId: 'b', sequence: 'Measure' }, { direction: 'callers' });
    expect(g.nodes.map((x) => x.label).sort()).toEqual(['MainSequence', 'Measure', 'Setup']);
  });
});

describe('workspace', () => {
  it('adds projects, folders and files once each, moves and removes', () => {
    let ws = addProject(emptyWorkspace(), 'Board');
    ws = addFolder(ws, [0], 'Power');
    ws = addFiles(ws, [0, 0], ['/t/a.seq', '/t/b.seq']);
    ws = addFiles(ws, [0], ['/t/a.seq', '/t/c.seq']);
    expect(allFiles(ws)).toEqual(['/t/a.seq', '/t/b.seq', '/t/c.seq']);
    expect(rows(ws).map((r) => `${r.depth}:${r.label}`)).toEqual(['0:Board', '1:Power', '2:a.seq', '2:b.seq', '1:c.seq']);
    ws = moveAt(ws, [0, 1], -1);
    expect(rows(ws)[1].label).toBe('c.seq');
    ws = removeAt(ws, [0, 1]);
    expect(allFiles(ws)).toEqual(['/t/c.seq']);
    expect(rows(ws, new Set(['0'])).length).toBe(1);
  });
});
