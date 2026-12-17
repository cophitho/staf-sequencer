// Edit > Sequence File Callbacks: inspect and override Process Model callbacks and Engine callbacks.
import { useEffect, useMemo, useState } from 'react';
import {
  ENGINE_CALLBACK_CATALOG, buildCallbackOverrideSequence, type CallbackInfo,
} from '../../shared/model/process-model';
import { applyOps } from '../settings/edit';
import { useDocs } from '../store/docs';
import { refreshActiveModel, useStation } from '../variables/stationStore';
import { confirmDialog, DialogFrame, openDialog } from './host';
import { Button, cx } from './ui';

const FALLBACK_MODEL_CALLBACKS: CallbackInfo[] = [
  { name: 'PreUUTLoop', category: 'model', description: 'Runs once before the UUT loop begins in Test UUTs.', params: [], hasDefaultSteps: false },
  { name: 'PreUUT', category: 'model', description: 'Prompt or identify the next UUT before testing starts.', params: [{ name: 'UUT', kind: 'Container', typeName: 'UUT' }, { name: 'ContinueTesting', kind: 'Boolean' }], hasDefaultSteps: true },
  { name: 'PostUUT', category: 'model', description: 'Runs after UUT testing completes.', params: [{ name: 'UUT', kind: 'Container', typeName: 'UUT' }], hasDefaultSteps: true },
  { name: 'PostUUTLoop', category: 'model', description: 'Runs once after the UUT loop exits.', params: [], hasDefaultSteps: false },
  { name: 'PreMainSequence', category: 'model', description: 'Runs immediately before MainSequence for every UUT.', params: [], hasDefaultSteps: false },
  { name: 'PostMainSequence', category: 'model', description: 'Runs immediately after MainSequence for every UUT.', params: [], hasDefaultSteps: false },
  { name: 'ProcessSetup', category: 'model', description: 'Runs once at the start of an execution.', params: [], hasDefaultSteps: false },
  { name: 'ProcessCleanup', category: 'model', description: 'Runs once in the model Cleanup group.', params: [], hasDefaultSteps: false },
  { name: 'ReportOptions', category: 'model', description: 'Overrides report options dynamically.', params: [], hasDefaultSteps: false },
  { name: 'DatabaseOptions', category: 'model', description: 'Overrides database logging options dynamically.', params: [], hasDefaultSteps: false },
  { name: 'ModelOptions', category: 'model', description: 'Overrides process model options at execution start.', params: [{ name: 'ModelOptions', kind: 'Container', typeName: 'ModelOptions' }], hasDefaultSteps: false },
];

const LEGACY_REPORT_CALLBACKS = new Set([
  'ReportOptions', 'DatabaseOptions', 'TestReport', 'ModifyReportHeader', 'ModifyReportEntry', 'ModifyReportFooter', 'GetReportFilePath', 'LogToDatabase',
]);

