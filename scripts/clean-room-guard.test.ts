import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildHashSet, grepTrademark, parseArgs, runGuard, scanFiles } from './clean-room-guard.mjs';

// Fixture layout mirrors the real one: <root>/app is the repo, NI folders sit beside it.
// Protected content must be at least MIN_PROTECTED_BYTES long to count.
const body = (tag: string) => `${tag} `.repeat(16);
const NI_ENGINE = body('NI ENGINE BYTES');
const NI_DOC = body('NI DOC BYTES');
const NI_FRAME = body('NI FRAME BYTES');
const NI_CONFIG = body('NI CONFIG BYTES');
const OSS = body('{"Commands:": "Commands:"}');
const APACHE = body('Apache License Version 2.0');

let root: string;
let repo: string;

async function put(rel: string, content: string | Buffer) {
  const p = path.join(root, rel);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, content);
  return p;
}

function opts(extra: Partial<ReturnType<typeof parseArgs>> = {}) {
  return { ...parseArgs(['--repo', repo, '--ni-root', root, '--no-cache']), ...extra };
}

/** Minimal asar: pickle header (u32 4, u32 headerSize, u32 payload, u32 jsonLen, json) then file bytes. */
function makeAsar(files: Record<string, string>): Buffer {
  const header: { files: Record<string, { size: number; offset: string }> } = { files: {} };
  let offset = 0;
  const bodies: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const b = Buffer.from(content);
    header.files[name] = { size: b.length, offset: String(offset) };
    offset += b.length;
    bodies.push(b);
  }
  const json = Buffer.from(JSON.stringify(header));
  const pad = (4 - (json.length % 4)) % 4;
  const pickle = Buffer.alloc(8 + json.length + pad);
  pickle.writeUInt32LE(4 + json.length + pad, 0);
  pickle.writeUInt32LE(json.length, 4);
  json.copy(pickle, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(pickle.length, 4);
  return Buffer.concat([size, pickle, ...bodies]);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sq-guard-'));
  repo = path.join(root, 'app');
  await put('Program Files/NI/engine.dll', NI_ENGINE);
  await put('_ni-docs/pages/Privileges.txt', NI_DOC);
  await put('_published/key/01.jpg', NI_FRAME);
  await put('Users/empty.txt', '');
  await put('Users/tiny.txt', '"use strict";\n');
  await put('Top.Level.config', NI_CONFIG);
  await put('Program Files/NI/help/resources/app.asar.extracted/node_modules/yargs/locales/en.json', OSS);
  await put('Program Files/NI/Shared/LICENSE', APACHE);
  await put('app/src/renderer/App.tsx', 'export const t = "Test Sequencer";\n');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('clean-room guard', () => {
  it('hashes NI dirs, reference dirs and top-level NI files, but not empty, tiny or third-party files', async () => {
    const { set, fileCount } = await buildHashSet(root);
    expect(fileCount).toBe(8);
    expect(set.size).toBe(4);
    expect([...set.values()].sort()).toEqual(
      ['Program Files/NI/engine.dll', 'Top.Level.config', '_ni-docs/pages/Privileges.txt', '_published/key/01.jpg'].sort(),
    );
  });

  it('passes a clean repo', async () => {
    const r = await runGuard(opts(), () => {});
    expect(r.ok).toBe(true);
  });

  it('fails when a repo file is byte-identical to an NI file, whatever its name', async () => {
    await put('app/src/renderer/assets/renamed.bin', NI_ENGINE);
    const r = await runGuard(opts(), () => {});
    expect(r.ok).toBe(false);
    expect(r.matches.map((m) => path.relative(repo, m.file))).toEqual(['src/renderer/assets/renamed.bin']);
    expect(r.matches[0].protectedPath).toBe('Program Files/NI/engine.dll');
  });

  it('fails on a reference frame copied into out/ (build output)', async () => {
    await put('app/out/renderer/frame.jpg', NI_FRAME);
    const r = await runGuard(opts(), () => {});
    expect(r.matches.map((m) => path.relative(repo, m.file))).toEqual(['out/renderer/frame.jpg']);
  });

  it('finds NI bytes packed inside an asar in dist/', async () => {
    await put('app/dist/mac/resources/app.asar', makeAsar({ 'a.js': 'ours', 'doc.txt': NI_DOC, 'node_modules/yargs/locales/en.json': OSS }));
    const r = await runGuard(opts(), () => {});
    expect(r.matches.map((m) => path.relative(repo, m.file))).toEqual(['dist/mac/resources/app.asar#doc.txt']);
  });

  it('ignores empty files, generic tiny files and npm packages NI happens to bundle', async () => {
    await put('app/src/renderer/.gitkeep', '');
    await put('app/src/renderer/stub.js', '"use strict";\n');
    await put('app/out/node_modules/yargs/locales/en.json', OSS);
    await put('app/out/node_modules/@grpc/proto/LICENSE', APACHE);
    const r = await runGuard(opts(), () => {});
    expect(r.ok).toBe(true);
  });

  it('caches hashes and reuses them', async () => {
    const cachePath = path.join(root, 'cache', 'hashes.json');
    const a = await buildHashSet(root, { cachePath });
    const cached = JSON.parse(await readFile(cachePath, 'utf8'));
    expect(Object.keys(cached.entries)).toHaveLength(7);
    const b = await buildHashSet(root, { cachePath });
    expect([...b.set.keys()].sort()).toEqual([...a.set.keys()].sort());
  });

  it('drops allow-listed hashes from the protected set', async () => {
    const allowPath = path.join(root, 'allow.json');
    const { set } = await buildHashSet(root, { allowPath: null });
    const sha = [...set.entries()].find(([, p]) => p === 'Top.Level.config')![0];
    await writeFile(allowPath, JSON.stringify({ allow: { [sha]: 'reviewed' } }));
    const b = await buildHashSet(root, { allowPath });
    expect([...b.set.values()]).not.toContain('Top.Level.config');
  });

  it('scanFiles reports nothing for files not in the set', async () => {
    const f = await put('app/x.txt', 'ours');
    expect(await scanFiles([f], new Map())).toEqual([]);
  });
});

describe('trademark grep', () => {
  it('flags "TestStand" in shipped UI source', async () => {
    await put('app/src/renderer/shell/About.tsx', 'const a = "Opens TestStand files";\n');
    const hits = await grepTrademark(repo);
    expect(hits).toEqual(['src/renderer/shell/About.tsx:1: const a = "Opens TestStand files";']);
    const r = await runGuard(opts({ hash: false }), () => {});
    expect(r.ok).toBe(false);
  });

  it('allows a compatibility statement that names the trademark owner', async () => {
    await put(
      'app/src/renderer/shell/About.tsx',
      'const a = "Opens TestStand files. TestStand is a trademark of National Instruments.";\n',
    );
    expect(await grepTrademark(repo)).toEqual([]);
  });

  it('ignores comments, which never ship', async () => {
    await put(
      'app/src/renderer/shell/x.ts',
      '// TestStand grammar\n/** Like TestStand does\n * TestStand again */\nconst u = "http://x"; // TestStand\nconst s = "TestStand";\n',
    );
    expect(await grepTrademark(repo)).toEqual(['src/renderer/shell/x.ts:5: const s = "TestStand";']);
  });

  it('skips test files and the files lane and docs when scanned', async () => {
    await put('app/src/renderer/shell/About.test.tsx', 'it("TestStand", () => {});\n');
    await put('app/src/files/xml/read.ts', '// TestStand grammar\n');
    await put('app/docs/notes.md', 'TestStand\n');
    expect(await grepTrademark(repo, ['src/renderer', 'src/files', 'docs'])).toEqual([]);
  });
});
