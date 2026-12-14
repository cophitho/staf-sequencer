#!/usr/bin/env node
// Clean-room guard (plan Task 69). Two checks, both must pass before a build ships:
//
// 1. Hash check. Every file in the NI extraction around the repo, plus _published/ and _ni-docs/, is
//    hashed (sha256). The guard fails if any file in the repo (tracked or untracked, not ignored), in
//    out/ or in dist/ (including files packed inside .asar archives) has one of those hashes.
//    The guard only streams bytes into a hash. It never parses or prints NI content.
// 2. Trademark check. Shipped UI source (src/renderer/**) may say "TestStand" only in a compatibility
//    statement, i.e. a line that also says "trademark of National Instruments". Files under src/files/
//    and docs/ are exempt when a wider root is scanned. Test files are not shipped and are skipped.
//
// Usage:  node scripts/clean-room-guard.mjs [--repo <dir>] [--ni-root <dir>] [--target <dir>]...
//                                          [--rebuild-cache] [--no-cache] [--skip-hash] [--skip-grep]
// The hash set is cached in node_modules/.cache/clean-room-guard/hashes.json (gitignored), keyed by
// path, size and mtime, so only changed files are re-hashed.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileP = promisify(execFile);

/** Folders of the NI extraction that sit next to app/ (Global Constraints, Location). */
export const NI_DIRS = [
  'Program Files', 'Program Files (x86)', 'ProgramData', 'Users', 'Windows', 'Global Assembly Cache Folder',
  '_package-payloads', '_inventory', '_runtime', '_unresolved',
];
/** Published NI material we keep for reference only. */
export const REFERENCE_DIRS = ['_published', '_ni-docs'];
/** Loose NI files at the top of the extraction. */
export const NI_TOP_LEVEL_FILE = /\.(dll|config|exe|ini|xml|tsv)$/i;

/**
 * Third-party open-source packages that NI bundles (npm packages inside its Electron help viewer, for
 * example) are public and also arrive in our build from npm. They are not NI's work, so they are not
 * protected. Without this rule every yargs locale file in our asar is a false match.
 */
export const THIRD_PARTY_PATH = /(^|[\\/])node_modules[\\/]/;
/** Standard licence texts (Apache-2.0, MIT...) are public; NI ships copies next to third-party code. */
export const LICENSE_NAME = /(^|[\\/])(licen[cs]e|copying|notice|third[-_ ]?party[-_ ]?notices?)([-_.][^\\/]*)?$/i;
/** Files this small are generic ("use strict" stubs, "{}"); a match says nothing about copying. */
export const MIN_PROTECTED_BYTES = 64;

const CACHE_VERSION = 1;
const CONCURRENCY = 16;

/** Streams a file into sha256. Never buffers the whole file. */
export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(file, { highWaterMark: 1 << 20 });
    s.on('data', (chunk) => h.update(chunk));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

/** Recursively lists regular files under root. Symlinks are not followed (they could escape the root). */
export async function walk(root, skipDir = () => false) {
  const out = [];
  async function visit(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!skipDir(p, e.name)) await visit(p);
      } else if (e.isFile()) {
        out.push(p);
      }
    }
  }
  await visit(root);
  return out;
}

/** Runs fn over items with a fixed number in flight. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The NI and reference roots that exist under niRoot: directories plus loose top-level NI files. */
export async function protectedRoots(niRoot) {
  const roots = [];
  for (const d of [...NI_DIRS, ...REFERENCE_DIRS]) {
    const p = path.join(niRoot, d);
    try {
      if ((await lstat(p)).isDirectory()) roots.push({ kind: 'dir', path: p });
    } catch {
      /* not present on this machine */
    }
  }
  let entries = [];
  try {
    entries = await readdir(niRoot, { withFileTypes: true });
  } catch {
    /* no NI root */
  }
  for (const e of entries) {
    if (e.isFile() && NI_TOP_LEVEL_FILE.test(e.name)) roots.push({ kind: 'file', path: path.join(niRoot, e.name) });
  }
  return roots;
}

/**
 * Reviewed public files that NI also ships (for example a Microsoft runtime DLL in a self-contained .NET
 * host). scripts/clean-room-allow.json: { "allow": { "<sha256>": "what it is and who reviewed it" } }.
 * Add an entry only after checking the file came to us from its public source, never from the extraction.
 */
const DEFAULT_ALLOW = path.join(path.dirname(fileURLToPath(import.meta.url)), 'clean-room-allow.json');

export async function loadAllowList(file) {
  if (!file) return new Set();
  try {
    return new Set(Object.keys(JSON.parse(await readFile(file, 'utf8')).allow ?? {}));
  } catch {
    return new Set();
  }
}

async function loadCache(cachePath) {
  try {
    const c = JSON.parse(await readFile(cachePath, 'utf8'));
    if (c.version === CACHE_VERSION && c.entries) return c;
  } catch {
    /* no cache or unreadable: rebuild */
  }
  return { version: CACHE_VERSION, entries: {} };
}

