import { describe, expect, it } from 'vitest';
import type { TypeDef } from './doc';
import { setNumElements } from './arrays';
import { num, resolve, str, container } from './property';
import {
  TypeProtectionError, TypeRegistry, TypeSystemError, arrayType, bumpVersion, canEditType, checkEnumValue,
  compareVersions, containerType, editType, elementMaker, enumName, enumType, instantiate, isTypeHidden,
  numericType, referenceType, resolveTypeConflict, setTypeProtection, standardTypes, typesEqual, viewType,
} from './types';

const widget = (version: string, sourceFile: string, extra = 0): TypeDef =>
  containerType('Widget', [num('Gain', 1), ...(extra ? [num('Offset', extra)] : [])], { version, sourceFile });

describe('named data types', () => {
  it('standard named types exist and instantiate', () => {
    const reg = TypeRegistry.withStandardTypes();
    for (const n of ['Error', 'Path', 'Expression', 'CommonResults', 'AnalogWaveform', 'DigitalWaveform'])
      expect(reg.has(n), n).toBe(true);
    const err = instantiate(reg, 'Error', 'MyErr');
    expect(err.name).toBe('MyErr');
    expect(err.typeName).toBe('Error');
    expect(resolve(err, 'Occurred')?.value).toBe(false);
    expect(instantiate(reg, 'Path').kind).toBe('Path');
    expect(instantiate(reg, 'Expression').kind).toBe('Expression');
    expect(resolve(instantiate(reg, 'AnalogWaveform', 'w'), 'Y')?.kind).toBe('Array');
    expect(reg.get('LabVIEWAnalogWaveform')?.name).toBe('AnalogWaveform');
    expect(reg.get('error')?.name).toBe('Error');
  });
  it('instances are independent copies of the default value', () => {
    const reg = new TypeRegistry([widget('1.0.0.0', 'a.seq')]);
    const a = instantiate(reg, 'Widget', 'a');
    a.fields![0].value = 5;
    expect(instantiate(reg, 'Widget').fields![0].value).toBe(1);
    expect(() => instantiate(reg, 'Nope')).toThrow(TypeSystemError);
  });
  it('numeric representations, references and arrays', () => {
    const reg = new TypeRegistry([
      numericType('Counter', 'UInt64'),
      referenceType('Handle'),
      arrayType('Matrix', { kind: 'Number' }, [0, 0], [1, 1]),
      arrayType('Widgets', { kind: 'Container', typeName: 'Widget' }),
      widget('1.0.0.0', 'x'),
    ]);
    expect(instantiate(reg, 'Counter').value).toBe(0n);
    expect(instantiate(reg, 'Handle').kind).toBe('Reference');
    const m = instantiate(reg, 'Matrix');
    expect(m.elements!.map((e) => e.name)).toEqual(['[0][0]', '[0][1]', '[1][0]', '[1][1]']);
    const ws = instantiate(reg, 'Widgets');
    setNumElements(ws, 2, elementMaker(reg));
    expect(ws.elements![1].typeName).toBe('Widget');
    expect(resolve(ws, '[1].Gain')?.value).toBe(1);
    expect(() => reg.add(widget('2.0', 'y'))).toThrow(/already loaded/);
  });
});

