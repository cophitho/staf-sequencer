// .NET Module tab editor with GAC / Runtime assembly browser, automatic assembly reflection
// (bitness + target framework + full name), Root Class picker, and .NET Invocation prototype dropdown.
import { useEffect, useMemo, useState } from 'react';
import type {
  DotNetInspectResult,
  DotNetMemberInfo,
  GacAssemblyEntry,
} from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { DialogFrame, openDialog } from '../dialogs/host';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { applyDotNetInvocation, formatDotNetMemberLabel } from './modulePrototypes';
import { PathField } from './PathField';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

interface InvocationOption {
  key: string;
  label: string;
  member?: DotNetMemberInfo;
  access?: 'get' | 'set';
}

function buildInvocationOptions(members: DotNetMemberInfo[], className: string): InvocationOption[] {
  const out: InvocationOption[] = [];
  const ctors = members.filter((m) => m.kind === 'constructor');
  const staticMethods = members.filter((m) => m.kind === 'method' && m.isStatic);
  const instMethods = members.filter((m) => m.kind === 'method' && !m.isStatic);
  const propsAndFields = members.filter((m) => m.kind === 'property' || m.kind === 'field');

  if (members.some((m) => !m.isStatic && m.kind !== 'constructor')) {
    out.push({ key: '__use_existing__', label: '<Use Existing Object>' });
  }
  ctors.forEach((m, i) => {
    out.push({ key: `ctor:${i}`, label: formatDotNetMemberLabel(m, className), member: m });
  });
  staticMethods.forEach((m, i) => {
    out.push({ key: `sm:${i}:${m.name}`, label: formatDotNetMemberLabel(m, className), member: m });
  });
  instMethods.forEach((m, i) => {
    out.push({ key: `im:${i}:${m.name}`, label: formatDotNetMemberLabel(m, className), member: m });
  });
  propsAndFields.forEach((m, i) => {
    if (m.kind === 'field' || m.canRead !== false) {
      out.push({ key: `pg:${i}:${m.name}`, label: formatDotNetMemberLabel(m, className, 'get'), member: m, access: 'get' });
    }
    if (m.kind === 'field' || m.canWrite !== false) {
      out.push({ key: `ps:${i}:${m.name}`, label: formatDotNetMemberLabel(m, className, 'set'), member: m, access: 'set' });
    }
  });
  return out;
}

function matchCurrentInvocation(opts: InvocationOption[], m: ModuleCall): string {
  const kind = str(m.extra?.memberKind);
  const access = str(m.extra?.access, 'get');
  const isStatic = Boolean(m.extra?.static);
  const argCount = m.params.filter((p) => p.direction !== 'return').length;

  if (kind === 'constructor' || (!m.member && kind !== 'property' && kind !== 'field' && m.className)) {
    const exact = opts.find((o) => o.member?.kind === 'constructor' && (o.member.params?.length ?? 0) === argCount);
    return exact?.key ?? opts.find((o) => o.member?.kind === 'constructor')?.key ?? '';
  }
  if (!m.member) return '';
  if (kind === 'property' || kind === 'field') {
    const hit = opts.find((o) => (o.member?.kind === 'property' || o.member?.kind === 'field') && o.member.name === m.member && o.access === access);
    if (hit) return hit.key;
  }
  const exactMethod = opts.find(
    (o) => o.member?.kind === 'method' && o.member.name === m.member && o.member.isStatic === isStatic && (o.member.params?.length ?? 0) === argCount,
  );
  if (exactMethod) return exactMethod.key;
  const anyMethod = opts.find((o) => o.member?.name === m.member);
  return anyMethod?.key ?? '';
}

