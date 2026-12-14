// Specifications (Task 64): spec documents to requirement rows, rows to proposed tests, and the limit rule.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { SpecRow } from '../../../shared/ipc/agent';
import { SeqDocStore } from '../../../shared/store/doc-store';
import { benchStation, psuEol, PSU_EOL_PATH } from '../evals/psu-eol';
import { createAgentHost } from '../host';
import { checkTest, proposeTests } from './propose';
import { readSpecBuffer } from './read';

const TABLE = [
  ['Req ID', 'Parameter', 'Symbol', 'Min', 'Typ', 'Max', 'Unit', 'Conditions'],
  ['REQ-1', 'Output voltage', 'VOUT', '4.9', '5.0', '5.1', 'V', 'Iout = 1 A'],
  ['REQ-2', 'Quiescent current', 'IQ', '', '30', '50', 'mA', 'No load'],
  ['REQ-3', 'Efficiency', 'EFF', '90', '93', '', '%', ''],
  ['REQ-4', 'Switching frequency', 'FSW', '', '500', '', 'kHz', ''],
];

const expectRows = (rows: SpecRow[]) => {
  expect(rows.map((r) => r.id)).toEqual(['REQ-1', 'REQ-2', 'REQ-3', 'REQ-4']);
  expect(rows[0]).toMatchObject({ parameter: 'Output voltage (VOUT)', min: 4.9, typ: 5, max: 5.1, units: 'V', conditions: 'Iout = 1 A' });
  expect(rows[1]).toMatchObject({ max: 50, units: 'mA' });
  expect(rows[1].min).toBeUndefined();
  expect(rows[2]).toMatchObject({ min: 90, units: '%' });
  expect(rows[3].typ).toBe(500);
};

