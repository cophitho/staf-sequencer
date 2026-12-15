// Task 2 colour guard: colours live only in theme/*.css. Components use var(--token).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const RENDERER = join(__dirname, '..');
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const FUNC = /\b(?:rgba?|hsla?)\(\s*\d/g;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(tsx?|mts)$/.test(name)) out.push(p);
  }
  return out;
}

describe('theme', () => {
  it('no raw colours outside theme files', () => {
    const offenders: string[] = [];
    for (const file of walk(RENDERER)) {
      if (file === __filename) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        // Ids such as "ID#:abc" and anchors are not colours; only flag hex that stands alone.
        const hits = [...line.matchAll(HEX)].filter((m) => !/[A-Za-z0-9&]$/.test(line.slice(0, m.index)));
        if (hits.length || FUNC.test(line)) offenders.push(`${relative(RENDERER, file)}:${i + 1}: ${line.trim()}`);
        FUNC.lastIndex = 0;
      });
    }
    expect(offenders).toEqual([]);
  });

  it('every theme defines the same colour tokens as classic', () => {
    const names = (css: string) => new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const classic = names(readFileSync(join(__dirname, 'classic.css'), 'utf8'));
    for (const theme of ['dark', 'station-dark', 'station-light']) {
      const t = names(readFileSync(join(__dirname, `${theme}.css`), 'utf8'));
      const missing = [...classic].filter((n) => !t.has(n));
      expect(missing, theme).toEqual([]);
    }
  });

  it('graphite dark is the default (:root) and classic is opt-in only', () => {
    expect(readFileSync(join(__dirname, 'dark.css'), 'utf8')).toMatch(/:root, \[data-theme='dark'\]/);
    expect(readFileSync(join(__dirname, 'classic.css'), 'utf8')).not.toMatch(/:root/);
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toMatch(/theme === 'classic' \? 'classic' : 'dark'/);
  });

  it('station themes use the measured density', () => {
    for (const theme of ['station-dark', 'station-light']) {
      const css = readFileSync(join(__dirname, `${theme}.css`), 'utf8');
      expect(css).toMatch(/--control-h:\s*32px/);
      expect(css).toMatch(/--row-h:\s*34px/);
      expect(css).toMatch(/--toolbar-h:\s*40px/);
    }
  });
});
