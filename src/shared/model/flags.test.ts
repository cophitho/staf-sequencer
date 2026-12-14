import { existsSync, readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clone, num } from './property';
import { PROP_FLAG_NAMES, PropFlags, flagNames, flagsFromNames, hasFlag, setFlag, unknownFlagBits } from './flags';

describe('flags round-trip bit-exact', () => {
  it('set, clear and test keep unknown bits and the high bit unsigned', () => {
    let w = 0x80000000 | 0x00800000; // high bit plus a bit we do not name
    w = setFlag(w, PropFlags.Hidden);
    w = setFlag(w, PropFlags.IsLimit);
    expect(hasFlag(w, PropFlags.Hidden)).toBe(true);
    expect(w).toBeGreaterThan(0);
    w = setFlag(w, PropFlags.Hidden, false);
    expect(hasFlag(w, PropFlags.Hidden)).toBe(false);
    expect(w).toBe((0x80000000 | 0x00800000 | PropFlags.IsLimit) >>> 0);
    expect(unknownFlagBits(w)).toBe((0x80000000 | 0x00800000) >>> 0);
    expect(flagNames(w)).toEqual(['IsLimit']);
  });
  it('a property keeps its flags word through clone', () => {
    const p = { ...num('x', 1), flags: 0xdeadbeef };
    expect(clone(p).flags).toBe(0xdeadbeef);
  });
  it('names round-trip through the word', () => {
    const names = ['NotEditable', 'IsMeasurementValue', 'IncludeInReport'];
    expect(flagNames(flagsFromNames(names))).toEqual(names);
    expect(() => flagsFromNames(['Nope'])).toThrow(/Unknown property flag/);
  });
  it('every named flag is a distinct single bit', () => {
    const bits = PROP_FLAG_NAMES.map((n) => PropFlags[n]);
    for (const b of bits) expect(b & (b - 1)).toBe(0);
    expect(new Set(bits).size).toBe(bits.length);
    expect(hasFlag(0xffffffff, PropFlags.None)).toBe(false);
  });

  it('aliases map to the documented bits and are never reported by name', () => {
    expect(PropFlags.ReadOnly).toBe(PropFlags.NotEditable);
    expect(PropFlags.IsMeasurement).toBe(PropFlags.IsMeasurementValue);
    expect(flagNames(PropFlags.ReadOnly)).toEqual(['NotEditable']);
    expect(PROP_FLAG_NAMES).not.toContain('ReadOnly');
  });

  // Every bit matches NI's public PropertyFlags page, and every flag on that page is named here.
  const page = resolvePath(__dirname, '../../../../NI docs: expr/PropertyFlags.txt');
  it.skipIf(!existsSync(page))('flag bits match NI PropertyFlags page exactly', () => {
    const text = readFileSync(page, 'utf8');
    const rows = [...text.matchAll(/PropFlags_([A-Za-z]+)\s*\S*\(Value:\s*(0x[0-9a-fA-F]+)\)/g)];
    expect(rows.length).toBe(PROP_FLAG_NAMES.length);
    for (const [, name, value] of rows) {
      const ours = (PropFlags as unknown as Record<string, number>)[name];
      expect(ours, `flag ${name}`).toBe(Number(value));
    }
    expect(PROP_FLAG_NAMES.map((n) => PropFlags[n])).toEqual(expect.arrayContaining(rows.map((r) => Number(r[2]))));
  });
});
