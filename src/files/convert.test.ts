import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROBE_INI, PROBE_PROP, PROBE_TS } from './__fixtures__/probes';
import { convertFolder } from './converter';
import { readSequenceFile } from './index';
import { main } from '../cli/sq-convert';
import { csvToSequenceFile, parseCsv, registerTranslator, translatorFor } from './translators';
import { parseTfseq, sequenceToTfseq, tfseqToDoc, TfseqError } from './tfseq';
import { readXmlSeq } from './xml/read';
import { writeXmlSeq } from './xml/write';
import { stripMeta } from './xml/props';
import type { SequenceFileDoc } from '../shared/model/doc';

const semantic = (d: SequenceFileDoc) => stripMeta({ sequences: d.sequences, fileGlobals: d.fileGlobals });

describe('converter', () => {
  it('convert folder INI to XML', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-conv-'));
    await mkdir(join(dir, 'sub'));
    await writeFile(join(dir, 'a.seq'), PROBE_INI);
    await writeFile(join(dir, 'sub', 'b.seq'), PROBE_INI);
    await writeFile(join(dir, 'sub', 'c.seq'), PROBE_PROP);
    await writeFile(join(dir, 'd.seq'), PROBE_TS);
    await writeFile(join(dir, 'notes.txt'), 'not a sequence');

    // Dry run: reports, writes nothing.
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => out.push(s) };
    expect(await main(['-r', '--dry-run', dir], io)).toBe(0);
    expect(out.join('')).toMatch(/would convert.*a\.seq \(ini\)/);
    expect(out.join('')).toMatch(/4 file\(s\): 3 to convert, 1 skipped, 0 failed/);
    expect(await readFile(join(dir, 'a.seq'), 'utf8')).toBe(PROBE_INI);
    expect((await readdir(dir)).sort()).toEqual(['a.seq', 'd.seq', 'notes.txt', 'sub']);

    // Non-recursive: only the top folder.
    const top = await convertFolder(dir, { dryRun: true });
    expect(top.results.map((r) => r.path)).toEqual([join(dir, 'a.seq'), join(dir, 'd.seq')]);

    // The real run.
    const s = await convertFolder(dir, { recursive: true, updateVersion: true });
    expect(s).toMatchObject({ converted: 4, skipped: 0, failed: 0 });
    const xml = await readFile(join(dir, 'sub', 'b.seq'), 'utf8');
    expect(xml.startsWith('﻿<?xml')).toBe(true);
    expect(xml).toContain("productversion='2026 Q3 (26.3.0.0)'");
    expect(await readFile(join(dir, 'sub', 'b.seq.ini.bak'), 'utf8')).toBe(PROBE_INI);
    const back = await readSequenceFile(join(dir, 'a.seq'));
    expect(back.doc.format).toBe('xml');
    expect(semantic(back.doc)).toEqual(semantic(readXmlSeq(PROBE_TS).doc));
    // Now all XML: a second run skips everything.
    expect(await convertFolder(dir, { recursive: true })).toMatchObject({ converted: 0, skipped: 4 });
  });

  it('reports failures and keeps going', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-conv-'));
    await writeFile(join(dir, 'bad.seq'), 'garbage');
    await writeFile(join(dir, 'tof.seq'), new Uint8Array([0x54, 0x4f, 0x46, 0x31, 1, 2, 3]));
    await writeFile(join(dir, 'ok.seq'), PROBE_INI);
    const s = await convertFolder(dir, { convertEnv: { platform: 'linux', env: {}, tmpRoot: tmpdir(), runner: { run: async () => ({ code: 1, stdout: '', stderr: '' }) }, exists: async () => false, listDir: async () => [] } });
    expect(s.results.map((r) => [r.action, r.code])).toEqual([['failed', undefined], ['converted', undefined], ['failed', 'binary-needs-conversion']]);
  });
});

