// Localization (Task 53): string resource files in NI's documented format (pages/station/
// string-resource-file-format.txt), the documented search order (creating-string-resource-files.txt),
// the ResStr expression hook, and the built-in English language pack for our own UI.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExprEnv } from '../shared/expr/contracts';
import { unescapeIni } from '../shared/users/users-ini';

export type StringTable = Map<string, Map<string, string>>;

/**
 * Parses one string resource file: [category] sections, `tag = "value"` lines, escapes \n \r \t \xnn \\ \",
 * and long strings split over `tag LineNNNN = "..."` lines that join in line-number order.
 */
export function parseStringResources(text: string): StringTable {
  const out: StringTable = new Map();
  const parts = new Map<string, Map<string, { n: number; s: string }[]>>();
  let cat: string | null = null;
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith(';')) continue;
    const sec = /^\[(.*)\]$/.exec(t);
    if (sec) { cat = sec[1].trim(); if (!out.has(cat)) out.set(cat, new Map()); continue; }
    if (cat === null) continue;
    const eq = t.indexOf('=');
    if (eq < 0) continue;
    const key = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    const value = v.startsWith('"') && v.endsWith('"') && v.length >= 2 ? unescapeIni(v.slice(1, -1)) : v;
    const line = /^(.*?)\s+Line(\d{4})$/i.exec(key);
    if (line) {
      if (!parts.has(cat)) parts.set(cat, new Map());
      const p = parts.get(cat)!;
      if (!p.has(line[1])) p.set(line[1], []);
      p.get(line[1])!.push({ n: Number(line[2]), s: value });
    } else out.get(cat)!.set(key, value);
  }
  for (const [c, tags] of parts) {
    for (const [tag, list] of tags) out.get(c)!.set(tag, list.sort((a, b) => a.n - b.n).map((x) => x.s).join(''));
  }
  return out;
}