/**
 * Hashes every protected file. Returns Map<sha256, firstPath>. Zero-byte files are left out: an empty
 * file carries no content and would match every empty file in the repo.
 */
export async function buildHashSet(niRoot, { cachePath, allowPath = DEFAULT_ALLOW, log = () => {} } = {}) {
  const roots = await protectedRoots(niRoot);
  const files = [];
  for (const r of roots) {
    if (r.kind === 'file') files.push(r.path);
    else files.push(...(await walk(r.path)));
  }
  const cache = cachePath ? await loadCache(cachePath) : { version: CACHE_VERSION, entries: {} };
  const fresh = {};
  let hashed = 0;
  let bytes = 0;
  const started = Date.now();
  await pool(files, CONCURRENCY, async (f) => {
    const st = await lstat(f);
    if (st.size === 0) return;
    const key = path.relative(niRoot, f);
    const prev = cache.entries[key];
    if (prev && prev[0] === st.size && prev[1] === st.mtimeMs) {
      fresh[key] = prev;
      return;
    }
    fresh[key] = [st.size, st.mtimeMs, await hashFile(f)];
    hashed++;
    bytes += st.size;
    if (hashed % 2000 === 0) log(`  hashed ${hashed} files (${(bytes / 1e9).toFixed(2)} GB)`);
  });
  if (cachePath) {
    await mkdir(path.dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: CACHE_VERSION, niRoot, entries: fresh }));
    await rename(tmp, cachePath);
  }
  log(`  ${files.length} protected files, ${hashed} hashed now (${(bytes / 1e9).toFixed(2)} GB, ${Date.now() - started} ms), rest from cache`);
  const set = new Map();
  const allow = await loadAllowList(allowPath);
  let thirdParty = 0;
  for (const [rel, [size, , sha]] of Object.entries(fresh)) {
    if (THIRD_PARTY_PATH.test(rel) || LICENSE_NAME.test(rel) || size < MIN_PROTECTED_BYTES || allow.has(sha)) {
      thirdParty++;
      continue;
    }
    if (!set.has(sha)) set.set(sha, rel);
  }
  log(`  ${thirdParty} files left out of the protected set (third-party node_modules, licence texts, under ${MIN_PROTECTED_BYTES} bytes, or allow-listed)`);
  return { set, fileCount: files.length, rootCount: roots.length };
}

// ---- asar: hash each packed file, so NI bytes cannot hide inside app.asar ----------------------

/** Reads the asar header (Chromium pickle: u32 size, then u32 payload, u32 strlen, JSON). */
export async function readAsarHeader(file) {
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(16);
    await fh.read(head, 0, 16, 0);
    const headerSize = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    const json = Buffer.alloc(jsonLen);
    await fh.read(json, 0, jsonLen, 16);
    return { header: JSON.parse(json.toString('utf8')), base: 8 + headerSize };
  } finally {
    await fh.close();
  }
}

/** Yields { name, offset, size } for every packed (not unpacked) file in an asar header. */
export function* asarEntries(node, prefix = '') {
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (child.files) yield* asarEntries(child, p);
    else if (!child.unpacked && !child.link && typeof child.offset === 'string') {
      yield { name: p, offset: Number(child.offset), size: child.size };
    }
  }
}

async function hashRange(file, start, size) {
  if (size === 0) return null;
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(file, { start, end: start + size - 1, highWaterMark: 1 << 20 });
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

/** Hashes target files (and asar members) and returns those whose hash is in the protected set. */
export async function scanFiles(files, set) {
  const matches = [];
  await pool(files, CONCURRENCY, async (f) => {
    const st = await lstat(f);
    if (!st.isFile() || st.size === 0) return;
    const sha = await hashFile(f);
    if (set.has(sha)) matches.push({ file: f, sha, protectedPath: set.get(sha) });
    if (f.endsWith('.asar')) {
      let parsed;
      try {
        parsed = await readAsarHeader(f);
      } catch {
        return;
      }
      for (const e of asarEntries(parsed.header)) {
        const s = await hashRange(f, parsed.base + e.offset, e.size);
        if (s && set.has(s)) matches.push({ file: `${f}#${e.name}`, sha: s, protectedPath: set.get(s) });
      }
    }
  });
  return matches.sort((a, b) => a.file.localeCompare(b.file));
}

/** Repo files: tracked plus untracked-but-not-ignored. Falls back to a walk outside git. */
export async function repoFiles(repo) {
  try {
    const { stdout } = await execFileP('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
      cwd: repo, maxBuffer: 256 << 20,
    });
    return stdout.split('\0').filter(Boolean).map((f) => path.join(repo, f));
  } catch {
    return walk(repo, (_p, name) => name === 'node_modules' || name === '.git');
  }
}

// ---- trademark grep ------------------------------------------------------------------------------

const TEXT_EXT = /\.(tsx?|jsx?|mjs|cjs|css|html?|json|svg|md|txt)$/i;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/i;
export const TRADEMARK_OK = /trademark of National Instruments/i;

