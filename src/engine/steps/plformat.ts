// Property Loader source formats (Task 17): reading and writing the row structure of .csv (comma), .txt
// (tab) and .xlsx files, the database tables (GROUP_DESC, PROPERTIES, ALIAS), .pla alias files, and the
// legacy block format. Layout per NI docs: steps/um/property-loader-plugins-file-formats.txt and
// loading-limit-values-from-files.txt (legacy). NI shows the container and array rows only as pictures,
// so their exact layout below is ours:
//   container  : row 1 <lookup> {Container} then field names in the value columns; row 2 the values
//   array      : <lookup> {Array:<ElementType>[<lo>..<hi>]...} with an empty value, then one row per
//                element whose lookup column is the element index ("[0]", "[1][2]").
// Nested containers follow their parent as their own container rows with the full lookup.
import { readFileSync, writeFileSync } from 'node:fs';
import { csvField, splitCsvLine, splitCsvLines } from './csvstream';

export type PlValue =
  | { kind: 'scalar'; text: string }
  | { kind: 'container'; fields: string[]; values: string[] }
  | { kind: 'array'; elementType?: string; elements: { index: string; text: string }[] };

export interface PlEntry {
  /** Sequence name; empty means every sequence. */
  sequence: string;
  /** {StationGlobals}, {FileGlobals}, {Locals}, {Parameters}, {Attributes}, or a step identifier. */
  category: string;
  /** Property lookup relative to the category, or undefined when the row names an alias. */
  lookup?: string;
  alias?: string;
  /** Type information exported after the lookup ("{Number}", "{Container}", "{Array:Number[0..3]}"). */
  typeInfo?: string;
  value: PlValue;
}

export interface PlGroup { name: string; id: string; description: string; entries: PlEntry[] }

// ---- rows ---------------------------------------------------------------------------------------

export type Rows = string[][];

export function formatOf(file: string): 'csv' | 'txt' | 'xlsx' {
  const ext = file.toLowerCase().split('.').pop();
  if (ext === 'csv') return 'csv';
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
  return 'txt';
}

export function textToRows(text: string, sep: string): Rows {
  return splitCsvLines(text.replace(/^﻿/, '')).map((l) => splitCsvLine(l, sep));
}
export function rowsToText(rows: Rows, sep: string): string {
  return rows.map((r) => r.map((c) => csvField(c, sep)).join(sep)).join('\r\n') + '\r\n';
}

interface ExcelCell { value: unknown; text?: string }
interface ExcelSheet { name: string; eachRow(opts: { includeEmpty: boolean }, cb: (row: { values: unknown[] }, n: number) => void): void; addRow(v: unknown[]): void }
interface ExcelBook { worksheets: ExcelSheet[]; xlsx: { readFile(p: string): Promise<void>; writeFile(p: string): Promise<void> }; addWorksheet(name: string): ExcelSheet }

async function newWorkbook(): Promise<ExcelBook> {
  const mod = await import('exceljs') as unknown as { default?: { Workbook: new () => ExcelBook }; Workbook?: new () => ExcelBook };
  const Workbook = mod.default?.Workbook ?? mod.Workbook!;
  return new Workbook();
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const o = v as { richText?: { text: string }[]; result?: unknown; text?: string; formula?: string };
    if (o.richText) return o.richText.map((r) => r.text).join('');
    if ('result' in o) return cellText(o.result);
    if (o.text !== undefined) return String(o.text);
    if (v instanceof Date) return v.toISOString();
  }
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  return String(v);
}

/** Reads a source file into rows. For .xlsx, every worksheet's rows are concatenated (or one named sheet). */
export async function readRows(file: string, sheet?: string): Promise<Rows> {
  const fmt = formatOf(file);
  if (fmt !== 'xlsx') return textToRows(readFileSync(file, 'utf8'), fmt === 'csv' ? ',' : '\t');
  const wb = await newWorkbook();
  await wb.xlsx.readFile(file);
  const rows: Rows = [];
  for (const ws of wb.worksheets) {
    if (sheet && ws.name !== sheet) continue;
    ws.eachRow({ includeEmpty: true }, (row) => {
      const vals = (row.values as unknown[]).slice(1); // exceljs rows are 1-based
      rows.push(vals.map((v) => cellText(v as ExcelCell['value'])));
    });
  }
  return rows;
}

export async function writeRows(file: string, rows: Rows, sheetName = 'Properties'): Promise<void> {
  const fmt = formatOf(file);
  if (fmt !== 'xlsx') { writeFileSync(file, rowsToText(rows, fmt === 'csv' ? ',' : '\t')); return; }
  const wb = await newWorkbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  await wb.xlsx.writeFile(file);
}

// ---- the PropertyGroup format -------------------------------------------------------------------

const GROUP_START = /^<PropertyGroup\b([^>]*)>\s*$/i;
const GROUP_END = /^<\/PropertyGroup>\s*$/i;

