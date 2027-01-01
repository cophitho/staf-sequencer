// File Diff and Merge window: compare any two open sequence files OR files on disk, inspect
// VS Code-style visual split diff cards (+ / - / ~ / ↕), and interactively copy changes
// left (← Copy to A) or right (Copy to B →) directly inside the Sequence Editor.
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { DiffEntry, DiffKind } from '../../tools/diff/diff';
import type { Section } from '../../tools/diff/tree';
import type { MergeRow } from '../../tools/diff/merge';
import { useDocs } from '../store/docs';
import { applyDiffToSide, diffAgainstSaved, diffFiles, diffOpenDocs, resolve, saveMerge, startMerge, useDiff } from './store';
import './diff.css';

const SECTIONS: Section[] = ['Sequences', 'File Globals', 'File Properties', 'Types', 'File'];
const kindText = { added: 'Added', removed: 'Removed', changed: 'Changed', moved: 'Moved' } as const;
const kindGlyph = { added: '+', removed: '−', changed: '~', moved: '↕' } as const;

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

function OpenCompareBar() {
  const order = useDocs((s) => s.order);
  const infos = useDocs((s) => s.infos);
  const busy = useDiff((s) => s.busy);
  const [docA, setDocA] = useState(order[0] ?? '');
  const [docB, setDocB] = useState(order[1] ?? order[0] ?? '');

  useEffect(() => {
    if (!order.includes(docA)) setDocA(order[0] ?? '');
    if (!order.includes(docB) || (order.length >= 2 && docB === docA)) {
      setDocB(order.find((id) => id !== (order.includes(docA) ? docA : order[0])) ?? order[0] ?? '');
    }
  }, [order, docA, docB]);

  return (
    <div className="df-bar">
      <button type="button" className="sq-btn" onClick={() => void compareFiles()} disabled={busy}>Compare Two Files...</button>
      <button type="button" className="sq-btn" onClick={() => void diffAgainstSaved()} disabled={busy || !order.length}>Compare vs Saved</button>
      <button type="button" className="sq-btn" onClick={() => void mergeFiles()} disabled={busy}>Merge Three Files...</button>
      {order.length >= 2 ? (
        <>
          <span className="df-sep" />
          <span className="df-muted">Open:</span>
          <select className="df-select" value={docA} onChange={(e) => setDocA(e.target.value)} aria-label="Open Sequence A">
            {order.map((id) => <option key={id} value={id}>{infos[id]?.name ?? id}</option>)}
          </select>
          <span className="df-muted">vs</span>
          <select className="df-select" value={docB} onChange={(e) => setDocB(e.target.value)} aria-label="Open Sequence B">
            {order.map((id) => <option key={id} value={id}>{infos[id]?.name ?? id}</option>)}
          </select>
          <button
            type="button"
            className="sq-btn is-primary"
            disabled={busy || !docA || !docB || docA === docB}
            onClick={() => void diffOpenDocs(docA, docB)}
          >
            Compare Open
          </button>
        </>
      ) : null}
      {busy ? <span className="df-muted">Working…</span> : null}
    </div>
  );
}