describe('translators', () => {
  const CSV = 'Name,Type,Low,High,Units,DataSource,Group\r\nPower On,action,,,,,Setup\r\n"Vout, 3V3",numeric,3.2,3.4,V,Locals.Vout,\r\nLED,passfail,,,,,\r\nSerial,string,,,,,\r\nLeak,numeric,,0.001,A,,\r\n,numeric,1,2,,,\r\n';

  it('translator opens a CSV test list', async () => {
    expect(parseCsv('a,"b ""q"", c"\n1,2')).toEqual([['a', 'b "q", c'], ['1', '2']]);
    const dir = await mkdtemp(join(tmpdir(), 'sq-csv-'));
    const p = join(dir, 'tests.csv');
    await writeFile(p, CSV);
    expect(translatorFor(p)?.id).toBe('csv-test-list');
    expect(translatorFor(join(dir, 'x.seq'))).toBeUndefined();
    const { doc, warnings } = await readSequenceFile(p);
    expect(doc.path).toBe(p);
    expect(warnings.join(' ')).toMatch(/Row 7 has no name/);
    expect(warnings.join(' ')).toMatch(/CSV test list translator/);
    const seq = doc.sequences[0];
    expect(seq.setup.map((s) => [s.type, s.name])).toEqual([['Action', 'Power On']]);
    expect(seq.main.map((s) => [s.type, s.name])).toEqual([
      ['NumericLimitTest', 'Vout, 3V3'], ['PassFailTest', 'LED'], ['StringValueTest', 'Serial'], ['NumericLimitTest', 'Leak'],
    ]);
    const vout = seq.main[0].props.fields!;
    expect(vout.find((f) => f.name === 'Comp')?.value).toBe('GELE');
    expect(vout.find((f) => f.name === 'DataSource')?.value).toBe('Locals.Vout');
    expect(seq.main[3].props.fields!.find((f) => f.name === 'Comp')?.value).toBe('LE');
    // Saving goes through the XML writer, and reads back as the same test list.
    const again = readXmlSeq(writeXmlSeq(doc)).doc;
    expect(again.sequences[0].main.map((s) => s.name)).toEqual(seq.main.map((s) => s.name));
    expect(() => csvToSequenceFile('Type\nnumeric')).toThrow(/Name column/);
  });

  it('plugins register and unregister', async () => {
    const off = registerTranslator({ id: 'x', name: 'X', extensions: ['.xtl'], read: async () => ({ doc: csvToSequenceFile('Name\nA').doc }) });
    expect(translatorFor('/a/b.XTL')?.id).toBe('x');
    off();
    expect(translatorFor('/a/b.xtl')).toBeUndefined();
  });
});

describe('tfseq', () => {
  const FILE = `${JSON.stringify({
    kind: 'testflow.sequence', schemaVersion: 1,
    sequence: {
      sequenceId: 'seq_abc', revision: 3, name: 'Measure Vout', description: 'Ramp and read',
      nodes: [
        { type: 'psu.set', id: 'n1', settings: { name: 'Set PSU', voltage: '{{vin}}' }, manufacturer: 'Keysight', model: 'E36312A', visaAddress: 'USB0::1::INSTR' },
        { type: 'dmm.read', id: 'n2', settings: { label: 'Read DMM', low: 3.2, high: 3.4 } },
        { type: 'delay', id: 'n3' },
      ],
      params: [
        { name: 'vin', type: 'number', required: true, description: 'Input volts' },
        { name: 'label', type: 'string', default: '' },
        { name: 'strict', type: 'bool', default: true },
      ],
      authorId: 'u1', authorName: 'Ahmed', published: true, publishedAt: '2026-09-14T10:00:00.000Z', schemaVersion: 1, notes: 'n',
    },
  }, null, 2)}\n`;

  it('tfseq round-trip', () => {
    const doc = tfseqToDoc(FILE);
    const seq = doc.sequences[0];
    expect(seq.name).toBe('Measure Vout');
    expect(seq.main.map((s) => [s.id, s.name, s.module?.adapter, s.module?.entry])).toEqual([
      ['n1', 'Set PSU', 'TestFlow', 'psu.set'], ['n2', 'Read DMM', 'TestFlow', 'dmm.read'], ['n3', 'delay', 'TestFlow', 'delay'],
    ]);
    expect(seq.parameters.fields!.map((f) => [f.name, f.kind, f.value])).toEqual([['vin', 'Number', 0], ['label', 'String', ''], ['strict', 'Boolean', true]]);
    expect(sequenceToTfseq(seq)).toBe(FILE);
    // Through a saved .seq and back: still the same text.
    const viaSeq = readXmlSeq(writeXmlSeq(doc)).doc.sequences[0];
    expect(sequenceToTfseq(viaSeq)).toBe(FILE);
    // An edit shows up: renamed, a step removed, a default set.
    seq.name = 'Measure Vout 2';
    seq.main.splice(2, 1);
    seq.parameters.fields![0].value = 5;
    const edited = parseTfseq(sequenceToTfseq(seq)).sequence;
    expect(edited.name).toBe('Measure Vout 2');
    expect(edited.nodes.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(edited.params[0]).toEqual({ name: 'vin', type: 'number', required: true, default: 5, description: 'Input volts' });
  });

  it('exports a plain sequence and refuses newer or broken files', () => {
    const plain = readXmlSeq(PROBE_TS).doc.sequences[0];
    const f = parseTfseq(sequenceToTfseq(plain, { authorId: 'me', now: '2026-12-14T00:00:00.000Z' }));
    expect(f.sequence.nodes.length).toBe(plain.setup.length + plain.main.length + plain.cleanup.length);
    expect(() => parseTfseq(FILE.replace('"schemaVersion": 1,', '"schemaVersion": 2,'))).toThrow(/newer TestFlow/);
    expect(() => parseTfseq(FILE.replace('"id": "n2"', '"id": "n1"'))).toThrow(TfseqError);
    expect(() => parseTfseq('{')).toThrow(/not valid JSON/);
  });
});
