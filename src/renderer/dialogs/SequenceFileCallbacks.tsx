// Edit > Sequence File Callbacks: TestStand-style multi-checkbox dialog to add/remove Engine and Model callbacks.
import { useEffect, useMemo, useState } from 'react';
import {
  ENGINE_CALLBACK_CATALOG, buildCallbackOverrideSequence, type CallbackInfo,
} from '../../shared/model/process-model';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { applyOps } from '../settings/edit';
import { useDocs } from '../store/docs';
import { refreshActiveModel, useStation } from '../variables/stationStore';
import { confirmDialog, DialogFrame, openDialog } from './host';
import { Button, cx } from './ui';

const ENGINE_ORDER = [
  'SequenceFilePreStep',
  'SequenceFilePostStep',
  'SequenceFilePreInteractive',
  'SequenceFilePostInteractive',
  'SequenceFileLoad',
  'SequenceFileUnload',
  'SequenceFilePostResultListEntry',
  'SequenceFilePostResults',
  'SequenceFilePostStepRuntimeError',
  'SequenceFilePostStepFailure',
];

const FALLBACK_MODEL_CALLBACKS: CallbackInfo[] = [
  { name: 'MainSequence', category: 'model', description: 'The client sequence file entry point invoked by the process model for each UUT.', params: [], hasDefaultSteps: false },
  { name: 'PreMainSequence', category: 'model', description: 'Runs immediately before MainSequence for every UUT.', params: [], hasDefaultSteps: false },
  { name: 'PostMainSequence', category: 'model', description: 'Runs immediately after MainSequence for every UUT.', params: [], hasDefaultSteps: false },
  { name: 'PreUUTLoop', category: 'model', description: 'Runs once before the UUT loop begins in Test UUTs.', params: [], hasDefaultSteps: false },
  { name: 'PreUUT', category: 'model', description: 'Prompt or identify the next UUT before testing starts.', params: [{ name: 'UUT', kind: 'Container', typeName: 'UUT' }, { name: 'ContinueTesting', kind: 'Boolean' }], hasDefaultSteps: true },
  { name: 'PostUUT', category: 'model', description: 'Runs after UUT testing completes.', params: [{ name: 'UUT', kind: 'Container', typeName: 'UUT' }], hasDefaultSteps: true },
  { name: 'PostUUTLoop', category: 'model', description: 'Runs once after the UUT loop exits.', params: [], hasDefaultSteps: false },
  { name: 'ProcessSetup', category: 'model', description: 'Runs once at the start of an execution.', params: [], hasDefaultSteps: false },
  { name: 'ProcessCleanup', category: 'model', description: 'Runs once in the model Cleanup group.', params: [], hasDefaultSteps: false },
  { name: 'ModelOptions', category: 'model', description: 'Overrides process model options at execution start.', params: [{ name: 'ModelOptions', kind: 'Container', typeName: 'ModelOptions' }], hasDefaultSteps: false },
  { name: 'ModelPluginOptions', category: 'model', description: 'Overrides model plug-in instance options at execution start.', params: [], hasDefaultSteps: false },
  { name: 'ModelPluginConfiguration', category: 'model', description: 'Selects or modifies the active Result Processing plug-in configuration.', params: [], hasDefaultSteps: false },
  { name: 'ReportOptions', category: 'model', description: 'Overrides report options dynamically.', params: [], hasDefaultSteps: false },
  { name: 'DatabaseOptions', category: 'model', description: 'Overrides database logging options dynamically.', params: [], hasDefaultSteps: false },
  { name: 'TestReport', category: 'model', description: 'Legacy/custom report generation callback.', params: [], hasDefaultSteps: false },
  { name: 'ModifyReportHeader', category: 'model', description: 'Customizes or appends fields to the report header.', params: [], hasDefaultSteps: false },
  { name: 'ModifyReportEntry', category: 'model', description: 'Customizes individual step entries added to the report.', params: [], hasDefaultSteps: false },
  { name: 'ModifyReportFooter', category: 'model', description: 'Customizes or appends fields to the report footer.', params: [], hasDefaultSteps: false },
  { name: 'GetReportFilePath', category: 'model', description: 'Overrides the output report file path.', params: [], hasDefaultSteps: false },
  { name: 'LogToDatabase', category: 'model', description: 'Customizes database logging behavior.', params: [], hasDefaultSteps: false },
];

