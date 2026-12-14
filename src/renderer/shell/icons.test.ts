// Task 2: the icon set exists both as React data and as standalone SVGs in build/icons, and they agree.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICONS, iconParts, iconSvg, type IconName } from './icon-data';

const OUT = join(__dirname, '../../../build/icons');
const names = Object.keys(ICONS) as IconName[];

describe('icons', () => {
  it('covers toolbar, step types, adapters, statuses and panes', () => {
    for (const n of ['new', 'open', 'save', 'saveAll', 'undo', 'redo', 'back', 'forward', 'stationGlobals', 'types',
      'workspace', 'userManager', 'profiler', 'analyzer', 'help', 'run', 'pause', 'stop', 'stepOver', 'stepInto',
      'stepOut', 'stepTest', 'stepNumeric', 'stepString', 'stepPassFail', 'stepAction', 'stepSequenceCall', 'stepFlow',
      'stepSync', 'stepDb', 'stepPopup', 'stepExecutable', 'stepStatement', 'stepLabel', 'adapterLabVIEW',
      'adapterPython', 'adapterDotNet', 'adapterDLL', 'statusPassed', 'statusFailed', 'paneInsertionPalette',
      'paneVariables', 'paneStepSettings']) expect(names).toContain(n);
  });

  it('every path stays on the 16px grid', () => {
    for (const n of names)
      for (const p of iconParts(n)) {
        expect(p.d, n).toMatch(/^[Mm]/);
        for (const v of p.d.match(/-?\d*\.?\d+/g) ?? []) expect(Math.abs(Number(v)), n).toBeLessThanOrEqual(16);
      }
  });

  it('build/icons holds one SVG per icon, generated from the same data', () => {
    if (process.env['SQ_WRITE_ICONS']) {
      mkdirSync(OUT, { recursive: true });
      for (const n of names) writeFileSync(join(OUT, `${n}.svg`), iconSvg(n));
    }
    for (const n of names) {
      const file = join(OUT, `${n}.svg`);
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe(iconSvg(n));
    }
  });
});
