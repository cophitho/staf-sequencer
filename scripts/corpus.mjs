#!/usr/bin/env node
// Compatibility corpus harness (plan Task 66). For every .seq file under a folder, in place (never copied):
//   L1 open:  src/files readSequenceFile
//   L2 save:  writeSequenceFile to a temp dir, read it back, deep-compare the two documents
//   L3 run:   run the entry sequence under simulation through the engine lane's executor, if it exists
// and writes docs/compat-scorecard.md with the failing reasons grouped. The scorecard is the release gate
// for each level (plan A3).
//
// Binary TOF1 files are reported as "needs conversion" (plan Task 12 routes) and never parsed.
// The harness refuses to run on the NI extraction itself: NI's shipped examples are converted to XML on
// the reference station (Task 70) first, and that output folder is the corpus.
//
// Usage:
//   node scripts/corpus.mjs <folder> [--out docs/compat-scorecard.md] [--title <corpus name>] [--no-run]
//                           [--keep-saved <dir>]   keep our L2 saves (same relative paths) for the TestStand open check
//   node scripts/corpus.mjs --from-ts-fixtures <dir-of-ts-modules> [--out ...]
//     writes every exported XML .seq string of those TS modules to a temp folder, then runs on it.
//
// The repo's TypeScript (src/files, src/engine) is bundled once with Vite's build API into
// node_modules/.cache/corpus-harness/harness.mjs, so no TS runner is needed.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NI_DIRS, REFERENCE_DIRS } from './clean-room-guard.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, '..');

// ---- safety --------------------------------------------------------------------------------------

/** Throws when folder is inside the NI extraction or the reference material next to the repo. */
export async function assertNotNiExtraction(folder, niRoot = path.resolve(REPO, '..')) {
  const real = await realpath(folder).catch(() => path.resolve(folder));
  const realRoot = await realpath(niRoot).catch(() => niRoot);
  const rel = path.relative(realRoot, real);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    if (rel === '') throw new Error('Refusing to run on the NI extraction root. Point the corpus at converted XML output.');
    return;
  }
  const first = rel.split(path.sep)[0];
  if ([...NI_DIRS, ...REFERENCE_DIRS].includes(first)) {
    throw new Error(
      `Refusing to run on ${first}/: it is NI's extraction or reference material. Convert NI's examples to ` +
        'XML on the reference station and run the corpus on that output folder.',
    );
  }
}

// ---- discovery -----------------------------------------------------------------------------------

export async function listSeqFiles(folder) {
  const out = [];
  async function visit(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await visit(p);
      else if (e.isFile() && /\.seq$/i.test(e.name)) out.push(p);
    }
  }
  await visit(folder);
  return out.sort();
}

