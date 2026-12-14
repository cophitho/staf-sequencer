// Smart Rename dialog box: renames a variable, sequence or step and updates every reference in the open
// files, with a preview of each change before anything is applied.
import { useMemo, useState } from 'react';
import { planSequenceRename, planStepRename, planVariableRename, type OpenFile, type RenamePlan, type VariableRoot } from '../../shared/find';
import { applyOps } from '../settings/edit';
import { openFilesNow } from '../settings/scope';
import { saveStation, useStation } from '../variables/stationStore';
import { applyToStationGlobals, isValidName } from '../variables/varOps';
import { DialogFrame, openDialog } from './host';
import { Check, Field } from './ui';

export type RenameSubject =
  | { kind: 'variable'; docId: string; root: VariableRoot; seq: string | null; path: string }
  | { kind: 'sequence'; docId: string; name: string }
  | { kind: 'step'; docId: string; stepId: string; name: string };

export function currentName(s: RenameSubject): string {
  return s.kind === 'variable' ? s.path.split('.').pop()! : s.name;
}

export function planRename(files: OpenFile[], s: RenameSubject, newName: string, opts: { processComments: boolean; processStrings: boolean }): RenamePlan {
  switch (s.kind) {
    case 'variable': return planVariableRename(files, s.docId, s.root, s.seq, s.path, newName, opts);
    case 'sequence': return planSequenceRename(files, s.docId, s.name, newName);
    case 'step': return planStepRename(files, s.docId, s.stepId, newName);
  }
}

/** Applies a plan file by file; each file gets one undo entry. */
export async function applyRenamePlan(plan: RenamePlan, s: RenameSubject, newName: string): Promise<boolean> {
  let ok = true;
  for (const e of plan.edits) if (e.ops.length) ok = (await applyOps(e.docId, e.ops, `Rename ${currentName(s)} to ${newName}`)) && ok;
  if (s.kind === 'variable' && s.root === 'StationGlobals') {
    const st = useStation.getState().station;
    const next = applyToStationGlobals(st, [{ op: 'renameProperty', target: { tree: 'fileGlobals' }, path: s.path, newName }]);
    ok = (await saveStation(next)) === null && ok;
  }
  return ok;
}

export function openSmartRename(subject: RenameSubject, initialName?: string): Promise<boolean> {
  return openDialog<boolean>((api) => <Body subject={subject} initial={initialName ?? currentName(subject)} close={api.close} />).then((r) => r === true);
}

function Body(props: { subject: RenameSubject; initial: string; close(r?: boolean): void }) {
  const s = props.subject;
  const [name, setName] = useState(props.initial);
  const [processComments, setComments] = useState(false);
  const [processStrings, setStrings] = useState(false);
  const files = useMemo(() => openFilesNow(), []);
  const old = currentName(s);
  const err = s.kind === 'step' ? (name.trim() ? null : 'Enter a name.') : !isValidName(name) ? 'Names start with a letter or underscore and use letters, digits and underscores.' : null;
  const plan = useMemo(() => (err || name === old ? null : planRename(files, s, name, { processComments, processStrings })), [files, s, name, old, err, processComments, processStrings]);
  const rootLabel = s.kind === 'variable' ? s.root : s.kind === 'sequence' ? 'Sequence' : 'Step';
  return (
    <DialogFrame title="Smart Rename" wide onOk={async () => { if (plan) props.close(await applyRenamePlan(plan, s, name)); }} okDisabled={err ?? (name === old ? 'Enter a different name.' : false)} onCancel={() => props.close()} testId="smart-rename">
      <Field label="Variable Root"><span className="sqe-readonly">{rootLabel}</span></Field>
      <Field label="Current Name"><span className="sqe-readonly">{s.kind === 'variable' ? `${s.root}.${s.path}` : old}</span></Field>
      <Field label="New Name">
        <input className="sqe-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="New Name" />
        {err ? <span className="sqe-field-error">{err}</span> : null}
      </Field>
      {s.kind === 'variable' ? (
        <div className="sqe-form-row">
          <Check label="Process Comments" checked={processComments} onChange={setComments} />
          <Check label="Process String Literals" checked={processStrings} onChange={setStrings} />
        </div>
      ) : null}
      <span className="sqe-field-label">Preview ({plan?.changes.length ?? 0} changes)</span>
      <div className="sqe-change-list" data-testid="rename-preview">
        <div className="sqe-change sqe-change-head"><span>Location</span><span>Before</span><span>After</span></div>
        {(plan?.changes ?? []).map((c, i) => (
          <div key={i} className="sqe-change">
            <span className="sqe-change-loc" title={`${c.file}: ${c.location}`}>{c.file}: {c.location}</span>
            <code title={c.before}>{c.before}</code>
            <code title={c.after}>{c.after}</code>
          </div>
        ))}
      </div>
    </DialogFrame>
  );
}
