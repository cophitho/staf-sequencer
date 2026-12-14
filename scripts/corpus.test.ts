import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertNotNiExtraction, checkFile, deepDiff, engineRunner, filesApi, listSeqFiles, reasonOf, renderScorecard,
  writeTsFixtures, type CorpusApi, type Row,
} from './corpus.mjs';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'sq-corpus-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, content: string | Buffer) {
  const p = path.join(root, rel);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, content);
  return p;
}

/** A fake files API: the "document" is the file text, saved verbatim, optionally lossy. */
function fakeApi(opts: { lossy?: boolean; failOpen?: string; run?: CorpusApi['run'] } = {}): CorpusApi {
  return {
    async readSequenceFile(p) {
      const text = await readFile(p, 'utf8');
      if (opts.failOpen && text.includes(opts.failOpen)) throw new Error(`Unknown element <${opts.failOpen}> in ${p}`);
      return { doc: { path: p, sequences: [{ name: 'MainSequence' }], body: text } };
    },
    async writeSequenceFile(doc, p) {
      await writeFile(p, opts.lossy ? doc.body.replace('<Keep/>', '') : doc.body);
    },
    run: opts.run ?? null,
  };
}

describe('corpus safety', () => {
  it('refuses the NI extraction and the reference material', async () => {
    await mkdir(path.join(root, 'Program Files', 'NI', 'Examples'), { recursive: true });
    await mkdir(path.join(root, '_published'), { recursive: true });
    await mkdir(path.join(root, 'converted'), { recursive: true });
    await expect(assertNotNiExtraction(path.join(root, 'Program Files', 'NI', 'Examples'), root)).rejects.toThrow(/Refusing/);
    await expect(assertNotNiExtraction(path.join(root, '_published'), root)).rejects.toThrow(/Refusing/);
    await expect(assertNotNiExtraction(root, root)).rejects.toThrow(/Refusing/);
    await expect(assertNotNiExtraction(path.join(root, 'converted'), root)).resolves.toBeUndefined();
  });

  it('reports binary TOF1 files as needing conversion and never opens them', async () => {
    const f = await put('a.seq', Buffer.concat([Buffer.from('TOF1'), Buffer.alloc(32, 7)]));
    const api = fakeApi();
    api.readSequenceFile = async () => {
      throw new Error('must not open a TOF1 file');
    };
    const row = await checkFile(f, api, { tmp: root });
    expect(row.kind).toBe('tof1');
    expect(row.l1.skipped).toMatch(/needs conversion/);
  });
});

describe('levels', () => {
  it('passes L1 and L2 for a lossless round trip, and skips L3 without an engine', async () => {
    const f = await put('ok.seq', '<?xml version="1.0"?><SequenceFile><Keep/></SequenceFile>');
    const row = await checkFile(f, fakeApi(), { tmp: root });
    expect(row.l1.ok).toBe(true);
    expect(row.l2.ok).toBe(true);
    expect(row.l3.skipped).toMatch(/engine/);
  });

  it('fails L2 when the reopened document differs, naming where', async () => {
    const f = await put('lossy.seq', '<?xml version="1.0"?><SequenceFile><Keep/></SequenceFile>');
    const row = await checkFile(f, fakeApi({ lossy: true }), { tmp: root });
    expect(row.l2.ok).toBe(false);
    expect(row.l2.reason).toBe('document changed after save and reopen at $.body');
  });

  it('fails L1 with a reason free of paths, and does not try L2', async () => {
    const f = await put('bad.seq', '<?xml version="1.0"?><Weird/>');
    const row = await checkFile(f, fakeApi({ failOpen: 'Weird' }), { tmp: root });
    expect(row.l1).toEqual({ ok: false, reason: 'Unknown element <Weird> in <file>' });
    expect(row.l2.skipped).toBe('not reached');
  });

  it('runs L3 through the engine and treats Error as a failure', async () => {
    const f = await put('run.seq', '<?xml version="1.0"?><SequenceFile/>');
    const pass = await checkFile(f, fakeApi({ run: async () => ({ status: 'Failed' }) }), { tmp: root });
    expect(pass.l3).toMatchObject({ ok: true, status: 'Failed', sequence: 'MainSequence' });
    const err = await checkFile(f, fakeApi({ run: async () => ({ status: 'Error' }) }), { tmp: root });
    expect(err.l3).toEqual({ ok: false, reason: 'run ended Error' });
  });

  it('finds the engine entry point by name', async () => {
    expect(engineRunner(undefined)).toBeNull();
    expect(engineRunner({ somethingElse: () => 1 })).toBeNull();
    const run = engineRunner({ runToCompletion: async () => ({ status: 'Passed', results: [1] }) })!;
    expect(await run({}, 'MainSequence')).toEqual({ status: 'Passed', results: [1] });
    class Engine {
      async start(req: { sequence: string }) {
        return { done: Promise.resolve({ status: 'Error', results: [], error: { code: -1, msg: `no ${req.sequence}` } }) };
      }
    }
    expect(await engineRunner({ Engine })!({}, 'Main')).toEqual({ status: 'Error', results: [], error: 'no Main' });
  });

  it('falls back to the XML reader while index.ts is a stub', async () => {
    const f = await put('x.seq', 'TEXT');
    const mod = {
      files: {
        readSequenceFile: async () => {
          throw new Error('Opening sequence files is not built yet (x).');
        },
        writeSequenceFile: async () => {
          throw new Error('Saving sequence files is not built yet (x).');
        },
      },
      xmlRead: { readXmlSeq: (text: string) => ({ doc: { body: text }, warnings: [] }) },
      xmlWrite: { writeXmlSeq: (doc: { body: string }) => doc.body },
    };
    const api = filesApi(mod);
    const r = await api.readSequenceFile(f);
    expect(r.doc.body).toBe('TEXT');
    await api.writeSequenceFile(r.doc, path.join(root, 'y.seq'));
    expect(await readFile(path.join(root, 'y.seq'), 'utf8')).toBe('TEXT');
    expect([...api.used.read][0]).toMatch(/xml\/read\.ts/);
  });
});