/** Writes a table back in the documented format, splitting strings over 512 characters into LineNNNN parts. */
export function writeStringResources(table: StringTable): string {
  const esc = (s: string) => s.replace(/[\\"\n\r\t]/g, (c) => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c]!);
  const lines: string[] = [];
  for (const [cat, tags] of table) {
    lines.push(`[${cat}]`);
    for (const [tag, value] of tags) {
      if (value.length <= 512) { lines.push(`${tag} = "${esc(value)}"`); continue; }
      for (let i = 0, n = 1; i < value.length; i += 500, n++) lines.push(`${tag} Line${String(n).padStart(4, '0')} = "${esc(value.slice(i, i + 500))}"`);
    }
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * The English pack for Test Sequencer's own UI. Categories start with TSQ_ so they never clash with a
 * customer's categories (NI advises a unique prefix). Translators copy this file into
 * <Public>/Components/Language/<language>/ and change the values.
 */
export const ENGLISH_PACK = `; Test Sequencer English strings. Copy to <Public>\\Components\\Language\\<Language>\\ to translate.
[TSQ_OI]
APP_TITLE = "Test Sequencer Operator Interface"
SEQUENCES = "Sequences"
EXECUTIONS = "Executions"
OPEN_FILE = "Open File"
CLOSE_FILE = "Close File"
LOGIN = "Login"
LOGOUT = "Logout"
TOGGLE_THEME = "Toggle Theme"
SEQUENCE_FILE = "Sequence File"
EXECUTIONS_N = "Executions (%1)"
NO_FILE = "No sequence file is open currently"
OPEN_SEQUENCE_FILE = "Open Sequence File"
NO_EXECUTIONS = "No executions found"
NO_SELECTED_EXECUTION = "There is no selected execution..."
EXECUTE = "Execute"
EXECUTING = "Executing"
RESTART = "Restart"
RESUME = "Resume"
BREAK = "Break"
TERMINATE = "Terminate"
STEP_INTO = "Step Into"
STEP_OVER = "Step Over"
STEP_OUT = "Step Out"
RESUME_ALL = "Resume All"
BREAK_ALL = "Break All"
TERMINATE_ALL = "Terminate All"
VIEW_ERRORS = "View Error(s)"
VIEW_REPORTS = "View Report(s)"
CLOSE_EXECUTION = "Close Execution"
CLOSE_COMPLETED = "Close Completed Executions"
SERIAL_PROMPT = "Enter the UUT serial number"
SERIAL_HINT = "Scan or type the serial number, then press Enter. Stop ends testing."
SERIAL_LABEL = "Serial number"
OK = "OK"
STOP = "Stop"
CANCEL = "Cancel"
PASSED = "Passed"
FAILED = "Failed"
ERROR = "Error"
TERMINATED = "Terminated"
ABORTED = "Aborted"
PAUSED = "Paused"
RUNNING = "Running"
NAME = "Name"
DESCRIPTION = "Description"
STATUS = "Status"
RUNTIME_ERROR = "Run-Time Error"
COPY_ERROR = "Copy Error Details"
ERROR_CODE = "ERROR CODE:"
ERROR_CODE_HELP = "Error Code Help"
LOCATION = "LOCATION"
CLOSE = "Close"
USER_NAME = "User name"
PASSWORD = "Password"
INVALID_LOGIN = "Invalid user name or password."
REPORTS = "Reports"
NO_REPORT = "No report yet. Run a UUT first."
SIMULATED_ENGINE = "Simulated engine"
MENU = "Menu"
[TSQ_USERS]
USER_MANAGER = "User Manager"
NO_PRIVILEGE = "%1 does not have the %2 privilege."
LOGIN_REQUIRED = "Log in to do this."
[TSQ_STATION]
ENVIRONMENT = "Environment"
GLOBAL_ENVIRONMENT = "Global"
USER = "User"
MODEL = "Model"
NOT_LOGGED_IN = "Not logged in"
`;

export interface LanguageRoots { publicDir: string; appDir?: string }

/** NI's six search folders, in order, for one language. */
export function searchFolders(roots: LanguageRoots, language: string): string[] {
  const out: string[] = [];
  for (const base of [roots.publicDir, roots.appDir].filter(Boolean) as string[]) {
    const lang = join(base, 'Components', 'Language');
    if (language !== 'English') out.push(join(lang, language));
    out.push(join(lang, 'English'), lang);
  }
  return out;
}

function readFolder(dir: string): StringTable[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.ini') && statSync(join(dir, f)).isFile())
    .sort()
    .map((f) => { try { return parseStringResources(readFileSync(join(dir, f), 'utf8')); } catch { return new Map() as StringTable; } });
}

/** Engine.GetResourceString over the search folders, then the built-in English pack last. */
export class StringResources {
  private layers: StringTable[] = [];
  constructor(private roots: LanguageRoots, public language = 'English') { this.reload(); }

  /** Engine.ReloadStringResourceFiles. */
  reload(): void {
    this.layers = searchFolders(this.roots, this.language).flatMap(readFolder);
    this.layers.push(parseStringResources(ENGLISH_PACK));
  }

  setLanguage(language: string): void { this.language = language; this.reload(); }

  /** First match in search order; undefined when no file has it. */
  lookup(category: string, tag: string): string | undefined {
    for (const t of this.layers) {
      const v = t.get(category)?.get(tag);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  /** ResStr(category, tag, default): the default (or "") when not found. */
  get(category: string, tag: string, defaultString = ''): string { return this.lookup(category, tag) ?? defaultString; }

  /** One merged category for a UI (first match wins), e.g. everything in TSQ_OI. */
  category(category: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = this.layers.length - 1; i >= 0; i--) for (const [k, v] of this.layers[i].get(category) ?? []) out[k] = v;
    return out;
  }

  /** StationOptions.GetLanguages: English plus every language folder found. */
  languages(): string[] {
    const set = new Set(['English']);
    for (const base of [this.roots.publicDir, this.roots.appDir].filter(Boolean) as string[]) {
      const dir = join(base, 'Components', 'Language');
      if (!existsSync(dir)) continue;
      for (const d of readdirSync(dir)) if (statSync(join(dir, d)).isDirectory()) set.add(d);
    }
    return [...set].sort((a, b) => (a === 'English' ? -1 : b === 'English' ? 1 : a.localeCompare(b)));
  }

  /** Writes the English pack where translators expect it. */
  exportEnglishPack(dir = join(this.roots.publicDir, 'Components', 'Language', 'English')): string {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, 'TestSequencer.ini');
    writeFileSync(p, ENGLISH_PACK.replace(/\n/g, '\r\n'));
    return p;
  }
}

/** The ExprEnv hook for ResStr / GetResourceString. */
export function resStrEnv(res: StringResources): Pick<ExprEnv, 'resStr'> {
  return { resStr: (category, tag, defaultString) => res.get(category, tag, defaultString ?? '') };
}

/** "%1", "%2" placeholders, as our English pack uses them. */
export function format(s: string, ...args: (string | number)[]): string {
  return s.replace(/%(\d)/g, (m, d: string) => (args[Number(d) - 1] !== undefined ? String(args[Number(d) - 1]) : m));
}
