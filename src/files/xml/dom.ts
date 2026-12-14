// A small XML reader and writer for TestStand files.
// Why not fast-xml-parser: it refuses element names such as `constructor` and `__proto__` (a legal TestStand
// property name is any identifier), and it does not keep attribute order and raw text the way a lossless
// round-trip needs. TestStand files use elements, attributes, text, and rarely comments or CDATA; that is all
// this handles. It never evaluates DTDs or external entities.

export type XNode = XEl | XText | XComment | XCData;
export interface XEl { t: 'el'; tag: string; attrs: [string, string][]; children: XNode[] }
export interface XText { t: 'text'; text: string }
export interface XComment { t: 'comment'; text: string }
export interface XCData { t: 'cdata'; text: string }

export interface XDoc {
  /** The `<?xml ...?>` declaration's attributes, or null when absent. */
  decl: [string, string][] | null;
  root: XEl;
  /** Comments and processing instructions before the root, kept as raw text. */
  prolog: string[];
}

export class XmlSyntaxError extends Error {
  constructor(message: string, public offset: number) { super(`${message} (at character ${offset})`); }
}

// Only the five named entities are decoded. TestStand's own reader leaves a numeric reference such as
// `&#8212;` as its seven characters (observed 2026-10-24, _ours/lib/export/teststand/xml.ts), so we do too:
// a file then means the same thing to us as to TestStand.
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeText(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(amp|lt|gt|quot|apos);/g, (_m, e: string) => ENTITIES[e]);
}

/** Escapes text content. Control characters XML 1.0 forbids become a space (as the TestFlow exporter does). */
export function escapeText(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) out += ' ';
    else out += ch;
  }
  return out;
}

/**
 * One attribute as TestStand writes it: single quotes, except namespace declarations, which it writes in
 * double quotes (golden.seq header).
 */
export function attrText(k: string, v: string): string {
  if (k === 'xmlns' || k.startsWith('xmlns:')) return ` ${k}="${escapeText(v).replace(/"/g, '&quot;')}"`;
  return ` ${k}='${escapeAttr(v)}'`;
}

/** Escapes an attribute value written in single quotes, as TestStand writes them. */
export function escapeAttr(s: string): string {
  return escapeText(s).replace(/'/g, '&apos;').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;');
}

const NAME_START = /[A-Za-z_:À-￿]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-·À-￿]/;

export function parseXml(input: string): XDoc {
  let s = input;
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  let i = 0;
  let decl: [string, string][] | null = null;
  const prolog: string[] = [];

  const fail = (msg: string): never => { throw new XmlSyntaxError(msg, i); };
  const skipWs = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const readName = (): string => {
    const start = i;
    if (!NAME_START.test(s[i] ?? '')) fail('Expected a name');
    i++;
    while (i < s.length && NAME_CHAR.test(s[i])) i++;
    return s.slice(start, i);
  };
  const readAttrs = (): [string, string][] => {
    const attrs: [string, string][] = [];
    for (;;) {
      skipWs();
      const c = s[i];
      if (c === '>' || c === '/' || c === '?' || c === undefined) return attrs;
      const name = readName();
      skipWs();
      if (s[i] !== '=') fail(`Expected = after attribute ${name}`);
      i++;
      skipWs();
      const q = s[i];
      if (q !== '"' && q !== "'") fail(`Expected a quoted value for attribute ${name}`);
      const end = s.indexOf(q, i + 1);
      if (end < 0) fail(`Unclosed attribute ${name}`);
      attrs.push([name, decodeText(s.slice(i + 1, end))]);
      i = end + 1;
    }
  };

  // Prolog: declaration, comments, PIs, doctype (ignored, never resolved).
  for (;;) {
    skipWs();
    if (s.startsWith('<?xml', i) && /\s/.test(s[i + 5] ?? '')) {
      i += 5;
      decl = readAttrs();
      skipWs();
      if (!s.startsWith('?>', i)) fail('Unclosed XML declaration');
      i += 2;
    } else if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i);
      if (end < 0) fail('Unclosed processing instruction');
      prolog.push(s.slice(i, end + 2));
      i = end + 2;
    } else if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i);
      if (end < 0) fail('Unclosed comment');
      prolog.push(s.slice(i, end + 3));
      i = end + 3;
    } else if (s.startsWith('<!DOCTYPE', i)) {
      let depth = 0;
      for (; i < s.length; i++) {
        if (s[i] === '[') depth++;
        else if (s[i] === ']') depth--;
        else if (s[i] === '>' && depth === 0) { i++; break; }
      }
    } else break;
  }
  if (s[i] !== '<') fail('Expected the root element');

  const stack: XEl[] = [];
  let root: XEl | null = null;
  while (i < s.length) {
    if (s[i] === '<') {
      if (s.startsWith('<!--', i)) {
        const end = s.indexOf('-->', i);
        if (end < 0) fail('Unclosed comment');
        if (stack.length) stack[stack.length - 1].children.push({ t: 'comment', text: s.slice(i + 4, end) });
        i = end + 3;
      } else if (s.startsWith('<![CDATA[', i)) {
        const end = s.indexOf(']]>', i);
        if (end < 0) fail('Unclosed CDATA');
        if (!stack.length) fail('CDATA outside the root element');
        stack[stack.length - 1].children.push({ t: 'cdata', text: s.slice(i + 9, end) });
        i = end + 3;
      } else if (s.startsWith('<?', i)) {
        const end = s.indexOf('?>', i);
        if (end < 0) fail('Unclosed processing instruction');
        i = end + 2;
      } else if (s[i + 1] === '/') {
        i += 2;
        const name = readName();
        skipWs();
        if (s[i] !== '>') fail(`Expected > to close ${name}`);
        i++;
        const open = stack.pop();
        if (!open || open.tag !== name) fail(`Mismatched closing tag </${name}>`);
        if (!stack.length) { root = open!; break; }
      } else {
        i++;
        const tag = readName();
        const attrs = readAttrs();
        const el: XEl = { t: 'el', tag, attrs, children: [] };
        if (stack.length) stack[stack.length - 1].children.push(el);
        if (s[i] === '/') {
          if (s[i + 1] !== '>') fail(`Expected /> in ${tag}`);
          i += 2;
          if (!stack.length) { root = el; break; }
        } else if (s[i] === '>') {
          i++;
          stack.push(el);
        } else fail(`Unclosed start tag ${tag}`);
      }
    } else {
      const end = s.indexOf('<', i);
      const raw = s.slice(i, end < 0 ? s.length : end);
      if (stack.length) stack[stack.length - 1].children.push({ t: 'text', text: decodeText(raw) });
      else if (raw.trim()) fail('Text outside the root element');
      i = end < 0 ? s.length : end;
    }
  }
  if (!root) fail('The document ended before the root element closed');
  return { decl, root: root!, prolog };
}

