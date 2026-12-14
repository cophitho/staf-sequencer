// Use Unique Ids dialog box: asked when a step is inserted into an expression and the station
// preference Specify Steps in Expression is Ask. Also "Use Unique IDs" for a whole file (Task 46).
import { useState } from 'react';
import { planUseUniqueIds } from '../../shared/find/rename';
import { applyOps } from '../settings/edit';
import { openFilesNow } from '../settings/scope';
import { DialogFrame, openDialog } from './host';
import { Field, Select } from './ui';

export type StepRefPref = 'ask' | 'id' | 'name';

export function askUseUniqueIds(): Promise<{ useIds: boolean; remember: StepRefPref } | undefined> {
  return openDialog<{ useIds: boolean; remember: StepRefPref }>((api) => <AskBody close={api.close} />);
}

function AskBody(props: { close(r?: { useIds: boolean; remember: StepRefPref }): void }) {
  const [remember, setRemember] = useState<StepRefPref>('ask');
  return (
    <DialogFrame title="Use Unique Ids" okLabel="Yes" onOk={() => props.close({ useIds: true, remember })} onCancel={() => props.close()}
      extraButtons={<button type="button" className="sqe-btn" onClick={() => props.close({ useIds: false, remember })}>No</button>}>
      <p className="sqe-dialog-text">Specify the step by its unique ID instead of its name? Unique IDs keep working after the step is renamed.</p>
      <Field label="Specify Steps in Expressions">
        <Select<StepRefPref> value={remember} onChange={setRemember} options={[{ value: 'ask', label: 'Ask' }, { value: 'id', label: 'By Unique Step ID' }, { value: 'name', label: 'By Step Name' }]} />
      </Field>
    </DialogFrame>
  );
}

/** Converts every step-name lookup in the current file to unique ids, after showing what changes. */
export async function useUniqueIdsInFile(docId: string): Promise<void> {
  const file = openFilesNow().find((f) => f.docId === docId);
  if (!file) return;
  const plan = planUseUniqueIds(file);
  const ok = await openDialog<boolean>((api) => (
    <DialogFrame title="Use Unique IDs" okLabel="Apply" okDisabled={plan.changes.length === 0 ? 'No step names are referenced in expressions.' : false} onOk={() => api.close(true)} onCancel={() => api.close(false)} wide>
      <p className="sqe-dialog-text">{plan.changes.length} expression(s) refer to steps by name.</p>
      <div className="sqe-change-list">
        {plan.changes.map((c, i) => <div key={i} className="sqe-change"><span className="sqe-change-loc">{c.location}</span><code>{c.before}</code><code>{c.after}</code></div>)}
      </div>
    </DialogFrame>
  ));
  if (ok) for (const e of plan.edits) await applyOps(e.docId, e.ops, 'Use Unique IDs');
}
