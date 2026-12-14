// Find/Replace and Find/Replace in Files dialog boxes (Task 46). Find All lists matches in a Find Results
// pane; Replace All changes every match in open files (one undo entry per file); Find Next walks them.
import { useState } from 'react';
import { defaultFindQuery, type FindQuery } from '../../shared/find';
import { confirmDialog, DialogFrame, openDialog } from '../dialogs/host';
import { Button, Check, Field, Select } from '../dialogs/ui';
import { allFiles } from '../workspace/wsOps';
import { useWorkspace } from '../workspace/WorkspacePane';
import { findInFiles, findOpen, replaceHits, step, useFind, type SearchScope } from './findStore';

let lastQuery: FindQuery = defaultFindQuery();
const history: string[] = [];

async function showResults(set: 0 | 1): Promise<void> {
  try { (await import('../shell/dock')).dock.openPanel(set === 0 ? 'editor.findResults1' : 'editor.findResults2'); } catch { /* no shell */ }
}

function QueryOptions(props: { q: FindQuery; set(q: FindQuery): void }) {
  const { q, set } = props;
  const el = q.elements, ob = q.objects;
  return (
    <>
      <div className="sqe-form-row">
        <Check label="Match Case" checked={q.matchCase} onChange={(v) => set({ ...q, matchCase: v })} />
        <Check label="Whole Word" checked={q.wholeWord} onChange={(v) => set({ ...q, wholeWord: v })} />
        <Check label="Use Regular Expression" checked={q.regex} onChange={(v) => set({ ...q, regex: v })} />
      </div>
      <div className="sqe-dialog-cols">
        <div className="sqe-group-box">
          <b>Element Types to Search</b>
          <Check label="Names" checked={el.names} onChange={(v) => set({ ...q, elements: { ...el, names: v } })} />
          <Check label="Comments" checked={el.comments} onChange={(v) => set({ ...q, elements: { ...el, comments: v } })} />
          <Check label="Type Names" checked={el.typeNames} onChange={(v) => set({ ...q, elements: { ...el, typeNames: v } })} />
          <Check label="String Values (incl. expressions)" checked={el.values.string} onChange={(v) => set({ ...q, elements: { ...el, values: { ...el.values, string: v } } })} />
          <Check label="Numeric Values" checked={el.values.number} onChange={(v) => set({ ...q, elements: { ...el, values: { ...el.values, number: v } } })} />
          <Check label="Boolean Values" checked={el.values.boolean} onChange={(v) => set({ ...q, elements: { ...el, values: { ...el.values, boolean: v } } })} />
        </div>
        <div className="sqe-group-box">
          <b>Limit Search To</b>
          <Check label="Locals" checked={ob.locals} onChange={(v) => set({ ...q, objects: { ...ob, locals: v } })} />
          <Check label="Parameters" checked={ob.parameters} onChange={(v) => set({ ...q, objects: { ...ob, parameters: v } })} />
          <Check label="File Globals" checked={ob.fileGlobals} onChange={(v) => set({ ...q, objects: { ...ob, fileGlobals: v } })} />
          <Check label="Step Custom Properties" checked={ob.stepCustom} onChange={(v) => set({ ...q, objects: { ...ob, stepCustom: v } })} />
          <Check label="Step Module Settings" checked={ob.stepModule} onChange={(v) => set({ ...q, objects: { ...ob, stepModule: v } })} />
          <Check label="Step Built-in Settings" checked={ob.stepBuiltIn} onChange={(v) => set({ ...q, objects: { ...ob, stepBuiltIn: v } })} />
          <Check label="Types" checked={ob.types} onChange={(v) => set({ ...q, objects: { ...ob, types: v } })} />
          <Check label="Sequence and File Properties" checked={ob.builtIns} onChange={(v) => set({ ...q, objects: { ...ob, builtIns: v } })} />
        </div>
      </div>
      <Field label="Only in Objects Named"><input className="sqe-input" value={q.withinNames ?? ''} onChange={(e) => set({ ...q, withinNames: e.target.value })} placeholder="Any" /></Field>
      <Field label="Only in Instances of Type"><input className="sqe-input" value={q.withinType ?? ''} onChange={(e) => set({ ...q, withinType: e.target.value })} placeholder="Any" /></Field>
    </>
  );
}

