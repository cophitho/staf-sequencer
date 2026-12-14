// Spec rows from a table of cells (CSV, a sheet, a Word table, PDF text lines split into cells): find the header
// row with a parameter column and a Min or Max column, then read every row under it. Values are copied as written;
// a cell that is not a number stays empty, nothing is filled in.
import type { SpecRow } from '../../../shared/ipc/agent';

export type Cells = { cells: string[]; source: string }[];

const HEAD = {
  id: /^(req(uirement)?\.?\s*(id|#|no\.?)?|id|ref(erence)?|spec\s*id|#)$/i,
  parameter: /^(parameter|characteristic|description|name|item|test|measurement|spec(ification)?)$/i,
  symbol: /^(symbol|sym\.?)$/i,
  min: /^(min(imum)?|low(er)?(\s*limit)?|lsl)$/i,
  typ: /^(typ(ical)?|nom(inal)?)$/i,
  max: /^(max(imum)?|high(er)?(\s*limit)?|upper(\s*limit)?|usl)$/i,
  units: /^(units?|uom)$/i,
  conditions: /^(conditions?|test\s*conditions?|notes?)$/i,
};
type Col = keyof typeof HEAD;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** "12.2", "−0.5", "1,200", "5 V" -> a number; "–", "", "n/a" -> undefined. */
export function num(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const t = clean(s).replace(/[−–]/g, '-').replace(/(\d),(\d{3})\b/g, '$1$2');
  const m = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?/.exec(t);
  return m ? Number(m[0]) : undefined;
}

function header(cells: string[]): Partial<Record<Col, number>> | null {
  const map: Partial<Record<Col, number>> = {};
  cells.forEach((c, i) => {
    const t = clean(c);
    for (const k of Object.keys(HEAD) as Col[]) if (map[k] === undefined && HEAD[k].test(t)) { map[k] = i; break; }
  });
  const hasParam = map.parameter !== undefined || map.symbol !== undefined;
  return hasParam && (map.min !== undefined || map.max !== undefined) ? map : null;
}

export function rowsFromTable(rows: Cells, warnings: string[]): SpecRow[] {
  const out: SpecRow[] = [];
  let map: Partial<Record<Col, number>> | null = null;
  let n = 0;
  for (const r of rows) {
    const h = header(r.cells);
    if (h) { map = h; continue; }
    if (!map) continue;
    const at = (k: Col) => (map![k] === undefined ? undefined : r.cells[map![k]!]);
    const parameter = clean(at('parameter') ?? '') || clean(at('symbol') ?? '');
    const min = num(at('min'));
    const typ = num(at('typ'));
    const max = num(at('max'));
    if (!parameter || (min === undefined && max === undefined && typ === undefined)) continue;
    n++;
    const row: SpecRow = { id: clean(at('id') ?? '') || `SPEC-${n}`, parameter, source: r.source };
    if (min !== undefined) row.min = min;
    if (typ !== undefined) row.typ = typ;
    if (max !== undefined) row.max = max;
    const units = clean(at('units') ?? '');
    if (units) row.units = units;
    const cond = clean(at('conditions') ?? '');
    if (cond) row.conditions = cond;
    const sym = clean(at('symbol') ?? '');
    if (sym && sym !== parameter && map.parameter !== undefined) row.parameter = `${parameter} (${sym})`;
    out.push(row);
  }
  if (!out.length) warnings.push(map ? 'The table has a Min/Max header but no rows with numbers under it.' : 'No table with a Parameter column and Min or Max columns was found.');
  return out;
}

/** A text line split into cells at tabs or runs of two or more spaces (PDF and Word paragraphs). */
export const splitLine = (line: string) => line.split(/\t|\s{2,}/).map(clean).filter((c, i, a) => c.length > 0 || i < a.length - 1);
