#!/usr/bin/env node
// Layout parity tools (plan Task 67).
//
// 1. Measuring the published key frames. The frames live in TestSequencer/_published/key/ (NI's published
//    video frames: look only, never copy). This tool decodes a frame in memory through ffmpeg, samples
//    colours and finds edges, and prints numbers. Only the numbers go into e2e/parity/reference.json.
//      node scripts/parity.mjs sample <frame.jpg> <x> <y> [radius]      median colour of a patch
//      node scripts/parity.mjs col <frame.jpg> <x> [y0] [y1]            colour runs down a column
//      node scripts/parity.mjs row <frame.jpg> <y> [x0] [x1]            colour runs along a row
//      node scripts/parity.mjs check                                    re-measure reference.json colours
//    Add a tolerance as a last argument to col/row (default 10; 3 finds thin pane borders).
// 2. Comparing our screenshots with reference.json is e2e/parity/parity.spec.ts (helpers in measure.ts).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const KEY_DIR = path.resolve(here, '..', '..', '_published', 'key');

/** Decodes an image file to { width, height, data: RGB24 } in memory. */
export function loadRgb(file) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
    .toString()
    .trim()
    .split(',')
    .map(Number);
  const [width, height] = probe;
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  return { width, height, data, channels: 3 };
}

export function px(img, x, y) {
  const i = (Math.round(y) * img.width + Math.round(x)) * 3;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

/** Median per channel over a (2r+1)^2 patch; JPEG noise makes a single pixel unreliable. */
export function sample(img, x, y, r = 2) {
  const ch = [[], [], []];
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const xx = Math.min(img.width - 1, Math.max(0, x + dx));
      const yy = Math.min(img.height - 1, Math.max(0, y + dy));
      px(img, xx, yy).forEach((v, c) => ch[c].push(v));
    }
  return ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
}

export const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const parseHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Runs of similar colour along a line: [{ from, to, length, colour }]. */
export function runs(img, fixed, from, to, vertical, tol = 10) {
  const out = [];
  let start = from;
  let ref = vertical ? px(img, fixed, from) : px(img, from, fixed);
  for (let t = from + 1; t <= to; t++) {
    const c = vertical ? px(img, fixed, t) : px(img, t, fixed);
    if (Math.max(...c.map((v, k) => Math.abs(v - ref[k]))) > tol || t === to) {
      const end = t === to ? t : t - 1;
      out.push({ from: start, to: end, length: end - start + 1, colour: hex(ref) });
      start = t;
      ref = c;
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  if (cmd === 'sample') {
    const img = loadRgb(a);
    console.log(hex(sample(img, Number(b), Number(c), d ? Number(d) : 2)));
  } else if (cmd === 'col' || cmd === 'row') {
    const img = loadRgb(a);
    const vertical = cmd === 'col';
    const lo = c ? Number(c) : 0;
    const hi = d ? Number(d) : (vertical ? img.height : img.width) - 1;
    const tol = process.argv[7] ? Number(process.argv[7]) : 10;
    for (const r of runs(img, Number(b), lo, hi, vertical, tol)) if (r.length >= 2) console.log(`${r.from}-${r.to} (${r.length}) ${r.colour}`);
  } else if (cmd === 'check') {
    // Re-measures every colour in reference.json from its frame, to catch typos in the table.
    const ref = JSON.parse(readFileSync(path.join(here, '..', 'e2e', 'parity', 'reference.json'), 'utf8'));
    let bad = 0;
    for (const [id, fr] of Object.entries(ref.frames)) {
      const img = loadRgb(path.join(KEY_DIR, fr.file));
      for (const [name, col] of Object.entries(fr.colours ?? {})) {
        const got = hex(sample(img, col.frameAt[0], col.frameAt[1]));
        const delta = Math.max(...parseHex(got).map((v, k) => Math.abs(v - parseHex(col.hex)[k])));
        if (delta > 3) {
          bad++;
          console.log(`${id} ${name}: measured ${got}, table says ${col.hex}`);
        }
      }
    }
    console.log(bad ? `${bad} colour(s) off` : 'reference colours re-measured OK');
    process.exit(bad ? 1 : 0);
  } else {
    console.log('usage: parity.mjs sample|col|row|check ...');
  }
}