function FindBody(props: { inFiles: boolean; close(): void }) {
  const [q, setQ] = useState<FindQuery>(lastQuery);
  const [replace, setReplace] = useState('');
  const [scope, setScope] = useState<SearchScope>(useFind.getState().sets[0].query ? 'file' : 'file');
  const [set, setSet] = useState<0 | 1>(0);
  const [lookIn, setLookIn] = useState<'open' | 'dir' | 'workspace'>('open');
  const [dir, setDir] = useState('');
  const [recursive, setRecursive] = useState(true);
  const remember = () => { lastQuery = q; if (q.text && !history.includes(q.text)) history.unshift(q.text); history.splice(10); };
  const noText = q.text ? false : 'Enter text to find.';
  const findAll = async () => {
    remember();
    if (!props.inFiles) findOpen(q, scope, set);
    else if (lookIn === 'open') findOpen(q, 'openFiles', set);
    else if (lookIn === 'workspace') await findInFiles(q, { files: useWorkspace.getState().doc ? allFiles(useWorkspace.getState().doc!) : [] }, set);
    else await findInFiles(q, { dir, recursive }, set);
    await showResults(set);
    props.close();
  };
  const replaceAll = async () => {
    remember();
    const hits = props.inFiles ? findOpen(q, 'openFiles', set) : findOpen(q, scope, set);
    if (!hits.length) return;
    if (!(await confirmDialog('Replace All', `Replace ${hits.length} match(es) of "${q.text}" with "${replace}"? Each file gets one undo entry.`, 'Replace All'))) return;
    await replaceHits(set, replace, 'all');
    await showResults(set);
    props.close();
  };
  return (
    <DialogFrame title={props.inFiles ? 'Find/Replace in Files' : 'Find/Replace'} wide onCancel={props.close} testId={props.inFiles ? 'find-in-files' : 'find-replace'}
      extraButtons={<>
        <Button primary onClick={() => void findAll()} disabled={noText || (props.inFiles && lookIn === 'dir' && !dir ? 'Choose a folder.' : false)}>Find All</Button>
        {!props.inFiles ? <Button onClick={() => { remember(); if (findOpen(q, scope, set).length) step(set, 1); }} disabled={noText}>Find Next</Button> : null}
        <Button onClick={() => void replaceAll()} disabled={noText}>Replace All</Button>
      </>}>
      <Field label="Find What">
        <input className="sqe-input" autoFocus list="sqe-find-history" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && q.text) void findAll(); }} aria-label="Find What" />
        <datalist id="sqe-find-history">{history.map((h) => <option key={h} value={h} />)}</datalist>
      </Field>
      <Field label="Replace With"><input className="sqe-input" value={replace} onChange={(e) => setReplace(e.target.value)} aria-label="Replace With" placeholder={q.regex ? 'Use $1 for groups' : ''} /></Field>
      {props.inFiles ? (
        <>
          <Field label="Look In">
            <Select<'open' | 'dir' | 'workspace'> value={lookIn} onChange={setLookIn} options={[{ value: 'open', label: 'All open sequence files' }, { value: 'workspace', label: 'Files in the workspace' }, { value: 'dir', label: 'A folder' }]} />
          </Field>
          {lookIn === 'dir' ? (
            <Field label="Folder">
              <span className="sqe-inline">
                <input className="sqe-input" value={dir} onChange={(e) => setDir(e.target.value)} aria-label="Folder" />
                <Button small onClick={async () => { const r = await window.sq?.editor?.pickFiles({ directory: true, title: 'Find in Folder' }); if (r?.[0]) setDir(r[0]); }}>...</Button>
                <Check label="Include subfolders" checked={recursive} onChange={setRecursive} />
              </span>
            </Field>
          ) : null}
        </>
      ) : (
        <Field label="Search In">
          <Select<SearchScope> value={scope} onChange={setScope} options={[{ value: 'selectedSteps', label: 'Selected steps' }, { value: 'sequence', label: 'Current sequence' }, { value: 'file', label: 'Current file' }, { value: 'openFiles', label: 'All open files' }]} />
        </Field>
      )}
      <QueryOptions q={q} set={setQ} />
      <Field label="Show Results In"><Select value={String(set)} onChange={(v) => setSet(v === '1' ? 1 : 0)} options={[{ value: '0', label: 'Find Results 1' }, { value: '1', label: 'Find Results 2' }]} /></Field>
    </DialogFrame>
  );
}

export function openFindReplace(): Promise<void> {
  return openDialog<void>((api) => <FindBody inFiles={false} close={() => api.close()} />).then(() => undefined);
}

export function openFindInFiles(): Promise<void> {
  return openDialog<void>((api) => <FindBody inFiles close={() => api.close()} />).then(() => undefined);
}
