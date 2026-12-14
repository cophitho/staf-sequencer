// Find Results 1 and 2 panes (Task 46): File | Location | Value | Found In, the matched text with the hit
// marked, Goto / Find Previous / Find Next, and Replace Found Text, Skip to Next, Replace Value, Stop.
import { useState } from 'react';
import { Button, Empty, Grid, PaneTitle, type Column } from '../dialogs/ui';
import { gotoHit, replaceHits, step, stopSearch, useFind, type Hit } from './findStore';

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

function ResultsPane(props: { set: 0 | 1 }) {
  const rs = useFind((s) => s.sets[props.set]);
  const [replace, setReplace] = useState('');
  const columns: Column<Hit>[] = [
    { id: 'file', label: 'File', width: '0.7fr', render: (h) => <span title={h.file}>{base(h.file)}</span> },
    { id: 'loc', label: 'Location', width: '1.6fr', render: (h) => <span title={h.location}>{h.location}</span> },
    { id: 'val', label: 'Value', width: '1.4fr', render: (h) => <span title={h.value}>{h.value}</span> },
    { id: 'in', label: 'Found In', width: '0.6fr', render: (h) => h.foundIn },
  ];
  const cur = rs.hits[rs.cursor];
  const none = rs.hits.length ? false : 'There are no results.';
  const noCur = cur ? false : 'Select a result.';
  return (
    <div className="sqe-pane" data-testid={`find-results-${props.set + 1}`}>
      <PaneTitle actions={rs.searching ? <Button small onClick={stopSearch}>Stop</Button> : null}>{`Find Results ${props.set + 1}`}</PaneTitle>
      {rs.query ? (
        <div className="sqe-find">
          <div className="sqe-find-foot">
            <span className="sqe-muted">{rs.label}</span>
            <Button small onClick={() => cur && void gotoHit(cur)} disabled={noCur}>Goto</Button>
            <Button small onClick={() => step(props.set, -1)} disabled={none}>Find Previous</Button>
            <Button small onClick={() => step(props.set, 1)} disabled={none}>Find Next</Button>
          </div>
          <div className="sqe-find-list">
            <Grid columns={columns} rows={rs.hits} rowKey={(_h, i) => String(i)} selected={rs.cursor >= 0 ? String(rs.cursor) : null}
              onSelect={(k) => useFind.setState((s) => { const sets = [...s.sets] as typeof s.sets; sets[props.set] = { ...sets[props.set], cursor: Number(k) }; return { sets }; })}
              onDoubleClick={(h) => void gotoHit(h)} empty="No matches." />
          </div>
          <div className="sqe-find-text" aria-label="Matched text">
            {cur ? <>{cur.text.slice(0, cur.start)}<mark>{cur.text.slice(cur.start, cur.end)}</mark>{cur.text.slice(cur.end)}</> : <span className="sqe-muted">Select a result to see its text.</span>}
          </div>
          <div className="sqe-find-foot">
            <span className="sqe-field-label">Replace With</span>
            <input className="sqe-input" value={replace} onChange={(e) => setReplace(e.target.value)} aria-label="Replace With" />
            <Button small onClick={() => void replaceHits(props.set, replace, 'current').then(() => step(props.set, 1))} disabled={noCur || (cur && !cur.docId ? 'Open the file to replace in it.' : false)}>Replace Found Text</Button>
            <Button small onClick={() => step(props.set, 1)} disabled={none}>Skip to Next</Button>
            <Button small onClick={() => void replaceHits(props.set, replace, 'current', true)} disabled={noCur || (cur?.foundIn !== 'Value' ? 'Only values can be replaced whole.' : false)}>Replace Value</Button>
          </div>
          {rs.errors.length ? <div className="sqe-banner is-error">{rs.errors.length} file(s) could not be read: {rs.errors.slice(0, 3).map((e) => base(e.file)).join(', ')}</div> : null}
        </div>
      ) : <Empty>Use Find/Replace (Ctrl+F) or Find/Replace in Files to list matches here.</Empty>}
    </div>
  );
}

export function FindResults1() { return <ResultsPane set={0} />; }
export function FindResults2() { return <ResultsPane set={1} />; }
