// Attributes dialog box: name/value attributes on a property, parameter or step.
import { useState } from 'react';
import { DialogFrame, openDialog } from './host';
import { Button, CommitInput } from './ui';

export function openAttributesDialog(title: string, initial: Record<string, string>): Promise<Record<string, string> | undefined> {
  return openDialog<Record<string, string>>((api) => <Body title={title} initial={initial} close={api.close} />);
}

function Body(props: { title: string; initial: Record<string, string>; close(r?: Record<string, string>): void }) {
  const [rows, setRows] = useState<[string, string][]>(() => Object.entries(props.initial));
  const valid = rows.every(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) && new Set(rows.map(([k]) => k.toLowerCase())).size === rows.length;
  return (
    <DialogFrame title={props.title} onOk={() => props.close(Object.fromEntries(rows))} okDisabled={valid ? false : 'Attribute names must be unique identifiers.'} onCancel={() => props.close()}
      extraButtons={<Button onClick={() => setRows([...rows, [`Attribute${rows.length}`, '']])}>Add</Button>}>
      <div className="sqe-kv">
        <div className="sqe-kv-head"><span>Name</span><span>Value</span><span /></div>
        {rows.map(([k, v], i) => (
          <div key={i} className="sqe-kv-row">
            <CommitInput value={k} ariaLabel="Attribute name" onCommit={(nk) => setRows(rows.map((r, j) => (j === i ? [nk, r[1]] : r)))} />
            <CommitInput value={v} ariaLabel="Attribute value" onCommit={(nv) => setRows(rows.map((r, j) => (j === i ? [r[0], nv] : r)))} />
            <Button small onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        {rows.length === 0 ? <p className="sqe-muted">No attributes.</p> : null}
      </div>
    </DialogFrame>
  );
}