/** Keeps newlines so line numbers survive. */
const blank = (m) => m.replace(/[^\n]/g, ' ');

/**
 * Removes comments, which the bundler strips and the user never sees. Block comments everywhere, HTML
 * comments in markup, and `//` line comments that start a line or follow whitespace (so "http://" in a
 * string stays).
 */
export function stripComments(text, file = '') {
  let t = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (/\.(html?|svg|md)$/i.test(file)) t = t.replace(/<!--[\s\S]*?-->/g, blank);
  if (/\.[cm]?[jt]sx?$/i.test(file)) t = t.replace(/(^|\s)\/\/.*$/gm, (m, pre) => pre + blank(m.slice(pre.length)));
  return t;
}

/** Lists `file:line: text` for every "TestStand" outside a compatibility statement. Comments do not ship. */
export async function grepTrademark(repo, roots = ['src/renderer']) {
  const hits = [];
  for (const r of roots) {
    const files = await walk(path.join(repo, r), (_p, name) => name === 'node_modules');
    for (const f of files.sort()) {
      const rel = path.relative(repo, f).split(path.sep).join('/');
      if (!TEXT_EXT.test(f) || TEST_FILE.test(f) || rel.includes('/__tests__/')) continue;
      if (rel.startsWith('src/files/') || rel.startsWith('docs/')) continue;
      const lines = stripComments(await readFile(f, 'utf8'), f).split(/\r?\n/);
      lines.forEach((line, i) => {
        if (line.includes('TestStand') && !TRADEMARK_OK.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 160)}`);
      });
    }
  }
  return hits;
}

// ---- main ------------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const o = { repo: path.resolve(here, '..'), niRoot: null, targets: [], cache: true, rebuild: false, hash: true, grep: true, grepRoots: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = path.resolve(argv[++i]);
    else if (a === '--ni-root') o.niRoot = path.resolve(argv[++i]);
    else if (a === '--target') o.targets.push(path.resolve(argv[++i]));
    else if (a === '--grep-root') (o.grepRoots ??= []).push(argv[++i]);
    else if (a === '--no-cache') o.cache = false;
    else if (a === '--rebuild-cache') o.rebuild = true;
    else if (a === '--skip-hash') o.hash = false;
    else if (a === '--skip-grep') o.grep = false;
    else throw new Error(`Unknown option ${a}`);
  }
  o.niRoot ??= path.resolve(o.repo, '..');
  return o;
}

/** Runs both checks. Returns { ok, matches, trademark } and never exits the process. */
export async function runGuard(opts, log = (m) => console.log(m)) {
  const result = { ok: true, matches: [], trademark: [], protectedFiles: 0 };
  if (opts.hash) {
    const cachePath = opts.cache ? path.join(opts.repo, 'node_modules', '.cache', 'clean-room-guard', 'hashes.json') : null;
    if (cachePath && opts.rebuild) await writeFile(cachePath, '{}').catch(() => {});
    log(`clean-room guard: hashing protected files under ${opts.niRoot}`);
    const { set, fileCount } = await buildHashSet(opts.niRoot, { cachePath, log });
    result.protectedFiles = fileCount;
    const targets = new Set(await repoFiles(opts.repo));
    const extraDirs = opts.targets.length ? opts.targets : [path.join(opts.repo, 'out'), path.join(opts.repo, 'dist')];
    for (const d of extraDirs) {
      let st;
      try {
        st = await lstat(d);
      } catch {
        continue;
      }
      if (st.isDirectory()) for (const f of await walk(d)) targets.add(f);
      else if (st.isFile()) targets.add(d);
    }
    log(`clean-room guard: checking ${targets.size} repo and build files against ${set.size} protected hashes`);
    result.matches = await scanFiles([...targets], set);
  }
  if (opts.grep) {
    result.trademark = await grepTrademark(opts.repo, opts.grepRoots ?? ['src/renderer']);
  }
  result.ok = result.matches.length === 0 && result.trademark.length === 0;
  return result;
}

export function formatReport(r, repo) {
  const lines = [];
  if (r.matches.length) {
    lines.push(`FAIL: ${r.matches.length} file(s) are byte-identical to protected NI or reference files:`);
    for (const m of r.matches) lines.push(`  ${path.relative(repo, m.file)}  ==  ${m.protectedPath}`);
  }
  if (r.trademark.length) {
    lines.push(`FAIL: "TestStand" in shipped UI outside a compatibility statement (${r.trademark.length}):`);
    for (const t of r.trademark) lines.push(`  ${t}`);
    lines.push('  Allowed only on a line that also says "trademark of National Instruments".');
  }
  if (r.ok) lines.push('clean-room guard: PASS');
  return lines.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const r = await runGuard(opts);
    console.log(formatReport(r, opts.repo));
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    console.error(`clean-room guard: ERROR ${e instanceof Error ? e.message : e}`);
    process.exit(2);
  }
}
