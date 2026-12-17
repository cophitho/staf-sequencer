// Configure Additional Results on the selected step (name, expression, includeInReport, isMeasurement).
import { useState } from 'react';
import type { StepSettings } from '../../shared/model/doc';
import { applyOps } from '../settings/edit';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

type AdditionalItem = StepSettings['additionalResults'][number];

const PRESETS: { label: string; item: AdditionalItem }[] = [
  { label: 'Step Total Time', item: { name: 'TotalTime', valueExpr: 'Step.Result.TS.TotalTime', includeInReport: true, isMeasurement: true } },
  { label: 'UUT Serial Number', item: { name: 'UUT_Serial', valueExpr: 'RunState.Root.Locals.UUT.SerialNumber', includeInReport: true } },
  { label: 'Station ID', item: { name: 'StationId', valueExpr: 'StationGlobals.StationId', includeInReport: true } },
  { label: 'Operator Login', item: { name: 'Operator', valueExpr: 'RunState.Engine.CurrentUser.LoginName', includeInReport: true } },
];

function AdditionalResultsBody({ docId, close }: { docId: string; close(): void }) {
  const sel = useDocs((s) => s.selection);
  const doc = useDocs((s) => s.docs[docId]);
  const seq = doc?.sequences.find((s) => s.name === sel.sequence);
  const step = seq ? [...seq.setup, ...seq.main, ...seq.cleanup].find((s) => s.id === sel.stepIds[0]) : undefined;

  const [items, setItems] = useState<AdditionalItem[]>(() => structuredClone(step?.settings.additionalResults ?? []));

  if (!doc || !step) {
    return (
      <DialogFrame title="Configure Additional Results" wide onCancel={close}>
        <div className="sqe-banner">Select a step first to configure Additional Results.</div>
      </DialogFrame>
    );
  }

  const addItem = (preset?: AdditionalItem) => {
    setItems([
      ...items,
      preset ? { ...preset } : { name: `Result${items.length + 1}`, valueExpr: '""', includeInReport: true, isMeasurement: false },
    ]);
  };

  const patch = (i: number, p: Partial<AdditionalItem>) => {
    setItems(items.map((x, idx) => (idx === i ? { ...x, ...p } : x)));
  };

  const remove = (i: number) => setItems(items.filter((_, idx) => idx !== i));

  const save = async () => {
    const clean = items.filter((x) => x.name.trim() && x.valueExpr.trim());
    const ok = await applyOps(docId, [{ op: 'setStepSettings', stepId: step.id, settings: { additionalResults: clean } }], 'Edit Additional Results');
    if (ok) close();
  };

  return (
    <DialogFrame
      title="Additional Results Configuration"
      subtitle={`Step "${step.name}" — Log extra expressions to ResultList, Reports, and Database`}
      wide
      testId="additional-results-dialog"
      onOk={() => void save()}
      okLabel="OK"
      onCancel={close}
    >
      <div className="sqe-inline">
        <Button onClick={() => addItem()}>+ Add Custom Result</Button>
        {PRESETS.map((p) => (
          <Button key={p.label} onClick={() => addItem(p.item)}>+ {p.label}</Button>
        ))}
      </div>

      <div className="sqe-grid">
        <div className="sqe-grid-head" style={{ gridTemplateColumns: '1fr 1.6fr 0.6fr 0.6fr 0.5fr' }}>
          <span>Result Name</span><span>Value Expression</span><span>Report</span><span>Meas</span><span />
        </div>
        {items.map((it, i) => (
          <div key={i} className="sqe-grid-row" style={{ gridTemplateColumns: '1fr 1.6fr 0.6fr 0.6fr 0.5fr' }}>
            <input className="sqe-input" value={it.name} onChange={(e) => patch(i, { name: e.target.value })} />
            <input className="sqe-input is-mono" value={it.valueExpr} onChange={(e) => patch(i, { valueExpr: e.target.value })} />
            <input type="checkbox" checked={it.includeInReport !== false} onChange={(e) => patch(i, { includeInReport: e.target.checked })} />
            <input type="checkbox" checked={!!it.isMeasurement} onChange={(e) => patch(i, { isMeasurement: e.target.checked })} />
            <Button onClick={() => remove(i)}>×</Button>
          </div>
        ))}
        {!items.length && <div className="sqe-grid-empty">No additional results configured on this step.</div>}
      </div>
    </DialogFrame>
  );
}

export function openAdditionalResults(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <AdditionalResultsBody docId={id} close={() => api.close()} />).then(() => undefined);
}