// ---- helpers for grammar code ---------------------------------------------------------------------

export const attr = (el: XEl, name: string): string | undefined => el.attrs.find(([k]) => k === name)?.[1];
export const elements = (el: XEl): XEl[] => el.children.filter((c): c is XEl => c.t === 'el');
export const child = (el: XEl, tag: string): XEl | undefined => elements(el).find((c) => c.tag === tag);
/** Text content (text and CDATA joined), or undefined when the element has element children only. */
export function textOf(el: XEl): string {
  let out = '';
  for (const c of el.children) if (c.t === 'text' || c.t === 'cdata') out += c.text;
  return out;
}
export const hasElementChildren = (el: XEl): boolean => el.children.some((c) => c.t === 'el');

export function el(tag: string, attrs: [string, string][] = [], children: XNode[] = []): XEl {
  return { t: 'el', tag, attrs, children };
}

// ---- writer ---------------------------------------------------------------------------------------

export interface SerializeOptions { indent?: string; eol?: string; depth?: number }

/** Writes an element the way TestStand lays files out: tab indent, one element per line, text inline. */
export function serialize(node: XEl, opts: SerializeOptions = {}): string {
  const indent = opts.indent ?? '\t';
  const eol = opts.eol ?? '\r\n';
  const out: string[] = [];
  const write = (n: XEl, depth: number) => {
    const pad = indent.repeat(depth);
    const a = n.attrs.map(([k, v]) => attrText(k, v)).join('');
    const kids = n.children;
    if (!kids.length) { out.push(`${pad}<${n.tag}${a}/>`); return; }
    if (!kids.some((c) => c.t === 'el' || c.t === 'comment')) {
      let text = '';
      for (const c of kids) text += c.t === 'cdata' ? `<![CDATA[${c.text}]]>` : escapeText((c as XText).text);
      out.push(`${pad}<${n.tag}${a}>${text}</${n.tag}>`);
      return;
    }
    out.push(`${pad}<${n.tag}${a}>`);
    for (const c of kids) {
      if (c.t === 'el') write(c, depth + 1);
      else if (c.t === 'comment') out.push(`${pad}${indent}<!--${c.text}-->`);
      else if (c.t === 'cdata') out.push(`${pad}${indent}<![CDATA[${c.text}]]>`);
      else if (c.text.trim()) out.push(`${pad}${indent}${escapeText(c.text.trim())}`);
    }
    out.push(`${pad}</${n.tag}>`);
  };
  write(node, opts.depth ?? 0);
  return out.join(eol);
}

/** Parses one element fragment (an UnknownXml.xml string). */
export function parseFragment(xml: string): XEl {
  return parseXml(xml).root;
}
