// Sequence File Documentation (Task 58; NI's Tools > Sequence File Documentation): one HTML or Markdown file
// with every sequence, step, module, limit and variable, and options for what to include.
import { basename } from 'node:path';
import { STEP_GROUPS, type SequenceFileDoc, type StationDoc } from '../../shared/model/doc';
import { field, type PropertyObject } from '../../shared/model/property';
import { hasFlag, PropFlags } from '../../shared/model/flags';
import { blockStructure } from '../common/flow';
import { groupSteps } from '../common/walk';
import { flowText, limits, moduleText, settingsText, typeName } from './describe';

export type DocFormat = 'html' | 'markdown';

export interface SequenceDocOptions {
  format: DocFormat;
  showParameters: boolean;
  showFileGlobals: boolean;
  showLocals: boolean;
  showStationGlobals: boolean;
  showSubproperties: boolean;
  showArrayElements: boolean;
  maxArrayElements: number;
  showHiddenProperties: boolean;
  showSteps: boolean;
  showLimits: boolean;
  showModules: boolean;
  showSettings: boolean;
  showComments: boolean;
  showTypes: boolean;
}

export const DEFAULT_SEQUENCE_DOC_OPTIONS: SequenceDocOptions = {
  format: 'html', showParameters: true, showFileGlobals: true, showLocals: true, showStationGlobals: false,
  showSubproperties: true, showArrayElements: true, maxArrayElements: 10, showHiddenProperties: false,
  showSteps: true, showLimits: true, showModules: true, showSettings: true, showComments: true, showTypes: true,
};

interface VarRow { name: string; type: string; value: string; comment: string; depth: number }

function typeLabel(p: PropertyObject): string {
  if (p.kind === 'Array') return `${p.elementType?.typeName ?? p.elementType?.kind ?? ''} array`;
  if (p.kind === 'Number') return p.numRep && p.numRep !== 'Double' ? p.numRep : 'Number';
  if (p.typeName) return p.typeName;
  return p.kind;
}

function scalar(p: PropertyObject): string {
  if (p.kind === 'Container' || p.kind === 'Array') return '';
  if (typeof p.value === 'bigint') return p.value.toString();
  if (p.value === null || p.value === undefined) return '';
  return String(p.value);
}

export function varRows(root: PropertyObject, o: SequenceDocOptions, prefix = '', depth = 0): VarRow[] {
  const rows: VarRow[] = [];
  for (const f of root.fields ?? []) {
    if (!o.showHiddenProperties && hasFlag(f.flags, PropFlags.Hidden)) continue;
    const name = prefix ? `${prefix}.${f.name}` : f.name;
    rows.push({ name, type: typeLabel(f), value: scalar(f), comment: f.comment ?? '', depth });
    if (f.kind === 'Container' && o.showSubproperties) rows.push(...varRows(f, o, name, depth + 1));
    if (f.kind === 'Array' && o.showArrayElements) {
      const els = f.elements ?? [];
      els.slice(0, Math.max(0, o.maxArrayElements)).forEach((e, i) => {
        rows.push({ name: `${name}[${i}]`, type: typeLabel(e), value: scalar(e), comment: e.comment ?? '', depth: depth + 1 });
        if (e.kind === 'Container' && o.showSubproperties) rows.push(...varRows(e, o, `${name}[${i}]`, depth + 2));
      });
      if (els.length > o.maxArrayElements) rows.push({ name: `${name}[...]`, type: '', value: `${els.length - o.maxArrayElements} more`, comment: '', depth: depth + 1 });
    }
  }
  return rows;
}

export interface StepRow { index: number; depth: number; name: string; type: string; module: string; limits: string; settings: string[]; comment: string; id: string }

