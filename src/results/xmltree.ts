// Ordered XML element tree on top of fast-xml-parser, with LINQ-to-XML style helpers (the report reader is
// a port of C# XDocument code, so it reads best with the same shapes).
import { XMLParser } from 'fast-xml-parser';

export interface XEl {
  name: string;
  /** Name without a namespace prefix. */
  local: string;
  attrs: Record<string, string>;
  children: XEl[];
  text: string;
  parent: XEl | null;
}

const parser = new XMLParser({
  preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false,
  parseAttributeValue: false, trimValues: false, processEntities: true, ignorePiTags: true,
});

type Raw = Record<string, unknown> & { ':@'?: Record<string, string> };

function build(raw: Raw[], parent: XEl | null): XEl[] {
  const out: XEl[] = [];
  for (const node of raw) {
    const name = Object.keys(node).find((k) => k !== ':@');
    if (!name || name.startsWith('?') || name === '#comment') continue;
    if (name === '#text') {
      if (parent) parent.text += String(node[name]);
      continue;
    }
    const el: XEl = { name, local: name.includes(':') ? name.slice(name.indexOf(':') + 1) : name, attrs: { ...(node[':@'] ?? {}) }, children: [], text: '', parent };
    el.children = build((node[name] as Raw[]) ?? [], el);
    out.push(el);
  }
  return out;
}

/** Parses XML text to the root element. Throws with a plain message on malformed XML. */
export function parseXml(text: string): XEl {
  const raw = parser.parse(text) as Raw[];
  const roots = build(raw, null);
  if (!roots.length) throw new Error('No root element.');
  return roots[0];
}

export function* descendants(el: XEl): Generator<XEl> {
  for (const c of el.children) { yield c; yield* descendants(c); }
}

export const elements = (el: XEl | null | undefined, local?: string) => (el ? el.children.filter((c) => !local || c.local === local) : []);
export const firstEl = (el: XEl | null | undefined, local: string) => (el ? el.children.find((c) => c.local === local) ?? null : null);
export const firstDesc = (el: XEl, pred: (e: XEl) => boolean): XEl | null => {
  for (const d of descendants(el)) if (pred(d)) return d;
  return null;
};
/** Namespace URI of an element: its prefix (or default) declaration, searched upward. */
export function namespaceOf(el: XEl): string {
  const prefix = el.name.includes(':') ? el.name.slice(0, el.name.indexOf(':')) : '';
  const key = prefix ? `xmlns:${prefix}` : 'xmlns';
  for (let e: XEl | null = el; e; e = e.parent) if (e.attrs[key] !== undefined) return e.attrs[key];
  return '';
}