function GacPickerDialog(props: { onClose(entry?: GacAssemblyEntry): void }) {
  const [items, setItems] = useState<GacAssemblyEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const api = window.sq?.editor;
    if (!api?.listGacAssemblies) { setError('GAC listing is unavailable.'); return; }
    void api.listGacAssemblies()
      .then((list) => { if (live) setItems(list); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, []);

  const filtered = useMemo(() => {
    if (!items) return [];
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 300);
    return items.filter((a) => a.name.toLowerCase().includes(q) || a.fullName.toLowerCase().includes(q)).slice(0, 300);
  }, [items, query]);

  const active = filtered.find((f) => f.path === selected) ?? null;

  return (
    <DialogFrame
      title="Select .NET Assembly from GAC / Runtime"
      subtitle={items ? `${items.length} assemblies discovered` : 'Scanning installed .NET assemblies...'}
      wide
      tall
      okLabel="Select"
      okDisabled={!active}
      onOk={() => { if (active) props.onClose(active); }}
      onCancel={() => props.onClose(undefined)}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: 380 }}>
        <input
          className="sqe-input"
          autoFocus
          placeholder="Filter assemblies (e.g. System.Net, EventViewer, Microsoft...)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error ? <div className="sqe-flag">{error}</div> : null}
        <div
          style={{
            flex: 1,
            overflow: 'auto',
            border: '1px solid var(--border)',
            borderRadius: 4,
            background: 'var(--bg-elev)',
          }}
        >
          {items === null ? (
            <div className="sqe-muted" style={{ padding: 12 }}>Scanning GAC and .NET shared runtime...</div>
          ) : filtered.length === 0 ? (
            <div className="sqe-muted" style={{ padding: 12 }}>No assemblies match "{query}".</div>
          ) : (
            filtered.map((a) => {
              const isSel = a.path === selected;
              return (
                <div
                  key={`${a.scope}:${a.path}`}
                  onClick={() => setSelected(a.path)}
                  onDoubleClick={() => props.onClose(a)}
                  style={{
                    padding: '4px 8px',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 12,
                    background: isSel ? 'var(--accent-soft)' : 'transparent',
                    color: isSel ? 'var(--text-strong)' : 'var(--text)',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {a.name} ({a.version})
                  </span>
                  <span className="sqe-muted" style={{ flexShrink: 0, fontSize: 11 }}>
                    {a.scope} · {a.bitness}
                  </span>
                </div>
              );
            })
          )}
        </div>
        {active ? (
          <div className="sqe-muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {active.fullName}
          </div>
        ) : null}
      </div>
    </DialogFrame>
  );
}

