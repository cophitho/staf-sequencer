// Feature Calls Manager dialog: browse built-in + custom Feature Calls, create/edit/delete custom calls,
// and import/export portable JSON Feature Call Packs for the Insertion Palette.
import { useEffect, useMemo, useState } from 'react';
import {
  BUILTIN_FEATURE_CALLS,
  listFeatureCalls,
  replaceCustomFeatureCalls,
  sanitizeFeatureCallId,
  type FeatureCallDef,
  type FeatureCallKind,
  type FeatureCallParam,
} from '../../shared/steps/feature-calls';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button, Field, Select } from './ui';

const KIND_OPTIONS: { value: FeatureCallKind; label: string }[] = [
  { value: 'sequence', label: 'Sequence Call (.seq)' },
  { value: 'dotnet', label: '.NET Driver Call (.dll)' },
  { value: 'python', label: 'Python Driver Call (.py)' },
  { value: 'hal_psu', label: 'HAL: Power Supply Set' },
  { value: 'hal_dmm', label: 'HAL: DMM Measure Voltage' },
  { value: 'hal_switch', label: 'HAL: Switch Connect Route' },
  { value: 'auto_uds', label: 'Auto: UDS Read DID' },
  { value: 'auto_xcp', label: 'Auto: XCP Read Signal' },
  { value: 'mes_export', label: 'MES: Export TestRun Result' },
];

function emptyDraft(): FeatureCallDef {
  return {
    id: '',
    name: '',
    category: 'Custom',
    description: '',
    kind: 'python',
    builtin: false,
    targetPath: '',
    entry: '',
    className: '',
    params: [{ name: 'Resource', type: 'string', defaultValue: 'SIM::DEVICE', description: 'Instrument resource or parameter' }],
  };
}

