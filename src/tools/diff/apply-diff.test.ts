// Unit tests for interactive 2-way semantic diff merge (applyDiffEntry / applyAllDiffEntries).
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { container, field, num, resolve, str } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import { applyAllDiffEntries, applyDiffEntry } from './apply-diff';
import { diffDocs } from './diff';

function makePair() {
  const s1a = getStepType('NumericLimitTest')!.create('Check 5V');
  s1a.id = 'step-5v';
  resolve(s1a.props, 'Limits.Low')!.value = 4.5;
  resolve(s1a.props, 'Limits.High')!.value = 5.5;

  const s1b = structuredClone(s1a);
  resolve(s1b.props, 'Limits.Low')!.value = 4.8;

  const extraStep = getStepType('Label')!.create('Extra Diagnostic Step');
  extraStep.id = 'step-extra';

  const seqA = newSequence('MainSequence', {
    main: [s1a],
    locals: container('Locals', [num('Retries', 1)]),
    parameters: container('Parameters', [str('Mode', 'Prod')]),
  });

  const seqB = newSequence('MainSequence', {
    main: [s1b, extraStep],
    locals: container('Locals', [num('Retries', 3), num('TimeoutMs', 5000)]),
    parameters: container('Parameters', [str('Mode', 'Debug')]),
  });

  const subB = newSequence('CalibrateSub', { main: [getStepType('Label')!.create('Cal')] });

  const docA = newSequenceFile({
    path: 'A.seq',
    sequences: [seqA],
    fileGlobals: container('FileGlobals', [num('Version', 1)]),
    modelOption: { kind: 'none' },
  });
  const docB = newSequenceFile({
    path: 'B.seq',
    sequences: [seqB, subB],
    fileGlobals: container('FileGlobals', [num('Version', 2)]),
    modelOption: { kind: 'none' },
  });
  return { docA, docB };
}

describe('applyDiffEntry / applyAllDiffEntries', () => {
  it('copies a single changed step limit from B to A without touching other diffs', () => {
    const { docA, docB } = makePair();
    const diff = diffDocs(docA, docB);
    const lowEntry = diff.entries.find((e) => e.label.includes('Limits.Low'))!;
    expect(lowEntry).toBeDefined();

    const merged = applyDiffEntry(docA, docB, lowEntry.path);
    expect(resolve(merged.sequences[0].main[0].props, 'Limits.Low')?.value).toBe(4.8);
    // Original docA is immutable
    expect(resolve(docA.sequences[0].main[0].props, 'Limits.Low')?.value).toBe(4.5);
    // Extra step not yet copied
    expect(merged.sequences[0].main).toHaveLength(1);
  });

  it('copies added steps, variables, parameters, FileGlobals, and sequences to converge identically', () => {
    const { docA, docB } = makePair();
    const diff = diffDocs(docA, docB);
    const allPaths = diff.entries.filter((e) => e.kind !== 'moved').map((e) => e.path);

    const aAfter = applyAllDiffEntries(docA, docB, allPaths);
    expect(diffDocs(aAfter, docB).identical).toBe(true);
    expect(aAfter.sequences.map((s) => s.name)).toContain('CalibrateSub');
    expect(field(aAfter.sequences[0].locals, 'TimeoutMs')?.value).toBe(5000);
    expect(field(aAfter.sequences[0].parameters, 'Mode')?.value).toBe('Debug');
    expect(field(aAfter.fileGlobals, 'Version')?.value).toBe(2);
  });

  it('removes added items when copying in the reverse direction (A to B)', () => {
    const { docA, docB } = makePair();
    const diff = diffDocs(docA, docB);
    const allPaths = diff.entries.filter((e) => e.kind !== 'moved').map((e) => e.path);

    const bAfter = applyAllDiffEntries(docB, docA, allPaths);
    expect(diffDocs(docA, bAfter).identical).toBe(true);
    expect(bAfter.sequences).toHaveLength(1);
    expect(bAfter.sequences[0].main).toHaveLength(1);
  });
});
