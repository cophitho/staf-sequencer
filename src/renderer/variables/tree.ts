// Pure helpers for property trees: flattening with expansion and filtering, value text, and lookup paths.
// Shared by the Variables pane, Station Globals, Types, the Property Browser and the Expression Browser.
import type { PropertyObject, Scalar } from '../../shared/model/property';

export interface TreeRoot { key: string; label: string; prop: PropertyObject; lookup: string; insertHint?: string }

export interface TreeRow {
  /** Unique row key: `${rootKey}|${path}`. */
  key: string;
  rootKey: string;
  /** Lookup path relative to the root prop ('' for the root row). */
  path: string;
  /** Full lookup string for expressions, e.g. `Locals.x`. */
  lookup: string;
  depth: number;
  label: string;
  prop: PropertyObject | null;
  hasChildren: boolean;
  /** `<Right click to insert Local>` rows. */
  hint?: string;
}

/** Row-major multi-index for a flat element offset. */
export function indexOfOffset(arr: PropertyObject, offset: number): number[] {
  const lo = arr.lowerBounds ?? [0];
  const hi = arr.upperBounds ?? [(arr.elements?.length ?? 0) - 1];
  const out: number[] = new Array(lo.length).fill(0);
  let rem = offset;
  for (let d = lo.length - 1; d >= 0; d--) {
    const size = Math.max(1, hi[d] - lo[d] + 1);
    out[d] = lo[d] + (rem % size);
    rem = Math.floor(rem / size);
  }
  return out;
}

export const indexText = (idx: number[]) => idx.map((i) => `[${i}]`).join('');

export function children(p: PropertyObject): { seg: string; prop: PropertyObject; label: string }[] {
  if (p.kind === 'Container') return (p.fields ?? []).map((f) => ({ seg: f.name, prop: f, label: f.name }));
  if (p.kind === 'Array')
    return (p.elements ?? []).map((e, i) => {
      const idx = indexText(indexOfOffset(p, i));
      return { seg: idx, prop: e, label: e.name && !e.name.startsWith('[') ? `${idx} ${e.name}` : idx };
    });
  return [];
}

