// ActiveX/COM Module tab editor with searchable COM Server (ProgID) browser, Windows ITypeLib /
// IDispatch reflection, class/member dropdowns, documentation hints, and automatic parameter fill.
import { useEffect, useMemo, useState } from 'react';
import type { ComInspectResult, ComServerEntry } from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { DialogFrame, openDialog } from '../dialogs/host';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { applyComMember, formatComMemberLabel } from './modulePrototypes';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

function ComServerPickerDialog(props: { onClose(entry?: ComServerEntry): void }) {
  const [items, setItems] = useState<ComServerEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const api = window.sq?.editor;
    if (!api?.listComServers) { setItems([]); return; }
    void api.listComServers()
      .then((list) => { if (live) setItems(list); })
      .catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, []);

  const filtered = useMemo(() => {
    if (!items) return [];
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((a) => a.progId.toLowerCase().includes(q) || a.description.toLowerCase().includes(q));
  }, [items, query]);

  const active = filtered.find((f) => f.progId === selected) ?? null;

  return (
    <DialogFrame
      title="Select ActiveX / COM Automation Server"
      subtitle={items ? `${items.length} servers available` : 'Loading...'}
      wide
      okLabel="Select"
      okDisabled={!active}
      onOk={() => { if (active) props.onClose(active); }}
      onCancel={() => props.onClose(undefined)}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: 320 }}>
        <input className="sqe-input" autoFocus placeholder="Filter ProgID or description..." value={query} onChange={(e) => setQuery(e.target.value)} />
        <div style={{ flex: 1, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg-elev)' }}>
          {filtered.map((a) => {
            const isSel = a.progId === selected;
            return (
              <div
                key={a.progId}
                onClick={() => setSelected(a.progId)}
                onDoubleClick={() => props.onClose(a)}
                style={{
                  padding: '5px 8px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12,
                  background: isSel ? 'var(--accent-soft)' : 'transparent',
                  color: isSel ? 'var(--text-strong)' : 'var(--text)',
                  borderBottom: '1px solid var(--border-subtle)',
                }}
              >
                <span>{a.progId}</span>
                <span className="sqe-muted" style={{ fontSize: 11 }}>{a.description}</span>
              </div>
            );
          })}
        </div>
      </div>
    </DialogFrame>
  );
}

