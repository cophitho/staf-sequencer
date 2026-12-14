// Edit Paths in Files and Replace Text in All Paths dialog boxes (Task 46): every module and Path
// property path in the open files, whether it resolves, and edits that preview before they apply.
import { useEffect, useMemo, useState } from 'react';
import { applyPathChanges, collectPaths, previewReplaceInPaths, type PathChange, type PathRef } from '../../shared/find';
import { DialogFrame, openDialog, promptDialog } from '../dialogs/host';
import { Button, Check, Field, Grid, type Column } from '../dialogs/ui';
import { applyOps } from '../settings/edit';
import { openFilesNow } from '../settings/scope';

async function applyChanges(changes: PathChange[]): Promise<boolean> {
  const files = openFilesNow();
  let ok = true;
  for (const e of applyPathChanges(files, changes)) if (e.ops.length) ok = (await applyOps(e.docId, e.ops, 'Edit paths')) && ok;
  return ok;
}

const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

function EditPathsBody(props: { docId?: string; close(): void }) {
  const [tick, setTick] = useState(0);
  const refs = useMemo(() => { void tick; return collectPaths(openFilesNow().filter((f) => !props.docId || f.docId === props.docId)); }, [props.docId, tick]);
  const [status, setStatus] = useState<Record<string, string | null>>({});
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    const api = window.sq?.editor;
    if (!api) return;
    void Promise.all(refs.map(async (r) => [`${r.docId}|${r.location}`, (await api.pathStatus([r.value], dirOf(r.file)))[0]?.resolved ?? null] as const)).then((pairs) => setStatus(Object.fromEntries(pairs)));
  }, [refs]);
  const key = (r: PathRef) => `${r.docId}|${r.location}`;
  const cur = refs.find((r) => key(r) === sel);
  const columns: Column<PathRef>[] = [
    { id: 'path', label: 'Path', width: '1.4fr', render: (r) => <span title={r.value}>{r.value}</span> },
    { id: 'status', label: 'Status', width: '0.5fr', render: (r) => (status[key(r)] === undefined ? '' : status[key(r)] ? 'Found' : <span className="sqe-field-error">Not found</span>) },
    { id: 'file', label: 'File', width: '0.7fr', render: (r) => r.file.split(/[\\/]/).pop() },
    { id: 'loc', label: 'Location', width: '1.4fr', render: (r) => <span title={r.location}>{r.location}</span> },
  ];
  return (
    <DialogFrame title={props.docId ? 'Edit Paths' : 'Edit Paths in Files'} wide tall onCancel={props.close} testId="edit-paths"
      extraButtons={<>
        <Button disabled={cur ? false : 'Select a path.'} onClick={async () => {
          if (!cur) return;
          const v = await promptDialog('Edit Path', 'Path', cur.value);
          if (v !== undefined && v !== cur.value && (await applyChanges([{ ref: cur, before: cur.value, after: v }]))) setTick(tick + 1);
        }}>Edit...</Button>
        <Button disabled={cur ? false : 'Select a path.'} onClick={async () => {
          if (!cur) return;
          const r = await window.sq?.editor?.pickFiles({ title: 'Choose File', defaultPath: status[key(cur)] ?? undefined });
          if (r?.[0] && (await applyChanges([{ ref: cur, before: cur.value, after: r[0] }]))) setTick(tick + 1);
        }}>Browse...</Button>
        <Button onClick={async () => { if (await openReplaceInPaths(refs)) setTick(tick + 1); }} disabled={refs.length ? false : 'There are no paths.'}>Replace Text in All Paths...</Button>
      </>}>
      <p className="sqe-muted">{refs.length} path(s) in {props.docId ? 'this file' : 'the open files'}. Relative paths resolve against the file's folder, then the search directories.</p>
      <Grid columns={columns} rows={refs} rowKey={key} selected={sel} onSelect={setSel} empty="No module or Path properties in the open files." />
    </DialogFrame>
  );
}

export function openEditPaths(docId?: string): Promise<void> {
  return openDialog<void>((api) => <EditPathsBody docId={docId} close={() => api.close()} />).then(() => undefined);
}

function ReplaceBody(props: { refs: PathRef[]; close(r?: boolean): void }) {
  const [find, setFind] = useState('');
  const [rep, setRep] = useState('');
  const [mc, setMc] = useState(false);
  const preview = useMemo(() => previewReplaceInPaths(props.refs, find, rep, mc), [props.refs, find, rep, mc]);
  return (
    <DialogFrame title="Replace Text in All Paths" wide onOk={async () => props.close(await applyChanges(preview))} okLabel={`Replace ${preview.length}`} okDisabled={preview.length ? false : 'Nothing to replace.'} onCancel={() => props.close()} testId="replace-in-paths">
      <Field label="Find What"><input className="sqe-input" autoFocus value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find What" /></Field>
      <Field label="Replace With"><input className="sqe-input" value={rep} onChange={(e) => setRep(e.target.value)} aria-label="Replace With" /></Field>
      <Check label="Match Case" checked={mc} onChange={setMc} />
      <span className="sqe-field-label">Preview: nothing changes until you click Replace</span>
      <div className="sqe-change-list" data-testid="paths-preview">
        <div className="sqe-change sqe-change-head"><span>Location</span><span>Before</span><span>After</span></div>
        {preview.map((c, i) => <div key={i} className="sqe-change"><span className="sqe-change-loc">{c.ref.location}</span><code>{c.before}</code><code>{c.after}</code></div>)}
      </div>
    </DialogFrame>
  );
}

export function openReplaceInPaths(refs: PathRef[]): Promise<boolean> {
  return openDialog<boolean>((api) => <ReplaceBody refs={refs} close={api.close} />).then((r) => r === true);
}
