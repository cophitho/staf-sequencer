// Insertion Palette logic (Task 41). jsdom is not installed, so these cover the pure functions the pane uses.
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { container, num, str } from '../../shared/model/property';
import type { TypeDef } from '../../shared/model/doc';
import { stepTypeDef } from '../../shared/steps/builtins/core';
import { getStepType, register, stepTypes } from '../../shared/steps/registry';
import {
  adapterForFile, combineStepTypes, combinedTypeName, createStep, instantiateSequence, instantiateSteps, paletteTree,
  stepForFile, templateFromSequence, templateFromSteps, typeDefFor,
} from './model';

describe('Step Types tree', () => {
  it('puts Tests first, single types next, then folders, and holds every registered type', () => {
    const tree = paletteTree();
    expect(tree[0]).toMatchObject({ kind: 'folder', name: 'Tests' });
    const names = tree.map((n) => (n.kind === 'folder' ? `[${n.name}]` : n.item.type));
    expect(names).toContain('Action');
    expect(names).toContain('[Flow Control]');
    expect(names.indexOf('Action')).toBeLessThan(names.indexOf('[Flow Control]'));
    const all = tree.flatMap((n) => (n.kind === 'folder' ? n.children : [n.item])).map((t) => t.type);
    for (const t of stepTypes()) expect(all).toContain(t.type);
  });

  it('reacts to whatever is registered', () => {
    register({ type: 'Zz_PaletteProbe', displayName: 'Probe', category: 'Custom', usesModule: false, editTabs: [],
      description: 'test', create: (n = 'Probe') => getStepType('Label')!.create(n) });
    const custom = paletteTree().find((n) => n.kind === 'folder' && n.name === 'Custom');
    expect(custom && custom.kind === 'folder' && custom.children.some((c) => c.type === 'Zz_PaletteProbe')).toBe(true);
  });

  it('lists step types defined in the open file', () => {
    const t: TypeDef = { name: 'MyStep', version: '1.0.0.0', kind: 'StepType', root: container('Step'), protection: 'none', sourceFile: '',
      stepType: { substeps: [], codeTemplates: [], menuName: 'My Step' } };
    const all = paletteTree(stepTypes(), [t]).flatMap((n) => (n.kind === 'folder' ? n.children : [n.item]));
    expect(all.find((x) => x.type === 'MyStep')).toMatchObject({ displayName: 'My Step', source: 'file' });
  });

  it('flags NI-only types', () => {
    const all = paletteTree().flatMap((n) => (n.kind === 'folder' ? n.children : [n.item]));
    const flagged = all.filter((t) => t.unsupported);
    for (const f of flagged) expect(stepTypes().find((t) => t.type === f.type)?.unsupported).toBe(true);
  });
});

describe('creating steps', () => {
  it('names new steps uniquely and applies the selected adapter to module steps', () => {
    const s = createStep('Action', 'Python', ['Action']);
    expect(s.name).toBe('Action 1');
    expect(s.adapter).toBe('Python');
    expect(s.module?.adapter).toBe('Python');
  });

  it('keeps a fixed adapter and ignores the adapter for steps without a module', () => {
    expect(createStep('SequenceCall', 'Python', []).adapter).toBe('Sequence');
    const label = createStep('Label', 'Python', []);
    expect(label.module).toBeUndefined();
  });

  it('maps dropped files to adapters', () => {
    expect(adapterForFile('/a/b/measure.py')).toBe('Python');
    expect(adapterForFile('C:\\x\\drv.DLL')).toBe('DLL');
    expect(adapterForFile('Video Test.vi')).toBe('LabVIEW');
    expect(adapterForFile('flow.lfp')).toBe('LabFlow');
    expect(adapterForFile('notes.txt')).toBeNull();
    const s = stepForFile('/bench/measure_vout.py', []);
    expect(s).toMatchObject({ type: 'Action', name: 'measure_vout', adapter: 'Python' });
    expect(s.module).toMatchObject({ adapter: 'Python', path: '/bench/measure_vout.py' });
    expect(() => stepForFile('a.txt', [])).toThrow(/\.py/);
  });
});

describe('Step Type Combination', () => {
  const a: TypeDef = {
    name: 'A', version: '1.0.0.0', kind: 'StepType', protection: 'none', sourceFile: '',
    root: container('Step', [num('Shared', 1), str('OnlyA', 'a')]),
    stepType: { menuName: 'A', substeps: [{ kind: 'PostStep', name: 'Post', module: { adapter: 'None', params: [] } }], codeTemplates: [] },
  };
  const b: TypeDef = {
    name: 'B', version: '1.0.0.0', kind: 'StepType', protection: 'none', sourceFile: '',
    root: container('Step', [num('Shared', 2), str('OnlyB', 'b')]),
    stepType: { menuName: 'B', substeps: [{ kind: 'PostStep', name: 'Post', module: { adapter: 'None', params: [] } },
      { kind: 'Edit', name: 'Edit B', module: { adapter: 'None', params: [] } }], codeTemplates: [] },
  };

  it('unions properties and substeps, the first type winning name clashes', () => {
    const c = combineStepTypes(a, b, 'A_B');
    const names = c.root.fields!.map((f) => f.name);
    expect(names).toEqual(['Shared', 'OnlyA', 'OnlyB']);
    expect(c.root.fields!.find((f) => f.name === 'Shared')!.value).toBe(1);
    expect(c.stepType!.substeps.map((s) => s.name)).toEqual(['Post', 'Edit B']);
    expect(c).toMatchObject({ name: 'A_B', kind: 'StepType' });
  });

  it('combines built-in types and names the result uniquely', () => {
    const doc = newSequenceFile();
    const x = typeDefFor('NumericLimitTest', [], stepTypeDef);
    const y = typeDefFor('MessagePopup', [], stepTypeDef) ?? typeDefFor('Action', [], stepTypeDef);
    expect(x && y).toBeTruthy();
    const name = combinedTypeName('NumericLimitTest', 'MessagePopup', doc);
    expect(name).toBe('NumericLimitTest_MessagePopup');
    doc.types.push(combineStepTypes(x!, y!, name));
    expect(combinedTypeName('NumericLimitTest', 'MessagePopup', doc)).toBe('NumericLimitTest_MessagePopup2');
  });
});

describe('Templates', () => {
  it('inserts fresh copies of step templates with new ids and unique names', () => {
    const s1 = createStep('Action', 'None', []);
    const t = templateFromSteps([s1]);
    const copies = instantiateSteps(t, ['Action']);
    expect(copies[0].id).not.toBe(s1.id);
    expect(copies[0].name).toBe('Action 1');
    expect(t.steps![0].id).toBe(s1.id);
  });

  it('inserts sequence templates under a unique name', () => {
    const doc = newSequenceFile();
    const seq = newSequence('MainSequence');
    seq.main.push(createStep('Action', 'None', []));
    const copy = instantiateSequence(templateFromSequence(seq), doc);
    expect(copy.name).toBe('MainSequence1');
    expect(copy.main[0].id).not.toBe(seq.main[0].id);
  });
});
