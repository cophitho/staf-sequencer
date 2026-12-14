import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import './engine-plugins';
import { INLINE_CONFIG, OFFLINE_CONFIG } from './plugins';
import { loadSettings, saveSettings, settingsPath } from './settings-store';

describe('result processing settings', () => {
  it('defaults, round trip, and tolerance of a damaged file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-set-'));
    const d = loadSettings(dir);
    expect(d.processing.active).toBe(INLINE_CONFIG);
    expect(d.processing.configs.map((c) => [c.name, c.instances.map((i) => `${i.kind}:${i.enabled}`)])).toEqual([
      [INLINE_CONFIG, ['report:true', 'database:false', 'offline:false']],
      [OFFLINE_CONFIG, ['report:true', 'database:false']],
    ]);
    expect(d.offlineUtility.watchDir).toBe(join(dir, 'UnprocessedResults'));
    d.processing.configs[0].instances[1].enabled = true;
    (d.processing.configs[0].instances[0].options as { format: string }).format = 'xml';
    await saveSettings(dir, d);
    const back = loadSettings(dir);
    expect(back.processing.configs[0].instances[1].enabled).toBe(true);
    expect((back.processing.configs[0].instances[0].options as { format: string }).format).toBe('xml');
    writeFileSync(settingsPath(dir), '{ not json');
    expect(loadSettings(dir).processing.active).toBe(INLINE_CONFIG);
  });
});
