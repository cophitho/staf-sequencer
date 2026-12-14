// Find Results logic (Task 46) over the renderer's document mirror: Find All scopes, stepping, and
// replacing the current hit or all hits through window.sq.doc.apply.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultFindQuery } from '../../shared/find';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { container, str } from '../../shared/model/property';
import { applyOpDraft } from '../../shared/ops/apply';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { produce } from 'immer';
import { useDocs } from '../store/docs';
import { findOpen, replaceHits, step, useFind } from './findStore';

function seed(): void {
  const a = newSequenceFile({ fileGlobals: container('FileGlobals', [str('Port', 'COM3')]), sequences: [newSequence('MainSequence', { main: [newStep('Action', 'Open COM3'), newStep('Action', 'Read')] })] });
  const b = newSequenceFile({ sequences: [newSequence('MainSequence', { locals: container('Locals', [str('Dev', 'COM3 backup')]) })] });
  useDocs.setState({
    docs: { a, b }, order: ['a', 'b'],
    infos: { a: { docId: 'a', path: '/t/a.seq', name: 'a.seq', dirty: false, locked: false }, b: { docId: 'b', path: '/t/b.seq', name: 'b.seq', dirty: false, locked: false } },
    selection: { docId: 'a', sequence: 'MainSequence', group: 'Main', stepIds: [a.sequences[0].main[0].id] },
  });
}

beforeEach(() => {
  seed();
  useFind.setState({ sets: [{ query: null, label: '', hits: [], cursor: -1, searching: false, errors: [] }, { query: null, label: '', hits: [], cursor: -1, searching: false, errors: [] }], active: 0 });
  // A fake doc.apply that edits the mirror, as main's patches would.
  (globalThis as { window?: unknown }).window = {
    sq: { doc: { apply: vi.fn(async (docId: string, ops: SeqEditOp[]) => {
      useDocs.setState((s) => ({ docs: { ...s.docs, [docId]: produce(s.docs[docId], (d: SequenceFileDoc) => { for (const op of ops) applyOpDraft(d, op); }) } }));
      return { ok: true };
    }) } },
    dispatchEvent: () => true,
  };
});

describe('find results', () => {
  it('scopes Find All to the selected steps, the file, or all open files', () => {
    const q = defaultFindQuery('COM3');
    expect(findOpen(q, 'selectedSteps').map((h) => h.value)).toEqual(['Open COM3']);
    expect(findOpen(q, 'file')).toHaveLength(2);
    expect(findOpen(q, 'openFiles', 1)).toHaveLength(3);
    expect(useFind.getState().active).toBe(1);
  });
  it('steps through hits and wraps around', () => {
    findOpen(defaultFindQuery('COM3'), 'openFiles');
    expect(useFind.getState().sets[0].cursor).toBe(0);
    step(0, -1);
    expect(useFind.getState().sets[0].cursor).toBe(2);
  });
  it('replaces the current hit, then all hits', async () => {
    findOpen(defaultFindQuery('COM3'), 'openFiles');
    expect(await replaceHits(0, 'COM4', 'current')).toBe(1);
    expect(useFind.getState().sets[0].hits).toHaveLength(2);
    expect(await replaceHits(0, 'COM4', 'all')).toBe(2);
    const b = useDocs.getState().docs.b;
    expect(b.sequences[0].locals.fields![0].value).toBe('COM4 backup');
    expect(findOpen(defaultFindQuery('COM3'), 'openFiles')).toHaveLength(0);
  });
});
