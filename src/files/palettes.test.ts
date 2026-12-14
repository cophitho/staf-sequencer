import { describe, expect, it } from 'vitest';
import { newSequenceFile } from '../shared/model/factory';
import { num, str } from '../shared/model/property';
import { containerType, instantiate } from '../shared/model/types';
import { PaletteSet, loadPaletteFromDoc, loadStationPalettes, paletteToDoc } from './palettes';

const widget = (version: string, extra = false) =>
  containerType('Widget', [num('Gain', 1), ...(extra ? [str('Note')] : [])], { version, sourceFile: '' });

describe('type palettes', () => {
  it('load from a document and write back keeping everything but the types', () => {
    const doc = newSequenceFile({ path: '/st/MyTypes.ini', sequences: [], types: [widget('1.0')], unknown: [{ xml: '<Keep/>' }] });
    const p = loadPaletteFromDoc(doc);
    expect(p.path).toBe('/st/MyTypes.ini');
    expect(p.types[0].sourceFile).toBe('/st/MyTypes.ini');
    p.types.push(containerType('Other', [], { sourceFile: '' }));
    const out = paletteToDoc(p);
    expect(out.unknown).toEqual([{ xml: '<Keep/>' }]);
    expect(out.types.map((t) => t.name)).toEqual(['Widget', 'Other']);
    expect(out.types.every((t) => t.sourceFile === '/st/MyTypes.ini')).toBe(true);
    expect(doc.types).toHaveLength(1); // source untouched
    const fresh = paletteToDoc({ path: '/st/New.ini', types: [] });
    expect(fresh.sequences).toEqual([]);
  });

  it('lookup follows list order; duplicates are reported', () => {
    const a = { path: 'A.ini', types: [{ ...widget('1.0'), sourceFile: 'A.ini' }] };
    const b = { path: 'B.ini', types: [{ ...widget('2.0'), sourceFile: 'B.ini' }] };
    const set = new PaletteSet([a, b]);
    expect(set.find('widget')?.palette.path).toBe('A.ini');
    expect(set.duplicates()).toEqual([{ name: 'Widget', paths: ['A.ini', 'B.ini'] }]);
    set.move('B.ini', 0);
    expect(set.find('Widget')?.type.version).toBe('2.0');
    expect(set.types()).toHaveLength(1);
    expect(() => set.add(a)).toThrow(/already/);
    expect(set.remove('a.INI')).toBe(true);
    expect(set.paths()).toEqual(['B.ini']);
  });

  it('registry has standard types plus palette types', () => {
    const set = new PaletteSet([{ path: 'A.ini', types: [widget('1.0')] }]);
    const reg = set.registry();
    expect(instantiate(reg, 'Widget').fields![0].name).toBe('Gain');
    expect(reg.has('Error')).toBe(true);
  });

  it('conflict check on file open: newer file type prompts, equal version keeps the palette', () => {
    const set = new PaletteSet([{ path: 'MyTypes.ini', types: [{ ...widget('1.0.0.0'), sourceFile: 'MyTypes.ini' }] }]);
    const newer = newSequenceFile({ path: 'Test.seq', types: [widget('1.0.1.0', true)] });
    const [c] = set.checkFile(newer);
    expect(c).toMatchObject({ typeName: 'Widget', palettePath: 'MyTypes.ini', paletteVersion: '1.0.0.0', fileVersion: '1.0.1.0' });
    expect(c.resolution.action).toBe('prompt');
    expect(c.resolution.message).toContain('Test.seq');
    expect(newer.types[0].version).toBe('1.0.1.0'); // nothing changed

    const same = newSequenceFile({ path: 'T2.seq', types: [widget('1.0.0.0', true)] });
    expect(set.checkFile(same)[0].resolution.action).toBe('keep');
    expect(set.checkFile(newSequenceFile({ types: [widget('1.0.0.0')] }))).toEqual([]);
  });

  it('station palettes load in order and a bad one is skipped with an error', async () => {
    const { set, errors } = await loadStationPalettes(['A.ini', 'Bad.ini', 'C.ini'], async (p) => {
      if (p === 'Bad.ini') throw new Error('Not a type palette.');
      return newSequenceFile({ path: p, sequences: [], types: [containerType(p.replace('.ini', ''), [], { sourceFile: '' })] });
    });
    expect(set.paths()).toEqual(['A.ini', 'C.ini']);
    expect(errors).toEqual([{ path: 'Bad.ini', message: 'Not a type palette.' }]);
  });
});