export function stepRows(doc: SequenceFileDoc, seqName: string, group: (typeof STEP_GROUPS)[number]): StepRow[] {
  const seq = doc.sequences.find((s) => s.name === seqName);
  if (!seq) return [];
  const list = groupSteps(seq, group);
  const info = blockStructure(list);
  return list.map((s, i) => ({
    index: i, depth: info.depth.get(s.id) ?? 0, name: s.name, type: typeName(s), id: s.id,
    module: moduleText(s) || flowText(s),
    limits: limits(s).map((l) => (l.name === s.name ? '' : `${l.name}: `) + l.text + (l.units ? ` ${l.units}` : '')).join('; '),
    settings: settingsText(s), comment: s.comment ?? '',
  }));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

export function fileComment(doc: SequenceFileDoc): string {
  const c = field(doc.props, 'Comment');
  return c ? String(c.value ?? '') : '';
}

/** Generates the documentation text. `station` is used only when showStationGlobals is on. */
export function sequenceFileDocumentation(doc: SequenceFileDoc, options: Partial<SequenceDocOptions> = {}, station?: StationDoc, now = new Date()): string {
  const o = { ...DEFAULT_SEQUENCE_DOC_OPTIONS, ...options };
  const name = doc.path ? basename(doc.path) : 'Untitled sequence file';
  return o.format === 'markdown' ? markdown(doc, o, name, station, now) : html(doc, o, name, station, now);
}

function markdown(doc: SequenceFileDoc, o: SequenceDocOptions, name: string, station: StationDoc | undefined, now: Date): string {
  const L: string[] = [];
  const vars = (title: string, root: PropertyObject) => {
    const rows = varRows(root, o);
    L.push(`#### ${title}`, '');
    if (!rows.length) { L.push('None.', ''); return; }
    L.push('| Name | Type | Value | Comment |', '|---|---|---|---|');
    for (const r of rows) L.push(`| ${'&nbsp;&nbsp;'.repeat(r.depth)}${md(r.name)} | ${md(r.type)} | ${md(r.value)} | ${md(r.comment)} |`);
    L.push('');
  };
  L.push(`# ${name}`, '');
  if (doc.path) L.push(`Path: \`${doc.path}\``, '');
  L.push(`Generated by Test Sequencer on ${now.toISOString().slice(0, 10)}. ${doc.sequences.length} sequence(s).`, '');
  if (doc.fileVersion) L.push(`File version: ${doc.fileVersion}`, '');
  L.push(`Process model: ${doc.modelOption.kind === 'file' ? doc.modelOption.path ?? '' : doc.modelOption.kind === 'none' ? 'none' : 'station model'}`, '');
  if (o.showComments && fileComment(doc)) L.push(fileComment(doc), '');
  L.push('## Contents', '', ...doc.sequences.map((s) => `- [${s.name}](#${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')})`), '');
  if (o.showFileGlobals) vars('File Globals', doc.fileGlobals);
  if (o.showStationGlobals && station) vars('Station Globals', station.stationGlobals);
  for (const seq of doc.sequences) {
    L.push(`## ${seq.name}`, '');
    if (seq.kind !== 'Normal') L.push(`Kind: ${seq.kind}`, '');
    if (o.showComments && seq.comment) L.push(seq.comment, '');
    if (o.showParameters) vars('Parameters', seq.parameters);
    if (o.showLocals) vars('Locals', seq.locals);
    if (!o.showSteps) continue;
    for (const g of STEP_GROUPS) {
      const rows = stepRows(doc, seq.name, g);
      if (!rows.length) continue;
      L.push(`### ${g}`, '');
      const cols = ['#', 'Step', 'Type', ...(o.showModules ? ['Module'] : []), ...(o.showLimits ? ['Limits'] : []), ...(o.showSettings ? ['Settings'] : []), ...(o.showComments ? ['Comment'] : [])];
      L.push(`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`);
      for (const r of rows) {
        const cells = [String(r.index), `${'&nbsp;&nbsp;'.repeat(r.depth)}${md(r.name)}`, md(r.type), ...(o.showModules ? [md(r.module)] : []), ...(o.showLimits ? [md(r.limits)] : []), ...(o.showSettings ? [md(r.settings.join('; '))] : []), ...(o.showComments ? [md(r.comment)] : [])];
        L.push(`| ${cells.join(' | ')} |`);
      }
      L.push('');
    }
  }
  if (o.showTypes && doc.types.length) {
    L.push('## Types', '', '| Type | Kind | Version |', '|---|---|---|');
    for (const t of doc.types) L.push(`| ${md(t.name)} | ${t.kind} | ${md(t.version)} |`);
    L.push('');
  }
  return `${L.join('\n')}\n`;
}

const CSS = `body{font:13px system-ui,-apple-system,'Segoe UI',sans-serif;margin:24px;color:CanvasText;background:Canvas}
h1{font-size:20px}h2{font-size:16px;margin-top:28px;border-bottom:1px solid GrayText;padding-bottom:4px}h3{font-size:14px}h4{font-size:13px;margin-bottom:4px}
table{border-collapse:collapse;margin:6px 0 14px;width:100%}th,td{border:1px solid GrayText;padding:3px 6px;text-align:left;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.04em}td.n{width:2em}code{font-family:ui-monospace,Consolas,monospace}.meta{opacity:.75}
.comment{font-style:italic}ul.s{margin:0;padding-left:16px}`;

function html(doc: SequenceFileDoc, o: SequenceDocOptions, name: string, station: StationDoc | undefined, now: Date): string {
  const H: string[] = [];
  const vars = (title: string, root: PropertyObject) => {
    const rows = varRows(root, o);
    H.push(`<h4>${esc(title)}</h4>`);
    if (!rows.length) { H.push('<p class="meta">None.</p>'); return; }
    H.push('<table><thead><tr><th>Name</th><th>Type</th><th>Value</th><th>Comment</th></tr></thead><tbody>');
    for (const r of rows) H.push(`<tr><td style="padding-left:${6 + r.depth * 14}px">${esc(r.name)}</td><td>${esc(r.type)}</td><td><code>${esc(r.value)}</code></td><td>${esc(r.comment)}</td></tr>`);
    H.push('</tbody></table>');
  };
  const anchor = (s: string) => `seq-${s.replace(/[^A-Za-z0-9]+/g, '-')}`;
  H.push(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}</style></head><body>`);
  H.push(`<h1>${esc(name)}</h1>`);
  H.push(`<p class="meta">${doc.path ? `<code>${esc(doc.path)}</code><br>` : ''}Generated by Test Sequencer on ${now.toISOString().slice(0, 10)}. ${doc.sequences.length} sequence(s).${doc.fileVersion ? ` File version ${esc(doc.fileVersion)}.` : ''} Process model: ${esc(doc.modelOption.kind === 'file' ? doc.modelOption.path ?? '' : doc.modelOption.kind === 'none' ? 'none' : 'station model')}.</p>`);
  if (o.showComments && fileComment(doc)) H.push(`<p class="comment">${esc(fileComment(doc))}</p>`);
  H.push('<h2>Contents</h2><ul>', ...doc.sequences.map((s) => `<li><a href="#${anchor(s.name)}">${esc(s.name)}</a></li>`), '</ul>');
  if (o.showFileGlobals) vars('File Globals', doc.fileGlobals);
  if (o.showStationGlobals && station) vars('Station Globals', station.stationGlobals);
  for (const seq of doc.sequences) {
    H.push(`<h2 id="${anchor(seq.name)}">${esc(seq.name)}</h2>`);
    if (seq.kind !== 'Normal') H.push(`<p class="meta">Kind: ${esc(seq.kind)}</p>`);
    if (o.showComments && seq.comment) H.push(`<p class="comment">${esc(seq.comment)}</p>`);
    if (o.showParameters) vars('Parameters', seq.parameters);
    if (o.showLocals) vars('Locals', seq.locals);
    if (!o.showSteps) continue;
    for (const g of STEP_GROUPS) {
      const rows = stepRows(doc, seq.name, g);
      if (!rows.length) continue;
      H.push(`<h3>${g}</h3><table><thead><tr><th>#</th><th>Step</th><th>Type</th>${o.showModules ? '<th>Module</th>' : ''}${o.showLimits ? '<th>Limits</th>' : ''}${o.showSettings ? '<th>Settings</th>' : ''}${o.showComments ? '<th>Comment</th>' : ''}</tr></thead><tbody>`);
      for (const r of rows) {
        H.push(`<tr><td class="n">${r.index}</td><td style="padding-left:${6 + r.depth * 14}px">${esc(r.name)}</td><td>${esc(r.type)}</td>`
          + (o.showModules ? `<td><code>${esc(r.module)}</code></td>` : '')
          + (o.showLimits ? `<td>${esc(r.limits)}</td>` : '')
          + (o.showSettings ? `<td>${r.settings.length ? `<ul class="s">${r.settings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</td>` : '')
          + (o.showComments ? `<td class="comment">${esc(r.comment)}</td>` : '')
          + '</tr>');
      }
      H.push('</tbody></table>');
    }
  }
  if (o.showTypes && doc.types.length) {
    H.push('<h2>Types</h2><table><thead><tr><th>Type</th><th>Kind</th><th>Version</th></tr></thead><tbody>');
    for (const t of doc.types) H.push(`<tr><td>${esc(t.name)}</td><td>${t.kind}</td><td>${esc(t.version)}</td></tr>`);
    H.push('</tbody></table>');
  }
  H.push('</body></html>');
  return `${H.join('\n')}\n`;
}