/** Reads the first bytes only. TOF1 is the binary container magic (plan A3). */
export async function sniff(file) {
  const fh = await open(file, 'r');
  try {
    const b = Buffer.alloc(8);
    const { bytesRead } = await fh.read(b, 0, 8, 0);
    return b.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export function isTof1Bytes(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x54 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x31;
}

// ---- comparison ----------------------------------------------------------------------------------

/** Keys that legitimately differ after a save to another place. */
const VOLATILE = new Set(['path']);

/** Lists up to `limit` differences as `json.path: a != b`. undefined and missing are the same. */
export function deepDiff(a, b, limit = 5, at = '$', out = []) {
  if (out.length >= limit) return out;
  if (Object.is(a, b)) return out;
  const ta = a === null ? 'null' : Array.isArray(a) ? 'array' : typeof a;
  const tb = b === null ? 'null' : Array.isArray(b) ? 'array' : typeof b;
  if (ta !== tb) {
    out.push(`${at}: ${short(a)} != ${short(b)}`);
    return out;
  }
  if (ta === 'array') {
    if (a.length !== b.length) out.push(`${at}.length: ${a.length} != ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length) && out.length < limit; i++) deepDiff(a[i], b[i], limit, `${at}[${i}]`, out);
    return out;
  }
  if (ta === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (out.length >= limit) break;
      if (at === '$' && VOLATILE.has(k)) continue;
      // A file without a version header gets the 2026 header on save (Task 10); a changed version is a diff.
      if (at === '$' && k === 'fileVersion' && a[k] === undefined) continue;
      if (a[k] === undefined && b[k] === undefined) continue;
      // PropertyObject.xml is the files lane's layout bookkeeping (XmlMeta, an object); it may change when
      // a file is rewritten in the 2026 grammar. UnknownXml.xml is a string and is compared.
      if (k === 'xml' && isBookkeeping(a[k]) && isBookkeeping(b[k])) continue;
      deepDiff(a[k], b[k], limit, `${at}.${k}`, out);
    }
    return out;
  }
  out.push(`${at}: ${short(a)} != ${short(b)}`);
  return out;
}

function isBookkeeping(v) {
  return v === undefined || (v !== null && typeof v === 'object' && !Array.isArray(v));
}

function short(v) {
  const s = typeof v === 'string' ? JSON.stringify(v) : v === undefined ? 'undefined' : JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

/** Turns an error into a reason that groups well: first line, file paths and long numbers removed. */
export function reasonOf(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return (msg.split('\n')[0] || 'unknown error')
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\s\\/'"():]+)+\.(?:seq|xml|tmp)/g, '<file>')
    .replace(/\b\d{4,}\b/g, '<n>')
    .slice(0, 200);
}

// ---- the three levels ----------------------------------------------------------------------------

function withTimeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms)))]).finally(
    () => clearTimeout(t),
  );
}

/** Finds a way to run a document through the engine lane's executor, or null. */
export function engineRunner(engine) {
  if (!engine) return null;
  for (const name of ['runToCompletion', 'runSimulated', 'runSequenceFile', 'runFile']) {
    if (typeof engine[name] === 'function') {
      return async (doc, sequence) => {
        const r = await engine[name](doc, sequence, { simulate: true });
        return { status: r?.status ?? 'Error', results: r?.results ?? [] };
      };
    }
  }
  // The engine lane's Engine class (src/engine/executor.ts): start, then await the execution's result.
  if (typeof engine.Engine === 'function') {
    return async (doc, sequence) => {
      const eng = new engine.Engine({ emit() {} });
      const exec = await eng.start({ t: 'start', file: doc, sequence });
      const r = await exec.done;
      return { status: r?.status ?? 'Error', results: r?.results ?? [], error: r?.error?.msg };
    };
  }
  return null;
}

/**
 * Runs L1-L3 on one file. api = { readSequenceFile, writeSequenceFile, isTof1?, run? }.
 * Returns { file, kind, l1, l2, l3 } where each level is { ok: true } | { ok: false, reason } | { skipped }.
 */
export async function checkFile(file, api, { tmp, timeoutMs = 15000, saveAs = null } = {}) {
  const row = { file, kind: 'xml', l1: { skipped: 'not reached' }, l2: { skipped: 'not reached' }, l3: { skipped: 'not reached' } };
  const head = await sniff(file);
  const tof1 = api.isTof1 ? await api.isTof1(file, head) : isTof1Bytes(head);
  if (tof1) {
    row.kind = 'tof1';
    const why = 'binary TOF1: needs conversion to XML (Task 12 routes)';
    row.l1 = row.l2 = row.l3 = { skipped: why };
    return row;
  }
  if (head.length > 0 && head[0] === 0x5b /* [ */) row.kind = 'ini';

  let doc;
  try {
    doc = (await withTimeout(api.readSequenceFile(file), timeoutMs, 'open')).doc;
    row.l1 = { ok: true, warnings: 0 };
  } catch (e) {
    row.l1 = { ok: false, reason: reasonOf(e) };
    return row;
  }

  try {
    const out = saveAs ?? path.join(tmp, `${path.basename(file, path.extname(file))}-${Math.random().toString(36).slice(2, 8)}.seq`);
    await mkdir(path.dirname(out), { recursive: true });
    await withTimeout(api.writeSequenceFile(doc, out), timeoutMs, 'save');
    const again = (await withTimeout(api.readSequenceFile(out), timeoutMs, 'reopen')).doc;
    const diffs = deepDiff(JSON.parse(JSON.stringify(doc)), JSON.parse(JSON.stringify(again)));
    if (diffs.length) {
      const where = diffs[0].split(':')[0].replace(/\[\d+\]/g, '[]');
      row.l2 = { ok: false, reason: `document changed after save and reopen at ${where}`, detail: diffs };
    } else {
      // A second save of the reopened document must give the same bytes (the writer is deterministic).
      const out2 = `${out}.2.seq`;
      await api.writeSequenceFile(again, out2);
      const [b1, b2] = await Promise.all([readFile(out), readFile(out2)]);
      row.l2 = b1.equals(b2) ? { ok: true } : { ok: false, reason: 'second save of the same document gives different bytes' };
    }
  } catch (e) {
    row.l2 = { ok: false, reason: reasonOf(e) };
  }

  if (!api.run) {
    row.l3 = { skipped: 'engine not available yet' };
    return row;
  }
  try {
    const seq = doc.sequences.find((s) => s.name === 'MainSequence') ?? doc.sequences[0];
    if (!seq) {
      row.l3 = { ok: false, reason: 'no sequence to run' };
      return row;
    }
    const r = await withTimeout(api.run(doc, seq.name), timeoutMs, 'run');
    row.l3 = ['Passed', 'Failed', 'Done'].includes(r.status)
      ? { ok: true, status: r.status, sequence: seq.name }
      : { ok: false, reason: `run ended ${r.status}${r.error ? `: ${reasonOf(r.error)}` : ''}` };
  } catch (e) {
    row.l3 = { ok: false, reason: reasonOf(e) };
  }
  return row;
}

// ---- scorecard -----------------------------------------------------------------------------------

const LEVELS = [
  ['l1', 'L1 Open'],
  ['l2', 'L2 Lossless save'],
  ['l3', 'L3 Run (simulation)'],
];

function cell(level) {
  if (level.ok === true) return 'pass';
  if (level.ok === false) return 'FAIL';
  return `n/a`;
}

export function renderScorecard(rows, { title, source, date, notes = [] }) {
  const L = [];
  L.push('# Compatibility scorecard');
  L.push('');
  L.push(`Generated by \`node scripts/corpus.mjs\` (plan Task 66) on ${date}. Corpus: **${title}**.`);
  L.push(`Source: ${source}. Files are read in place and never copied into the repo.`);
  L.push('');
  L.push('Levels (plan A3): **L1** open, **L2** save losslessly (save, reopen, documents equal apart from `path`, a `fileVersion` added to a file that had none, and the files lane\'s `PropertyObject.xml` layout bookkeeping, second save byte-identical), **L3** run the entry sequence under simulation.');
  L.push('');
  const n = rows.length;
  const tof1 = rows.filter((r) => r.kind === 'tof1').length;
  L.push('## Summary');
  L.push('');
  L.push('| Level | Pass | Fail | Not run | Pass rate of files tried |');
  L.push('|---|---|---|---|---|');
  for (const [k, name] of LEVELS) {
    const pass = rows.filter((r) => r[k].ok === true).length;
    const fail = rows.filter((r) => r[k].ok === false).length;
    const skip = n - pass - fail;
    const rate = pass + fail ? `${Math.round((100 * pass) / (pass + fail))}%` : 'n/a';
    L.push(`| ${name} | ${pass} | ${fail} | ${skip} | ${rate} |`);
  }
  L.push('');
  L.push(`${n} files: ${n - tof1} XML or INI, ${tof1} binary TOF1 (need conversion first).`);
  L.push('');
  for (const note of notes) L.push(`- ${note}`);
  if (notes.length) L.push('');

  L.push('## Failures, grouped by reason');
  L.push('');
  let anyFail = false;
  for (const [k, name] of LEVELS) {
    const groups = new Map();
    for (const r of rows) {
      if (r[k].ok === false) {
        const g = groups.get(r[k].reason) ?? [];
        g.push(r);
        groups.set(r[k].reason, g);
      }
    }
    if (!groups.size) continue;
    anyFail = true;
    L.push(`### ${name}`);
    L.push('');
    for (const [reason, rs] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      L.push(`- **${reason}** (${rs.length}): ${rs.map((r) => `\`${r.name}\``).join(', ')}`);
      const detail = rs.find((r) => r[k].detail)?.[k].detail;
      if (detail) for (const d of detail.slice(0, 3)) L.push(`  - \`${d}\``);
    }
    L.push('');
  }
  if (!anyFail) {
    L.push('None.');
    L.push('');
  }

  const skipped = new Map();
  for (const r of rows) for (const [k] of LEVELS) if (r[k].skipped) skipped.set(r[k].skipped, (skipped.get(r[k].skipped) ?? 0) + 1);
  if (skipped.size) {
    L.push('## Not run, and why');
    L.push('');
    for (const [why, count] of skipped) L.push(`- ${why}: ${count} level checks`);
    L.push('');
  }

  L.push('## Per file');
  L.push('');
  L.push('| File | Kind | L1 | L2 | L3 |');
  L.push('|---|---|---|---|---|');
  for (const r of rows) L.push(`| \`${r.name}\` | ${r.kind} | ${cell(r.l1)} | ${cell(r.l2)} | ${cell(r.l3)} |`);
  L.push('');
  return L.join('\n');
}

// ---- harness bundle ------------------------------------------------------------------------------

/** Bundles src/files (and the engine and TOF1 detect, when they exist) into one ESM file. */
export async function bundleHarness(repo = REPO) {
  const cache = path.join(repo, 'node_modules', '.cache', 'corpus-harness');
  await mkdir(cache, { recursive: true });
  const parts = [`export * as files from ${JSON.stringify(path.join(repo, 'src/files/index.ts'))};`];
  const optional = {
    detect: 'src/files/tof1/detect.ts',
    engine: 'src/engine/executor.ts',
    engineIndex: 'src/engine/index.ts',
    // Direct XML reader and writer: used only while src/files/index.ts still says "not built yet".
    xmlRead: 'src/files/xml/read.ts',
    xmlWrite: 'src/files/xml/write.ts',
    fsUtil: 'src/files/fs-util.ts',
  };
  const present = {};
  for (const [name, rel] of Object.entries(optional)) {
    if (existsSync(path.join(repo, rel))) {
      parts.push(`export * as ${name} from ${JSON.stringify(path.join(repo, rel))};`);
      present[name] = true;
    }
  }
  const entry = path.join(cache, 'entry.ts');
  await writeFile(entry, `${parts.join('\n')}\n`);
  const { build } = await import(pathToFileURL(path.join(repo, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href).catch(
    () => import('vite'),
  );
  await build({
    configFile: false,
    logLevel: 'error',
    root: repo,
    build: {
      ssr: entry,
      outDir: cache,
      emptyOutDir: false,
      minify: false,
      target: 'node24',
      rollupOptions: { output: { format: 'es', entryFileNames: 'harness.mjs' } },
    },
  });
  const mod = await import(`${pathToFileURL(path.join(cache, 'harness.mjs')).href}?t=${Date.now()}`);
  return { mod, present };
}

function tof1Detector(detect) {
  if (!detect) return null;
  for (const name of ['isTof1', 'detectTof1', 'isBinarySeq', 'detect', 'sniffTof1']) {
    const fn = detect[name];
    if (typeof fn === 'function') {
      return async (file, head) => {
        // The files lane's detect may take a path or bytes; try bytes first, then the path.
        try {
          const r = await fn(head);
          if (typeof r === 'boolean') return r;
          if (r && typeof r === 'object') return Boolean(r.tof1 ?? r.isTof1 ?? r.binary ?? r.kind === 'tof1');
        } catch {
          /* fall through */
        }
        const r = await fn(file);
        if (typeof r === 'boolean') return r;
        return Boolean(r && (r.tof1 ?? r.isTof1 ?? r.binary ?? r.kind === 'tof1'));
      };
    }
  }
  return null;
}

/**
 * The public files API, falling back to the files lane's XML reader and writer while index.ts is still a
 * stub. `used` records which path ran, for the scorecard.
 */
export function filesApi(mod, used = { read: new Set(), write: new Set() }) {
  const notBuilt = (e) => /not built yet/i.test(e instanceof Error ? e.message : String(e));
  const readSequenceFile = async (p) => {
    try {
      const r = await mod.files.readSequenceFile(p);
      used.read.add('src/files/index.ts readSequenceFile');
      return r;
    } catch (e) {
      if (!notBuilt(e) || typeof mod.xmlRead?.readXmlSeq !== 'function') throw e;
      const bytes = await readFile(p);
      const text = typeof mod.fsUtil?.decodeText === 'function' ? mod.fsUtil.decodeText(bytes) : bytes.toString('utf8');
      used.read.add('src/files/xml/read.ts readXmlSeq (index.ts not wired yet)');
      return mod.xmlRead.readXmlSeq(text, p);
    }
  };
  const writeSequenceFile = async (doc, p) => {
    try {
      await mod.files.writeSequenceFile(doc, p);
      used.write.add('src/files/index.ts writeSequenceFile');
    } catch (e) {
      if (!notBuilt(e)) throw e;
      if (typeof mod.xmlWrite?.saveXmlSeq === 'function') {
        await mod.xmlWrite.saveXmlSeq(doc, p);
        used.write.add('src/files/xml/write.ts saveXmlSeq (index.ts not wired yet)');
      } else if (typeof mod.xmlWrite?.writeXmlSeq === 'function') {
        await writeFile(p, mod.xmlWrite.writeXmlSeq(doc));
        used.write.add('src/files/xml/write.ts writeXmlSeq (index.ts not wired yet)');
      } else throw e;
    }
  };
  return { readSequenceFile, writeSequenceFile, used };
}

// ---- fixtures from TS modules --------------------------------------------------------------------

/** Writes every exported TestStand XML string of the TS modules in dir to out/<module>-<export>.seq. */
export async function writeTsFixtures(dir, out) {
  await mkdir(out, { recursive: true });
  const written = [];
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.ts')).sort()) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value !== 'string' || !value.trimStart().startsWith('<?xml')) continue;
      if (!/TestStand|SequenceFile|<TS:File|<SequenceFile/.test(value)) continue;
      const file = path.join(out, `${f.replace(/\.ts$/, '')}-${name.toLowerCase().replace(/_/g, '-')}.seq`);
      await writeFile(file, value);
      written.push(file);
    }
  }
  return written;
}

// ---- main ----------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const o = { folder: null, tsFixtures: null, out: path.join(REPO, 'docs', 'compat-scorecard.md'), title: null, run: true, keepSaved: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = path.resolve(argv[++i]);
    else if (a === '--title') o.title = argv[++i];
    else if (a === '--from-ts-fixtures') o.tsFixtures = path.resolve(argv[++i]);
    else if (a === '--no-run') o.run = false;
    else if (a === '--keep-saved') o.keepSaved = path.resolve(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else o.folder = path.resolve(a);
  }
  if (!o.folder && !o.tsFixtures) throw new Error('Usage: node scripts/corpus.mjs <folder> | --from-ts-fixtures <dir>');
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  let folder = o.folder;
  let source;
  let scratch = null;
  if (o.tsFixtures) {
    scratch = await mkdtemp(path.join(tmpdir(), 'sq-corpus-fixtures-'));
    const files = await writeTsFixtures(o.tsFixtures, scratch);
    folder = scratch;
    source = `${files.length} XML .seq strings exported by the TS fixture modules in \`${path.relative(path.resolve(REPO, '..'), o.tsFixtures)}/\` (our own TestFlow importer fixtures), written to a temp folder`;
    o.title ??= 'TestFlow importer fixtures (ours)';
  } else {
    await assertNotNiExtraction(folder);
    source = `\`${folder}\``;
    o.title ??= path.basename(folder);
  }
  const seqs = await listSeqFiles(folder);
  console.log(`corpus: ${seqs.length} .seq files in ${folder}`);

  const { mod, present } = await bundleHarness();
  const engine = mod.engine ?? mod.engineIndex;
  const run = o.run ? engineRunner(engine) : null;
  const notes = [];
  notes.push(present.detect ? 'TOF1 detection: the files lane\'s `src/files/tof1/detect.ts`.' : 'TOF1 detection: the 4-byte `TOF1` magic (the files lane\'s `src/files/tof1/detect.ts` is not in the tree yet).');
  if (run) notes.push('L3: `Engine` from `src/engine/executor.ts`, MainSequence run directly (no process model), no adapters beyond the ones registered in `src/adapters`.');
  if (!run) notes.push(engine ? 'L3: the engine is in the tree but exports none of `runToCompletion`, `runSimulated`, `runSequenceFile`, `runFile` or an `Engine` class, so L3 did not run.' : 'L3: `src/engine/executor.ts` is not in the tree yet, so L3 did not run.');
  const fapi = filesApi(mod);
  const api = { ...fapi, isTof1: tof1Detector(mod.detect), run };
  const tmp = await mkdtemp(path.join(tmpdir(), 'sq-corpus-save-'));
  const rows = [];
  try {
    for (const f of seqs) {
      const saveAs = o.keepSaved ? path.join(o.keepSaved, path.relative(folder, f)) : null;
      const row = await checkFile(f, api, { tmp, saveAs });
      row.name = path.relative(folder, f);
      rows.push(row);
      console.log(`  ${row.name}: L1 ${cell(row.l1)}, L2 ${cell(row.l2)}, L3 ${cell(row.l3)}${row.l1.reason ? ` (${row.l1.reason})` : ''}`);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
  if (fapi.used.read.size) notes.push(`Open: ${[...fapi.used.read].join('; ')}.`);
  if (fapi.used.write.size) notes.push(`Save: ${[...fapi.used.write].join('; ')}.`);
  const md = renderScorecard(rows, { title: o.title, source, date: new Date().toISOString().slice(0, 10), notes });
  await writeFile(o.out, `${md}\n`);
  console.log(`corpus: scorecard written to ${path.relative(process.cwd(), o.out)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(`corpus: ${e instanceof Error ? e.message : e}`);
    process.exit(2);
  });
}
