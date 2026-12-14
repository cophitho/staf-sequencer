// Variables pane, Station Globals and Types logic (Task 44): new variables of every kind, inserts, flags,
// numeric formats, bounds, station globals edits, and type helpers. Pure, no DOM.
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { hasFlag, PropFlags } from '../../shared/model/flags';
import { container, num, resolve } from '../../shared/model/property';
import { enumType, setTypeProtection } from '../../shared/model/types';
import { applyOpDraft } from '../../shared/ops/apply';
import { boundsError } from '../dialogs/VariableDialogs';
import { editTypeOp, newTypeDef, renameTypeOps } from '../types/typeOps';
import { emptyStation } from './stationStore';
import { applyToStationGlobals, buildFormat, insertOps, insertParent, newVariable, numericFormatOf, parseFormat, targetFor, uniqueName, withBounds, withFlags, withNumericFormat } from './varOps';
import { formatNumber } from './tree';

describe('new variables', () => {
  it('names like TestStand: Number, Number_1, Number_2', () => {
    expect(uniqueName('Number', [])).toBe('Number');
    expect(uniqueName('Number', ['number', 'Number_1'])).toBe('Number_2');
  });
  it('makes every basic kind and 64-bit numbers', () => {
    expect(newVariable({ kind: 'Number', numRep: 'Int64' }, 'N')).toMatchObject({ kind: 'Number', numRep: 'Int64', value: 0n });
    expect(newVariable({ kind: 'Boolean' }, 'B').value).toBe(false);
    expect(newVariable({ kind: 'Reference' }, 'R').value).toBeNull();
    expect(newVariable({ kind: 'Container' }, 'C').fields).toEqual([]);
  });
  it('makes multi-dimensional arrays with default elements', () => {
    const a = newVariable({ kind: 'Number', array: { lower: [0, 0], upper: [1, 2] } }, 'Grid');
    expect(a.kind).toBe('Array');
    expect(a.elements).toHaveLength(6);
    expect(a.elements![5].name).toBe('[1][2]');
  });
  it('instantiates named types, including in arrays', () => {
    const types = [enumType('Mode', [{ name: 'Fast', value: 0 }, { name: 'Slow', value: 1 }])];
    expect(newVariable({ kind: 'Named', typeName: 'Mode' }, 'M', types)).toMatchObject({ typeName: 'Mode' });
    const errs = newVariable({ kind: 'Named', typeName: 'Error', array: { lower: [0], upper: [1] } }, 'Errs');
    expect(errs.elements).toHaveLength(2);
    expect(errs.elements![0].typeName).toBe('Error');
    expect(resolve(errs.elements![0], 'Code')).toBeDefined();
  });
});

describe('inserting into a file', () => {
  it('inserts into a container row or beside a leaf', () => {
    const root = container('Locals', [container('Group', [num('A')]), num('B')]);
    expect(insertParent(root, 'Group')).toBe('Group');
    expect(insertParent(root, 'Group.A')).toBe('Group');
    expect(insertParent(root, 'B')).toBe('');
  });
  it('applies through the edit ops with a unique name', () => {
    const doc = newSequenceFile({ sequences: [newSequence('MainSequence', { locals: container('Locals', [num('Number')]) })] });
    const target = targetFor('Locals', 'MainSequence')!;
    const r = insertOps(doc.sequences[0].locals, target, '', { kind: 'Number' });
    for (const op of r.ops) applyOpDraft(doc, op);
    expect(r.name).toBe('Number_1');
    expect(doc.sequences[0].locals.fields!.map((f) => f.name)).toEqual(['Number', 'Number_1']);
  });
});

describe('flags, formats and bounds', () => {
  it('sets flags on a copy and keeps unknown bits', () => {
    const p = { ...num('X'), flags: 0x8000_0000 };
    const q = withFlags(p, (p.flags | PropFlags.Hidden) >>> 0);
    expect(hasFlag(q.flags, PropFlags.Hidden)).toBe(true);
    expect(q.flags & 0x8000_0000).not.toBe(0);
    expect(p.flags).toBe(0x8000_0000);
  });
  it('stores the numeric format as an attribute and round-trips the builder', () => {
    const p = withNumericFormat(num('X', 255), '%#x');
    expect(numericFormatOf(p)).toBe('%#x');
    expect(numericFormatOf(withNumericFormat(p, ''))).toBe('');
    expect(buildFormat({ type: 'real', precision: 3 })).toBe('%.3f');
    expect(buildFormat(parseFormat('%#8I64x'))).toBe('%#8I64x');
    expect(formatNumber(2.5, buildFormat({ type: 'exponent', precision: 2 }))).toBe('2.50e+0');
  });
  it('resizes arrays and validates bounds', () => {
    const a = newVariable({ kind: 'String', array: { lower: [0], upper: [1] } }, 'S');
    expect(withBounds(a, [0], [4]).elements).toHaveLength(5);
    expect(withBounds(a, [0], [-1]).elements).toHaveLength(0);
    expect(boundsError({ lower: [0], upper: [-1] })).toBeNull();
    expect(boundsError({ lower: [2], upper: [0] })).toMatch(/upper bound/);
  });
});

describe('station globals', () => {
  it('uses the same ops on the station document', () => {
    let st = emptyStation();
    st = applyToStationGlobals(st, insertOps(st.stationGlobals, { tree: 'fileGlobals' }, '', { kind: 'String' }).ops);
    st = applyToStationGlobals(st, [{ op: 'setValue', target: { tree: 'fileGlobals' }, path: 'String', value: 'PSU1' }]);
    st = applyToStationGlobals(st, [{ op: 'renameProperty', target: { tree: 'fileGlobals' }, path: 'String', newName: 'Psu' }]);
    expect(resolve(st.stationGlobals, 'Psu')?.value).toBe('PSU1');
  });
});

describe('types', () => {
  it('creates types with free names and renames by delete and add', () => {
    const t = newTypeDef('Container', ['Type'], 'a.seq');
    expect(t.name).toBe('Type_1');
    expect(renameTypeOps(t, 'Board', []).map((o) => o.op)).toEqual(['deleteType', 'addType']);
    expect(() => renameTypeOps(t, 'Error', ['Error'])).toThrow(/already exists/);
  });
  it('refuses to edit a protected type without its password', () => {
    const t = setTypeProtection(newTypeDef('Number', [], 'a.seq'), 'edit', 'pw');
    expect(() => editTypeOp(t, (d) => { d.version = '2.0.0.0'; })).toThrow(/password/);
    const op = editTypeOp(t, (d) => { d.version = '2.0.0.0'; }, 'pw');
    expect(op.op === 'updateType' && op.type.version).toBe('2.0.0.0');
  });
});

describe('export and import items', () => {
  it('round-trips Int64 values and renames clashing names', async () => {
    const { exportablePlain, importedItems } = await import('./itemsFile');
    const file = exportablePlain([{ name: 'Count', kind: 'Number', numRep: 'Int64', value: 9007199254740993n, flags: 0 }]);
    const back = importedItems(JSON.parse(JSON.stringify(file)), ['Count']);
    expect('items' in back && back.items[0].value).toBe(9007199254740993n);
    expect('items' in back && back.items[0].name).not.toBe('Count');
    expect(importedItems({ nope: 1 }, [])).toEqual({ error: 'That file does not hold exported items.' });
  });
});
