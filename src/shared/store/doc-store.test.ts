import { beforeEach, describe, expect, it } from 'vitest';
import type { SequenceFileDoc } from '../model/doc';
import { newSequence, newSequenceFile, newStep } from '../model/factory';
import { clone, container, num } from '../model/property';
import { containerType } from '../model/types';
import type { SeqEditOp } from '../ops/seq-edit-op';
import { OpError, SeqDocStore, type StoreEvent } from './doc-store';

const MAIN = 'MainSequence';
function fixture(): SequenceFileDoc {
  return newSequenceFile({
    sequences: [newSequence(MAIN, { main: [newStep('Action', 'A', { id: 'a' }), newStep('Action', 'B', { id: 'b' })], locals: container('Locals', [num('x', 1), num('big', 2n ** 62n, 'Int64')]) })],
    types: [containerType('Widget', [num('Gain', 1)], { sourceFile: 'f.seq' })],
  });
}
const add = (id: string, index = 0): SeqEditOp => ({ op: 'insertSteps', seq: MAIN, group: 'Main', index, steps: [newStep('Action', id.toUpperCase(), { id })] });
const L = { tree: 'locals' as const, seq: MAIN };

describe('SeqDocStore', () => {
  let s: SeqDocStore;
  let id: string;
  let events: StoreEvent[];
  const ids = () => s.get(id).sequences[0].main.map((x) => x.id);
  beforeEach(() => {
    s = new SeqDocStore();
    id = s.open(fixture(), '/f.seq');
    events = [];
    s.on((e) => events.push(e));
  });

  it('undo restores exact tree', () => {
    const before = clone(s.get(id));
    s.apply(id, [add('c', 1), { op: 'setValue', target: L, path: 'big', value: 2n ** 63n - 1n }], { label: 'one', source: 'user' });
    s.apply(id, [{ op: 'renameProperty', target: L, path: 'x', newName: 'y' }, { op: 'deleteSteps', stepIds: ['a'] }], { label: 'two', source: 'user' });
    s.apply(id, [{ op: 'addSequence', sequence: newSequence('S2') }, { op: 'moveSteps', stepIds: ['b'], seq: 'S2', group: 'Setup', index: 0 }], { label: 'three', source: 'user' });
    s.apply(id, [{ op: 'updateType', type: containerType('Widget', [num('Gain', 9)], { sourceFile: 'f.seq', version: '2.0' }) }], { label: 'four', source: 'user' });
    s.apply(id, [{ op: 'replaceProperty', target: L, path: '', prop: container('L2') }], { label: 'five', source: 'user' });
    const after = clone(s.get(id));
    while (s.undo(id));
    expect(s.get(id)).toEqual(before);
    expect(s.undo(id)).toBe(false);
    while (s.redo(id));
    expect(s.get(id)).toEqual(after);
  });

  it('agent group undoes as one', () => {
    const before = clone(s.get(id));
    s.beginGroup(id, 'g1');
    s.apply(id, [add('c')], { label: 'Add C', source: 'agent', group: 'g1' });
    s.apply(id, [{ op: 'setValue', target: L, path: 'x', value: 5 }], { label: 'Set x', source: 'agent', group: 'g1' });
    s.apply(id, [{ op: 'renameStep', stepId: 'a', name: 'Alpha' }], { label: 'Rename', source: 'agent', group: 'g1' });
    expect(s.openGroup(id)).toBe('g1');
    const labels = s.closeGroup(id, 'g1', false);
    expect(labels).toEqual(['Add C', 'Set x', 'Rename']);
    expect(s.get(id)).toEqual(before);
    expect(s.openGroup(id)).toBeNull();
    expect(s.undo(id)).toBe(false);
    expect(s.redo(id)).toBe(false); // reverted group edits cannot be redone
    expect(events.at(-1)).toEqual({ t: 'group-closed', docId: id, group: 'g1', kept: false, labels: ['Add C', 'Set x', 'Rename'] });
  });

  it('agent group: keep leaves edits, each still undoable; a new group closes the old one as kept', () => {
    s.apply(id, [add('c')], { label: 'Add C', source: 'agent', group: 'g1' });
    expect(s.openGroup(id)).toBe('g1');
    s.apply(id, [add('d')], { label: 'Add D', source: 'agent', group: 'g2' });
    expect(events).toContainEqual({ t: 'group-closed', docId: id, group: 'g1', kept: true, labels: ['Add C'] });
    expect(s.closeGroup(id, 'g2', true)).toEqual(['Add D']);
    expect(ids()).toEqual(['d', 'c', 'a', 'b']);
    s.undo(id);
    expect(ids()).toEqual(['c', 'a', 'b']);
    expect(s.closeGroup(id, 'g2', true)).toEqual([]); // not open any more
  });

  it('edits refuse while locked for a run', () => {
    s.apply(id, [add('c')], { label: 'Add C', source: 'user' });
    s.lock(id, 'run');
    expect(s.isLocked(id)).toBe(true);
    expect(s.lockReason(id)).toBe('run');
    const snapshot = s.get(id);
    expect(() => s.apply(id, [add('d')], { label: 'Add D', source: 'user' })).toThrow(new OpError('Stop the run to edit this sequence file.'));
    expect(() => s.apply(id, [add('d')], { label: 'Add D', source: 'agent', group: 'g' })).toThrow(OpError);
    expect(() => s.undo(id)).toThrow(OpError);
    expect(() => s.redo(id)).toThrow(OpError);
    expect(s.get(id)).toBe(snapshot);
    expect(s.openGroup(id)).toBeNull();
    s.unlock(id);
    expect(s.lockReason(id)).toBeUndefined();
    s.apply(id, [add('d')], { label: 'Add D', source: 'user' });
    expect(ids()).toContain('d');
  });

  it('user edit keeps open agent group', () => {
    s.beginGroup(id, 'g1');
    s.apply(id, [add('c')], { label: 'Add C', source: 'agent', group: 'g1' });
    s.apply(id, [add('u', 99)], { label: 'User add', source: 'user' });
    expect(events).toContainEqual({ t: 'group-closed', docId: id, group: 'g1', kept: true, labels: ['Add C'] });
    expect(s.openGroup(id)).toBeNull();
    expect(ids()).toEqual(['c', 'a', 'b', 'u']);
    // A later revert of g1 does nothing: the user has built on top of it.
    expect(s.closeGroup(id, 'g1', false)).toEqual([]);
    expect(ids()).toEqual(['c', 'a', 'b', 'u']);
  });

  it('a failing op leaves the doc and the undo stack unchanged', () => {
    const before = s.get(id);
    expect(() => s.apply(id, [add('c'), { op: 'deleteSteps', stepIds: ['nope'] }], { label: 'bad', source: 'user' })).toThrow(OpError);
    expect(s.get(id)).toBe(before);
    expect(s.undo(id)).toBe(false);
    expect(s.isDirty(id)).toBe(false);
  });

  it('dirty follows the save point through undo and redo', () => {
    s.apply(id, [add('c')], { label: 'Add C', source: 'user' });
    expect(s.isDirty(id)).toBe(true);
    s.markSaved(id);
    expect(s.isDirty(id)).toBe(false);
    s.undo(id);
    expect(s.isDirty(id)).toBe(true);
    s.redo(id);
    expect(s.isDirty(id)).toBe(false);
    s.markDirty(id);
    expect(s.isDirty(id)).toBe(true);
  });

  it('emits patches; a new apply clears redo; a no-op apply records nothing', () => {
    s.apply(id, [add('c')], { label: 'Add C', source: 'user' });
    expect(events[0]).toMatchObject({ t: 'patches', docId: id });
    s.undo(id);
    s.apply(id, [add('d')], { label: 'Add D', source: 'user' });
    expect(s.redo(id)).toBe(false);
    const n = events.length;
    s.apply(id, [{ op: 'setValue', target: L, path: 'x', value: 1 }], { label: 'same', source: 'user' });
    expect(events.length).toBe(n);
  });

  it('documents are immutable snapshots', () => {
    const before = s.get(id);
    s.apply(id, [add('c')], { label: 'Add C', source: 'user' });
    expect(before.sequences[0].main.map((x) => x.id)).toEqual(['a', 'b']);
    expect(Object.isFrozen(s.get(id))).toBe(true);
  });

  it('paths, ids and close', () => {
    expect(s.pathOf(id)).toBe('/f.seq');
    s.setPath(id, '/g.seq');
    expect(s.pathOf(id)).toBe('/g.seq');
    const id2 = s.open(fixture(), null);
    expect(s.ids()).toEqual([id, id2]);
    s.close(id);
    expect(s.ids()).toEqual([id2]);
    expect(() => s.get(id)).toThrow(OpError);
  });
});