function FeatureCallsBody({ close }: { close(): void }) {
  const [customCalls, setCustomCalls] = useState<FeatureCallDef[]>([]);
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_FEATURE_CALLS[0]?.id ?? '');
  const [draft, setDraft] = useState<FeatureCallDef | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const list = await window.sq.editor.featureCalls.list();
      replaceCustomFeatureCalls(list);
      setCustomCalls(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => { void load(); }, []);

  const allCalls = useMemo(() => {
    const builtins = BUILTIN_FEATURE_CALLS.map((c) => ({ ...c, builtin: true }));
    const customs = customCalls.map((c) => ({ ...c, builtin: false }));
    return [...builtins, ...customs];
  }, [customCalls]);

  const selected = allCalls.find((c) => c.id === selectedId) ?? allCalls[0] ?? null;

  const startNew = () => {
    setError(null);
    setDraft(emptyDraft());
  };

  const startEdit = (call: FeatureCallDef) => {
    setError(null);
    setDraft({
      ...call,
      builtin: false,
      params: call.params.map((p) => ({ ...p })),
    });
  };

  const saveDraft = async () => {
    if (!draft) return;
    if (!draft.name.trim()) { setError('Name is required.'); return; }
    setBusy(true);
    setError(null);
    try {
      const id = sanitizeFeatureCallId(draft.id || draft.name);
      const res = await window.sq.editor.featureCalls.save({ ...draft, id, builtin: false });
      if (!res.ok) { setError(res.error ?? 'Failed to save Feature Call.'); return; }
      const next = res.calls ?? [];
      replaceCustomFeatureCalls(next);
      setCustomCalls(next);
      setSelectedId(id);
      setDraft(null);
      notify(`Saved Feature Call "${draft.name}". It is now available in the Insertion Palette.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteCall = async (call: FeatureCallDef) => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.sq.editor.featureCalls.delete(call.id);
      if (!res.ok) { setError(res.error ?? 'Failed to delete Feature Call.'); return; }
      const next = res.calls ?? [];
      replaceCustomFeatureCalls(next);
      setCustomCalls(next);
      setSelectedId(BUILTIN_FEATURE_CALLS[0]?.id ?? '');
      notify(`Deleted Feature Call "${call.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const exportPack = async () => {
    const payload = {
      schema: 'staf.featurecalls.v1',
      name: 'STAF Feature Call Pack',
      exportedAt: new Date().toISOString(),
      calls: listFeatureCalls().filter((c) => !c.builtin).map(({ builtin: _b, ...rest }) => rest),
    };
    const r = await window.sq.editor.exportItems(payload, 'CustomCalls.featurecalls.json');
    if (r.ok) notify(`Exported ${payload.calls.length} custom Feature Call(s).`);
    else if (r.error) setError(r.error);
  };

  const importPack = async () => {
    setError(null);
    try {
      const data = await window.sq.editor.importItems() as { calls?: FeatureCallDef[] } | FeatureCallDef[] | null;
      if (!data) return;
      const incoming = Array.isArray(data) ? data : Array.isArray(data.calls) ? data.calls : null;
      if (!incoming) { setError('Invalid Feature Call Pack JSON (expected { calls: [...] }).'); return; }
      let latest = customCalls;
      for (const item of incoming) {
        if (!item?.name) continue;
        const id = sanitizeFeatureCallId(item.id || item.name);
        const res = await window.sq.editor.featureCalls.save({
          ...item,
          id,
          builtin: false,
          params: Array.isArray(item.params) ? item.params : [],
        });
        if (res.ok && res.calls) latest = res.calls;
      }
      replaceCustomFeatureCalls(latest);
      setCustomCalls(latest);
      notify(`Imported ${incoming.length} Feature Call definition(s).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const updateParam = (idx: number, patch: Partial<FeatureCallParam>) => {
    if (!draft) return;
    const next = draft.params.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    setDraft({ ...draft, params: next });
  };

  const addParam = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      params: [...draft.params, { name: `Param${draft.params.length + 1}`, type: 'string', defaultValue: '' }],
    });
  };

  const removeParam = (idx: number) => {
    if (!draft) return;
    setDraft({ ...draft, params: draft.params.filter((_, i) => i !== idx) });
  };

  return (
    <DialogFrame
      title="Feature Calls Manager"
      subtitle="Reusable domain calls (HAL, Automotive, MES, custom drivers) exposed in the Insertion Palette under Feature Calls."
      icon="stepSequenceCall"
      wide
      onCancel={close}
      testId="feature-calls-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <div className="sqe-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        <div className="sqe-inline" style={{ gap: 6 }}>
          <Button primary onClick={startNew}>+ New Feature Call</Button>
          <Button onClick={() => void importPack()}>Import Pack (.json)...</Button>
          <Button onClick={() => void exportPack()} disabled={customCalls.length === 0}>Export Custom Pack...</Button>
        </div>
        <span className="sqe-muted">{BUILTIN_FEATURE_CALLS.length} built-in · {customCalls.length} custom</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(320px, 1.8fr)', gap: 12, minHeight: 320 }}>
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 4,
            background: 'var(--pane-bg)',
            overflowY: 'auto',
            maxHeight: 400,
          }}
        >
          {allCalls.map((call) => {
            const active = !draft && selected?.id === call.id;
            return (
              <button
                key={call.id}
                type="button"
                onClick={() => { setDraft(null); setSelectedId(call.id); }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  width: '100%',
                  textAlign: 'left',
                  padding: '7px 10px',
                  border: 0,
                  borderBottom: '1px solid var(--border)',
                  background: active ? 'var(--accent)' : 'transparent',
                  color: active ? 'var(--accent-fg, var(--fg))' : 'var(--fg)',
                  cursor: 'pointer',
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 'var(--fs-small)' }}>{call.name}</span>
                <span style={{ fontSize: 'var(--fs-small)', opacity: 0.8 }}>
                  {call.category} · {call.builtin ? 'Built-in' : 'Custom'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="sqe-group-box" style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', maxHeight: 400 }}>
          {draft ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{draft.id ? `Edit Feature Call (${draft.id})` : 'New Custom Feature Call'}</strong>
                <Button small onClick={() => setDraft(null)}>Cancel</Button>
              </div>
              <Field label="Display Name">
                <input className="sqe-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Lab: Set Chamber Temp" />
              </Field>
              <Field label="Category">
                <input className="sqe-input" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} placeholder="HAL / Automotive / MES / Custom" />
              </Field>
              <Field label="Execution Kind">
                <Select<FeatureCallKind>
                  value={draft.kind}
                  onChange={(kind) => setDraft({ ...draft, kind })}
                  options={KIND_OPTIONS}
                />
              </Field>
              <Field label="Description">
                <input className="sqe-input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </Field>
              {draft.kind === 'sequence' || draft.kind === 'dotnet' || draft.kind === 'python' ? (
                <>
                  <Field label="Target Path">
                    <div className="sqe-inline">
                      <input className="sqe-input" value={draft.targetPath ?? ''} onChange={(e) => setDraft({ ...draft, targetPath: e.target.value })} placeholder="Path to .seq / .dll / .py" />
                      <Button small onClick={async () => {
                        const exts = draft.kind === 'sequence' ? ['seq'] : draft.kind === 'dotnet' ? ['dll'] : ['py'];
                        const r = await window.sq.editor.pickFiles({ title: 'Select Module Target', extensions: exts });
                        if (r?.[0]) setDraft({ ...draft, targetPath: r[0] });
                      }}>Browse...</Button>
                    </div>
                  </Field>
                  {draft.kind === 'dotnet' ? (
                    <Field label="Class Name">
                      <input className="sqe-input" value={draft.className ?? ''} onChange={(e) => setDraft({ ...draft, className: e.target.value })} placeholder="Namespace.ClassName" />
                    </Field>
                  ) : null}
                  <Field label="Entry / Function / Sequence">
                    <input className="sqe-input" value={draft.entry ?? ''} onChange={(e) => setDraft({ ...draft, entry: e.target.value })} placeholder={draft.kind === 'sequence' ? 'MainSequence' : 'measure'} />
                  </Field>
                </>
              ) : null}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <strong style={{ fontSize: 'var(--fs-small)' }}>Parameters ({draft.params.length})</strong>
                <Button small onClick={addParam}>+ Add Param</Button>
              </div>
              {draft.params.map((param, idx) => (
                <div key={idx} className="sqe-inline" style={{ gap: 4 }}>
                  <input className="sqe-input" style={{ flex: 1 }} value={param.name} onChange={(e) => updateParam(idx, { name: e.target.value })} placeholder="Name" />
                  <select
                    className="sqe-input"
                    style={{ width: 92 }}
                    value={param.type}
                    onChange={(e) => updateParam(idx, { type: e.target.value as FeatureCallParam['type'] })}
                  >
                    <option value="string">string</option>
                    <option value="number">number</option>
                    <option value="boolean">boolean</option>
                  </select>
                  <input
                    className="sqe-input"
                    style={{ flex: 1 }}
                    value={String(param.defaultValue ?? '')}
                    onChange={(e) => updateParam(idx, { defaultValue: param.type === 'number' ? Number(e.target.value) : param.type === 'boolean' ? e.target.value === 'true' : e.target.value })}
                    placeholder="Default"
                  />
                  <Button small onClick={() => removeParam(idx)}>×</Button>
                </div>
              ))}

              <div className="sqe-inline" style={{ justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
                <Button onClick={() => setDraft(null)}>Cancel</Button>
                <Button primary disabled={busy} onClick={() => void saveDraft()}>Save Feature Call</Button>
              </div>
            </>
          ) : selected ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <strong>{selected.name}</strong>
                  <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>
                    ID: <code>{selected.id}</code> · Kind: <code>{selected.kind}</code> · {selected.builtin ? 'Built-in' : 'Custom'}
                  </div>
                </div>
                <div className="sqe-inline" style={{ gap: 6 }}>
                  {!selected.builtin ? (
                    <>
                      <Button small onClick={() => startEdit(selected)}>Edit</Button>
                      <Button small disabled={busy} onClick={() => void deleteCall(selected)}>Delete</Button>
                    </>
                  ) : (
                    <Button small onClick={() => startEdit({ ...selected, id: `${selected.id}_custom`, name: `${selected.name} (Copy)` })}>
                      Duplicate
                    </Button>
                  )}
                </div>
              </div>
              <p style={{ margin: '2px 0', fontSize: 'var(--fs-small)' }}>{selected.description}</p>
              {selected.targetPath ? (
                <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>
                  Target: <code>{selected.targetPath}</code>{selected.entry ? <> · Entry: <code>{selected.entry}</code></> : null}
                </div>
              ) : null}
              <strong style={{ fontSize: 'var(--fs-small)', marginTop: 4 }}>Parameters</strong>
              <table className="sqe-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Name</th><th>Type</th><th>Default</th><th>Description</th></tr>
                </thead>
                <tbody>
                  {selected.params.map((p) => (
                    <tr key={p.name}>
                      <td><code>{p.name}</code></td>
                      <td>{p.type}</td>
                      <td><code>{String(p.defaultValue)}</code></td>
                      <td className="sqe-muted">{p.description ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <div className="sqe-muted">Select a Feature Call or create a new one.</div>
          )}
        </div>
      </div>
    </DialogFrame>
  );
}

export function openFeatureCallsDialog(): Promise<void> {
  return openDialog<void>((api) => <FeatureCallsBody close={api.close} />);
}
