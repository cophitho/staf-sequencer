// VS Code-style Expression IntelliSense engine (pure, zero Electron imports).
// Resolves dotted lookups against the active ExprScope (Locals, Parameters, FileGlobals,
// StationGlobals, RunState, Step, ThisContext) plus constants and all 84 expression functions.
import { ALL_FUNCTIONS } from '../../shared/expr/functions/index';
import type { PropertyObject } from '../../shared/model/property';
import { contextRoots, type ExprScope } from './exprContext';

export type CompletionKind = 'variable' | 'property' | 'function' | 'constant' | 'root';

export interface ExprCompletionItem {
  label: string;
  insertText: string;
  kind: CompletionKind;
  detail?: string;
  doc?: string;
  /** Relative cursor adjustment from the end of insertText (e.g. -1 puts cursor inside `()`). */
  cursorOffset?: number;
}

export interface ExprCompletionResult {
  start: number;
  end: number;
  items: ExprCompletionItem[];
}

const CONSTANTS: { label: string; detail: string; doc: string }[] = [
  { label: 'True', detail: 'Boolean', doc: 'Boolean true literal.' },
  { label: 'False', detail: 'Boolean', doc: 'Boolean false literal.' },
  { label: 'Nothing', detail: 'Reference', doc: 'Null object reference.' },
  { label: 'PI', detail: 'Number', doc: '3.141592653589793' },
  { label: 'NAN', detail: 'Number', doc: 'IEEE 754 Not-a-Number.' },
  { label: 'INF', detail: 'Number', doc: 'IEEE 754 positive infinity.' },
];

const MAX_ITEMS = 40;

function propDetail(p: PropertyObject): string {
  if (p.kind === 'Container') {
    const n = p.fields?.length ?? 0;
    if (p.typeName === 'Dictionary') {
      return `Dictionary (${n} entr${n === 1 ? 'y' : 'ies'})`;
    }
    return `Container (${n} field${n === 1 ? '' : 's'})`;
  }
  if (p.kind === 'Array') {
    const n = p.elements?.length ?? 0;
    return `Array[${n}]`;
  }
  if (p.kind === 'String') {
    const v = typeof p.value === 'string' ? p.value : '';
    const short = v.length > 24 ? `${v.slice(0, 24)}…` : v;
    return `String = "${short}"`;
  }
  if (p.kind === 'Number') {
    return `Number${p.value !== undefined ? ` = ${String(p.value)}` : ''}`;
  }
  if (p.kind === 'Boolean') {
    return `Boolean = ${p.value ? 'True' : 'False'}`;
  }
  return p.typeName ? `${p.kind} (${p.typeName})` : p.kind;
}