describe('enum values validate', () => {
  const color = enumType('Color', [{ name: 'Red', value: 0 }, { name: 'Green', value: 1 }, { name: 'Blue', value: 2 }], { strict: true });
  const loose = enumType('Loose', [{ name: 'A', value: 1 }]);
  const perms = enumType('Perms', [{ name: 'Read', value: 1 }, { name: 'Write', value: 2 }, { name: 'Exec', value: 4 }], { flags: true, strict: true });

  it('accepts defined values by number, name and qualified name', () => {
    expect(checkEnumValue(color, 1)).toEqual({ ok: true, value: 1 });
    expect(checkEnumValue(color, 'blue')).toEqual({ ok: true, value: 2 });
    expect(checkEnumValue(color, 'Color.Red')).toEqual({ ok: true, value: 0 });
    expect(enumName(color, 2)).toBe('Blue');
  });
  it('strict enums refuse undefined values; loose ones warn', () => {
    expect(checkEnumValue(color, 7).ok).toBe(false);
    expect(checkEnumValue(color, 'Purple').ok).toBe(false);
    expect(checkEnumValue(color, 1.5).ok).toBe(false);
    const l = checkEnumValue(loose, 9);
    expect(l.ok).toBe(true);
    expect(l.message).toMatch(/not a defined value/);
  });
  it('flag enums accept combinations only of defined bits', () => {
    expect(checkEnumValue(perms, 5)).toEqual({ ok: true, value: 5 });
    expect(checkEnumValue(perms, 8).ok).toBe(false);
    expect(enumName(perms, 3)).toBe('Read | Write');
  });
  it('instances default to the first value and bad definitions are refused', () => {
    const reg = new TypeRegistry([color]);
    const c = instantiate(reg, 'Color', 'c');
    expect(c).toMatchObject({ kind: 'Enum', enumType: 'Color', value: 0 });
    expect(() => enumType('Bad', [{ name: 'A', value: 1 }, { name: 'a', value: 2 }])).toThrow(/twice/);
    expect(() => enumType('Bad', [{ name: '1x', value: 1 }])).toThrow(/valid/);
  });
});

describe('versions', () => {
  it('compares numerically and bumps the last part', () => {
    expect(compareVersions('1.0.10.0', '1.0.9.0')).toBe(1);
    expect(compareVersions('1.0', '1.0.0.0')).toBe(0);
    expect(compareVersions('0.9', '1.0')).toBe(-1);
    expect(bumpVersion('1.0.0.3')).toBe('1.0.0.4');
  });
  it('typesEqual ignores version, source and file bookkeeping', () => {
    const a = widget('1.0', 'a.ini');
    const b = { ...widget('2.0', 'b.seq'), root: { ...widget('2.0', 'b.seq').root, xml: { tag: 'X' } } };
    expect(typesEqual(a, b)).toBe(true);
    expect(typesEqual(a, widget('1.0', 'a.ini', 3))).toBe(false);
  });
});

describe('type conflict resolution (Type_Versioning.txt)', () => {
  const palette = widget('1.0.0.0', 'MyTypes.ini');
  const pal = { loadedIsPalette: true };

  it('newer type in file prompts, never auto-propagates', () => {
    const fromFile = widget('1.0.1.0', 'Station.seq', 2);
    const r = resolveTypeConflict(palette, fromFile, pal);
    expect(r.action).toBe('prompt');
    expect(r.message).toContain('1.0.0.0');
    expect(r.message).toContain('1.0.1.0');
    expect(r.message).toContain('MyTypes.ini');
    expect(r.message).toContain('Station.seq');
    expect(r.message).not.toContain('—');
    // Even a much newer file version never silently replaces the palette's.
    expect(resolveTypeConflict(palette, widget('9.0', 'x.seq'), pal).action).toBe('prompt');
    expect(resolveTypeConflict(palette, widget('9.0', 'x.seq'), { ...pal, policy: 'never' }).action).toBe('prompt');
  });
  it('palette type wins when versions equal', () => {
    const sameVersionOtherContent = widget('1.0.0.0', 'Old.seq', 5);
    expect(resolveTypeConflict(palette, sameVersionOtherContent, pal).action).toBe('keep');
    expect(resolveTypeConflict(palette, widget('1.0.0.0', 'Same.seq'), pal)).toEqual({ action: 'keep', message: '' });
    // Loaded from a file, incoming palette of the same version: the palette's is used.
    expect(resolveTypeConflict(widget('1.0.0.0', 'a.seq', 5), palette, { incomingIsPalette: true }).action).toBe('useIncoming');
  });
  it('same version with different contents and a modified mark prompts', () => {
    const edited = { ...widget('1.0.0.0', 'Edit.seq', 5), modifiedSinceLastVersion: true };
    expect(resolveTypeConflict(palette, edited, pal).action).toBe('prompt');
  });
  it('newer palette version resolves automatically over an older file version', () => {
    const r = resolveTypeConflict(widget('0.9', 'Old.seq', 1), palette, { incomingIsPalette: true });
    expect(r.action).toBe('useIncoming');
    expect(resolveTypeConflict(palette, widget('0.5', 'Old.seq', 1), pal).action).toBe('keep');
  });
  it('between two ordinary files the higher version wins; between two palettes the user decides', () => {
    expect(resolveTypeConflict(widget('1.0', 'a.seq'), widget('1.1', 'b.seq', 1)).action).toBe('useIncoming');
    expect(resolveTypeConflict(widget('1.1', 'a.seq'), widget('1.0', 'b.seq', 1)).action).toBe('keep');
    expect(resolveTypeConflict(palette, widget('2.0', 'B.ini', 1), { loadedIsPalette: true, incomingIsPalette: true }).action).toBe('prompt');
  });
  it('policy always resolves automatically; earliest engine version is honoured', () => {
    expect(resolveTypeConflict(palette, widget('2.0', 'x.seq', 1), { ...pal, policy: 'always' }).action).toBe('useIncoming');
    const future = { ...widget('5.0', 'x.seq', 1), earliestVersion: '30.0' };
    const r = resolveTypeConflict(widget('1.0', 'a.seq'), future, { engineVersion: '26.0' });
    expect(r.action).toBe('keep');
    expect(r.message).toContain('30.0');
  });
});

