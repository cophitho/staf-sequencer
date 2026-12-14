// CSV (and semicolon or tab separated) spec tables, RFC 4180 quoting.
import type { Cells } from './table';

export function parseCsv(text: string): Cells {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1]);
  const sep = counts[0][1] > 1 ? counts[0][0] : ',';
  const rows: Cells = [];
  let cell = '';
  let cells: string[] = [];
  let q = false;
  let line = 1;
  const end = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ cells, source: `line ${line}` });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else { if (c === '\n') line++; cell += c; }
    } else if (c === '"') q = true;
    else if (c === sep) { cells.push(cell); cell = ''; }
    else if (c === '\n' || (c === '\r' && src[i + 1] === '\n')) {
      if (c === '\r') i++;
      end();
      line++;
    } else cell += c;
  }
  if (cell || cells.length) end();
  return rows;
}
