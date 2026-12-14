// Smart Rename (Task 46): rename a variable, sequence or step and update every reference to it in
// expressions and sequence calls, across all open files. Returns a plan (per-document ops plus a
// change list) so the dialog can preview before applying.
import type { SequenceFileDoc, StepDoc, StepGroupName } from '../model/doc';
import { STEP_GROUPS } from '../model/doc';
import type { SeqEditOp } from '../ops/seq-edit-op';
import { collectSites, editSites, stepsOfGroup, type SiteEdit, type TextSite } from './sites';

export interface OpenFile { docId: string; path: string | null; name: string; doc: SequenceFileDoc }

export interface RenameChange { docId: string; file: string; location: string; before: string; after: string; kind: 'definition' | 'reference' | 'call' | 'comment' | 'string' }

export interface RenamePlan {
  edits: { docId: string; ops: SeqEditOp[] }[];
  changes: RenameChange[];
}

export interface RenameOptions { processComments?: boolean; processStrings?: boolean }

const IDENT = /[A-Za-z0-9_]/;

/** Segments of an expression: code, and string literals (which may carry other expressions). */
export function splitStrings(expr: string): { text: string; str: boolean }[] {
  const out: { text: string; str: boolean }[] = [];
  let i = 0;
  let start = 0;
  while (i < expr.length) {
    if (expr[i] === '"') {
      if (i > start) out.push({ text: expr.slice(start, i), str: false });
      let j = i + 1;
      while (j < expr.length && expr[j] !== '"') j += expr[j] === '\\' ? 2 : 1;
      out.push({ text: expr.slice(i, Math.min(j + 1, expr.length)), str: true });
      i = start = j + 1;
      continue;
    }
    i++;
  }
  if (start < expr.length) out.push({ text: expr.slice(start), str: false });
  return out;
}

/**
 * Renames the last segment of a lookup (`Locals.x` -> `Locals.y`) wherever the full lookup appears as an
 * identifier path. The match is case-insensitive like TestStand lookups; text inside string literals is
 * changed only when `strings` is set.
 */
export function rewriteLookup(expr: string, lookup: string, newLast: string, strings = false): string {
  const lower = lookup.toLowerCase();
  const prefixLen = lookup.lastIndexOf('.') + 1;
  const rewrite = (code: string) => {
    let out = '';
    let i = 0;
    while (i < code.length) {
      if (code.slice(i, i + lookup.length).toLowerCase() === lower) {
        const before = code[i - 1];
        const after = code[i + lookup.length];
        if ((before === undefined || (!IDENT.test(before) && before !== '.')) && (after === undefined || !IDENT.test(after))) {
          out += code.slice(i, i + prefixLen) + newLast;
          i += lookup.length;
          continue;
        }
      }
      out += code[i];
      i++;
    }
    return out;
  };
  return splitStrings(expr).map((p) => (p.str && !strings ? p.text : rewrite(p.text))).join('');
}