export function DotNetModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<DotNetInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const asmPath = m.path ?? '';
  const asmName = str(m.extra?.assemblyName);
  const baseDir = dirOf(props.self.path);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectDotNet || (!asmPath && !asmName)) {
      setInspect(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectDotNet({ path: asmPath || undefined, assemblyName: asmName || undefined, baseDir })
      .then((res) => { if (live) { setInspect(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          setInspect({ ok: false, types: [], error: e instanceof Error ? e.message : String(e) });
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [asmPath, asmName, baseDir, reloadTick]);

  const types = inspect?.ok ? inspect.types : [];
  const selectedType = useMemo(
    () => types.find((t) => t.name === m.className) ?? null,
    [types, m.className],
  );
  const invocationOptions = useMemo(
    () => (selectedType ? buildInvocationOptions(selectedType.members, selectedType.name) : []),
    [selectedType],
  );
  const currentInvKey = useMemo(
    () => matchCurrentInvocation(invocationOptions, m),
    [invocationOptions, m],
  );

  const isStatic = Boolean(m.extra?.static);
  const memberKind = str(m.extra?.memberKind);
  const instanceExpr = str(m.extra?.instance) || str(m.extra?.objectRef);
  const showInstanceField = memberKind === 'constructor' || (!isStatic && m.className);

  const openGac = async () => {
    const picked = await openDialog<GacAssemblyEntry>((api) => (
      <GacPickerDialog onClose={(entry) => api.close(entry)} />
    ));
    if (!picked) return;
    set({
      path: picked.path,
      className: undefined,
      member: undefined,
      params: [],
      extra: { ...m.extra, assemblyName: picked.name },
    });
  };

  return (
    <>
      <Field label="Assembly">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>
              <PathField
                value={asmPath || asmName}
                extensions={['dll', 'exe']}
                docPath={props.self.path}
                onCommit={(v) => set({ path: v, extra: { ...m.extra, assemblyName: undefined } })}
                disabled={props.disabled}
                ariaLabel="Assembly"
              />
            </span>
            <Button small disabled={props.disabled} title="Browse GAC / .NET Runtime assemblies" onClick={() => void openGac()}>
              GAC
            </Button>
            <Button small disabled={props.disabled || (!asmPath && !asmName)} title="Reload assembly metadata" onClick={() => setReloadTick((t) => t + 1)}>
              ↻
            </Button>
          </span>
          {loading ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>Inspecting assembly classes and prototypes...</span>
          ) : inspect?.ok ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>
              {inspect.assemblyFullName ?? inspect.assembly}
              {inspect.bitness ? `  ·  ${inspect.bitness === 'x86' ? '32-bit (x86)' : inspect.bitness === 'x64' ? '64-bit (x64)' : inspect.bitness}` : ''}
              {inspect.targetFramework ? `  ·  ${inspect.targetFramework}` : ''}
              {`  ·  ${types.length} public class${types.length === 1 ? '' : 'es'}`}
            </span>
          ) : inspect?.error ? (
            <span className="sqe-pathfield-resolved is-missing" style={{ fontSize: 11 }}>{inspect.error}</span>
          ) : null}
        </span>
      </Field>

      <Field label="Root Class">
        {types.length > 0 ? (
          <Select
            value={m.className ?? ''}
            options={[
              { value: '', label: 'Select a class...' },
              ...(!types.some((t) => t.name === m.className) && m.className ? [{ value: m.className, label: m.className }] : []),
              ...types.map((t) => ({ value: t.name, label: `${t.name}${t.isEnum ? ' (enum)' : t.isValueType ? ' (struct)' : ''}` })),
            ]}
            onChange={(cls) => {
              set({ className: cls || undefined, member: undefined, params: [], extra: { ...m.extra, memberKind: undefined, static: undefined, access: undefined } });
            }}
            disabled={props.disabled}
            ariaLabel="Root Class"
          />
        ) : (
          <CommitInput
            value={m.className ?? ''}
            onCommit={(v) => set({ className: v })}
            disabled={props.disabled}
            ariaLabel="Root Class"
            placeholder="Namespace.ClassName"
          />
        )}
      </Field>

      <Field label=".NET Invocation">
        {invocationOptions.length > 0 ? (
          <Select
            value={currentInvKey}
            options={[
              { value: '', label: 'Click to select a constructor, method, or property...' },
              ...invocationOptions.map((o) => ({ value: o.key, label: o.label })),
            ]}
            onChange={(key) => {
              const hit = invocationOptions.find((o) => o.key === key);
              if (!hit) return;
              if (!hit.member) {
                setExtra({ memberKind: 'method', static: false, callType: 'Call Method' });
                return;
              }
              props.onChange(applyDotNetInvocation(m, selectedType?.name ?? m.className ?? '', hit.member, hit.access));
            }}
            disabled={props.disabled}
            ariaLabel=".NET Invocation"
          />
        ) : (
          <CommitInput
            value={m.member ?? ''}
            onCommit={(v) => set({ member: v })}
            disabled={props.disabled}
            ariaLabel=".NET Invocation"
            placeholder="Method or property name"
          />
        )}
      </Field>

      {showInstanceField ? (
        <Field label={memberKind === 'constructor' ? 'Store Object Ref' : 'Object Reference'}>
          <ExprField
            value={instanceExpr}
            onCommit={(v) => setExtra({ instance: v, objectRef: undefined })}
            disabled={props.disabled}
            placeholder="Locals.MyObject"
          />
        </Field>
      ) : null}
    </>
  );
}
