import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SequenceFileDoc } from '../model/doc';
import { newSequence, newSequenceFile, newStep } from '../model/factory';
import { container, num, resolve, str } from '../model/property';
import { containerType, setTypeProtection } from '../model/types';
import { OpError, applyOpDraft, findSequence, locateStep } from './apply';
import type { SeqEditOp } from './seq-edit-op';

function fixture(): SequenceFileDoc {
  const a = newStep('Action', 'A', { id: 'a' });
  const b = newStep('Action', 'B', { id: 'b' });
  const c = newStep('Action', 'C', { id: 'c' });
  const main = newSequence('MainSequence', { main: [a, b, c], locals: container('Locals', [num('x', 1), container('box', [str('s', 'v')])]) });
  return newSequenceFile({
    sequences: [main, newSequence('Sub')],
    fileGlobals: container('FileGlobals', [num('g', 2)]),
    types: [containerType('Widget', [num('Gain', 1)], { sourceFile: 'x.seq' })],
  });
}

const run = (doc: SequenceFileDoc, ...ops: SeqEditOp[]) =>
  produce(doc, (d) => { for (const op of ops) applyOpDraft(d, op); });
const L = { tree: 'locals' as const, seq: 'MainSequence' };
const mainIds = (d: SequenceFileDoc) => findSequence(d, 'MainSequence').main.map((s) => s.id);

