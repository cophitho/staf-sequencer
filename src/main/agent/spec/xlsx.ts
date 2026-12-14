// Excel (.xlsx) through exceljs: every sheet, every row, each cell's displayed text.
import ExcelJS from 'exceljs';
import type { Cells } from './table';

export async function xlsxCells(buf: Buffer): Promise<Cells> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: Cells = [];
  wb.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        cells[c - 1] = cell.text ?? '';
      });
      for (let i = 0; i < cells.length; i++) cells[i] ??= '';
      out.push({ cells, source: `${ws.name}!row ${r}` });
    });
  });
  return out;
}