export function ActiveXModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<ComInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [memberFilter, setMemberFilter] = useState('');
  const [selectedTypeName, setSelectedTypeName] = useState('');

  const progId = str(m.extra?.progId) || m.className || '';
  const serverPath = m.path ?? '';
  const baseDir = dirOf(props.self.path);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectCom || (!progId && !serverPath)) {
      setInspect(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectCom({ path: serverPath || undefined, progId: progId || undefined, baseDir })
      .then((res) => { if (live) { setInspect(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          setInspect({ ok: false, types: [], error: e instanceof Error ? e.message : String(e) });
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [progId, serverPath, baseDir, reloadTick]);

  const types = inspect?.ok ? inspect.types : [];
  const activeType = types.find((t) => t.name === selectedTypeName) ?? types[0] ?? null;
  const members = activeType?.members ?? [];

  const filteredMembers = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    if (!q) return members;
    return members.filter((mb) => formatComMemberLabel(mb).toLowerCase().includes(q));
  }, [members, memberFilter]);

  const currentMemberKey = useMemo(() => {
    const access = str(m.extra?.access);
    const kind = str(m.extra?.memberKind, 'method');
    const idx = members.findIndex((mb) => mb.name === m.member && mb.kind === kind && (!access || mb.access === access));
    return idx >= 0 ? String(idx) : '';
  }, [members, m.member, m.extra]);

  const openPicker = async () => {
    const picked = await openDialog<ComServerEntry>((api) => (
      <ComServerPickerDialog onClose={(entry) => api.close(entry)} />
    ));
    if (!picked) return;
    set({ path: undefined, className: picked.progId, member: undefined, params: [], extra: { ...m.extra, progId: picked.progId } });
  };

  const browseTypeLib = async () => {
    const api = window.sq?.editor;
    if (!api) return;
    const r = await api.pickFiles({ title: 'Select COM Type Library / Server', extensions: ['tlb', 'dll', 'ocx', 'exe'] });
    if (r[0]) set({ path: r[0] });
  };

  return (
    <>
      <Field label="Automation Server">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <span style={{ flex: 1 }}>
              <CommitInput
                value={progId || serverPath}
                onCommit={(v) => set({ className: v, extra: { ...m.extra, progId: v } })}
                disabled={props.disabled}
                placeholder="e.g. Scripting.Dictionary"
                ariaLabel="Automation Server"
              />
            </span>
            <Button small disabled={props.disabled} onClick={() => void openPicker()}>Browse COM</Button>
            <Button small disabled={props.disabled} title="Browse .tlb / .dll / .ocx / .exe" onClick={() => void browseTypeLib()}>.tlb</Button>
            <Button small disabled={props.disabled || (!progId && !serverPath)} title="Reload COM TypeInfo" onClick={() => setReloadTick((t) => t + 1)}>↻</Button>
          </span>
          {loading ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>Inspecting COM TypeLib / IDispatch metadata...</span>
          ) : inspect?.ok ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>
              {`${types.length} interface${types.length === 1 ? '' : 's'}  ·  ${members.length} member${members.length === 1 ? '' : 's'}`}
              {activeType?.doc ? `  ·  ${activeType.doc}` : ''}
            </span>
          ) : inspect?.error ? (
            <span className="sqe-pathfield-resolved is-missing" style={{ fontSize: 11 }}>{inspect.error}</span>
          ) : null}
        </span>
      </Field>

      <Field label="Create / Attach">
        <Select
          value={str(m.extra?.create, 'create')}
          options={[
            { value: 'create', label: 'Create New Object' },
            { value: 'attach', label: 'Attach to Running Instance' },
            { value: 'attachOrCreate', label: 'Attach or Create' },
            { value: 'none', label: 'Use Existing Object Reference' },
          ]}
          onChange={(v) => setExtra({ create: v })}
          disabled={props.disabled}
        />
      </Field>

      <Field label="Object Reference">
        <ExprField value={str(m.extra?.objectRef)} onCommit={(v) => setExtra({ objectRef: v })} disabled={props.disabled} placeholder="Locals.MyObject" />
      </Field>

      {types.length > 1 ? (
        <Field label="Interface / Class">
          <Select
            value={activeType?.name ?? ''}
            options={types.map((t) => ({ value: t.name, label: t.name }))}
            onChange={(v) => setSelectedTypeName(v)}
            disabled={props.disabled}
          />
        </Field>
      ) : null}

      <Field label="Member">
        {members.length > 0 ? (
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {members.length > 12 ? (
                <input
                  className="sqe-input"
                  style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                  placeholder="Filter member..."
                  value={memberFilter}
                  disabled={props.disabled}
                  onChange={(e) => setMemberFilter(e.target.value)}
                />
              ) : null}
              <span style={{ flex: 1 }}>
                <Select
                  value={currentMemberKey}
                  options={[
                    { value: '', label: `Select a method or property (${filteredMembers.length})...` },
                    ...filteredMembers.map((mb) => ({
                      value: String(members.indexOf(mb)),
                      label: formatComMemberLabel(mb),
                    })),
                  ]}
                  onChange={(idxStr) => {
                    const hit = members[Number(idxStr)];
                    if (!hit) return;
                    props.onChange(applyComMember(m, progId || activeType?.name || '', hit));
                  }}
                  disabled={props.disabled}
                  ariaLabel="Member"
                />
              </span>
            </span>
            {currentMemberKey && members[Number(currentMemberKey)]?.doc ? (
              <span className="sqe-muted" style={{ fontSize: 11 }}>{members[Number(currentMemberKey)].doc}</span>
            ) : null}
          </span>
        ) : (
          <CommitInput value={m.member ?? ''} onCommit={(v) => set({ member: v })} disabled={props.disabled} placeholder="Method or property name" ariaLabel="Member" />
        )}
      </Field>
    </>
  );
}