/** A stored (uncompressed) zip, enough for a .docx the reader opens. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const n = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe('reading specs', () => {
  it('CSV', async () => {
    const csv = TABLE.map((r) => r.map((c) => (c.includes(',') ? `"${c}"` : c)).join(',')).join('\r\n');
    const spec = await readSpecBuffer(Buffer.from(`Datasheet extract\n\n${csv}\n`), '/specs/psu.csv');
    expect(spec.kind).toBe('csv');
    expectRows(spec.rows);
    expect(spec.rows[0].source).toBe('line 4');
  });

  it('XLSX', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Electrical');
    ws.addRow(['PSU-5V electrical characteristics']);
    for (const r of TABLE) ws.addRow(r.map((c) => (c !== '' && !Number.isNaN(Number(c)) ? Number(c) : c)));
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const spec = await readSpecBuffer(buf, '/specs/psu.xlsx');
    expectRows(spec.rows);
    expect(spec.rows[0].source).toBe('Electrical!row 3');
  });

  it('DOCX', async () => {
    const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t.replace(/&/g, '&amp;')}</w:t></w:r></w:p></w:tc>`;
    const rows = TABLE.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('');
    const xml = `<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Electrical characteristics</w:t></w:r></w:p><w:tbl>${rows}</w:tbl></w:body></w:document>`;
    const spec = await readSpecBuffer(zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': xml }), '/specs/psu.docx');
    expectRows(spec.rows);
    expect(spec.rows[1].source).toBe('table 1 row 3');
  });

  it('PDF', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([800, 600]);
    page.drawText('PSU-5V Electrical Characteristics', { x: 40, y: 560, size: 14, font });
    const xs = [40, 110, 260, 320, 380, 440, 500, 560];
    TABLE.forEach((r, i) => r.forEach((c, j) => c && page.drawText(c, { x: xs[j], y: 520 - i * 20, size: 10, font })));
    const spec = await readSpecBuffer(Buffer.from(await pdf.save()), '/specs/psu.pdf');
    // A PDF has no empty cells: a blank Min shifts the row's cells, so only the full rows read exactly.
    expect(spec.rows[0]).toMatchObject({ id: 'REQ-1', parameter: 'Output voltage (VOUT)', min: 4.9, typ: 5, max: 5.1, units: 'V' });
    expect(spec.rows[0].source).toMatch(/^page 1 line/);
  });

  it('says why a file has no rows', async () => {
    const spec = await readSpecBuffer(Buffer.from('a,b\n1,2\n'), '/x.csv');
    expect(spec.rows).toEqual([]);
    expect(spec.warnings[0]).toMatch(/No table with a Parameter column/);
    await expect(readSpecBuffer(Buffer.from(''), '/x.png')).rejects.toThrow(/Drop a PDF/);
  });
});

describe('proposing tests', () => {
  const rows: SpecRow[] = [
    { id: 'REQ-1', parameter: 'Output voltage (VOUT)', min: 4.9, typ: 5, max: 5.1, units: 'V', source: 'line 2' },
    { id: 'REQ-2', parameter: 'Quiescent current (IQ)', max: 50, units: 'mA', source: 'line 3' },
    { id: 'REQ-3', parameter: 'Efficiency', min: 90, units: '%', source: 'line 4' },
    { id: 'REQ-4', parameter: 'Switching frequency (FSW)', typ: 500, units: 'kHz', source: 'line 5' },
  ];

  it('every proposed test cites a requirement', () => {
    const p = proposeTests(rows);
    expect(p.tests).toHaveLength(3);
    for (const t of p.tests) {
      expect(t.requirements.length).toBeGreaterThan(0);
      for (const id of t.requirements) expect(rows.some((r) => r.id === id)).toBe(true);
      expect(t.wider).toBeUndefined();
    }
    expect(p.tests.map((t) => [t.name, t.comp, t.low, t.high, t.dataSource])).toEqual([
      ['Measure Output voltage (VOUT)', 'GELE', 4.9, 5.1, 'Locals.VOUT'],
      ['Measure Quiescent current (IQ)', 'LE', 50, 0, 'Locals.IQ'],
      ['Measure Efficiency', 'GE', 90, 0, 'Locals.Efficiency'],
    ]);
    expect(p.tests[0].spec).toEqual({ min: 4.9, max: 5.1, units: 'V', source: 'line 2' });
    expect(p.skipped).toEqual([{ id: 'REQ-4', reason: expect.stringMatching(/no Min or Max/) }]);
    expect(checkTest({ comp: 'GELE', low: 4.9, high: 5.1, units: 'V', requirements: [] }, rows)).toMatch(/cites no spec row/);
  });

  it('limit wider than cited spec is flagged', () => {
    const t = { comp: 'GELE', low: 4.8, high: 5.1, units: 'V', requirements: ['REQ-1'] };
    expect(checkTest(t, rows)).toMatch(/low limit 4.8 is below the spec Min 4.9 V/);
    expect(checkTest({ ...t, low: 4.9, high: 5.2 }, rows)).toMatch(/high limit 5.2 is above the spec Max 5.1 V/);
    expect(checkTest({ ...t, low: 4.95, high: 5.05 }, rows)).toBeNull(); // tighter is fine
    // A one-sided test of a two-sided spec leaves a side open: wider.
    expect(checkTest({ ...t, comp: 'LE', low: 5.1 }, rows)).toMatch(/low limit none is below the spec Min/);
    // Units scale: 0.05 A is 50 mA (within), 0.06 A is 60 mA (wider).
    expect(checkTest({ comp: 'LE', low: 0.05, high: 0, units: 'A', requirements: ['REQ-2'] }, rows)).toBeNull();
    expect(checkTest({ comp: 'LE', low: 0.06, high: 0, units: 'A', requirements: ['REQ-2'] }, rows)).toMatch(/above the spec Max 50 mA/);
    expect(checkTest({ comp: 'LE', low: 50, high: 0, units: 'V', requirements: ['REQ-2'] }, rows)).toMatch(/cannot be compared/);
    expect(checkTest({ comp: 'LOG', low: 0, high: 0, units: 'V', requirements: ['REQ-1'] }, rows)).toMatch(/does not limit/);
    expect(checkTest({ ...t, low: 4.9, requirements: ['REQ-9'] }, rows)).toMatch(/REQ-9 is not a row of the spec/);
    // The proposer flags too when a spec row is inverted (Min above Max): its own limits cannot hold.
    const bad = proposeTests([{ id: 'R', parameter: 'X', min: 5, max: 4, units: 'V', source: 's' }]);
    expect(bad.tests[0].wider).toBeUndefined();
  });

  it('adds the tests as one agent change with their Requirements, and refuses a wider one', async () => {
    const store = new SeqDocStore();
    const docId = store.open(psuEol(), PSU_EOL_PATH);
    let station = benchStation();
    const events: { type: string }[] = [];
    const host = createAgentHost({
      store, station: () => station, setStation: (s) => (station = s), dataDir: mkdtempSync(path.join(tmpdir(), 'sq-agent-')), appDir: '/nowhere',
      appVersion: '0.0.0', safeStorage: { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
      loadSdk: async () => { throw new Error('no model in tests'); }, emit: (e) => events.push(e), config: null,
    });
    host.setView({ docId, sequence: 'MainSequence', group: 'Main', stepIds: [] });
    const p = proposeTests(rows);
    const wider = { ...p.tests[0], low: 4.5 };
    const refused = await host.applyProposal([wider]);
    expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/wider than the spec/) });
    expect(store.get(docId).sequences[0].main).toHaveLength(3);
    const r = await host.applyProposal(p.tests);
    expect(r.ok ? '' : r.message).toBe('');
    const main = store.get(docId).sequences[0].main;
    expect(main.map((s) => s.name).slice(3)).toEqual(p.tests.map((t) => t.name));
    expect(main.slice(3).map((s) => s.settings.requirements)).toEqual([['REQ-1'], ['REQ-2'], ['REQ-3']]);
    expect(store.get(docId).sequences[0].locals.fields!.map((f) => f.name)).toEqual(['Vin', 'Iq', 'VOUT', 'Efficiency']);
    expect(events.at(-1)).toMatchObject({ type: 'change' });
    // Undo all on the agent pane's card reverts the whole proposal.
    expect(await host.harness.undo()).toMatchObject({ ok: true, undone: true });
    expect(store.get(docId).sequences[0].main).toHaveLength(3);
    host.dispose();
  });
});
