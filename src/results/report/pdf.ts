// PDF reports (Report Options > Generate PDF). In the app, the HTML report prints to PDF through a hidden,
// sandboxed window (copied from LabFlow src/main/report-pdf.ts). Outside Electron (the offline utility run
// from a CLI, tests) the text report is typeset with pdf-lib, so a PDF is always produced.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/** The slice of Electron's BrowserWindow this module uses, so tests can swap in a fake. */
export interface PdfWindow {
  loadURL(url: string): Promise<void>;
  webContents: { printToPDF(opts: { pageSize: 'A4'; printBackground: boolean }): Promise<Buffer> };
  destroy(): void;
}

async function electronWindow(): Promise<PdfWindow> {
  const { BrowserWindow } = await import('electron');
  // Sandboxed and offline: the report is one self-contained HTML file, so it needs no scripts or network.
  return new BrowserWindow({
    show: false, width: 794, height: 1123,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  }) as unknown as PdfWindow;
}

export async function printToPdf(html: string, absPath: string, makeWindow: () => PdfWindow | Promise<PdfWindow> = electronWindow): Promise<void> {
  const win = await makeWindow();
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, pdf);
  } finally {
    win.destroy();
  }
}

/** Typesets plain text (the text report) into an A4 PDF. Characters outside WinAnsi are replaced. */
export async function textToPdf(text: string, title = 'Test Report'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setProducer('Test Sequencer');
  doc.setCreator('Test Sequencer');
  const font = await doc.embedFont(StandardFonts.Courier);
  const size = 8, lineH = 10, margin = 36, W = 595.28, H = 841.89;
  const maxChars = Math.floor((W - 2 * margin) / (size * 0.6));
  const lines: string[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const safe = raw.replace(/[^\x20-\x7e]/g, '?');
    if (safe.length === 0) lines.push('');
    for (let i = 0; i < safe.length; i += maxChars) lines.push(safe.slice(i, i + maxChars));
  }
  let page = doc.addPage([W, H]);
  let y = H - margin;
  for (const l of lines) {
    if (y < margin) { page = doc.addPage([W, H]); y = H - margin; }
    page.drawText(l, { x: margin, y, size, font });
    y -= lineH;
  }
  return doc.save();
}

const inElectronMain = () => typeof process !== 'undefined' && !!process.versions.electron && (process as { type?: string }).type === 'browser';

/** Writes the PDF copy of a report: Electron print when available, else the typeset text report. */
export async function writePdf(absPath: string, html: string, text: string, makeWindow?: () => PdfWindow | Promise<PdfWindow>): Promise<'print' | 'text'> {
  if (makeWindow || inElectronMain()) {
    try { await printToPdf(html, absPath, makeWindow); return 'print'; } catch { /* fall through to the text PDF */ }
  }
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, await textToPdf(text));
  return 'text';
}
