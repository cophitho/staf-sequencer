// Reads a spec document into requirement rows: PDF, XLSX, CSV or DOCX, by extension.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { SpecDoc } from '../../../shared/ipc/agent';
import { parseCsv } from './csv';
import { docxCells } from './docx';
import { pdfLines } from './pdf';
import { rowsFromTable, splitLine } from './table';
import { xlsxCells } from './xlsx';

export async function readSpecBuffer(buf: Buffer, file: string): Promise<SpecDoc> {
  const ext = path.extname(file).toLowerCase();
  const warnings: string[] = [];
  const base = { path: file, name: path.basename(file) };
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') return { ...base, kind: 'csv', rows: rowsFromTable(parseCsv(buf.toString('utf8')), warnings), warnings };
  if (ext === '.xlsx' || ext === '.xlsm') return { ...base, kind: 'xlsx', rows: rowsFromTable(await xlsxCells(buf), warnings), warnings };
  if (ext === '.docx') return { ...base, kind: 'docx', rows: rowsFromTable(docxCells(buf), warnings), warnings };
  if (ext === '.pdf') {
    const lines = pdfLines(buf, warnings).map((l, i) => ({ cells: splitLine(l.text), source: `page ${l.page} line ${i + 1}` }));
    return { ...base, kind: 'pdf', rows: rowsFromTable(lines, warnings), warnings };
  }
  throw new Error('Drop a PDF, Excel (.xlsx), CSV or Word (.docx) file.');
}

export async function readSpec(file: string): Promise<SpecDoc> {
  return readSpecBuffer(await readFile(file), file);
}