/** Replaces `["old"]` after a step-group or sequence-array accessor, the way expressions index by name. */
export function rewriteIndexName(expr: string, accessor: RegExp, oldName: string, newName: string): string {
  const esc = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${accessor.source})\\["${esc}"\\]`, 'gi');
  return expr.replace(re, (_m, acc: string) => `${acc}["${newName}"]`);
}

function fileLabel(f: OpenFile): string {
  return f.path ?? f.name;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
}

const baseName = (p: string) => normalizePath(p).split('/').pop() ?? '';

/** True when a sequence call's file path names `target` (same file when the path is empty). */
export function callTargetsFile(step: StepDoc, caller: OpenFile, target: OpenFile): boolean {
  const m = step.module;
  if (!m || (m.adapter !== 'Sequence' && step.type !== 'SequenceCall')) return false;
  const p = (m.path ?? '').trim();
  if (m.seqCall?.useCurrentFile || p === '') return caller.docId === target.docId;
  if (!target.path) return baseName(p) === normalizePath(target.name);
  const np = normalizePath(p);
  const tp = normalizePath(target.path);
  return np === tp || tp.endsWith(`/${np}`) || (!np.includes('/') && baseName(tp) === np);
}

function siteChange(file: OpenFile, site: TextSite, after: string, kind: RenameChange['kind']): RenameChange {
  return { docId: file.docId, file: fileLabel(file), location: site.location, before: site.text, after, kind };
}

function collect(files: OpenFile[]) {
  return files.map((f) => ({ file: f, sites: collectSites(f.doc) }));
}

function buildPlan(perFile: { file: OpenFile; edits: SiteEdit[]; extra: SeqEditOp[]; extraFirst?: boolean }[], changes: RenameChange[]): RenamePlan {
  const edits = perFile
    .filter((p) => p.edits.length || p.extra.length)
    .map((p) => {
      const siteOps = editSites(p.file.doc, p.edits);
      return { docId: p.file.docId, ops: p.extraFirst ? [...p.extra, ...siteOps] : [...siteOps, ...p.extra] };
    });
  return { edits, changes };
}

export type VariableRoot = 'Locals' | 'Parameters' | 'FileGlobals' | 'StationGlobals';

/**
 * Smart Rename of a variable. Locals and Parameters are scoped to their sequence, FileGlobals to the file,
 * StationGlobals to every open file (the station document itself is renamed by the caller).
 * Renaming a Parameter also renames the matching argument of every sequence call to that sequence.
 */
export function planVariableRename(
  files: OpenFile[], docId: string, root: VariableRoot, seq: string | null, path: string, newName: string, opts: RenameOptions = {},
): RenamePlan {
  const lookup = `${root}.${path}`;
  const changes: RenameChange[] = [];
  const self = files.find((f) => f.docId === docId);
  const perFile = collect(files).map(({ file, sites }) => {
    const edits: SiteEdit[] = [];
    const extra: SeqEditOp[] = [];
    const inScope = (s: TextSite) =>
      root === 'StationGlobals' ? true : file.docId !== docId ? false : root === 'FileGlobals' ? true : s.seq === seq;
    for (const s of sites) {
      if (!inScope(s)) continue;
      if (s.kind === 'expression') {
        const after = rewriteLookup(s.text, lookup, newName, opts.processStrings);
        if (after !== s.text) { edits.push({ site: s, text: after }); changes.push(siteChange(file, s, after, 'reference')); }
      } else if ((s.kind === 'comment' && opts.processComments) || (s.kind === 'string' && opts.processStrings)) {
        const after = rewriteLookup(s.text, lookup, newName, true);
        if (after !== s.text) { edits.push({ site: s, text: after }); changes.push(siteChange(file, s, after, s.kind === 'comment' ? 'comment' : 'string')); }
      }
    }
    // Callers pass arguments to parameters by name.
    if (root === 'Parameters' && self && seq && !path.includes('.')) {
      for (const s of file.doc.sequences)
        for (const g of STEP_GROUPS)
          for (const st of stepsOfGroup(s, g)) {
            if (!callTargetsFile(st, file, self) || (st.module?.entry ?? '') !== seq) continue;
            const site = sites.find((x) => x.stepId === st.id && x.ref.o === 'module' && x.kind === 'name' && x.text.toLowerCase() === path.toLowerCase());
            if (site) { edits.push({ site, text: newName }); changes.push(siteChange(file, site, newName, 'call')); }
          }
    }
    if (file.docId === docId && root !== 'StationGlobals') {
      const target = root === 'FileGlobals' ? { tree: 'fileGlobals' as const } : root === 'Locals' ? { tree: 'locals' as const, seq: seq! } : { tree: 'parameters' as const, seq: seq! };
      extra.push({ op: 'renameProperty', target, path, newName });
      changes.unshift({ docId, file: fileLabel(file), location: lookup, before: path.split('.').pop()!, after: newName, kind: 'definition' });
    }
    // The definition rename runs last, after every reference edit that still addresses the old name.
    return { file, edits, extra };
  });
  return buildPlan(perFile, changes);
}

/** Smart Rename of a sequence: the sequence itself, calls to it in every open file, and name lookups. */
export function planSequenceRename(files: OpenFile[], docId: string, oldName: string, newName: string): RenamePlan {
  const self = files.find((f) => f.docId === docId);
  if (!self) return { edits: [], changes: [] };
  const changes: RenameChange[] = [{ docId, file: fileLabel(self), location: oldName, before: oldName, after: newName, kind: 'definition' }];
  const perFile = collect(files).map(({ file, sites }) => {
    const edits: SiteEdit[] = [];
    for (const s of file.doc.sequences)
      for (const g of STEP_GROUPS)
        for (const st of stepsOfGroup(s, g)) {
          if (!callTargetsFile(st, file, self)) continue;
          const entry = sites.find((x) => x.stepId === st.id && x.ref.o === 'module' && x.ref.key === 'entry');
          if (entry && entry.text === oldName) { edits.push({ site: entry, text: newName }); changes.push(siteChange(file, entry, newName, 'call')); }
          const se = sites.find((x) => x.stepId === st.id && x.ref.o === 'module' && x.ref.key === 'seqCall.sequenceExpr');
          if (se && se.text.trim() === `"${oldName}"`) { edits.push({ site: se, text: `"${newName}"` }); changes.push(siteChange(file, se, `"${newName}"`, 'call')); }
        }
    if (file.docId === docId)
      for (const s of sites) {
        if (s.kind !== 'expression') continue;
        const after = rewriteIndexName(s.text, /(?:SequenceFile\.Data\.Seq|Sequences)/, oldName, newName);
        if (after !== s.text) { edits.push({ site: s, text: after }); changes.push(siteChange(file, s, after, 'reference')); }
      }
    const extra: SeqEditOp[] = file.docId === docId ? [{ op: 'renameSequence', name: oldName, newName }] : [];
    return { file, edits, extra };
  });
  return buildPlan(perFile, changes);
}

/** Smart Rename of a step: the step, and `Main["Old"]`-style lookups to it in its file. */
export function planStepRename(files: OpenFile[], docId: string, stepId: string, newName: string): RenamePlan {
  const self = files.find((f) => f.docId === docId);
  if (!self) return { edits: [], changes: [] };
  let group: StepGroupName | null = null;
  let oldName = '';
  for (const s of self.doc.sequences) for (const g of STEP_GROUPS) { const st = stepsOfGroup(s, g).find((x) => x.id === stepId); if (st) { group = g; oldName = st.name; } }
  if (!group) return { edits: [], changes: [] };
  const changes: RenameChange[] = [{ docId, file: fileLabel(self), location: oldName, before: oldName, after: newName, kind: 'definition' }];
  const edits: SiteEdit[] = [];
  for (const s of collectSites(self.doc)) {
    if (s.kind !== 'expression') continue;
    const after = rewriteIndexName(s.text, new RegExp(`\\.${group}`), oldName, newName);
    if (after !== s.text) { edits.push({ site: s, text: after }); changes.push(siteChange(self, s, after, 'reference')); }
  }
  return buildPlan([{ file: self, edits, extra: [{ op: 'renameStep', stepId, name: newName }] }], changes);
}

/**
 * Use Unique IDs: rewrites `Main["Step Name"]` lookups in a file's expressions to `Main["ID#:..."]`,
 * so references survive later renames. Names that match no step in the site's sequence are left alone.
 */
export function planUseUniqueIds(file: OpenFile): RenamePlan {
  const changes: RenameChange[] = [];
  const edits: SiteEdit[] = [];
  for (const s of collectSites(file.doc)) {
    if (s.kind !== 'expression' || !s.seq) continue;
    const seq = file.doc.sequences.find((q) => q.name === s.seq);
    if (!seq) continue;
    const after = s.text.replace(/\.(Setup|Main|Cleanup)\["([^"]+)"\]/g, (m, g: StepGroupName, name: string) => {
      if (name.startsWith('ID#:')) return m;
      const st = stepsOfGroup(seq, g).find((x) => x.name === name);
      return st ? `.${g}["${st.id}"]` : m;
    });
    if (after !== s.text) { edits.push({ site: s, text: after }); changes.push(siteChange(file, s, after, 'reference')); }
  }
  return buildPlan([{ file, edits, extra: [] }], changes);
}