describe('protected types', () => {
  it('protected type refuses edit without password', () => {
    const t = setTypeProtection(widget('1.0', 'p.ini'), 'edit', 's3cret');
    expect(t.passwordHash).toMatch(/^sq-sha256:/);
    expect(t.passwordHash).not.toContain('s3cret');
    expect(canEditType(t)).toBe(false);
    expect(() => editType(t, (d) => { d.root.fields!.push(str('X')); })).toThrow(TypeProtectionError);
    expect(() => editType(t, (d) => { d.root.fields!.push(str('X')); }, 'wrong')).toThrow(TypeProtectionError);
    const e = editType(t, (d) => { d.root.fields!.push(str('X')); d.protection = 'none'; }, 's3cret');
    expect(e.root.fields!.map((f) => f.name)).toEqual(['Gain', 'X']);
    expect(e.protection).toBe('edit'); // editing contents cannot drop protection
    expect(e.modifiedSinceLastVersion).toBe(true);
    expect(t.root.fields!.length).toBe(1); // the original is untouched
  });
  it('a protected type from a file with no hash we understand never unlocks', () => {
    const t: TypeDef = { ...widget('1.0', 'ts.seq'), protection: 'edit' };
    expect(canEditType(t, '')).toBe(false);
    expect(canEditType(t, 'anything')).toBe(false);
    expect(() => setTypeProtection(t, 'none')).toThrow(TypeProtectionError);
  });
  it('view protection hides contents until unlocked; instances still work', () => {
    const t = setTypeProtection(containerType('Secret', [num('K', 42)], { sourceFile: 's.ini' }), 'view', 'pw');
    expect(isTypeHidden(t)).toBe(true);
    const v = viewType(t);
    expect(v.root.fields).toBeUndefined();
    expect(v.name).toBe('Secret');
    expect(viewType(t, 'pw')).toBe(t);
    expect(instantiate([t], 'Secret').fields![0].value).toBe(42);
    const cleared = setTypeProtection(t, 'none', '', 'pw');
    expect(cleared.passwordHash).toBeUndefined();
    expect(canEditType(cleared)).toBe(true);
  });
});

describe('standardTypes', () => {
  it('are built-in and unprotected', () => {
    for (const t of standardTypes()) {
      expect(t.sourceFile).toBe('<built-in>');
      expect(t.protection).toBeUndefined();
      expect(t.root.name).toBe(t.name);
    }
    expect(container('x').fields).toEqual([]);
  });
});

describe('sha256', () => {
  it('matches the FIPS 180-2 test vectors', async () => {
    const { sha256Hex } = await import('./sha256');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});
