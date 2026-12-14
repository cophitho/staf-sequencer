// Text output for sq-diff (git difftool/mergetool friendly) and the Output pane.
import type { DiffResult } from './diff';
import { bySection } from './diff';
import type { MergeResult } from './merge';

const MARK: Record<string, string> = { changed: '~', added: '+', removed: '-', moved: '>' };

export function diffText(r: DiffResult, nameA = 'File 1', nameB = 'File 2'): string {
  if (r.identical) return `No differences between ${nameA} and ${nameB}.\n`;
  const lines = [`--- ${nameA}`, `+++ ${nameB}`];
  for (const g of bySection(r.entries)) {
    lines.push(`[${g.section}]`);
    for (const e of g.entries) {
      if (e.kind === 'changed') lines.push(`${MARK.changed} ${e.label}: ${e.aText} -> ${e.bText}`);
      else if (e.kind === 'added') lines.push(`${MARK.added} ${e.label}: ${e.bText}`);
      else if (e.kind === 'removed') lines.push(`${MARK.removed} ${e.label}: ${e.aText}`);
      else lines.push(`${MARK.moved} ${e.label}: moved from position ${e.aText} to ${e.bText}`);
    }
  }
  const c = r.counts;
  lines.push(`${c.changed} changed, ${c.added} added, ${c.removed} removed, ${c.moved} moved.`);
  return `${lines.join('\n')}\n`;
}

export function mergeText(r: MergeResult<unknown>): string {
  const lines = r.rows.filter((x) => x.source !== 'conflict').map((x) => `  ${x.source.padEnd(6)} ${x.label}: ${x.mergedText}`);
  for (const c of r.conflicts) lines.push(`CONFLICT ${c.label}: base ${c.baseText || '(none)'}, ours ${c.oursText || '(removed)'}, theirs ${c.theirsText || '(removed)'}; kept ${c.resolution}`);
  lines.push(r.conflicts.length ? `${r.conflicts.length} conflict${r.conflicts.length === 1 ? '' : 's'}.` : 'Merged cleanly.');
  return `${lines.join('\n')}\n`;
}
