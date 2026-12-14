import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROBE_PROP, PROBE_RICH, PROBE_TS } from '../__fixtures__/probes';
import { TESTSTAND_FILE_FORMAT } from '../__fixtures__/ours-teststand-file-format';
import { TESTSTAND_BRANCHES } from '../__fixtures__/ours-teststand-branches';
import { readXmlSeq } from './read';
import { saveXmlSeq, writeXmlSeq } from './write';
import { stripMeta } from './props';
import { newSequenceFile, newStep } from '../../shared/model/factory';
import { container, num } from '../../shared/model/property';
import type { SequenceFileDoc } from '../../shared/model/doc';

// fileVersion comes from the header, which a Prop-grammar file gains on its first save.
const tree = (d: SequenceFileDoc) => stripMeta({ ...d, path: null, fileVersion: undefined });
const lf = (s: string) => s.replace(/\r\n/g, '\n');

describe('XML seq writer', () => {
  it('round-trip keeps unknown elements and attribute order', () => {
    for (const src of [PROBE_RICH, PROBE_TS, TESTSTAND_FILE_FORMAT, PROBE_PROP, TESTSTAND_BRANCHES]) {
      const d1 = readXmlSeq(src).doc;
      const x1 = writeXmlSeq(d1);
      const d2 = readXmlSeq(x1).doc;
      expect(tree(d2)).toEqual(tree(d1));
      expect(writeXmlSeq(d2)).toBe(x1);
    }
    const out = lf(writeXmlSeq(readXmlSeq(PROBE_RICH).doc));
    // Attributes in file order, including ones we do not model.
    expect(out).toContain("<Step typename='Action' xsi:type='Action' name='Run It' futureattr='kept'>");
    expect(out).toContain("<Ratio classname='Num' instanceoverrideflags='5046296'>");
    expect(out).toContain("<typedef alwayssavetype='false' additionaltypeflags='0' typelistordernum='0'>");
    expect(out).toContain("<ProbeStruct classname='Obj' isroottypedef='true' typecategory='3' typeversion='1.0.0.0' typeflags='33554436' valueflags='24'>");
    // Unknown elements, in place.
    expect(out).toMatch(/<value>1\.50<\/value>\n\t*<numericfmt>%\.2f<\/numericfmt>/);
    expect(out).toMatch(/<\/comment>\n\t*<futurechild flavour='mint'>kept as is<\/futurechild>\n\t*<\/Step>/);
    expect(out).toMatch(/<\/Data>\n\t<futureheaderblock version='2'>\n\t\t<anything\/>\n\t<\/futureheaderblock>\n<\/teststandfileheader>/);
    expect(out).toContain("<_NAME_IN_ATTRIBUTE_ name='' classname='TEResult'/>");
    expect(out).toMatch(/<FutureMember classname='Str'>\n\t*<value>before TS<\/value>\n\t*<\/FutureMember>\n\t*<TS classname='Obj'>/);
    // Raw spellings and values we do not map survive.
    expect(out).toContain('<value>True</value>');
    expect(out).toContain('<value>SomeFutureAction</value>');
    expect(out).toContain("<value lbound='[0]' ubound='[]'>");
    // The header stays the file's own (2019 format stays 2019 format).
    expect(out).toContain("productversion='2019 (19.0.0.170)'");
    // A file we wrote is the file we read, line for line, apart from text escapes.
    const norm = (s: string) => lf(s).replace(/&apos;/g, "'").trim();
    expect(norm(out)).toBe(norm(PROBE_RICH));
  });

  it('an edit rewrites only what changed', () => {
    const doc = readXmlSeq(PROBE_RICH).doc;
    const before = lf(writeXmlSeq(doc));
    doc.sequences[0].main[0].settings.precondition = 'Locals.Ratio > 1';
    const after = lf(writeXmlSeq(doc));
    const a = before.split('\n'), b = after.split('\n');
    expect(b.length).toBe(a.length);
    const changed = b.filter((l, i) => l !== a[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^\t*<value>Locals\.Ratio &gt; 1<\/value>$/);
    expect(readXmlSeq(after).doc.sequences[0].main[0].settings.precondition).toBe('Locals.Ratio > 1');
  });

  it('writes the 2026 header', async () => {
    const doc = newSequenceFile();
    doc.sequences[0].main.push(newStep('Action', 'Do It'));
    doc.fileGlobals = container('FileGlobals', [num('Gain', 2)]);
    const text = writeXmlSeq(doc);
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\r\n<teststandfileheader ')).toBe(true);
    expect(text).toContain("type='SequenceFile'");
    expect(text).toContain("productname='TestStand'");
    expect(text).toMatch(/productversion='2026 Q3 \(26\.[\d.]+\)'/);
    expect(text).toContain('xmlns="http://www.ni.com/TestStand/26.0.0/SequenceFile"');
    expect(text).toContain('\t<typelist/>\r\n\t<Data classname=\'SequenceFileData\'>');
    // A new step gets TestStand's whole TS block, in TestStand's order.
    expect(lf(text)).toMatch(/<Step typename='Action' xsi:type='Action' name='Do It'>\n\t*<subprops>\n\t*<TS classname='Obj'>\n\t*<subprops>\n\t*<Id classname='Str'>/);
    expect(text).toContain('<value>NoLooping</value>');
    const back = readXmlSeq(text).doc;
    expect(back.sequences[0].main[0].name).toBe('Do It');
    expect(back.sequences[0].main[0].id).toBe(doc.sequences[0].main[0].id);
    expect(back.fileGlobals.fields?.[0].value).toBe(2);

    // A read file keeps its header unless asked to update it.
    const rich = readXmlSeq(PROBE_RICH).doc;
    expect(writeXmlSeq(rich, { updateVersion: true })).toMatch(/productversion='2026 Q3/);

    // Atomic save: BOM, no temp file left behind, optional .bak of what it replaced.
    const dir = await mkdtemp(join(tmpdir(), 'sq-write-'));
    const path = join(dir, 'New.seq');
    await writeFile(path, 'old');
    await saveXmlSeq(doc, path, { backup: true });
    const bytes = await readFile(path);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await readFile(`${path}.bak`, 'utf8')).toBe('old');
    expect((await readdir(dir)).sort()).toEqual(['New.seq', 'New.seq.bak']);
  });
});
