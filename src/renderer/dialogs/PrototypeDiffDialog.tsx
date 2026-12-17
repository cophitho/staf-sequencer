// Module / Sequence Call Prototype Diff Resolver: compares the selected step's bound parameters against the
// target sequence's current Parameters container and lets the user synchronize mismatches in one click.
import { useMemo, useState } from 'react';
import type { ModuleParam } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import { applyOps } from '../settings/edit';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

export interface PrototypeDiffRow {
  name: string;
  state: 'added' | 'removed' | 'unchanged';
  targetKind?: string;
  currentExpr?: string;
}

export function diffModulePrototype(stepParams: ModuleParam[], targetParams: PropertyObject[]): PrototypeDiffRow[] {
  const byStep = new Map(stepParams.map((p) => [p.name.toLowerCase(), p]));
  const byTarget = new Map(targetParams.map((p) => [p.name.toLowerCase(), p]));
  const rows: PrototypeDiffRow[] = [];

  for (const tp of targetParams) {
    const sp = byStep.get(tp.name.toLowerCase());
    rows.push({
      name: tp.name,
      state: sp ? 'unchanged' : 'added',
      targetKind: tp.kind,
      currentExpr: sp?.valueExpr ?? '',
    });
  }
  for (const sp of stepParams) {
    if (!byTarget.has(sp.name.toLowerCase())) {
      rows.push({ name: sp.name, state: 'removed', currentExpr: sp.valueExpr });
    }
  }
  return rows;
}

function PrototypeDiffBody({ docId, close }: { docId: string; close(): void }) {
  const sel = useDocs((s) => s.selection);
  const doc = useDocs((s) => s.docs[docId]);
  const seq = doc?.sequences.find((s) => s.name === sel.sequence);
  const step = seq
    ? [...seq.setup, ...seq.main, ...seq.cleanup].find((s) => s.id === sel.stepIds[0])
    : undefined;

  const targetSeqName = step?.module?.entry ?? '';
  const targetSeq = doc?.sequences.find((s) => s.name === targetSeqName);

  const rows = useMemo(() => {
    if (!step?.module || !targetSeq) return [];
    return diffModulePrototype(step.module.params ?? [], targetSeq.parameters.fields ?? []);
  }, [step, targetSeq]);

  const [msg, setMsg] = useState('');

  if (!doc || !step) {
    return (
      <DialogFrame title="Resolve Prototype Differences" wide onCancel={close}>
        <div className="sqe-banner">Select a Sequence Call step first.</div>
      </DialogFrame>
    );
  }

  const hasDiffs = rows.some((r) => r.state !== 'unchanged');

  const syncPrototype = async () => {
    if (!step.module || !targetSeq) return;
    const oldByName = new Map((step.module.params ?? []).map((p) => [p.name.toLowerCase(), p]));
    const nextParams: ModuleParam[] = (targetSeq.parameters.fields ?? []).map((tp) => {
      const existing = oldByName.get(tp.name.toLowerCase());
      return existing ?? { name: tp.name, valueExpr: '', direction: 'inout', type: tp.kind, useDefault: true };
    });
    const ok = await applyOps(
      docId,
      [{ op: 'setModule', stepId: step.id, adapter: step.adapter, module: { ...step.module, params: nextParams } }],
      'Sync Module Prototype',
    );
    if (ok) close();
    else setMsg('Failed to update step parameters.');
  };

  return (
    <DialogFrame
      title="Resolve Differences Between Call and Prototype"
      subtitle={`Step "${step.name}" (${step.adapter})`}
      wide
      testId="prototype-diff-dialog"
      onOk={() => void syncPrototype()}
      okLabel="Synchronize Parameters"
      okDisabled={!targetSeq || !hasDiffs}
      onCancel={close}
    >
      {!targetSeq ? (
        <div className="sqe-banner">
          {step.adapter === 'Sequence'
            ? `Target sequence "${targetSeqName || '(unset)'}" was not found in the current file.`
            : 'Live prototype diff supports Sequence Call targets inside the active file. Use Step Settings > Module for external adapters.'}
        </div>
      ) : (
        <div className="sqe-grid">
          <div className="sqe-grid-head" style={{ gridTemplateColumns: '1.2fr 0.9fr 1fr 1fr' }}>
            <span>Parameter</span><span>Status</span><span>Declared Type</span><span>Current Binding</span>
          </div>
          {rows.map((r) => (
            <div key={r.name} className="sqe-grid-row" style={{ gridTemplateColumns: '1.2fr 0.9fr 1fr 1fr' }}>
              <span className="sqe-grid-c"><b>{r.name}</b></span>
              <span className="sqe-grid-c">{r.state === 'added' ? 'Missing in Call' : r.state === 'removed' ? 'Extra in Call' : 'Matches'}</span>
              <span className="sqe-grid-c">{r.targetKind ?? '--'}</span>
              <span className="sqe-grid-c">{r.currentExpr || '(default)'}</span>
            </div>
          ))}
          {!rows.length && <div className="sqe-grid-empty">No parameters declared on target sequence.</div>}
        </div>
      )}
      {msg && <div className="sqe-banner is-error">{msg}</div>}
    </DialogFrame>
  );
}

export function openPrototypeDiff(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <PrototypeDiffBody docId={id} close={() => api.close()} />).then(() => undefined);
}