function parseDottedChain(source: string, cursor: number): { start: number; chain: string[]; prefix: string } {
  const safeCursor = Math.max(0, Math.min(cursor, source.length));
  const before = source.slice(0, safeCursor);
  // Match trailing dotted identifier expression including optional ["..."] / [0] segments.
  const m = /([A-Za-z_][A-Za-z0-9_]*(?:\s*(?:\.\s*[A-Za-z_][A-Za-z0-9_]*|\[(?:"[^"]*"|\d+)\]))*\.?)\s*$/.exec(before);
  if (!m) return { start: safeCursor, chain: [], prefix: '' };

  const token = m[1];
  const tokenStart = safeCursor - m[0].length;
  // Split into segments on `.` outside brackets.
  const parts: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    if (ch === '"') inQuote = !inQuote;
    if (ch === '.' && !inQuote) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  parts.push(cur);

  const prefix = parts.pop() ?? '';
  const chain = parts.map((s) => s.trim()).filter(Boolean);
  const start = tokenStart + token.length - prefix.length;
  return { start, chain, prefix };
}

function findChild(parent: PropertyObject, seg: string): PropertyObject | undefined {
  // Handle indexed lookup e.g. Main["Step Name"], Dict["P0100"], or Main[0]
  const idxMatch = /^([A-Za-z_][A-Za-z0-9_]*)\[(?:"([^"]*)"|(\d+))\]$/.exec(seg);
  if (idxMatch) {
    const base = findChild(parent, idxMatch[1]);
    if (!base) return undefined;
    if (base.kind === 'Container' && idxMatch[2] !== undefined) {
      const name = idxMatch[2].toLowerCase();
      return base.fields?.find((f) => f.name.toLowerCase() === name);
    }
    if (base.kind !== 'Array' || !base.elements) return undefined;
    if (idxMatch[3] !== undefined) return base.elements[Number(idxMatch[3])];
    const name = idxMatch[2].toLowerCase();
    return base.elements.find((e) => e.name.toLowerCase() === name);
  }
  const low = seg.toLowerCase();
  if (parent.fields) {
    const hit = parent.fields.find((f) => f.name.toLowerCase() === low);
    if (hit) return hit;
  }
  if (parent.elements) {
    return parent.elements.find((e) => e.name.toLowerCase() === low);
  }
  return undefined;
}

const KIND_PRIORITY: Record<CompletionKind, number> = {
  root: 0,
  variable: 1,
  property: 1,
  constant: 2,
  function: 3,
};

function rankAndCap(items: ExprCompletionItem[], prefix: string): ExprCompletionItem[] {
  const q = prefix.trim().toLowerCase();
  const filtered = q
    ? items.filter((it) => it.label.toLowerCase().includes(q))
    : items;

  filtered.sort((a, b) => {
    if (q) {
      const aPre = a.label.toLowerCase().startsWith(q) ? 0 : 1;
      const bPre = b.label.toLowerCase().startsWith(q) ? 0 : 1;
      if (aPre !== bPre) return aPre - bPre;
    }
    const ka = KIND_PRIORITY[a.kind];
    const kb = KIND_PRIORITY[b.kind];
    if (ka !== kb) return ka - kb;
    return a.label.localeCompare(b.label);
  });

  return filtered.slice(0, MAX_ITEMS);
}

export function getExprCompletions(source: string, cursor: number, scope: ExprScope): ExprCompletionResult {
  const safeCursor = Math.max(0, Math.min(cursor, source.length));
  const { start, chain, prefix } = parseDottedChain(source, safeCursor);
  const roots = contextRoots(scope);

  if (chain.length > 0) {
    const rootName = chain[0].replace(/\[.*$/, '').toLowerCase();
    const root = roots.find((r) => r.lookup.toLowerCase() === rootName);
    if (!root) return { start, end: safeCursor, items: [] };

    let current: PropertyObject | undefined = root.prop;
    // Handle bracket directly on root segment (rare) or walk remaining segments
    for (let i = 1; i < chain.length; i++) {
      if (!current) break;
      current = findChild(current, chain[i]);
    }
    if (!current) return { start, end: safeCursor, items: [] };

    const raw: ExprCompletionItem[] = [];
    for (const f of current.fields ?? []) {
      const isValidIdent = /^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name);
      raw.push({
        label: f.name,
        insertText: isValidIdent ? f.name : `["${f.name}"]`,
        kind: f.kind === 'Container' || f.kind === 'Array' ? 'property' : 'variable',
        detail: propDetail(f),
      });
    }
    if (current.kind === 'Container' && current.typeName === 'Dictionary') {
      const dictMethods: { name: string; sig: string; doc: string }[] = [
        { name: 'ContainsKey', sig: 'ContainsKey(key)', doc: 'Returns True if the dictionary contains the specified key.' },
        { name: 'GetValue', sig: 'GetValue(key [, default])', doc: 'Gets the value for key, or default if missing.' },
        { name: 'SetValue', sig: 'SetValue(key, value)', doc: 'Sets or inserts a key-value entry in the dictionary.' },
        { name: 'Remove', sig: 'Remove(key)', doc: 'Removes key from the dictionary. Returns True if removed.' },
        { name: 'Keys', sig: 'Keys()', doc: 'Returns an array of all keys in the dictionary.' },
        { name: 'Count', sig: 'Count()', doc: 'Returns the number of entries in the dictionary.' },
      ];
      for (const m of dictMethods) {
        raw.push({
          label: m.name,
          insertText: m.name === 'Keys' || m.name === 'Count' ? `${m.name}()` : `${m.name}()`,
          kind: 'function',
          detail: m.sig,
          doc: m.doc,
          cursorOffset: m.name === 'Keys' || m.name === 'Count' ? 0 : -1,
        });
      }
    }
    for (const e of current.elements ?? []) {
      const isValidIdent = /^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name);
      raw.push({
        label: e.name,
        insertText: isValidIdent ? e.name : `["${e.name}"]`,
        kind: 'property',
        detail: propDetail(e),
      });
    }
    return { start, end: safeCursor, items: rankAndCap(raw, prefix) };
  }

  // Top-level: roots, constants, and all 84 expression functions.
  const raw: ExprCompletionItem[] = [
    ...roots.map((r): ExprCompletionItem => ({
      label: r.lookup,
      insertText: r.lookup,
      kind: 'root',
      detail: r.label,
      doc: `Scope root (${r.lookup}). Type "." to browse members.`,
    })),
    ...CONSTANTS.map((c): ExprCompletionItem => ({
      label: c.label,
      insertText: c.label,
      kind: 'constant',
      detail: c.detail,
      doc: c.doc,
    })),
    ...ALL_FUNCTIONS.map((f): ExprCompletionItem => ({
      label: f.name === 'NoValidation' ? '#NoValidation' : f.name,
      insertText: f.name === 'NoValidation' ? '#NoValidation()' : `${f.name}()`,
      kind: 'function',
      detail: f.sig,
      doc: f.notes,
      cursorOffset: -1,
    })),
  ];

  return { start, end: safeCursor, items: rankAndCap(raw, prefix) };
}

export function applyExprCompletion(
  source: string,
  start: number,
  end: number,
  item: ExprCompletionItem,
): { value: string; cursor: number } {
  const before = source.slice(0, start);
  const after = source.slice(end);
  const insert = item.insertText;
  const value = `${before}${insert}${after}`;
  const cursor = start + insert.length + (item.cursorOffset ?? 0);
  return { value, cursor: Math.max(0, Math.min(value.length, cursor)) };
}
