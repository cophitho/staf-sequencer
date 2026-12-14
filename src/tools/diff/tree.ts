// How the diff sees a sequence file: which arrays are keyed (sequences and types by name, steps by id,
// property fields by name) and how a machine path reads to a person. Shared by diff.ts and merge.ts.

export type Seg = string;

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(rb, k) && deepEqual(ra[k], rb[k]));
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Arrays merge item by item when every item has a unique id (steps) or name (sequences, types, fields...). */
export function arrayKey(...arrays: unknown[][]): 'id' | 'name' | 'index' | null {
  for (const k of ['id', 'name'] as const) {
    const ok = arrays.every((arr) => {
      if (!arr.every((x) => isObj(x) && typeof x[k] === 'string')) return false;
      const keys = arr.map((x) => (x as Record<string, string>)[k]);
      return new Set(keys).size === keys.length;
    });
    if (ok && arrays.some((a) => a.length)) return k;
  }
  // Array elements of a property (same names) line up by position.
  if (arrays.some((a) => a.length) && arrays.every((a) => a.every(isPropertyObject))) return 'index';
  return null;
}

export const keyOf = (x: unknown, k: 'id' | 'name' | 'index', i = 0): string =>
  (k === 'index' ? `[${i}]` : `${k === 'id' ? '#' : '@'}${(x as Record<string, string>)[k]}`);

export const isPropertyObject = (v: unknown): v is Record<string, unknown> => isObj(v) && typeof v.kind === 'string' && typeof v.flags === 'number' && typeof v.name === 'string';

const ROOT: Record<string, string> = {
  sequences: 'Sequences', fileGlobals: 'File Globals', props: 'File Properties', types: 'Types', modelOption: 'Model Option',
  fileVersion: 'File Version', format: 'Format', protection: 'Protection', unknown: 'Unmodelled XML', path: 'Path',
};
const GROUPS: Record<string, string> = { setup: 'Setup', main: 'Main', cleanup: 'Cleanup', parameters: 'Parameters', locals: 'Locals' };

export type Section = 'Sequences' | 'File Globals' | 'File Properties' | 'Types' | 'File';

export function sectionOf(path: Seg[]): Section {
  const s = ROOT[path[0] ?? ''];
  return s === 'Sequences' || s === 'File Globals' || s === 'File Properties' || s === 'Types' ? s : 'File';
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A person-readable label for a path, resolved against a document (either side of the diff). Property trees
 * read as dotted names ("Limits.Low"), steps by their name, sequences and types by name.
 */
export function labelFor(root: unknown, path: Seg[]): string {
  const parts: string[] = [];
  let prop = '';
  let inProp = false;
  let cur: unknown = root;
  path.forEach((seg, i) => {
    if (Array.isArray(cur)) {
      const item = findItem(cur, seg);
      if (inProp) {
        prop += /^\[\d+\]$/.test(seg) ? seg : `${prop ? '.' : ''}${seg.replace(/^[@#]/, '')}`;
      } else if (isObj(item) && typeof item.id === 'string' && typeof item.name === 'string') parts.push(`"${item.name}"`);
      else parts.push(seg.replace(/^[@#]/, ''));
      cur = item;
      return;
    }
    const next = isObj(cur) ? cur[seg] : undefined;
    if (inProp) {
      if (seg !== 'fields' && seg !== 'elements' && seg !== 'value') prop += ` (${seg})`;
    } else if (i === 0) parts.push(ROOT[seg] ?? cap(seg));
    else if (GROUPS[seg]) parts.push(GROUPS[seg]);
    else if (!((seg === 'props' || seg === 'root') && isPropertyObject(next))) parts.push(cap(seg));
    if (!inProp && isPropertyObject(next)) inProp = true;
    cur = next;
  });
  return [...parts, ...(prop ? [prop] : [])].join(' › ');
}

function findItem(arr: unknown[], seg: Seg): unknown {
  if (seg.startsWith('#') || seg.startsWith('@')) {
    const k = seg.slice(1);
    const prop = seg.startsWith('#') ? 'id' : 'name';
    return arr.find((x) => isObj(x) && x[prop] === k);
  }
  return arr[Number(seg.replace(/^\[|\]$/g, ''))];
}

export const pathKey = (path: Seg[]): string => path.map((s) => s.replace(/\//g, '%2F')).join('/');
export const parsePathKey = (k: string): Seg[] => (k ? k.split('/').map((s) => s.replace(/%2F/g, '/')) : []);

/** A short display of a value for diff tables. */
export function show(v: unknown): string {
  if (v === undefined) return '';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v !== 'object' || v === null) return String(v);
  if (Array.isArray(v)) return `[${v.length} item${v.length === 1 ? '' : 's'}]`;
  if (isPropertyObject(v)) {
    const p = v as { kind: string; value?: unknown; fields?: unknown[]; elements?: unknown[] };
    if (p.kind === 'Container') return `Container (${p.fields?.length ?? 0} field${p.fields?.length === 1 ? '' : 's'})`;
    if (p.kind === 'Array') return `Array (${p.elements?.length ?? 0})`;
    return `${p.kind} ${show(p.value)}`;
  }
  const o = v as Record<string, unknown>;
  if (typeof o.id === 'string' && typeof o.name === 'string') return `step "${o.name}" (${String(o.type ?? '')})`;
  if (typeof o.name === 'string' && Array.isArray(o.main)) return `sequence ${o.name}`;
  if (typeof o.name === 'string' && typeof o.version === 'string') return `type ${o.name} ${o.version}`;
  if (typeof o.kind === 'string') return Object.entries(o).filter(([, x]) => typeof x !== 'object').map(([k, x]) => `${k}: ${show(x)}`).join(', ');
  return '{...}';
}

/** Value at a path, or undefined. */
export function getAt(root: unknown, path: Seg[]): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur)) cur = findItem(cur, seg);
    else if (isObj(cur)) cur = cur[seg];
    else return undefined;
  }
  return cur;
}
