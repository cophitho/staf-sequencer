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
import {
  appendDotNetChainSegment,
  applyDotNetInvocation,
  canChainReturnType,
  formatChainExpression,
  formatChainMenuLabel,
  formatDotNetMemberLabel,
  popDotNetChainSegment,
  shortClassName,
  type DotNetChainStep,
} from './modulePrototypes';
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
  const [classFilter, setClassFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');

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
  const filteredTypes = useMemo(() => {
    const q = classFilter.trim().toLowerCase();
    if (!q) return types;
    return types.filter((t) => t.name.toLowerCase().includes(q) || t.name === m.className);
  }, [types, classFilter, m.className]);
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
  const filteredInvocations = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    if (!q) return invocationOptions;
    return invocationOptions.filter((o) => o.label.toLowerCase().includes(q) || o.key === currentInvKey);
  }, [invocationOptions, memberFilter, currentInvKey]);
  const selectedMemberDoc = useMemo(() => {
    const hit = invocationOptions.find((o) => o.key === currentInvKey);
    return hit?.member?.doc ?? '';
  }, [invocationOptions, currentInvKey]);

  const chainSteps = Array.isArray(m.extra?.chain) ? (m.extra.chain as DotNetChainStep[]) : [];
  const primaryRetType = useMemo(() => {
    if (chainSteps.length > 0) return chainSteps[chainSteps.length - 1].returnType;
    const hit = invocationOptions.find((o) => o.key === currentInvKey);
    if (hit?.member?.kind === 'constructor') return selectedType?.name ?? m.className;
    if (hit?.member?.kind === 'method') return hit.member.returnType;
    if (hit?.member?.kind === 'property' || hit?.member?.kind === 'field') return hit.access === 'set' ? 'System.Void' : hit.member.type;
    if (typeof m.extra?.lastReturnType === 'string') return m.extra.lastReturnType;
    if (str(m.extra?.memberKind) === 'constructor' && m.className) return m.className;
    return m.params.find((p) => p.direction === 'return')?.type;
  }, [chainSteps, invocationOptions, currentInvKey, selectedType, m]);

  const [chainMembers, setChainMembers] = useState<DotNetMemberInfo[]>([]);
  const [chainFilter, setChainFilter] = useState('');
  const [chainLoading, setChainLoading] = useState(false);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectDotNetType || !primaryRetType || !canChainReturnType(primaryRetType)) {
      setChainMembers([]);
      setChainLoading(false);
      return;
    }
    setChainLoading(true);
    void api.inspectDotNetType({
      path: asmPath || undefined,
      assemblyName: asmName || undefined,
      baseDir,
      typeName: primaryRetType,
    })
      .then((res) => {
        if (!live) return;
        setChainMembers(res.ok && res.type ? res.type.members : []);
        setChainLoading(false);
      })
      .catch(() => {
        if (live) { setChainMembers([]); setChainLoading(false); }
      });
    return () => { live = false; };
  }, [asmPath, asmName, baseDir, primaryRetType, reloadTick]);

  const chainOptions = useMemo(() => {
    const out: { key: string; label: string; member: DotNetMemberInfo; access?: 'get' | 'set' }[] = [];
    chainMembers.forEach((cm, i) => {
      if (cm.kind === 'constructor') return;
      if (cm.kind === 'property' || cm.kind === 'field') {
        if (cm.kind === 'field' || cm.canRead !== false) {
          out.push({ key: `cg:${i}:${cm.name}`, label: formatChainMenuLabel(cm, primaryRetType ?? '', 'get'), member: cm, access: 'get' });
        }
        if (cm.kind === 'field' || cm.canWrite !== false) {
          out.push({ key: `cs:${i}:${cm.name}`, label: formatChainMenuLabel(cm, primaryRetType ?? '', 'set'), member: cm, access: 'set' });
        }
      } else {
        out.push({ key: `cm:${i}:${cm.name}`, label: formatChainMenuLabel(cm, primaryRetType ?? ''), member: cm });
      }
    });
    const q = chainFilter.trim().toLowerCase();
    return q ? out.filter((o) => o.label.toLowerCase().includes(q)) : out;
  }, [chainMembers, primaryRetType, chainFilter]);

  const chainDisplay = useMemo(() => {
    if (chainSteps.length > 0 && m.className) return formatChainExpression(m.className, chainSteps);
    if (!m.className) return '';
    if (str(m.extra?.memberKind) === 'constructor') return `${shortClassName(m.className)}()`;
    return m.member ?? '';
  }, [chainSteps, m.className, m.member, m.extra]);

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
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {types.length > 12 ? (
                <input
                  className="sqe-input"
                  style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                  placeholder="Filter class..."
                  value={classFilter}
                  disabled={props.disabled}
                  onChange={(e) => setClassFilter(e.target.value)}
                />
              ) : null}
              <span style={{ flex: 1 }}>
                <Select
                  value={m.className ?? ''}
                  options={[
                    { value: '', label: `Select a class (${filteredTypes.length}${filteredTypes.length !== types.length ? ` of ${types.length}` : ''})...` },
                    ...(!types.some((t) => t.name === m.className) && m.className ? [{ value: m.className, label: m.className }] : []),
                    ...filteredTypes.map((t) => ({ value: t.name, label: `${t.name}${t.isEnum ? ' (enum)' : t.isValueType ? ' (struct)' : ''}` })),
                  ]}
                  onChange={(cls) => {
                    setMemberFilter('');
                    setChainFilter('');
                    set({ className: cls || undefined, member: undefined, params: [], extra: { ...m.extra, memberKind: undefined, static: undefined, access: undefined, chain: undefined, lastReturnType: undefined } });
                  }}
                  disabled={props.disabled}
                  ariaLabel="Root Class"
                />
              </span>
            </span>
            {selectedType?.doc ? (
              <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedType.doc}</span>
            ) : null}
          </span>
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
        <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {invocationOptions.length > 0 ? (
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {invocationOptions.length > 15 ? (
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
                  value={currentInvKey}
                  options={[
                    { value: '', label: `Click to select (${filteredInvocations.length}${filteredInvocations.length !== invocationOptions.length ? ` of ${invocationOptions.length}` : ''})...` },
                    ...filteredInvocations.map((o) => ({ value: o.key, label: o.label })),
                  ]}
                  onChange={(key) => {
                    const hit = invocationOptions.find((o) => o.key === key);
                    if (!hit) return;
                    if (!hit.member) {
                      setExtra({ memberKind: 'method', static: false, callType: 'Call Method', chain: undefined });
                      return;
                    }
                    const next = applyDotNetInvocation(m, selectedType?.name ?? m.className ?? '', hit.member, hit.access);
                    const retT = hit.member.kind === 'constructor'
                      ? (selectedType?.name ?? m.className)
                      : hit.member.kind === 'method'
                        ? hit.member.returnType
                        : (hit.access === 'set' ? 'System.Void' : hit.member.type);
                    props.onChange({
                      ...next,
                      extra: { ...next.extra, chain: undefined, lastReturnType: retT },
                    });
                    setChainFilter('');
                  }}
                  disabled={props.disabled}
                  ariaLabel=".NET Invocation"
                />
              </span>
            </span>
          ) : (
            <CommitInput
              value={m.member ?? ''}
              onCommit={(v) => set({ member: v })}
              disabled={props.disabled}
              ariaLabel=".NET Invocation"
              placeholder="Method or property name"
            />
          )}
          {selectedMemberDoc && chainSteps.length === 0 ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedMemberDoc}</span>
          ) : null}

          {chainSteps.length > 0 ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="sqe-muted" style={{ fontSize: 11, flex: 1, fontFamily: 'var(--font-mono, monospace)' }}>
                {chainDisplay}
              </span>
              <Button small disabled={props.disabled} title="Remove last chained call" onClick={() => props.onChange(popDotNetChainSegment(m))}>
                ⌫
              </Button>
            </span>
          ) : null}

          {primaryRetType && canChainReturnType(primaryRetType) && (chainOptions.length > 0 || chainLoading || chainFilter) ? (
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input
                className="sqe-input"
                style={{ width: 120, flexShrink: 0, fontSize: 11 }}
                placeholder="Filter .member"
                value={chainFilter}
                disabled={props.disabled}
                onChange={(e) => setChainFilter(e.target.value)}
              />
              <span style={{ flex: 1 }}>
                <Select
                  value=""
                  options={[
                    { value: '', label: chainLoading ? `Loading ${shortClassName(primaryRetType)} members...` : `Chain next call (.${shortClassName(primaryRetType)})...` },
                    ...chainOptions.map((o) => ({ value: o.key, label: o.label })),
                  ]}
                  onChange={(key) => {
                    const hit = chainOptions.find((o) => o.key === key);
                    if (!hit) return;
                    props.onChange(appendDotNetChainSegment(m, selectedType?.name ?? m.className ?? '', hit.member, hit.access));
                    setChainFilter('');
                  }}
                  disabled={props.disabled || chainLoading}
                  ariaLabel="Chain next .NET call"
                />
              </span>
            </span>
          ) : null}
        </span>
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