const LEGACY_REPORT_CALLBACKS = new Set([
  'ReportOptions', 'DatabaseOptions', 'TestReport', 'ModifyReportHeader', 'ModifyReportEntry', 'ModifyReportFooter', 'GetReportFilePath', 'LogToDatabase',
]);

function CallbacksBody(props: { docId: string; close(): void }) {
  const doc = useDocs((s) => s.docs[props.docId]);
  const info = useDocs((s) => s.infos[props.docId]);
  const activeModel = useStation((s) => s.activeModel);
  const [filter, setFilter] = useState<'all' | 'engine' | 'model'>('all');
  const [search, setSearch] = useState('');
  const [selectedName, setSelectedName] = useState<string>('SequenceFilePreStep');

  const existingNames = useMemo(() => new Set(doc?.sequences.map((s) => s.name) ?? []), [doc]);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(existingNames));

  useEffect(() => {
    if (!activeModel && doc) void refreshActiveModel(doc.modelOption);
  }, [activeModel, doc]);

  // Keep checked initialized with existing file sequences when doc switches.
  useEffect(() => {
    setChecked(new Set(existingNames));
  }, [props.docId]); // eslint-disable-line react-hooks/exhaustive-deps

  const allCallbacks = useMemo(() => {
    const rank = (name: string) => {
      const i = ENGINE_ORDER.indexOf(name);
      return i >= 0 ? i : ENGINE_ORDER.length;
    };
    const engCbs = [...ENGINE_CALLBACK_CATALOG].sort((a, b) => rank(a.name) - rank(b.name));
    const engNames = new Set(engCbs.map((c) => c.name));
    const rawModel = activeModel?.callbacks.length ? activeModel.callbacks : FALLBACK_MODEL_CALLBACKS;
    const modelCbs = rawModel.filter((c) => !engNames.has(c.name));
    // Ensure MainSequence always appears at the top of the Model Callback section (matches TestStand).
    const hasMain = modelCbs.some((c) => c.name === 'MainSequence');
    const orderedModel = hasMain
      ? [modelCbs.find((c) => c.name === 'MainSequence')!, ...modelCbs.filter((c) => c.name !== 'MainSequence')]
      : [FALLBACK_MODEL_CALLBACKS[0], ...modelCbs];
    return [...engCbs, ...orderedModel];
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

  const selected = visible.find((c) => c.name === selectedName) ?? visible[0] ?? allCallbacks[0];
  const docName = info?.name ?? 'Sequence File';
  const overriddenCount = allCallbacks.filter((c) => existingNames.has(c.name)).length;
  const toAdd = allCallbacks.filter((c) => checked.has(c.name) && !existingNames.has(c.name));
  const toRemove = allCallbacks.filter((c) => !checked.has(c.name) && existingNames.has(c.name) && c.name !== 'MainSequence');

  const toggle = (name: string) => {
    if (name === 'MainSequence') return;
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const applyChanges = async () => {
    if (!toAdd.length && !toRemove.length) {
      props.close();
      return;
    }
    const ops: SeqEditOp[] = [];
    for (const cb of toAdd) {
      ops.push({ op: 'overrideCallback', name: cb.name, sequence: buildCallbackOverrideSequence(cb) });
    }
    if (toRemove.length) {
      const list = toRemove.map((c) => c.name).join(', ');
      const yes = await confirmDialog('Remove Callback Overrides', `Delete the unchecked callback sequence(s) from ${docName}?\n\n${list}`, 'Delete');
      if (!yes) return;
      for (const cb of toRemove) ops.push({ op: 'deleteSequence', name: cb.name });
    }
    const label = toAdd.length && !toRemove.length
      ? `Add ${toAdd.length} Callback${toAdd.length === 1 ? '' : 's'}`
      : `Update Callbacks (${ops.length})`;
    const ok = await applyOps(props.docId, ops, label);
    if (ok) {
      if (toAdd.length) {
        useDocs.getState().select({ docId: props.docId, sequence: toAdd[0].name, stepIds: [] });
      }
      props.close();
    }
  };

  const gotoSeq = (name: string) => {
    if (!existingNames.has(name)) return;
    useDocs.getState().select({ docId: props.docId, sequence: name, stepIds: [] });
    props.close();
  };

  const okLabel = toAdd.length || toRemove.length
    ? `OK (${[toAdd.length ? `+${toAdd.length}` : '', toRemove.length ? `-${toRemove.length}` : ''].filter(Boolean).join(', ')})`
    : 'OK';

  return (
    <DialogFrame
      title={`Select ${docName} Callbacks`}
      subtitle={`Model: ${activeModel?.displayName ?? 'Sequential Model'} · ${overriddenCount} active in file · Check callbacks to add or uncheck to remove`}
      icon="stepSequenceCall"
      wide
      tall
      onOk={() => void applyChanges()}
      okLabel={okLabel}
      onCancel={props.close}
      testId="seq-callbacks-dialog"
    >
      <div className="sqe-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <div className="sqe-inline">
          <Button small primary={filter === 'all'} onClick={() => setFilter('all')}>All ({allCallbacks.length})</Button>
          <Button small primary={filter === 'engine'} onClick={() => setFilter('engine')}>Engine</Button>
          <Button small primary={filter === 'model'} onClick={() => setFilter('model')}>Model</Button>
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
        <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'auto', flex: '1 1 260px', minHeight: 180 }}>
          <table className="sqr-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th>CALLBACK NAME</th>
                <th style={{ width: 140 }}>CALLBACK TYPE</th>
                <th style={{ width: 92 }}>STATUS</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => {
                const isMain = c.name === 'MainSequence';
                const inFile = existingNames.has(c.name);
                const isChecked = isMain ? true : checked.has(c.name);
                const active = selected?.name === c.name;
                return (
                  <tr
                    key={c.name}
                    className={cx(active && 'is-selected')}
                    style={{ cursor: 'pointer', background: active ? 'var(--bg-sel)' : undefined }}
                    data-testid={`cb-row-${c.name}`}
                    onClick={() => setSelectedName(c.name)}
                    onDoubleClick={() => (inFile ? gotoSeq(c.name) : toggle(c.name))}
                  >
                    <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isMain}
                        aria-label={`Include ${c.name}`}
                        data-testid={`cb-check-${c.name}`}
                        onChange={() => toggle(c.name)}
                      />
                    </td>
                    <td>{c.name}</td>
                    <td className="sqe-muted">{c.category === 'engine' ? 'Engine Callback' : 'Model Callback'}</td>
                    <td>
                      {inFile && !isChecked ? (
                        <span className="sqe-badge is-bad">Remove</span>
                      ) : !inFile && isChecked ? (
                        <span className="sqe-badge is-ok">Add</span>
                      ) : inFile ? (
                        <span className="sqe-badge">In File</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {!visible.length ? (
                <tr><td colSpan={4} className="sqe-empty">No callbacks match &quot;{search}&quot;.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {selected ? (
          <div className="sqe-group-box" style={{ flex: '0 0 auto', gap: 6 }}>
            <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
              <div className="sqe-inline">
                <b>{selected.name}</b>
                <span className={cx('sq-kind-badge', selected.category === 'engine' ? 'is-eng' : 'is-cb')} style={{ marginLeft: 0 }}>
                  {selected.category === 'engine' ? 'Engine Callback' : 'Model Callback'}
                </span>
              </div>
              {existingNames.has(selected.name) ? (
                <Button small onClick={() => gotoSeq(selected.name)} testId="cb-goto">Go to Sequence</Button>
              ) : null}
            </div>
            <div className="sqe-muted">{selected.description}</div>
            {LEGACY_REPORT_CALLBACKS.has(selected.name) ? (
              <div className="sqe-flag">
                Compatibility placeholder: Result Processing plug-ins (Configure &gt; Result Processing) generate reports and database logs directly.
              </div>
            ) : null}
            {selected.params.length ? (
              <div className="sqe-muted">
                Parameters: {selected.params.map((p) => (p.typeName ? `${p.name} (${p.kind}: ${p.typeName})` : `${p.name} (${p.kind})`)).join(', ')}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </DialogFrame>
  );
}

export function openSequenceFileCallbacks(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <CallbacksBody docId={id} close={() => api.close()} />).then(() => undefined);
}