describe('diff and scorecard', () => {
  it('deepDiff ignores path, undefined-vs-missing and XmlMeta bookkeeping, but not UnknownXml text', () => {
    expect(deepDiff({ path: 'a', x: 1, y: undefined }, { path: 'b', x: 1 })).toEqual([]);
    expect(deepDiff({ p: { xml: { attrs: [1] } } }, { p: { xml: { attrs: [2] } } })).toEqual([]);
    expect(deepDiff({ unknown: [{ xml: '<A/>' }] }, { unknown: [{ xml: '<B/>' }] })).toEqual(['$.unknown[0].xml: "<A/>" != "<B/>"']);
    expect(deepDiff({ a: [1, 2] }, { a: [1] })).toEqual(['$.a.length: 2 != 1']);
    expect(deepDiff({}, { fileVersion: '26.3.0.0' })).toEqual([]);
    expect(deepDiff({ fileVersion: '24.0' }, { fileVersion: '26.3.0.0' })).toEqual(['$.fileVersion: "24.0" != "26.3.0.0"']);
  });

  it('reasonOf strips file paths and long numbers so failures group', () => {
    expect(reasonOf(new Error('Bad header in /tmp/x/y.seq at 123456\nstack'))).toBe('Bad header in <file> at <n>');
  });

  it('groups failures by reason, largest group first', () => {
    const row = (name: string, l1: Row['l1']): Row => ({ file: name, name, kind: 'xml', l1, l2: { skipped: 'not reached' }, l3: { skipped: 'not reached' } });
    const md = renderScorecard(
      [row('a.seq', { ok: false, reason: 'X' }), row('b.seq', { ok: false, reason: 'Y' }), row('c.seq', { ok: false, reason: 'Y' }), row('d.seq', { ok: true })],
      { title: 't', source: 's', date: '2026-12-14' },
    );
    expect(md).toContain('| L1 Open | 1 | 3 | 0 | 25% |');
    expect(md.indexOf('**Y** (2)')).toBeLessThan(md.indexOf('**X** (1)'));
    expect(md).toContain('| `d.seq` | xml | pass | n/a | n/a |');
  });

  it('writes the XML strings exported by TS fixture modules', async () => {
    await put('fx/teststand-a.ts', 'export const ONE_FILE = `<?xml version="1.0"?>\\n<TS:File xmlns:TS="x"></TS:File>`;\nexport const NOT_XML = "hi";\n');
    await put('fx/labview.ts', 'export const LV = `<?xml version="1.0"?><Project/>`;\n');
    const files = await writeTsFixtures(path.join(root, 'fx'), path.join(root, 'out'));
    expect(files.map((f) => path.basename(f))).toEqual(['teststand-a-one-file.seq']);
    expect(await listSeqFiles(path.join(root, 'out'))).toHaveLength(1);
  });
});
