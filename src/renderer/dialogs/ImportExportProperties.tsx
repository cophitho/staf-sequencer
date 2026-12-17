// Tools > Import/Export Properties: exports/imports FileGlobals, sequence Locals/Parameters, and Step Limits.
import { useState } from 'react';
import { STEP_GROUPS } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';
import { applyOps } from '../settings/edit';
import { notify } from '../shell/store';
import { useCurrent } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Button, Field, Select } from './ui';

type Scope = 'fileGlobals' | 'locals' | 'parameters' | 'limits';

function ImportExportBody({ docId, close }: { docId: string; close(): void }) {
  const { doc, info, seq } = useCurrent();
  const [scope, setScope] = useState<Scope>('limits');
  const [status, setStatus] = useState('');

  if (!doc) return null;

  const exportJson = async () => {
    let payload: unknown;
    let fileBase = (info?.name ?? 'sequence').replace(/\.seq$/i, '');
    if (scope === 'fileGlobals') {
      payload = { kind: 'fileGlobals', tree: doc.fileGlobals };
      fileBase += '_fileGlobals.json';
    } else if (scope === 'locals' && seq) {
      payload = { kind: 'locals', sequence: seq.name, tree: seq.locals };
      fileBase += `_${seq.name}_locals.json`;
    } else if (scope === 'parameters' && seq) {
      payload = { kind: 'parameters', sequence: seq.name, tree: seq.parameters };
      fileBase += `_${seq.name}_parameters.json`;
    } else if (seq) {
      const limits = STEP_GROUPS.flatMap((g) => {
        const arr = g === 'Setup' ? seq.setup : g === 'Main' ? seq.main : seq.cleanup;
        return arr.map((st) => {
          const lim = st.props.fields?.find((f) => f.name === 'Limits');
          const comp = st.props.fields?.find((f) => f.name === 'Comp');
          return lim || comp ? { stepId: st.id, stepName: st.name, group: g, limits: lim, comp: comp?.value } : null;
        }).filter(Boolean);
      });
      payload = { kind: 'limits', sequence: seq.name, limits };
      fileBase += `_${seq.name}_limits.json`;
    }
    const r = await window.sq.editor.exportItems(payload, fileBase);
    if (r.ok) setStatus(`Exported ${fileBase}.`);
    else if (r.error) setStatus(r.error);
  };

  const exportCsvLimits = async () => {
    if (!seq) return;
    const rows = [['StepName', 'Group', 'Comp', 'Low', 'High'].join(',')];
    for (const g of STEP_GROUPS) {
      const arr = g === 'Setup' ? seq.setup : g === 'Main' ? seq.main : seq.cleanup;
      for (const st of arr) {
        const lim = st.props.fields?.find((f) => f.name === 'Limits');
        const low = lim?.fields?.find((f) => f.name === 'Low')?.value ?? '';
        const high = lim?.fields?.find((f) => f.name === 'High')?.value ?? '';
        const comp = st.props.fields?.find((f) => f.name === 'Comp')?.value ?? '';
        if (lim) rows.push([`"${st.name.replace(/"/g, '""')}"`, g, comp, low, high].join(','));
      }
    }
    await window.sq.editor.copyText(rows.join('\n'));
    setStatus(`Copied ${rows.length - 1} step limits as CSV to clipboard.`);
  };

  const importJson = async () => {
    const raw = await window.sq.editor.importItems() as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return;
    const ops: SeqEditOp[] = [];
    if (raw.kind === 'fileGlobals' && raw.tree) {
      ops.push({ op: 'replaceProperty', target: { tree: 'fileGlobals' }, path: '', prop: raw.tree as PropertyObject });
    } else if ((raw.kind === 'locals' || raw.kind === 'parameters') && raw.tree && seq) {
      const target: PropTarget = raw.kind === 'locals' ? { tree: 'locals', seq: seq.name } : { tree: 'parameters', seq: seq.name };
      ops.push({ op: 'replaceProperty', target, path: '', prop: raw.tree as PropertyObject });
    } else if (raw.kind === 'limits' && Array.isArray(raw.limits) && seq) {
      const all = [...seq.setup, ...seq.main, ...seq.cleanup];
      for (const item of raw.limits as { stepId?: string; stepName?: string; limits?: PropertyObject; comp?: string }[]) {
        const st = all.find((s) => s.id === item.stepId) ?? all.find((s) => s.name === item.stepName);
        if (!st) continue;
        if (item.limits) ops.push({ op: 'replaceProperty', target: { tree: 'step', stepId: st.id }, path: 'Limits', prop: item.limits });
        if (item.comp !== undefined) ops.push({ op: 'setValue', target: { tree: 'step', stepId: st.id }, path: 'Comp', value: String(item.comp) });
      }
    } else {
      notify('Unrecognized properties export file.');
      return;
    }
    if (!ops.length) { setStatus('No matching properties found to import.'); return; }
    if (await applyOps(docId, ops, 'Import Properties')) setStatus(`Imported ${ops.length} property change(s) (Undo supported).`);
  };

  return (
    <DialogFrame
      title="Import / Export Properties"
      subtitle={`File: ${info?.name ?? 'Untitled'}${seq ? ` · Sequence: ${seq.name}` : ''}`}
      icon="stepPropertyLoader"
      wide
      onCancel={close}
      testId="import-export-props"
    >
      <Field label="Property Scope">
        <Select<Scope>
          value={scope}
          onChange={setScope}
          options={[
            { value: 'limits', label: 'Step Limits (Numeric / Multiple Numeric)' },
            { value: 'fileGlobals', label: 'File Globals' },
            { value: 'locals', label: `Sequence Locals (${seq?.name ?? 'none'})` },
            { value: 'parameters', label: `Sequence Parameters (${seq?.name ?? 'none'})` },
          ]}
        />
      </Field>

      <div className="sqe-inline">
        <Button primary onClick={() => void exportJson()}>Export JSON...</Button>
        {scope === 'limits' ? <Button onClick={() => void exportCsvLimits()}>Copy Limits CSV</Button> : null}
        <Button onClick={() => void importJson()}>Import JSON...</Button>
      </div>

      {status ? <div className="sqe-banner">{status}</div> : null}
    </DialogFrame>
  );
}

export function openImportExportProperties(): Promise<void> {
  return openDialog<void>((api) => <ImportExportDialogHost close={() => api.close()} />).then(() => undefined);
}

function ImportExportDialogHost({ close }: { close(): void }) {
  const { docId } = useCurrent();
  if (!docId) return <DialogFrame title="Import / Export Properties" onCancel={close}><p>Open a sequence file first.</p></DialogFrame>;
  return <ImportExportBody docId={docId} close={close} />;
}