function CallbacksBody(props: { docId: string; close(): void }) {
  const doc = useDocs((s) => s.docs[props.docId]);
  const activeModel = useStation((s) => s.activeModel);
  const [filter, setFilter] = useState<'all' | 'model' | 'engine'>('all');
  const [search, setSearch] = useState('');
  const [selectedName, setSelectedName] = useState<string>('PreUUT');

  useEffect(() => {
    if (!activeModel && doc) void refreshActiveModel(doc.modelOption);
  }, [activeModel, doc]);

  const allCallbacks = useMemo(() => {
    const modelCbs = (activeModel?.callbacks.length ? activeModel.callbacks : FALLBACK_MODEL_CALLBACKS)
      .filter((c) => c.name !== 'MainSequence');
    const seen = new Set(modelCbs.map((c) => c.name));
    const engCbs = ENGINE_CALLBACK_CATALOG.filter((c) => !seen.has(c.name));
    return [...modelCbs, ...engCbs];
  }, [activeModel]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCallbacks.filter((c) => {
      if (filter !== 'all' && c.category !== filter) return false;
      if (q && !`${c.name} ${c.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allCallbacks, filter, search]);

  if (!doc) return null;
  const existingNames = new Set(doc.sequences.map((s) => s.name));
  const selected = visible.find((c) => c.name === selectedName) ?? visible[0] ?? allCallbacks[0];
  const isOverridden = selected ? existingNames.has(selected.name) : false;

  const addOverride = async (goToAfter: boolean) => {
    if (!selected || existingNames.has(selected.name)) return;
    const seq = buildCallbackOverrideSequence(selected);
    const ok = await applyOps(props.docId, [{ op: 'overrideCallback', name: selected.name, sequence: seq }], `Override ${selected.name}`);
    if (ok) {
      useDocs.getState().select({ docId: props.docId, sequence: selected.name, stepIds: [] });
      if (goToAfter) props.close();
    }
  };

  const removeOverride = async () => {
    if (!selected || !existingNames.has(selected.name)) return;
    const yes = await confirmDialog('Remove Callback Override', `Delete the overridden sequence "${selected.name}" from this file?`, 'Delete');
    if (!yes) return;
    if (await applyOps(props.docId, [{ op: 'deleteSequence', name: selected.name }], `Remove ${selected.name}`)) {
      const next = useDocs.getState().docs[props.docId]?.sequences[0]?.name ?? null;
      if (useDocs.getState().selection.sequence === selected.name) {
        useDocs.getState().select({ docId: props.docId, sequence: next, stepIds: [] });
      }
    }
  };

  const gotoSeq = () => {
    if (!selected || !existingNames.has(selected.name)) return;
    useDocs.getState().select({ docId: props.docId, sequence: selected.name, stepIds: [] });
    props.close();
  };

  return (
    <DialogFrame
      title="Sequence File Callbacks"
      subtitle={`Model: ${activeModel?.displayName ?? 'Sequential Model'} · ${existingNames.size} sequences in file`}
      icon="stepSequenceCall"
      wide
      tall
      onCancel={props.close}
      testId="seq-callbacks-dialog"
    >
      <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
        <div className="sqe-inline">
          <Button small primary={filter === 'all'} onClick={() => setFilter('all')}>All ({allCallbacks.length})</Button>
          <Button small primary={filter === 'model'} onClick={() => setFilter('model')}>Process Model</Button>
          <Button small primary={filter === 'engine'} onClick={() => setFilter('engine')}>Engine</Button>
        </div>
        <input
          className="sqe-input"
          style={{ maxWidth: 240 }}
          placeholder="Search callbacks..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="cb-search"
        />
      </div>

      <div className="sqe-split" style={{ border: '1px solid var(--border)', borderRadius: 4 }}>
        <div className="sqe-tree" role="listbox" style={{ padding: 4 }}>
          {visible.map((c) => {
            const ov = existingNames.has(c.name);
            const active = selected?.name === c.name;
            return (
              <div
                key={c.name}
                role="option"
                aria-selected={active}
                className={cx('sqe-tree-row', active && 'is-selected')}
                data-testid={`cb-row-${c.name}`}
                onClick={() => setSelectedName(c.name)}
                onDoubleClick={() => (ov ? gotoSeq() : void addOverride(true))}
              >
                <span className={cx('sq-kind-badge', c.category === 'engine' ? 'is-eng' : 'is-cb')} style={{ marginLeft: 0 }}>
                  {c.category === 'engine' ? 'ENG' : 'MOD'}
                </span>
                <span className="sqe-tree-label">{c.name}</span>
                {ov ? <span className="sqe-badge is-ok">Overridden</span> : null}
              </div>
            );
          })}
          {!visible.length ? <div className="sqe-empty">No callbacks match "{search}".</div> : null}
        </div>

        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {selected ? (
            <>
              <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
                <b style={{ fontSize: 14 }}>{selected.name}</b>
                <span className={cx('sq-kind-badge', selected.category === 'engine' ? 'is-eng' : 'is-cb')}>
                  {selected.category === 'engine' ? 'Engine Callback' : 'Process Model Callback'}
                </span>
              </div>
              <p className="sqe-dialog-text">{selected.description}</p>
              {LEGACY_REPORT_CALLBACKS.has(selected.name) && (
                <div className="sqe-flag">
                  Compatibility placeholder: STAF Sequencer Result Processing plug-ins (Configure &gt; Result Processing) generate reports and database logs directly and do not invoke legacy TestStand report callbacks automatically.
                </div>
              )}
              <div className="sqe-group-box">
                <b>Parameters</b>
                {selected.params.length ? (
                  <table className="sqr-table">
                    <thead><tr><th>Name</th><th>Type</th></tr></thead>
                    <tbody>
                      {selected.params.map((p) => (
                        <tr key={p.name}><td>{p.name}</td><td>{p.typeName ? `${p.kind} (${p.typeName})` : p.kind}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : <span className="sqe-muted">No parameters.</span>}
              </div>
              <div className="sqe-inline" style={{ marginTop: 'auto' }}>
                {isOverridden ? (
                  <>
                    <Button primary onClick={gotoSeq} testId="cb-goto">Go to Sequence</Button>
                    <Button onClick={() => void removeOverride()}>Remove Override</Button>
                  </>
                ) : (
                  <>
                    <Button primary onClick={() => void addOverride(true)}>Add & Edit Sequence</Button>
                    <Button onClick={() => void addOverride(false)}>Add Override</Button>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="sqe-empty">Select a callback from the list.</div>
          )}
        </div>
      </div>
    </DialogFrame>
  );
}

export function openSequenceFileCallbacks(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <CallbacksBody docId={id} close={() => api.close()} />).then(() => undefined);
}
