// Sequence file translators (Task 14): a plugin API that opens a custom file format as a sequence file, as
// TestStand's Sequence File Translators do. Read-only: a translated file saves as TestStand XML.
// The CSV test-list translator below is the worked example and a useful built-in.
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { SequenceFileDoc, StepDoc } from '../shared/model/doc';
import { newSequence, newSequenceFile, newStep } from '../shared/model/factory';
import { container, expr, num, setField, str } from '../shared/model/property';
import { decodeText } from './fs-util';

export interface TranslatorResult { doc: SequenceFileDoc; warnings?: string[] }

export interface SequenceTranslator {
  /** Stable id, e.g. "csv-test-list". */
  id: string;
  /** Shown in Open dialogs and messages. */
  name: string;
  /** Lower-case extensions with the dot, e.g. [".csv"]. */
  extensions: string[];
  /** Optional finer check on the file's first bytes (several translators may share an extension). */
  canRead?(path: string, head: string): boolean;
  read(path: string): Promise<TranslatorResult>;
}

const registry = new Map<string, SequenceTranslator>();

export function registerTranslator(t: SequenceTranslator): () => void {
  registry.set(t.id, t);
  return () => { if (registry.get(t.id) === t) registry.delete(t.id); };
}

export function translators(): SequenceTranslator[] { return [...registry.values()]; }

/** The translator for a path, by extension. `.seq` files never go to a translator. */
export function translatorFor(path: string, head = ''): SequenceTranslator | undefined {
  const ext = extname(path).toLowerCase();
  if (ext === '.seq') return undefined;
  return translators().find((t) => t.extensions.includes(ext) && (!t.canRead || t.canRead(path, head)));
}

// ---- CSV test list --------------------------------------------------------------------------------

/** Splits CSV text into rows (RFC 4180 quotes, CRLF or LF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const COMPARISONS = new Set(['EQ', 'NE', 'GT', 'LT', 'GE', 'LE', 'GTLT', 'GELE', 'GELT', 'GTLE', 'LTGT', 'LEGE', 'LEGT', 'LTGE', 'LOG']);

/**
 * One test per row. Columns (header row, any order, case-insensitive): Name (required), Type
 * (numeric | passfail | string | action, default numeric), Low, High, Units, Comparison, Expected, DataSource,
 * Precondition, Group (Setup | Main | Cleanup).
 */
export function csvToSequenceFile(text: string, fileName = 'Tests'): TranslatorResult {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const warnings: string[] = [];
  if (!rows.length) return { doc: newSequenceFile(), warnings: ['The CSV file is empty.'] };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string) => { const i = head.indexOf(name); return i >= 0 ? (r[i] ?? '').trim() : ''; };
  if (!head.includes('name')) throw new Error('A test list needs a Name column.');
  const seq = newSequence('MainSequence');
  rows.slice(1).forEach((r, k) => {
    const name = col(r, 'name');
    if (!name) { warnings.push(`Row ${k + 2} has no name and was skipped.`); return; }
    const type = (col(r, 'type') || 'numeric').toLowerCase();
    let step: StepDoc;
    if (type === 'action') step = newStep('Action', name);
    else if (type === 'passfail') {
      step = newStep('PassFailTest', name);
      setField(step.props, 'DataSource', expr('DataSource', col(r, 'datasource') || 'Step.Result.PassFail'));
    } else if (type === 'string') {
      step = newStep('StringValueTest', name);
      setField(step.props, 'Limits', container('Limits', [str('String', col(r, 'expected'))]));
      setField(step.props, 'Comp', str('Comp', 'IgnoreCase'));
      setField(step.props, 'DataSource', expr('DataSource', col(r, 'datasource') || 'Step.Result.String'));
    } else {
      if (type !== 'numeric') warnings.push(`Row ${k + 2}: type "${type}" is not known; made a Numeric Limit Test.`);
      step = newStep('NumericLimitTest', name);
      const low = col(r, 'low'), high = col(r, 'high');
      let comp = col(r, 'comparison').toUpperCase();
      if (!comp) comp = low && high ? 'GELE' : low ? 'GE' : high ? 'LE' : 'LOG';
      if (!COMPARISONS.has(comp)) { warnings.push(`Row ${k + 2}: comparison "${comp}" is not known; logged instead.`); comp = 'LOG'; }
      const n = (s: string) => (s === '' || !Number.isFinite(Number(s)) ? 0 : Number(s));
      if ((low && !Number.isFinite(Number(low))) || (high && !Number.isFinite(Number(high)))) warnings.push(`Row ${k + 2}: a limit is not a number; used 0.`);
      setField(step.props, 'Limits', container('Limits', [num('Low', n(low)), num('High', n(high))]));
      setField(step.props, 'Comp', str('Comp', comp));
      setField(step.props, 'DataSource', expr('DataSource', col(r, 'datasource') || 'Step.Result.Numeric'));
      const units = col(r, 'units');
      if (units) setField(step.props, 'Result.Units', str('Units', units));
    }
    const pre = col(r, 'precondition');
    if (pre) step.settings.precondition = pre;
    const group = col(r, 'group').toLowerCase();
    (group === 'setup' ? seq.setup : group === 'cleanup' ? seq.cleanup : seq.main).push(step);
  });
  if (!rows.slice(1).length) warnings.push(`${fileName} has a header row and no tests.`);
  return { doc: newSequenceFile({ sequences: [seq] }), warnings };
}

export const csvTestListTranslator: SequenceTranslator = {
  id: 'csv-test-list',
  name: 'CSV test list',
  extensions: ['.csv'],
  async read(path) {
    return csvToSequenceFile(decodeText(new Uint8Array(await readFile(path))), path.split(/[\\/]/).pop());
  },
};

registerTranslator(csvTestListTranslator);
