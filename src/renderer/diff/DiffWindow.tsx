// File Diff and Merge window: the Differences table (Item | File 1 | File 2) grouped by section, or for a
// three-way merge, Base | Ours | Theirs | Merged with a per-property choice on each conflict.
import { Fragment, useMemo, useState } from 'react';
import type { DiffEntry } from '../../tools/diff/diff';
import type { Section } from '../../tools/diff/tree';
import type { MergeRow } from '../../tools/diff/merge';
import { diffFiles, resolve, saveMerge, startMerge, useDiff } from './store';
import './diff.css';

const SECTIONS: Section[] = ['Sequences', 'File Globals', 'File Properties', 'Types', 'File'];
const kindText = { added: 'Added', removed: 'Removed', changed: 'Changed', moved: 'Moved' } as const;

function grouped<T extends { section: Section }>(rows: T[]): [Section, T[]][] {
  return SECTIONS.map((s) => [s, rows.filter((r) => r.section === s)] as [Section, T[]]).filter(([, r]) => r.length);
}

async function pick(title: string): Promise<string | null> { return window.sq.tools.diff.pickFile(title); }

async function compareFiles(): Promise<void> {
  const a = await pick('First file');
  if (!a) return;
  const b = await pick('Second file');
  if (b) await diffFiles(a, b);
}
async function mergeFiles(): Promise<void> {
  const base = await pick('Base file (common ancestor)');
  if (!base) return;
  const ours = await pick('Your file');
  if (!ours) return;
  const theirs = await pick('Their file');
  if (theirs) await startMerge(base, ours, theirs);
}

function DiffTable() {
  const diff = useDiff((s) => s.diff)!;
  const [hideMoved, setHideMoved] = useState(false);
  const rows = useMemo(() => diff.result.entries.filter((e) => !hideMoved || e.kind !== 'moved'), [diff, hideMoved]);
  const c = diff.result.counts;
  return (
    <>
      <div className="df-bar">
        <span className="df-title">{diff.title}</span>
        <span className="df-muted" data-testid="diff-counts">{diff.result.identical ? 'The files are the same.' : `${c.changed} changed, ${c.added} added, ${c.removed} removed, ${c.moved} moved`}</span>
        <span className="grow" />
        <label><input type="checkbox" checked={hideMoved} onChange={(e) => setHideMoved(e.target.checked)} /> Hide moved items</label>
      </div>
      <div className="df-table">
        {rows.length ? (
          <table data-testid="diff-table">
            <colgroup><col style={{ width: '34%' }} /><col style={{ width: '8%' }} /><col /><col /></colgroup>
            <thead><tr><th>Item</th><th>Change</th><th title={diff.pathA ?? ''}>{diff.nameA}</th><th title={diff.pathB ?? ''}>{diff.nameB}</th></tr></thead>
            <tbody>
              {grouped<DiffEntry>(rows).map(([section, list]) => (
                <Fragment key={section}>
                  <tr className="section"><td colSpan={4}>{section} ({list.length})</td></tr>
                  {list.map((e) => (
                    <tr key={e.path + e.kind} data-testid="diff-row">
                      <td className="item" title={e.label}>{e.label}</td>
                      <td className={`item df-kind-${e.kind}`}>{kindText[e.kind]}</td>
                      <td>{e.aText}</td>
                      <td>{e.bText}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : <div className="df-empty">No differences.</div>}
      </div>
    </>
  );
}

function MergeTable() {
  const merge = useDiff((s) => s.merge)!;
  const resolutions = useDiff((s) => s.resolutions);
  const conflicts = new Set(merge.conflicts.map((c) => c.path));
  const name = (p: string) => p.split(/[\\/]/).pop();
  return (
    <>
      <div className="df-bar">
        <span className="df-title">{merge.title}</span>
        <span className="df-muted" data-testid="merge-counts">{merge.conflicts.length ? `${merge.conflicts.length} conflicts. Choose a side for each one, then save.` : 'No conflicts.'}</span>
        <span className="grow" />
        <button type="button" className="sq-btn is-primary" onClick={() => void saveMerge()}>Save Merged File...</button>
      </div>
      <div className="df-table">
        <table data-testid="merge-table">
          <colgroup><col style={{ width: '26%' }} /><col /><col /><col /><col /><col style={{ width: '150px' }} /></colgroup>
          <thead><tr><th>Item</th><th>Base</th><th title={merge.paths.ours}>Yours ({name(merge.paths.ours)})</th><th title={merge.paths.theirs}>Theirs ({name(merge.paths.theirs)})</th><th>Merged</th><th>Use</th></tr></thead>
          <tbody>
            {grouped<MergeRow>(merge.rows).map(([section, list]) => (
              <Fragment key={section}>
                <tr className="section"><td colSpan={6}>{section} ({list.length})</td></tr>
                {list.map((r) => (
                  <tr key={r.path} className={conflicts.has(r.path) ? 'df-conflict' : ''} data-testid={conflicts.has(r.path) ? 'merge-conflict' : 'merge-row'}>
                    <td className="item" title={r.label}>{r.label}</td>
                    <td>{r.baseText}</td><td>{r.oursText}</td><td>{r.theirsText}</td><td>{r.mergedText}</td>
                    <td className="item">{conflicts.has(r.path) ? (
                      <span className="df-res">
                        {(['ours', 'theirs', 'base'] as const).map((k) => (
                          <button key={k} type="button" className={resolutions[r.path] === k ? 'on' : ''} onClick={() => void resolve(r.path, k)}>{k === 'ours' ? 'Yours' : k === 'theirs' ? 'Theirs' : 'Base'}</button>
                        ))}
                      </span>
                    ) : r.source === 'both' ? 'Both' : r.source === 'ours' ? 'Yours' : 'Theirs'}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function DiffWindow() {
  const { diff, merge, busy } = useDiff();
  return (
    <div className="df" data-testid="diff-window">
      <div className="df-bar">
        <button type="button" className="sq-btn" disabled={busy} onClick={() => void compareFiles()}>Compare Files...</button>
        <button type="button" className="sq-btn" disabled={busy} onClick={() => void mergeFiles()}>Merge Files...</button>
      </div>
      {merge ? <MergeTable /> : diff ? <DiffTable /> : <div className="df-empty">Use Edit, Diff Against Saved Version, or compare two sequence files here.</div>}
    </div>
  );
}
