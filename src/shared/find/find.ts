// Find/Replace and Find/Replace in Files (Task 46): the options of NI's Find/Replace dialog boxes,
// matching over text sites, and replacement of selected matches.
import type { SequenceFileDoc } from '../model/doc';
import type { SeqEditOp } from '../ops/seq-edit-op';
import { collectSites, editSites, type SiteKind, type SiteObject, type TextSite } from './sites';

export interface FindElements {
  names: boolean;
  comments: boolean;
  typeNames: boolean;
  values: { string: boolean; number: boolean; boolean: boolean };
}

export interface FindObjects {
  locals: boolean;
  parameters: boolean;
  fileGlobals: boolean;
  stepCustom: boolean;
  stepModule: boolean;
  stepBuiltIn: boolean;
  types: boolean;
  /** Sequence names and comments, and built-in file properties. */
  builtIns: boolean;
}

export interface FindQuery {
  text: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  elements: FindElements;
  objects: FindObjects;
  /** Only within objects whose name contains this text ('' = any). */
  withinNames?: string;
  /** Only within objects that are instances of this type ('' = any). */
  withinType?: string;
}

export const defaultFindQuery = (text = ''): FindQuery => ({
  text,
  matchCase: false,
  wholeWord: false,
  regex: false,
  elements: { names: true, comments: true, typeNames: false, values: { string: true, number: true, boolean: false } },
  objects: { locals: true, parameters: true, fileGlobals: true, stepCustom: true, stepModule: true, stepBuiltIn: true, types: true, builtIns: true },
  withinNames: '',
  withinType: '',
});

export type FoundIn = 'Name' | 'Value' | 'Comment' | 'Type';

export interface FindMatch {
  /** File path or display name. */
  file: string;
  docId?: string;
  location: string;
  value: string;
  foundIn: FoundIn;
  /** The text searched (a name, comment or value); start and end index into it. */
  text: string;
  /** Offsets of the match inside the site text. */
  start: number;
  end: number;
  site: TextSite;
}

export function buildRegex(q: FindQuery): RegExp | null {
  if (!q.text) return null;
  let src = q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (q.wholeWord) src = `(?<![A-Za-z0-9_])(?:${src})(?![A-Za-z0-9_])`;
  try { return new RegExp(src, q.matchCase ? 'g' : 'gi'); } catch { return null; }
}

function kindAllowed(k: SiteKind, e: FindElements): boolean {
  switch (k) {
    case 'name': return e.names;
    case 'comment': return e.comments;
    case 'typeName': return e.typeNames;
    case 'number': return e.values.number;
    case 'boolean': return e.values.boolean;
    default: return e.values.string; // string, expression, path
  }
}

function objectAllowed(o: SiteObject, ob: FindObjects): boolean {
  switch (o) {
    case 'sequence': case 'file': return ob.builtIns;
    default: return ob[o];
  }
}

const foundIn = (k: SiteKind): FoundIn => (k === 'name' ? 'Name' : k === 'comment' ? 'Comment' : k === 'typeName' ? 'Type' : 'Value');

export function findInSites(sites: TextSite[], q: FindQuery, file: string, docId?: string): FindMatch[] {
  const re = buildRegex(q);
  if (!re) return [];
  const within = (q.withinNames ?? '').toLowerCase();
  const withinType = (q.withinType ?? '').toLowerCase();
  const out: FindMatch[] = [];
  for (const site of sites) {
    if (!kindAllowed(site.kind, q.elements) || !objectAllowed(site.object, q.objects)) continue;
    if (within && !site.location.toLowerCase().includes(within)) continue;
    if (withinType && (site.prop?.typeName ?? site.typeName ?? '').toLowerCase() !== withinType) continue;
    re.lastIndex = 0;
    for (let m = re.exec(site.text); m; m = re.exec(site.text)) {
      out.push({ file, docId, location: site.location, value: site.prop ? String(site.prop.value ?? '') : site.text, foundIn: foundIn(site.kind), text: site.text, start: m.index, end: m.index + m[0].length, site });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return out;
}

export function findInDoc(doc: SequenceFileDoc, q: FindQuery, file: string, docId?: string): FindMatch[] {
  return findInSites(collectSites(doc), q, file, docId);
}

/**
 * Ops that replace the chosen matches (all from one document). Matches in the same site are applied
 * right to left so earlier offsets stay valid. Read-only sites (type names) are skipped.
 */
export function replaceMatches(doc: SequenceFileDoc, matches: FindMatch[], replacement: string, q?: FindQuery): SeqEditOp[] {
  const bySite = new Map<TextSite, FindMatch[]>();
  for (const m of matches) {
    if (m.site.readOnly) continue;
    const list = bySite.get(m.site) ?? [];
    list.push(m);
    bySite.set(m.site, list);
  }
  const re = q?.regex ? buildRegex(q) : null;
  const edits = [...bySite.entries()].map(([site, ms]) => {
    let text = site.text;
    for (const m of [...ms].sort((a, b) => b.start - a.start)) {
      const piece = text.slice(m.start, m.end);
      // Regex replacements honour $1-style groups.
      const rep = re ? piece.replace(new RegExp(re.source, re.flags.replace('g', '')), replacement) : replacement;
      text = text.slice(0, m.start) + rep + text.slice(m.end);
    }
    return { site, text };
  });
  return editSites(doc, edits);
}

/** Replaces the whole value of each matched property (NI "Replace Value"). */
export function replaceValues(doc: SequenceFileDoc, matches: FindMatch[], value: string): SeqEditOp[] {
  const seen = new Set<TextSite>();
  const edits = matches.filter((m) => !m.site.readOnly && m.foundIn === 'Value' && !seen.has(m.site) && seen.add(m.site)).map((m) => ({ site: m.site, text: value }));
  return editSites(doc, edits);
}
