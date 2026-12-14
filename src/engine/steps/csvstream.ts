// Record streams for the Data Streams step types (Task 21) and the Sweep Loop input/output: CSV input and
// output streams, execution output streams (named, attached to the execution, shown in the report view),
// field mappings ("0, 3-5, 8-7", "2, 3-", "Temperature, 0-1") and record prototypes.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs';
import path from 'node:path';

// ---- CSV text -----------------------------------------------------------------------------------

/** Splits one CSV line into fields; quoted fields may hold the separator and doubled quotes. */
export function splitCsvLine(line: string, sep = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"' && cur.trim() === '') { q = true; cur = ''; }
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** Splits CSV text into lines, keeping line breaks that sit inside quoted fields. */
export function splitCsvLines(text: string): string[] {
  const lines: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') q = !q;
    if (!q && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      lines.push(cur); cur = '';
      continue;
    }
    cur += c;
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

export function csvField(v: unknown, sep = ','): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
  return s.includes(sep) || s.includes('"') || /[\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---- mappings -----------------------------------------------------------------------------------

/**
 * Expands a mapping into element ids. Numbers are zero-based positions; names stay names. `total` is the
 * number of available elements, used for open-ended ranges ("3-") and for the default (all, in order).
 */
export function expandMapping(spec: string, total: number): (number | string)[] {
  if (!spec.trim()) return Array.from({ length: total }, (_, i) => i);
  const out: (number | string)[] = [];
  for (const raw of spec.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)\s*-\s*(\d*)$/.exec(part);
    if (m) {
      const a = Number(m[1]);
      const b = m[2] === '' ? total - 1 : Number(m[2]);
      if (a <= b) for (let i = a; i <= b; i++) out.push(i);
      else for (let i = a; i >= b; i--) out.push(i);
    } else if (/^\d+$/.test(part)) out.push(Number(part));
    else out.push(part.replace(/^"(.*)"$/, '$1'));
  }
  return out;
}

// ---- prototypes ---------------------------------------------------------------------------------

export type ProtoType = 'String' | 'Boolean' | 'Float64' | 'Int64' | 'UInt64' | `Enum:${string}`;
export interface Prototype { names: string[]; types: ProtoType[] }

/** Converts a CSV field to a JS value of a prototype type (or a best guess without one). */
export function parseField(text: string, type?: ProtoType | 'Number'): unknown {
  const t = text.trim();
  if (type === 'String' || (type && type.startsWith('Enum:'))) return text;
  if (type === 'Boolean') return /^(true|1|yes)$/i.test(t);
  if (type === 'Float64' || type === 'Number') return t === '' ? 0 : Number(t.replace(/^\+?inf(inity)?$/i, 'Infinity').replace(/^-inf(inity)?$/i, '-Infinity'));
  if (type === 'Int64' || type === 'UInt64') return t === '' ? 0 : Number.parseInt(t, 10);
  return text;
}

// ---- streams ------------------------------------------------------------------------------------

export interface InputRecordStream {
  readonly kind: 'input';
  /** Field names when the stream has a prototype or a header row. */
  prototype?: Prototype;
  /** Optional default field mapping (CsvFileInputRecordStream.FieldMapping). */
  fieldMapping?: string;
  readRecord(): unknown[] | undefined;
  readLine(): string | undefined;
  close(): void;
  readonly closed: boolean;
}

export interface OutputRecordStream {
  readonly kind: 'output';
  writeRecord(fields: unknown[]): void;
  writeLine(line: string): void;
  writeHeaders(names: string[], types?: ProtoType[]): void;
  close(): void;
  readonly closed: boolean;
}

export interface CsvInputOptions {
  separator?: string;
  tag?: string;
  ignoreCase?: boolean;
  skipLines?: number;
  /** Parse the two prototype rows (names, types) before the data. */
  parsePrototype?: boolean;
}

export class CsvFileInputRecordStream implements InputRecordStream {
  readonly kind = 'input';
  prototype?: Prototype;
  fieldMapping?: string;
  closed = false;
  private lines: string[];
  private pos = 0;

  constructor(readonly path: string, readonly opts: CsvInputOptions = {}) {
    if (!existsSync(path)) throw new Error(`The CSV file ${path} does not exist.`);
    this.lines = splitCsvLines(readFileSync(path, 'utf8').replace(/^﻿/, ''));
    const sep = opts.separator ?? ',';
    if (opts.tag) {
      const tag = opts.ignoreCase ? opts.tag.toLowerCase() : opts.tag;
      const i = this.lines.findIndex((l) => {
        const first = splitCsvLine(l, sep)[0]?.trim() ?? '';
        const t = opts.ignoreCase ? first.toLowerCase() : first;
        return t === tag || (opts.ignoreCase ? l.toLowerCase() : l).trim() === tag;
      });
      if (i < 0) throw new Error(`The tag "${opts.tag}" was not found in ${path}.`);
      this.pos = i + 1;
    }
    this.pos += Math.max(0, opts.skipLines ?? 0);
    if (opts.parsePrototype) {
      const names = this.lines[this.pos];
      const types = this.lines[this.pos + 1];
      if (names === undefined || types === undefined) throw new Error(`${path} has no record prototype (a row of field names and a row of types).`);
      const p: Prototype = { names: splitCsvLine(names, sep).map((s) => s.trim()), types: splitCsvLine(types, sep).map((s) => s.trim() as ProtoType) };
      const bad = p.types.find((t) => !/^(String|Boolean|Float64|Int64|UInt64|Enum:.+)$/.test(t));
      if (bad !== undefined) throw new Error(`${path}: "${bad}" is not a prototype type (String, Boolean, Float64, Int64, UInt64, Enum:<Type>).`);
      this.prototype = p;
      this.pos += 2;
    }
  }

  readLine(): string | undefined {
    if (this.closed) throw new Error('The input stream is closed.');
    while (this.pos < this.lines.length) {
      const l = this.lines[this.pos++];
      if (l.trim() !== '') return l;
    }
    return undefined;
  }

  readRecord(): unknown[] | undefined {
    const l = this.readLine();
    if (l === undefined) return undefined;
    const fields = splitCsvLine(l, this.opts.separator ?? ',');
    return fields.map((f, i) => parseField(f, this.prototype?.types[i]));
  }

  close(): void { this.closed = true; }
}

export const FILE_OPEN_MODE = { NoOptions: 0, Truncate: 1, Append: 2, Uniquify: 3 } as const;

/** Resolves the file path for an open mode (Uniquify appends _2, _3, ... up to 10000 tries). */
export function pathForMode(file: string, mode: number): string {
  if (mode === FILE_OPEN_MODE.NoOptions && existsSync(file)) throw new Error(`The file ${file} already exists.`);
  if (mode !== FILE_OPEN_MODE.Uniquify || !existsSync(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, file.length - ext.length);
  for (let i = 2; i <= 10001; i++) {
    const p = `${base}_${i}${ext}`;
    if (!existsSync(p)) return p;
  }
  throw new Error(`No unique file name was found for ${file} after 10000 attempts.`);
}

export class CsvFileOutputRecordStream implements OutputRecordStream {
  readonly kind = 'output';
  closed = false;
  readonly path: string;
  private fd: number;

  constructor(file: string, mode: number = FILE_OPEN_MODE.Truncate, readonly opts: { autoFlush?: boolean; separator?: string } = {}) {
    this.path = pathForMode(file, mode);
    this.fd = openSync(this.path, mode === FILE_OPEN_MODE.Append ? 'a' : 'w');
  }

  writeLine(line: string): void {
    if (this.closed) throw new Error('The output stream is closed.');
    writeSync(this.fd, `${line}\r\n`);
    if (this.opts.autoFlush) fsyncSync(this.fd);
  }

  writeRecord(fields: unknown[]): void {
    const sep = this.opts.separator ?? ',';
    this.writeLine(fields.map((f) => csvField(f, sep)).join(sep));
  }

  writeHeaders(names: string[], types?: ProtoType[]): void {
    this.writeRecord(names);
    if (types) this.writeRecord(types);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    closeSync(this.fd);
  }
}

/**
 * A named stream attached to an execution. Writing to it writes to every attached CSV stream and keeps
 * the records (the last `display` of them) for the report view.
 */
export class ExecutionOutputRecordStream implements OutputRecordStream {
  readonly kind = 'output';
  closed = false;
  headers: string[] = [];
  records: unknown[][] = [];
  readonly targets: OutputRecordStream[] = [];
  constructor(readonly name: string, public display = 0) {}

  writeRecord(fields: unknown[]): void {
    this.records.push(fields);
    if (this.display > 0 && this.records.length > this.display) this.records.splice(0, this.records.length - this.display);
    for (const t of this.targets) if (!t.closed) t.writeRecord(fields);
  }
  writeLine(line: string): void { for (const t of this.targets) if (!t.closed) t.writeLine(line); }
  writeHeaders(names: string[], types?: ProtoType[]): void {
    this.headers = names;
    for (const t of this.targets) if (!t.closed) t.writeHeaders(names, types);
  }
  close(): void {
    this.closed = true;
    for (const t of this.targets) t.close();
  }
}
