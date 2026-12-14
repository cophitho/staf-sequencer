import { describe, expect, it } from 'vitest';
import { PROBE_INI, PROBE_TS } from '../__fixtures__/probes';
import { readIniSeq, looksLikeIni } from './read';
import { readXmlSeq } from '../xml/read';
import { writeXmlSeq } from '../xml/write';
import { iniToTrees, parseIni, treeToIni } from './grammar';
import { stripMeta } from '../xml/props';
import type { SequenceFileDoc } from '../../shared/model/doc';

const semantic = (d: SequenceFileDoc) => stripMeta({ sequences: d.sequences, fileGlobals: d.fileGlobals, modelOption: d.modelOption });

describe('INI seq reader', () => {
  it('INI probe equals XML probe tree', () => {
    const ini = readIniSeq(PROBE_INI, '/p/probe-ini.seq');
    const xml = readXmlSeq(PROBE_TS, '/p/probe.seq');
    expect(semantic(ini.doc)).toEqual(semantic(xml.doc));
    expect(ini.doc.format).toBe('ini');
    expect(ini.doc.fileVersion).toBe('26.3.0.0');
    expect(ini.warnings.join(' ')).toMatch(/Saving writes it as XML/);
    expect(looksLikeIni(PROBE_INI)).toBe(true);
    expect(looksLikeIni(PROBE_TS)).toBe(false);
    // Saved as XML, it reads back as the same document.
    expect(semantic(readXmlSeq(writeXmlSeq(ini.doc)).doc)).toEqual(semantic(xml.doc));
  });

  it('INI writer and reader agree', () => {
    const tree = iniToTrees(parseIni(PROBE_INI)).get('Data')!;
    const again = iniToTrees(parseIni(treeToIni(tree))).get('Data')!;
    expect(stripMeta(again)).toEqual(stripMeta(tree));
  });
});