const isIdentSeg = (seg: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(seg);
const join = (base: string, seg: string) => {
  if (seg.startsWith('[')) return `${base}${seg}`;
  const formatted = isIdentSeg(seg) ? seg : `["${seg}"]`;
  if (!base) return formatted;
  return formatted.startsWith('[') ? `${base}${formatted}` : `${base}.${formatted}`;
};

function matches(p: PropertyObject, filter: string, label: string): boolean {
  if (label.toLowerCase().includes(filter)) return true;
  return children(p).some((c) => matches(c.prop, filter, c.label));
}

/** Flattens roots into visible rows. With a filter, every matching node and its ancestors are shown expanded. */
export function flatten(roots: TreeRoot[], expanded: Set<string>, opts: { filter?: string; isHidden?(p: PropertyObject): boolean } = {}): TreeRow[] {
  const filter = (opts.filter ?? '').trim().toLowerCase();
  const rows: TreeRow[] = [];
  const walk = (root: TreeRoot, p: PropertyObject, path: string, depth: number, label: string) => {
    const key = `${root.key}|${path}`;
    const kids = children(p).filter((c) => !opts.isHidden?.(c.prop));
    rows.push({ key, rootKey: root.key, path, lookup: fullLookup(root.lookup, path), depth, label, prop: p, hasChildren: kids.length > 0 || (depth === 0 && !!root.insertHint) });
    const open = filter ? true : expanded.has(key);
    if (!open) return;
    for (const c of kids) {
      if (filter && !matches(c.prop, filter, c.label)) continue;
      walk(root, c.prop, join(path, c.seg), depth + 1, c.label);
    }
    if (depth === 0 && root.insertHint && !filter)
      rows.push({ key: `${root.key}|<hint>`, rootKey: root.key, path: '', lookup: root.lookup, depth: 1, label: root.insertHint, prop: null, hasChildren: false, hint: root.insertHint });
  };
  for (const r of roots) {
    if (filter && !matches(r.prop, filter, r.label) && !r.label.toLowerCase().includes(filter)) continue;
    walk(r, r.prop, '', 0, r.label);
  }
  return rows;
}

/** Fixes lookup joining for paths that begin with an index. */
export function fullLookup(rootLookup: string, path: string): string {
  if (!path) return rootLookup;
  if (path.startsWith('[')) return `${rootLookup}${path}`;
  return `${rootLookup}.${path}`;
}

/** Type column text: `Number`, `String`, `Container (Error)`, `Dictionary`, `Array of Number [0..4]`. */
export function typeText(p: PropertyObject): string {
  if (p.kind === 'Container' && p.typeName === 'Dictionary') return 'Dictionary';
  const named = p.typeName ? ` (${p.typeName})` : '';
  if (p.kind === 'Number') return `Number${p.numRep && p.numRep !== 'Double' ? ` (${p.numRep})` : ''}`;
  if (p.kind === 'Array') {
    const et = p.elementType ? (p.elementType.typeName ?? p.elementType.kind) : 'Number';
    const lo = p.lowerBounds ?? [0];
    const hi = p.upperBounds ?? [-1];
    return `Array of ${et} ${lo.map((l, d) => `[${l}..${hi[d]}]`).join('')}`;
  }
  if (p.kind === 'Enum') return `Enum${p.enumType ? ` (${p.enumType})` : ''}`;
  return `${p.kind}${named}`;
}

/** Value column text. Numbers honour a printf-style format from Attributes.NumericFormat when present. */
export function valueText(p: PropertyObject | null, format?: string): string {
  if (!p) return '';
  if (p.kind === 'Container') {
    if (p.typeName === 'Dictionary') {
      const n = p.fields?.length ?? 0;
      return `${n} entr${n === 1 ? 'y' : 'ies'}`;
    }
    return p.typeName ? `(${p.typeName})` : '';
  }
  if (p.kind === 'Array') return `${p.elements?.length ?? 0} element(s)`;
  if (p.kind === 'Reference') return p.value === null || p.value === undefined || p.value === '' ? 'Nothing' : String(p.value);
  if (p.kind === 'Boolean') return p.value ? 'True' : 'False';
  if (p.kind === 'Number') return formatNumber(p.value ?? 0, format);
  if (p.kind === 'String' || p.kind === 'Path' || p.kind === 'Expression') return `"${String(p.value ?? '')}"`;
  return String(p.value ?? '');
}

/**
 * A subset of TestStand numeric formats: %d, %x, %o, %b, %e, %f, %g with optional width/precision and
 * a `#` for prefixes. '' means the default %.13g.
 */
export function formatNumber(v: Scalar, format?: string): string {
  if (typeof v === 'bigint') {
    const m = /%#?\d*(?:\.\d+)?(?:I64)?([xob])/i.exec(format ?? '');
    if (m) return (m[0].includes('#') ? { x: '0x', o: '0', b: '0b' }[m[1].toLowerCase()]! : '') + v.toString(m[1].toLowerCase() === 'x' ? 16 : m[1].toLowerCase() === 'o' ? 8 : 2);
    return v.toString();
  }
  const n = Number(v);
  if (!format) return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(13)));
  const m = /%(#)?(\d+)?(?:\.(\d+))?(?:I64)?([dxXobeEfgG])/.exec(format);
  if (!m) return String(n);
  const [, alt, , precS, conv] = m;
  const prec = precS === undefined ? undefined : Number(precS);
  switch (conv) {
    case 'd': return String(Math.trunc(n));
    case 'x': case 'X': { const s = Math.trunc(n).toString(16); return (alt ? '0x' : '') + (conv === 'X' ? s.toUpperCase() : s); }
    case 'o': return (alt ? '0' : '') + Math.trunc(n).toString(8);
    case 'b': return (alt ? '0b' : '') + Math.trunc(n).toString(2);
    case 'e': case 'E': { const s = n.toExponential(prec ?? 6); return conv === 'E' ? s.toUpperCase() : s; }
    case 'f': return n.toFixed(prec ?? 6);
    default: return String(Number(n.toPrecision(Math.max(1, prec ?? 13))));
  }
}

/** Parses typed text into a scalar for the property's kind. Returns an error message on bad input. */
export function parseValue(p: PropertyObject, text: string): { value: Scalar } | { error: string } {
  const t = text.trim();
  switch (p.kind) {
    case 'Number': {
      if (p.numRep && p.numRep !== 'Double') {
        try { return { value: BigInt(t.replace(/(i64|ui64)$/i, '')) }; } catch { return { error: 'Enter a whole number.' }; }
      }
      const n = /^0x[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : /^0b[01]+$/i.test(t) ? parseInt(t.slice(2), 2) : /^(nan|inf|-inf)$/i.test(t) ? Number(t.replace(/inf/i, 'Infinity')) : Number(t);
      return Number.isNaN(n) && !/^nan$/i.test(t) ? { error: 'Enter a number.' } : { value: n };
    }
    case 'Boolean':
      if (/^(true|1)$/i.test(t)) return { value: true };
      if (/^(false|0)$/i.test(t)) return { value: false };
      return { error: 'Enter True or False.' };
    case 'String': case 'Path': case 'Expression':
      return { value: text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text };
    case 'Enum': return { value: t };
    case 'Reference': return { value: t === '' || /^nothing$/i.test(t) ? null : t };
    default: return { error: `${p.kind} values are edited through their fields.` };
  }
}
