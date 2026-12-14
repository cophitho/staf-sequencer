// Opt-in corpus check (Task 66 grows it): SQ_CORPUS=<file-or-folder>[,<more>] runs every XML file there through
// read -> write and expects the same bytes back. Files are read in place and never copied into the repo.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeText } from '../fs-util';
import { readXmlSeq } from './read';
import { writeXmlSeq } from './write';

const roots = (process.env.SQ_CORPUS ?? '').split(',').filter(Boolean);
const files: string[] = [];
const walk = (p: string) => {
  if (statSync(p).isDirectory()) for (const n of readdirSync(p)) walk(join(p, n));
  else if (/\.seq$/i.test(p)) files.push(p);
};
roots.forEach(walk);

describe.skipIf(!files.length)('XML corpus round-trip', () => {
  it.each(files)('%s reads and writes back unchanged', (f) => {
    const bytes = readFileSync(f);
    if (bytes.subarray(0, 4).toString('latin1') === 'TOF1') return; // binary: Task 12 routes
    const text = decodeText(bytes);
    if (!/<teststandfileheader\b/.test(text)) return; // INI or older grammar: no byte-level promise
    expect(writeXmlSeq(readXmlSeq(text, f).doc)).toBe(text.replace(/^\uFEFF/, ''));
  });
});
