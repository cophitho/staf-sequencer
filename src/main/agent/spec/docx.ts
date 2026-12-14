// Word (.docx): word/document.xml from the zip; every table row becomes cells, every paragraph a text line.
import type { Cells } from './table';
import { splitLine } from './table';
import { readZip } from './zip';

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');

/** The text of a run of WordprocessingML: w:t text, w:tab as a tab, w:br as a space. */
const text = (xml: string) => decode(xml.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t> </w:t>')
  .match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g)?.map((t) => t.replace(/<[^>]+>/g, '')).join('') ?? '');

export function docxCells(buf: Buffer): Cells {
  const doc = readZip(buf).get('word/document.xml');
  if (!doc) throw new Error('This .docx has no word/document.xml.');
  const xml = doc().toString('utf8');
  const out: Cells = [];
  let table = 0;
  let para = 0;
  // Tables and paragraphs in document order; paragraphs inside tables belong to their cell.
  const re = /<w:tbl>([\s\S]*?)<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) {
      table++;
      let r = 0;
      for (const tr of m[1].match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? []) {
        r++;
        const cells = (tr.match(/<w:tc>[\s\S]*?<\/w:tc>|<w:tc [\s\S]*?<\/w:tc>/g) ?? []).map((tc) => text(tc).trim());
        out.push({ cells, source: `table ${table} row ${r}` });
      }
    } else {
      para++;
      const line = text(m[0]);
      if (line.trim()) out.push({ cells: splitLine(line), source: `paragraph ${para}` });
    }
  }
  return out;
}