function DiffTable() {
  const diff = useDiff((s) => s.diff)!;
  const busy = useDiff((s) => s.busy);
  const [view, setView] = useState<'visual' | 'table'>('visual');
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState<Record<DiffKind, boolean>>({
    added: true,
    removed: true,
    changed: true,
    moved: true,
  });

  const canWriteA = Boolean(diff.docIdA || diff.pathA);
  const canWriteB = Boolean(diff.docIdB || diff.pathB);
  const toggle = (k: DiffKind) => setEnabled((prev) => ({ ...prev, [k]: !prev[k] }));
  const c = diff.result.counts;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return diff.result.entries.filter((e) => {
      if (!enabled[e.kind]) return false;
      if (!q) return true;
      return e.label.toLowerCase().includes(q)
        || e.path.toLowerCase().includes(q)
        || e.aText.toLowerCase().includes(q)
        || e.bText.toLowerCase().includes(q);
    });
  }, [diff, enabled, query]);

  const mergeablePaths = rows.filter((e) => e.kind !== 'moved').map((e) => e.path);

  return (
    <>
      <div className="df-bar">
        <span className="df-title">{diff.title}</span>
        <span className="df-muted" data-testid="diff-counts">
          {diff.result.identical
            ? 'The files are the same.'
            : `${c.changed} changed, ${c.added} added, ${c.removed} removed, ${c.moved} moved`}
        </span>
        <span className="df-pills">
          {(['added', 'removed', 'changed', 'moved'] as DiffKind[]).map((k) => (
            <button
              key={k}
              type="button"
              className={`df-pill df-pill-${k}${enabled[k] ? ' is-on' : ''}`}
              title={`Toggle ${kindText[k].toLowerCase()} items`}
              onClick={() => toggle(k)}
            >
              {kindGlyph[k]} {c[k]}
            </button>
          ))}
        </span>
        <span className="grow" />
        {mergeablePaths.length > 0 && canWriteA ? (
          <button
            type="button"
            className="df-merge-btn"
            disabled={busy}
            title={`Apply all visible differences into ${diff.nameA}`}
            onClick={() => void applyDiffToSide(mergeablePaths, 'toA')}
          >
            ← Copy All to A
          </button>
        ) : null}
        {mergeablePaths.length > 0 && canWriteB ? (
          <button
            type="button"
            className="df-merge-btn"
            disabled={busy}
            title={`Apply all visible differences into ${diff.nameB}`}
            onClick={() => void applyDiffToSide(mergeablePaths, 'toB')}
          >
            Copy All to B →
          </button>
        ) : null}
        <input
          className="df-search"
          placeholder="Filter diff..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="df-switch" role="group" aria-label="Diff view mode">
          <button type="button" className={view === 'visual' ? 'on' : ''} onClick={() => setView('visual')}>Visual Diff</button>
          <button type="button" className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>Table</button>
        </span>
      </div>

      <div className="df-table">
        {rows.length ? (
          view === 'visual' ? (
            <div className="df-cards" data-testid="diff-table">
              {grouped<DiffEntry>(rows).map(([section, list]) => (
                <section key={section} className="df-section">
                  <div className="df-section-head">{section} ({list.length})</div>
                  {list.map((e) => (
                    <article key={e.path + e.kind} className={`df-card is-${e.kind}`} data-testid="diff-row">
                      <header className="df-card-head">
                        <span className={`df-card-badge df-kind-${e.kind}`}>{kindGlyph[e.kind]} {kindText[e.kind]}</span>
                        <span className="df-card-label" title={e.path}>{e.label}</span>
                        <span className="grow" />
                        {e.kind !== 'moved' && canWriteA ? (
                          <button
                            type="button"
                            className="df-merge-btn"
                            disabled={busy}
                            title={`Copy this value from ${diff.nameB} into ${diff.nameA}`}
                            onClick={() => void applyDiffToSide([e.path], 'toA')}
                          >
                            ← Copy to A
                          </button>
                        ) : null}
                        {e.kind !== 'moved' && canWriteB ? (
                          <button
                            type="button"
                            className="df-merge-btn"
                            disabled={busy}
                            title={`Copy this value from ${diff.nameA} into ${diff.nameB}`}
                            onClick={() => void applyDiffToSide([e.path], 'toB')}
                          >
                            Copy to B →
                          </button>
                        ) : null}
                      </header>
                      {e.kind === 'changed' ? (
                        <div className="df-split">
                          <div className="df-hunk is-del">
                            <span className="df-hunk-sign">−</span>
                            <span className="df-hunk-file">{diff.nameA}</span>
                            <pre className="df-hunk-code">{e.aText || '(empty)'}</pre>
                          </div>
                          <div className="df-hunk is-add">
                            <span className="df-hunk-sign">+</span>
                            <span className="df-hunk-file">{diff.nameB}</span>
                            <pre className="df-hunk-code">{e.bText || '(empty)'}</pre>
                          </div>
                        </div>
                      ) : e.kind === 'added' ? (
                        <div className="df-hunk is-add">
                          <span className="df-hunk-sign">+</span>
                          <span className="df-hunk-file">{diff.nameB}</span>
                          <pre className="df-hunk-code">{e.bText || '(added)'}</pre>
                        </div>
                      ) : e.kind === 'removed' ? (
                        <div className="df-hunk is-del">
                          <span className="df-hunk-sign">−</span>
                          <span className="df-hunk-file">{diff.nameA}</span>
                          <pre className="df-hunk-code">{e.aText || '(removed)'}</pre>
                        </div>
                      ) : (
                        <div className="df-hunk is-move">
                          <span className="df-hunk-sign">↕</span>
                          <span className="df-hunk-code">Position {e.aText} → {e.bText}</span>
                        </div>
                      )}
                    </article>
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <table data-testid="diff-table">
              <colgroup><col style={{ width: '30%' }} /><col style={{ width: '8%' }} /><col /><col /><col style={{ width: '150px' }} /></colgroup>
              <thead><tr><th>Item</th><th>Change</th><th title={diff.pathA ?? ''}>{diff.nameA}</th><th title={diff.pathB ?? ''}>{diff.nameB}</th><th>Merge</th></tr></thead>
              <tbody>
                {grouped<DiffEntry>(rows).map(([section, list]) => (
                  <Fragment key={section}>
                    <tr className="section"><td colSpan={5}>{section} ({list.length})</td></tr>
                    {list.map((e) => (
                      <tr key={e.path + e.kind} data-testid="diff-row">
                        <td className="item" title={e.label}>{e.label}</td>
                        <td className={`item df-kind-${e.kind}`}>{kindText[e.kind]}</td>
                        <td>{e.aText}</td>
                        <td>{e.bText}</td>
                        <td className="item">
                          {e.kind !== 'moved' ? (
                            <span className="df-res">
                              {canWriteA ? <button type="button" disabled={busy} onClick={() => void applyDiffToSide([e.path], 'toA')}>← A</button> : null}
                              {canWriteB ? <button type="button" disabled={busy} onClick={() => void applyDiffToSide([e.path], 'toB')}>B →</button> : null}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )
        ) : <div className="df-empty">No differences match the current filter.</div>}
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
  const { diff, merge } = useDiff();
  return (
    <div className="df" data-testid="diff-window">
      <OpenCompareBar />
      {merge ? <MergeTable /> : diff ? <DiffTable /> : <div className="df-empty">Select two open sequence files above, click Compare Two Files..., or compare three files to merge.</div>}
    </div>
  );
}