function attr(text: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|(\\S+))`, 'i').exec(text);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

/** Splits a lookup cell into lookup and trailing type information: "Limits.Low {Number}". */
export function splitTypeInfo(cell: string): { lookup: string; typeInfo?: string } {
  const m = /^(.*?)\s*\{([^{}]*)\}\s*$/.exec(cell.trim());
  return m && m[1] ? { lookup: m[1], typeInfo: m[2] } : { lookup: cell.trim() };
}

/** Parses rows into property groups. Rows outside <PropertyGroup> markers are ignored. */
export function parseGroups(rows: Rows): PlGroup[] {
  const groups: PlGroup[] = [];
  let g: PlGroup | undefined;
  let cols: { seq: number; cat: number; key: number; keyIsAlias: boolean; val: number } | undefined;
  let lastArray: PlEntry | undefined;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r].map((c) => c ?? '');
    const a = row[0]?.trim() ?? '';
    const start = GROUP_START.exec(a);
    if (start) {
      const attrs = start[1].trim();
      const plain = attrs && !/=/.test(attrs) ? attrs : undefined;
      g = { name: attr(attrs, 'Name') ?? plain ?? `Group${groups.length + 1}`, id: attr(attrs, 'ID') ?? attr(attrs, 'Id') ?? '', description: attr(attrs, 'Description') ?? '', entries: [] };
      groups.push(g);
      cols = undefined;
      lastArray = undefined;
      continue;
    }
    if (!g) continue;
    if (GROUP_END.test(a)) { g = undefined; continue; }
    if (row.every((c) => !c.trim())) continue;
    if (!cols) {
      const idx = (h: string) => row.findIndex((c) => c.trim().toLowerCase() === h.toLowerCase());
      const key = idx('<PropertyLookup>') >= 0 ? idx('<PropertyLookup>') : idx('<AliasName>');
      if (key < 0 || idx('<Category>') < 0) continue; // still before the header row
      cols = { seq: idx('<Sequence>'), cat: idx('<Category>'), key, keyIsAlias: idx('<PropertyLookup>') < 0, val: idx('<Value>') >= 0 ? idx('<Value>') : key + 1 };
      continue;
    }
    const seq = cols.seq >= 0 ? (row[cols.seq] ?? '').trim() : '';
    const cat = (row[cols.cat] ?? '').trim();
    const keyCell = (row[cols.key] ?? '').trim();
    // Array element rows: "[i]" in the key column right after an array row.
    if (lastArray && /^\[/.test(keyCell)) {
      (lastArray.value as Extract<PlValue, { kind: 'array' }>).elements.push({ index: keyCell, text: row[cols.val] ?? '' });
      continue;
    }
    lastArray = undefined;
    const { lookup, typeInfo } = splitTypeInfo(keyCell);
    const alias = cols.keyIsAlias || /^<.*>$/.test(lookup) ? lookup.replace(/^<|>$/g, '') : undefined;
    const base = { sequence: seq, category: cat, lookup: alias ? undefined : lookup, alias, typeInfo };
    if (typeInfo && /^Array/i.test(typeInfo)) {
      const e: PlEntry = { ...base, value: { kind: 'array', elementType: /^Array:([A-Za-z]+)/i.exec(typeInfo)?.[1], elements: [] } };
      g.entries.push(e);
      lastArray = e;
      continue;
    }
    const valueCells = row.slice(cols.val);
    while (valueCells.length && !valueCells[valueCells.length - 1].trim()) valueCells.pop();
    const next = rows[r + 1]?.map((c) => c ?? '');
    const nextIsValues = !!next && !(next[cols.key] ?? '').trim() && !(next[0] ?? '').trim().startsWith('<');
    if ((typeInfo && /^Container/i.test(typeInfo)) || (valueCells.length > 1 && nextIsValues)) {
      const values = (next ?? []).slice(cols.val);
      g.entries.push({ ...base, value: { kind: 'container', fields: valueCells.map((c) => c.trim()), values: valueCells.map((_, i) => values[i] ?? '') } });
      r++;
      continue;
    }
    g.entries.push({ ...base, value: { kind: 'scalar', text: row[cols.val] ?? '' } });
  }
  return groups;
}

/** Writes groups back to rows (export). */
export function groupsToRows(groups: PlGroup[], opts: { typeInfo?: boolean; aliases?: boolean } = {}): Rows {
  const rows: Rows = [];
  for (const g of groups) {
    const attrs = [`Name="${g.name}"`, g.id ? `ID="${g.id}"` : '', g.description ? `Description="${g.description}"` : ''].filter(Boolean).join(' ');
    rows.push([`<PropertyGroup ${attrs}>`]);
    rows.push(['<Sequence>', '<Category>', '<PropertyLookup>', '<Value>']);
    for (const e of g.entries) {
      // An alias is written in angle brackets in the lookup column; the .pla file maps it.
      const key = e.alias && (opts.aliases || !e.lookup) ? `<${e.alias}>` : e.lookup ?? '';
      const ti = (t: string) => (opts.typeInfo || t.startsWith('Array') || t === 'Container' ? ` {${t}}` : '');
      if (e.value.kind === 'scalar') rows.push([e.sequence, e.category, key + (e.typeInfo ? ti(e.typeInfo) : ''), e.value.text]);
      else if (e.value.kind === 'container') {
        rows.push([e.sequence, e.category, `${key}${ti('Container')}`, ...e.value.fields]);
        rows.push([e.sequence, e.category, '', ...e.value.values]);
      } else {
        rows.push([e.sequence, e.category, `${key}${ti(e.typeInfo ?? `Array:${e.value.elementType ?? 'String'}`)}`, '']);
        for (const el of e.value.elements) rows.push([e.sequence, e.category, el.index, el.text]);
      }
    }
    rows.push(['</PropertyGroup>']);
    rows.push([]);
  }
  return rows;
}

// ---- aliases ------------------------------------------------------------------------------------

const xmlUnescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Reads a .pla alias file: alias name to full property lookup ("Sequence[Main].Step[Test].Limits.Low"). */
export function readAliasFile(file: string): Map<string, string> {
  const xml = readFileSync(file, 'utf8');
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<AliasItem\b([^>]*)\/?>/gi)) {
    const name = /AliasName\s*=\s*"([^"]*)"/i.exec(m[1])?.[1];
    const lookup = /PropertyLookup\s*=\s*"([^"]*)"/i.exec(m[1])?.[1];
    if (name !== undefined && lookup !== undefined) out.set(xmlUnescape(name), xmlUnescape(lookup));
  }
  return out;
}

export function writeAliasFile(file: string, aliases: Map<string, string>): void {
  const items = [...aliases].map(([a, l]) => `  <AliasItem AliasName="${xmlEscape(a)}" PropertyLookup="${xmlEscape(l)}" />`);
  writeFileSync(file, `<?xml version="1.0" encoding="utf-8"?>\r\n<AliasItems xmlns:ts="www.ni.com/TestStand ">\r\n${items.join('\r\n')}\r\n</AliasItems>\r\n`);
}

const ALIAS_LOOKUP = /^(?:Sequence\[(?:'([^']*)'|"([^"]*)"|([^\]]*))\]\.)?(?:Step\[(?:'([^']*)'|"([^"]*)"|([^\]]*))\]\.|(Locals|Parameters|FileGlobals|StationGlobals)\.)(.+)$/;

/** Turns an alias's full lookup into the sequence, category and lookup the loader applies. */
export function splitFullLookup(full: string): { sequence: string; category: string; lookup: string } | undefined {
  const m = ALIAS_LOOKUP.exec(full.trim());
  if (!m) return undefined;
  const sequence = m[1] ?? m[2] ?? m[3] ?? '';
  const step = m[4] ?? m[5] ?? m[6];
  return { sequence, category: step !== undefined ? step : `{${m[7]}}`, lookup: m[8] };
}

// ---- legacy block format ------------------------------------------------------------------------

export interface LegacyBlock {
  steps: { step: string; values: Map<string, string> }[];
  variables: { scope: 'Locals' | 'FileGlobals' | 'StationGlobals'; name: string; text: string }[];
}

/**
 * Reads one legacy data block between a start and end marker (markers match at the start of a row;
 * <FILE> and <SEQUENCE> are substituted by the caller). An empty start marker reads from the top.
 */
export function parseLegacyBlock(rows: Rows, opts: { start?: string; end?: string; skipPrefix?: string; columns?: string[] }): LegacyBlock | undefined {
  let r = 0;
  if (opts.start) {
    r = rows.findIndex((row) => (row[0] ?? '').trim().startsWith(opts.start!));
    if (r < 0) return undefined;
    r++;
  }
  const block: LegacyBlock = { steps: [], variables: [] };
  let mode: 'none' | 'steps' | 'Locals' | 'FileGlobals' | 'StationGlobals' = opts.columns ? 'steps' : 'none';
  let header: string[] = opts.columns ?? [];
  for (; r < rows.length; r++) {
    const row = rows[r].map((c) => c ?? '');
    const a = (row[0] ?? '').trim();
    if (opts.end && a.startsWith(opts.end)) break;
    if (opts.skipPrefix && a.startsWith(opts.skipPrefix)) continue;
    if (row.every((c) => !c.trim())) continue;
    if (/^<Step Name>$/i.test(a)) { mode = 'steps'; header = opts.columns ?? row.slice(1).map((c) => c.trim()); continue; }
    const scope = /^<(Locals|FileGlobals|StationGlobals)>$/i.exec(a);
    if (scope) {
      const s = scope[1].toLowerCase();
      mode = s === 'locals' ? 'Locals' : s === 'fileglobals' ? 'FileGlobals' : 'StationGlobals';
      continue;
    }
    if (mode === 'steps') {
      const values = new Map<string, string>();
      header.forEach((h, i) => { const v = row[i + 1]; if (h && v !== undefined && v.trim() !== '') values.set(h, v); });
      block.steps.push({ step: a, values });
    } else if (mode !== 'none') {
      // "Variable Value" sits in the third column; the second is reserved.
      const text = row.slice(1).reverse().find((c) => c.trim() !== '') ?? '';
      block.variables.push({ scope: mode, name: a, text });
    }
  }
  return block;
}
