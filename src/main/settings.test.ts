import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Settings } from './settings';

describe('Settings', () => {
  it('persists keys across instances, bigint included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-settings-'));
    const a = Settings.inDir(dir);
    a.set('toolbar', ['file.save', '|']);
    a.set('templates', { n: 9007199254740993n });
    const b = Settings.inDir(dir);
    expect(b.get('toolbar')).toEqual(['file.save', '|']);
    expect(b.get<{ n: bigint }>('templates')!.n).toBe(9007199254740993n);
    b.set('toolbar', undefined);
    expect(Settings.inDir(dir).get('toolbar')).toBeUndefined();
  });

  it('starts empty from a corrupt file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-settings-'));
    writeFileSync(join(dir, 'editor-settings.json'), '{not json');
    const s = Settings.inDir(dir);
    expect(s.all()).toEqual({});
    s.set('a', 1);
    expect(JSON.parse(readFileSync(s.file, 'utf8'))).toEqual({ a: 1 });
  });
});