describe('every SeqEditOp kind', () => {
  it('setValue converts to the property kind; refuses containers', () => {
    const d = run(fixture(), { op: 'setValue', target: L, path: 'x', value: '7' }, { op: 'setValue', target: { tree: 'fileGlobals' }, path: 'g', value: 3 });
    expect(resolve(findSequence(d, 'MainSequence').locals, 'x')?.value).toBe(7);
    expect(d.fileGlobals.fields![0].value).toBe(3);
    expect(() => run(fixture(), { op: 'setValue', target: L, path: 'box', value: 1 })).toThrow(OpError);
    expect(() => run(fixture(), { op: 'setValue', target: L, path: 'nope', value: 1 })).toThrow(OpError);
  });
  it('insertProperty at an index; refuses duplicates and bad names', () => {
    const d = run(fixture(), { op: 'insertProperty', target: L, parentPath: '', prop: num('y'), index: 0 });
    expect(findSequence(d, 'MainSequence').locals.fields!.map((f) => f.name)).toEqual(['y', 'x', 'box']);
    const e = run(fixture(), { op: 'insertProperty', target: L, parentPath: 'box', prop: num('n') });
    expect(resolve(findSequence(e, 'MainSequence').locals, 'box.n')).toBeDefined();
    expect(() => run(fixture(), { op: 'insertProperty', target: L, parentPath: '', prop: num('X') })).toThrow(/already exists/);
    expect(() => run(fixture(), { op: 'insertProperty', target: L, parentPath: '', prop: num('1bad') })).toThrow(/valid property name/);
    expect(() => run(fixture(), { op: 'insertProperty', target: L, parentPath: 'x', prop: num('n') })).toThrow(/container/);
  });
  it('deleteProperty', () => {
    const d = run(fixture(), { op: 'deleteProperty', target: L, path: 'box.s' });
    expect(resolve(findSequence(d, 'MainSequence').locals, 'box')!.fields).toEqual([]);
    expect(() => run(fixture(), { op: 'deleteProperty', target: L, path: 'zz' })).toThrow(OpError);
  });
  it('renameProperty, including a case-only rename', () => {
    const d = run(fixture(), { op: 'renameProperty', target: L, path: 'x', newName: 'X' }, { op: 'renameProperty', target: L, path: 'box', newName: 'crate' });
    expect(findSequence(d, 'MainSequence').locals.fields!.map((f) => f.name)).toEqual(['X', 'crate']);
    expect(() => run(fixture(), { op: 'renameProperty', target: L, path: 'x', newName: 'box' })).toThrow(/already exists/);
    expect(() => run(fixture(), { op: 'renameProperty', target: L, path: 'x', newName: 'a b' })).toThrow(/valid property name/);
  });
  it('replaceProperty keeps the slot name, and replaces a whole tree cleanly', () => {
    const d = run(fixture(), { op: 'replaceProperty', target: L, path: 'box', prop: str('other', 'z') });
    expect(resolve(findSequence(d, 'MainSequence').locals, 'box')).toMatchObject({ name: 'box', kind: 'String', value: 'z' });
    const withComment = produce(fixture(), (x) => { findSequence(x, 'MainSequence').locals.comment = 'old'; });
    const e = run(withComment, { op: 'replaceProperty', target: L, path: '', prop: container('Whatever', [num('only')]) });
    const locals = findSequence(e, 'MainSequence').locals;
    expect(locals.name).toBe('Locals');
    expect(locals.comment).toBeUndefined();
    expect(locals.fields!.map((f) => f.name)).toEqual(['only']);
  });
  it('insertSteps clamps the index and refuses duplicate ids', () => {
    const d = run(fixture(), { op: 'insertSteps', seq: 'MainSequence', group: 'Main', index: 99, steps: [newStep('Action', 'D', { id: 'd' })] });
    expect(mainIds(d)).toEqual(['a', 'b', 'c', 'd']);
    expect(() => run(fixture(), { op: 'insertSteps', seq: 'MainSequence', group: 'Main', index: 0, steps: [newStep('Action', 'X', { id: 'a' })] })).toThrow(/in use/);
    const twin = [newStep('Action', 'X', { id: 'z' }), newStep('Action', 'Y', { id: 'z' })];
    expect(() => run(fixture(), { op: 'insertSteps', seq: 'MainSequence', group: 'Main', index: 0, steps: twin })).toThrow(/in use/);
  });
  it('deleteSteps', () => {
    const d = run(fixture(), { op: 'deleteSteps', stepIds: ['a', 'c'] });
    expect(mainIds(d)).toEqual(['b']);
    expect(() => run(fixture(), { op: 'deleteSteps', stepIds: ['nope'] })).toThrow(OpError);
  });
  it('moveSteps within a group and across sequences and groups', () => {
    expect(mainIds(run(fixture(), { op: 'moveSteps', stepIds: ['a'], seq: 'MainSequence', group: 'Main', index: 3 }))).toEqual(['b', 'c', 'a']);
    expect(mainIds(run(fixture(), { op: 'moveSteps', stepIds: ['c', 'b'], seq: 'MainSequence', group: 'Main', index: 0 }))).toEqual(['c', 'b', 'a']);
    const d = run(fixture(), { op: 'moveSteps', stepIds: ['b'], seq: 'Sub', group: 'Cleanup', index: 0 });
    expect(findSequence(d, 'Sub').cleanup.map((s) => s.id)).toEqual(['b']);
    expect(locateStep(d, 'b')?.group).toBe('Cleanup');
  });
  it('renameStep, setStepSettings, setStepComment', () => {
    const d = run(fixture(),
      { op: 'renameStep', stepId: 'a', name: 'Alpha' },
      { op: 'setStepSettings', stepId: 'a', settings: { precondition: 'Locals.x > 0', runMode: 'Skip' } },
      { op: 'setStepComment', stepId: 'a', comment: 'note' });
    const s = locateStep(d, 'a')!.step;
    expect(s.name).toBe('Alpha');
    expect(s.settings.precondition).toBe('Locals.x > 0');
    expect(s.settings.runMode).toBe('Skip');
    expect(s.settings.recordResult).toBe(true);
    expect(s.comment).toBe('note');
    expect(() => run(fixture(), { op: 'renameStep', stepId: 'nope', name: 'x' })).toThrow(OpError);
  });
  it('setModule sets and clears the module', () => {
    const mod = { adapter: 'Python', path: 'm.py', entry: 'f', params: [] };
    const d = run(fixture(), { op: 'setModule', stepId: 'a', adapter: 'Python', module: mod });
    expect(locateStep(d, 'a')!.step.module).toEqual(mod);
    const e = run(d, { op: 'setModule', stepId: 'a', adapter: 'None' });
    expect(locateStep(e, 'a')!.step.module).toBeUndefined();
    expect(locateStep(e, 'a')!.step.adapter).toBe('None');
  });
  it('addSequence, deleteSequence, renameSequence, setSequenceComment', () => {
    let d = run(fixture(), { op: 'addSequence', sequence: newSequence('New'), index: 1 });
    expect(d.sequences.map((s) => s.name)).toEqual(['MainSequence', 'New', 'Sub']);
    expect(() => run(d, { op: 'addSequence', sequence: newSequence('New') })).toThrow(/already exists/);
    d = run(d, { op: 'renameSequence', name: 'New', newName: 'Newer' }, { op: 'renameSequence', name: 'Sub', newName: 'Sub' });
    expect(d.sequences.map((s) => s.name)).toEqual(['MainSequence', 'Newer', 'Sub']);
    expect(() => run(d, { op: 'renameSequence', name: 'Newer', newName: 'Sub' })).toThrow(/already exists/);
    d = run(d, { op: 'setSequenceComment', name: 'Sub', comment: 'c' }, { op: 'deleteSequence', name: 'Newer' });
    expect(findSequence(d, 'Sub').comment).toBe('c');
    expect(d.sequences).toHaveLength(2);
    expect(() => run(d, { op: 'deleteSequence', name: 'Newer' })).toThrow(OpError);
  });
  it('setModelOption', () => {
    const d = run(fixture(), { op: 'setModelOption', option: { kind: 'file', path: 'BatchModel.seq' } });
    expect(d.modelOption).toEqual({ kind: 'file', path: 'BatchModel.seq' });
  });
  it('addType, updateType, deleteType', () => {
    const t2 = containerType('Other', [], { sourceFile: 'x.seq' });
    let d = run(fixture(), { op: 'addType', type: t2 });
    expect(d.types.map((t) => t.name)).toEqual(['Widget', 'Other']);
    expect(() => run(d, { op: 'addType', type: t2 })).toThrow(/already exists/);
    d = run(d, { op: 'updateType', type: { ...t2, version: '2.0' } });
    expect(d.types[1].version).toBe('2.0');
    d = run(d, { op: 'deleteType', name: 'Other' });
    expect(d.types).toHaveLength(1);
    expect(() => run(d, { op: 'updateType', type: t2 })).toThrow(OpError);
  });
  it('updateType refuses a protected type without its password', () => {
    const locked = setTypeProtection(containerType('Widget', [num('Gain', 1)], { sourceFile: 'x.seq' }), 'edit', 'pw');
    const doc = produce(fixture(), (d) => { d.types[0] = locked; });
    const edit = { ...locked, version: '9.0' };
    expect(() => run(doc, { op: 'updateType', type: edit })).toThrow(/password protected/);
    expect(() => run(doc, { op: 'updateType', type: edit, password: 'nope' })).toThrow(/password protected/);
    expect(run(doc, { op: 'updateType', type: edit, password: 'pw' }).types[0].version).toBe('9.0');
    const fromTestStand = produce(fixture(), (d) => { d.types[0].protection = 'view'; });
    expect(() => run(fromTestStand, { op: 'updateType', type: fixture().types[0], password: '' })).toThrow(/password protected/);
  });
  it('overrideCallback adds a Callback sequence under the callback name', () => {
    const d = run(fixture(), { op: 'overrideCallback', name: 'PreUUT', sequence: newSequence('ignored') });
    expect(findSequence(d, 'PreUUT').kind).toBe('Callback');
    expect(() => run(d, { op: 'overrideCallback', name: 'PreUUT', sequence: newSequence('x') })).toThrow(/already exists/);
  });
  it('property targets: step, seqProps, parameters, fileProps, type', () => {
    const d = run(fixture(),
      { op: 'insertProperty', target: { tree: 'step', stepId: 'a' }, parentPath: 'Result', prop: num('Numeric') },
      { op: 'setValue', target: { tree: 'seqProps', seq: 'MainSequence' }, path: 'RecordResults', value: 0 },
      { op: 'insertProperty', target: { tree: 'parameters', seq: 'Sub' }, parentPath: '', prop: str('p') },
      { op: 'insertProperty', target: { tree: 'fileProps' }, parentPath: '', prop: str('Note', 'n') },
      { op: 'setValue', target: { tree: 'type', typeName: 'Widget' }, path: 'Gain', value: 4 });
    expect(resolve(locateStep(d, 'a')!.step.props, 'Result.Numeric')).toBeDefined();
    expect(findSequence(d, 'MainSequence').props.fields![0].value).toBe(0);
    expect(findSequence(d, 'Sub').parameters.fields![0].name).toBe('p');
    expect(d.props.fields![0].value).toBe('n');
    expect(d.types[0].root.fields![0].value).toBe(4);
    expect(() => run(fixture(), { op: 'setValue', target: { tree: 'step', stepId: 'zz' }, path: 'x', value: 1 })).toThrow(/no longer exists/);
    expect(() => run(fixture(), { op: 'setValue', target: { tree: 'type', typeName: 'Nope' }, path: 'x', value: 1 })).toThrow(/No type/);
  });
});
