#!/usr/bin/env node
// Builds the app icons electron-builder needs from our own SVG mark (plan Task 68):
//   build/icon.png (1024, Linux and fallback), build/icon.icns (macOS), build/icon.ico (Windows).
// Source, first that exists: build/icons/app.svg, build/icons/mark.svg, build/icons/logo.svg (the shell
// lane's mark), else build/icon-source.svg (a simple mark drawn for this repo). Never NI artwork.
// Needs macOS: rsvg-convert (Homebrew librsvg) or qlmanage to rasterize, sips to resize, iconutil for icns.
// On Linux/Windows use scripts/render-icon.py (Pillow), which mirrors icon-source.svg geometry.
//
// Usage: node scripts/build-icons.mjs

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const build = path.join(repo, 'build');
const candidates = ['icons/app.svg', 'icons/mark.svg', 'icons/logo.svg', 'icon-source.svg'].map((p) => path.join(build, p));
const source = candidates.find((p) => existsSync(p));
if (!source) throw new Error('No SVG mark found in build/icons/ or build/icon-source.svg');

const tmp = mkdtempSync(path.join(tmpdir(), 'sq-icons-'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

function rasterize(svg, size, out) {
  try {
    run('rsvg-convert', ['-w', String(size), '-h', String(size), svg, '-o', out]);
  } catch {
    // qlmanage renders SVG through WebKit; it writes <name>.png into the folder.
    run('qlmanage', ['-t', '-s', String(size), '-o', tmp, svg]);
    renameSync(path.join(tmp, `${path.basename(svg)}.png`), out);
  }
}

function resize(src, size, out) {
  run('sips', ['-z', String(size), String(size), src, '--out', out]);
}

/** ICO with PNG-compressed entries (valid since Windows Vista). 256 is stored as 0 in the directory. */
function writeIco(pngs, out) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  writeFileSync(out, Buffer.concat([header, dir, ...pngs.map((p) => p.data)]));
}

try {
  const master = path.join(tmp, 'master.png');
  rasterize(source, 1024, master);
  writeFileSync(path.join(build, 'icon.png'), readFileSync(master));

  // macOS iconset: 16..512 at 1x and 2x.
  const iconset = path.join(tmp, 'icon.iconset');
  execFileSync('mkdir', ['-p', iconset]);
  for (const s of [16, 32, 128, 256, 512]) {
    resize(master, s, path.join(iconset, `icon_${s}x${s}.png`));
    resize(master, s * 2, path.join(iconset, `icon_${s}x${s}@2x.png`));
  }
  run('iconutil', ['-c', 'icns', iconset, '-o', path.join(build, 'icon.icns')]);

  const pngs = [16, 24, 32, 48, 64, 128, 256].map((s) => {
    const p = path.join(tmp, `ico-${s}.png`);
    resize(master, s, p);
    return { size: s, data: readFileSync(p) };
  });
  writeIco(pngs, path.join(build, 'icon.ico'));
  console.log(`icons built from ${path.relative(repo, source)}: build/icon.png, build/icon.icns, build/icon.ico`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
