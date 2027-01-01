// Clean, TestStand-inspired 3-row .NET Module tab editor:
//   1. Assembly: short filename input + browse/GAC/reload buttons + single subtle metadata line
//   2. Root Class: single full-width SearchableCombo (doc tooltip on hover)
//   3. .NET Invocation: unified inline signature bar with clickable searchable popover + inline ".Click here to add a call"
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DotNetInspectResult,
  DotNetMemberInfo,
  GacAssemblyEntry,
} from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { DialogFrame, openDialog } from '../dialogs/host';
import { SearchableCombo, SearchablePopover, type ComboOption } from '../dialogs/SearchableCombo';
import { Button, CommitInput, Field } from '../dialogs/ui';
import {
  appendDotNetChainSegment,
  applyDotNetInvocation,
  canChainReturnType,
  formatChainMenuLabel,
  formatDotNetMemberLabel,
  formatDotNetSignatureParts,
  popDotNetChainSegment,
  shortClassName,
  type DotNetChainStep,
} from './modulePrototypes';
import { usePathStatus } from './PathField';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const baseName = (p: string) => p.replace(/^.*[\\/]/, '');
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
  const argCount = m.params.filter((p) => p.direction !== 'return' && Number(p.extra?.segmentIndex ?? 0) === 0).length;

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
      <div className="sqe-gac-dialog">
        <input
          className="sqe-input"
          autoFocus
          placeholder="Filter assemblies (e.g. System.Net, EventViewer, Microsoft...)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error ? <div className="sqe-flag">{error}</div> : null}
        <div className="sqe-gac-list">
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
                  className={`sqe-gac-row${isSel ? ' is-selected' : ''}`}
                >
                  <span className="sqe-gac-name">{a.name} ({a.version})</span>
                  <span className="sqe-muted sqe-gac-meta">{a.scope} · {a.bitness}</span>
                </div>
              );
            })
          )}
        </div>
        {active ? <div className="sqe-muted sqe-gac-full">{active.fullName}</div> : null}
      </div>
    </DialogFrame>
  );
}

/** Single-line Assembly input: displays short filename when blurred, full editable path when focused. */
function AssemblyInput(props: {
  value: string;
  onCommit(v: string): void;
  disabled?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(props.value);
  useEffect(() => { if (!focused) setDraft(props.value); }, [props.value, focused]);
  const commit = () => { if (draft !== props.value) props.onCommit(draft); };

  return (
    <input
      className="sqe-input"
      aria-label="Assembly"
      disabled={props.disabled}
      value={focused ? draft : (props.value ? baseName(props.value) : '')}
      placeholder="Select an assembly (.dll, .exe)"
      title={props.value || undefined}
      onFocus={() => { setFocused(true); setDraft(props.value); }}
      onBlur={() => { setFocused(false); commit(); }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { setDraft(props.value); (e.target as HTMLInputElement).blur(); }
      }}
    />
  );
}

export function DotNetModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  onInspect?(res: DotNetInspectResult | null): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<DotNetInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [invOpen, setInvOpen] = useState(false);
  const [chainOpen, setChainOpen] = useState(false);
  const invBtnRef = useRef<HTMLButtonElement>(null);
  const chainBtnRef = useRef<HTMLButtonElement>(null);
  const onInspectRef = useRef(props.onInspect);
  onInspectRef.current = props.onInspect;

  const asmPath = m.path ?? '';
  const asmName = str(m.extra?.assemblyName);
  const baseDir = dirOf(props.self.path);
  const resolvedPath = usePathStatus(asmPath, props.self.path);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectDotNet || (!asmPath && !asmName)) {
      setInspect(null);
      onInspectRef.current?.(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectDotNet({ path: asmPath || undefined, assemblyName: asmName || undefined, baseDir })
      .then((res) => { if (live) { setInspect(res); onInspectRef.current?.(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          const failRes: DotNetInspectResult = { ok: false, types: [], error: e instanceof Error ? e.message : String(e) };
          setInspect(failRes);
          onInspectRef.current?.(failRes);
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [asmPath, asmName, baseDir, reloadTick]);

  const types = inspect?.ok ? inspect.types : [];
  const classOptions = useMemo<ComboOption[]>(() => [
    ...(!types.some((t) => t.name === m.className) && m.className ? [{ value: m.className, label: m.className }] : []),
    ...types.map((t) => ({
      value: t.name,
      label: t.name,
      sublabel: t.isEnum ? 'enum' : t.isValueType ? 'struct' : undefined,
      title: t.doc ? `${t.name}\n${t.doc}` : t.name,
    })),
  ], [types, m.className]);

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
  const selectedInv = useMemo(
    () => invocationOptions.find((o) => o.key === currentInvKey),
    [invocationOptions, currentInvKey],
  );
  const invComboOptions = useMemo<ComboOption[]>(() => invocationOptions.map((o) => ({
    value: o.key,
    label: o.label,
    title: o.member?.doc ? `${o.label}\n${o.member.doc}` : o.label,
  })), [invocationOptions]);

  const chainSteps = Array.isArray(m.extra?.chain) ? (m.extra.chain as DotNetChainStep[]) : [];
  const primaryRetType = useMemo(() => {
    if (chainSteps.length > 0) return chainSteps[chainSteps.length - 1].returnType;
    if (selectedInv?.member?.kind === 'constructor') return selectedType?.name ?? m.className;
    if (selectedInv?.member?.kind === 'method') return selectedInv.member.returnType;
    if (selectedInv?.member?.kind === 'property' || selectedInv?.member?.kind === 'field') return selectedInv.access === 'set' ? 'System.Void' : selectedInv.member.type;
    if (typeof m.extra?.lastReturnType === 'string') return m.extra.lastReturnType;
    if (str(m.extra?.memberKind) === 'constructor' && m.className) return m.className;
    return m.params.find((p) => p.direction === 'return')?.type;
  }, [chainSteps, selectedInv, selectedType, m]);

  const [chainMembers, setChainMembers] = useState<DotNetMemberInfo[]>([]);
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

  const chainEntries = useMemo(() => {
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
    return out;
  }, [chainMembers, primaryRetType]);

  const chainComboOptions = useMemo<ComboOption[]>(() => chainEntries.map((o) => ({
    value: o.key,
    label: o.label,
    title: o.member.doc ? `${o.label}\n${o.member.doc}` : o.label,
  })), [chainEntries]);

  const sigParts = useMemo(
    () => formatDotNetSignatureParts(m, selectedInv?.member),
    [m, selectedInv],
  );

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

  const browseAssembly = async () => {
    const api = window.sq?.editor;
    if (!api) return;
    const r = await api.pickFiles({ title: 'Select .NET Assembly', extensions: ['dll', 'exe'] });
    if (r[0]) set({ path: r[0], extra: { ...m.extra, assemblyName: undefined } });
  };

  const handleSelectInvocation = (key: string) => {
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
  };

  const metaBadge = inspect?.ok
    ? [
        inspect.bitness === 'x86' ? 'x86' : inspect.bitness === 'x64' ? 'x64' : inspect.bitness,
        inspect.targetFramework,
        `${types.length} class${types.length === 1 ? '' : 'es'}`,
      ].filter(Boolean).join(' · ')
    : '';
  const displayResolved = resolvedPath === null
    ? 'File not found in the search directories.'
    : (resolvedPath || asmPath || asmName);
  const canAddChain = Boolean(primaryRetType && canChainReturnType(primaryRetType) && (chainEntries.length > 0 || chainLoading));

  return (
    <>
      <Field label="Assembly:">
        <div className="sqe-asm-row">
          <div className="sqe-asm-input-line">
            <AssemblyInput
              value={asmPath || asmName}
              onCommit={(v) => set({ path: v, extra: { ...m.extra, assemblyName: undefined } })}
              disabled={props.disabled}
            />
            <Button small disabled={props.disabled} title="Browse assembly (.dll, .exe)" onClick={() => void browseAssembly()}>
              ...
            </Button>
            <Button small disabled={props.disabled} title="Browse GAC / .NET Runtime assemblies" onClick={() => void openGac()}>
              GAC
            </Button>
            <Button small disabled={props.disabled || (!asmPath && !asmName)} title="Reload assembly metadata" onClick={() => setReloadTick((t) => t + 1)}>
              ↻
            </Button>
          </div>
          {(asmPath || asmName || loading || inspect?.error) ? (
            <div className="sqe-asm-meta">
              {loading ? (
                <span className="sqe-muted">Inspecting assembly metadata...</span>
              ) : inspect?.error ? (
                <span className="sqe-pathfield-resolved is-missing">{inspect.error}</span>
              ) : (
                <>
                  <span className={resolvedPath === null ? 'sqe-asm-path is-missing' : 'sqe-asm-path'} title={displayResolved}>
                    {displayResolved}
                  </span>
                  {metaBadge ? (
                    <span className="sqe-asm-badge" title={inspect?.assemblyFullName ?? undefined}>
                      {metaBadge}
                    </span>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </Field>

      <Field label="Root Class:">
        {types.length > 0 ? (
          <SearchableCombo
            value={m.className ?? ''}
            options={classOptions}
            placeholder={`Select a class (${types.length})...`}
            filterPlaceholder="Filter classes..."
            ariaLabel="Root Class"
            title={selectedType?.doc || m.className || undefined}
            disabled={props.disabled}
            onChange={(cls) => set({
              className: cls || undefined,
              member: undefined,
              params: [],
              extra: { ...m.extra, memberKind: undefined, static: undefined, access: undefined, chain: undefined, lastReturnType: undefined },
            })}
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

      <Field label=".NET Invocation:">
        {invocationOptions.length > 0 ? (
          <div className="sqe-invoke-bar" title={selectedInv?.member?.doc || undefined}>
            <div className="sqe-invoke-tokens">
              <button
                ref={invBtnRef}
                type="button"
                className="sqe-invoke-seg"
                disabled={props.disabled}
                aria-label=".NET Invocation"
                aria-haspopup="listbox"
                aria-expanded={invOpen}
                onClick={() => { if (!props.disabled) setInvOpen((v) => !v); }}
              >
                {sigParts.segments.length > 0 ? (
                  sigParts.segments.map((seg, idx) => (
                    <span key={idx}>
                      {idx > 0 ? <span className="sqe-invoke-dot">.</span> : null}
                      <strong className="sqe-invoke-name">{seg.label}</strong>
                      {seg.paramsText ? <span className="sqe-invoke-args">{seg.paramsText}</span> : null}
                    </span>
                  ))
                ) : (
                  <span className="sqe-invoke-placeholder">Click here to select a call</span>
                )}
              </button>
              {canAddChain ? (
                <button
                  ref={chainBtnRef}
                  type="button"
                  className="sqe-invoke-add"
                  disabled={props.disabled || chainLoading}
                  aria-label="Chain next .NET call"
                  aria-haspopup="listbox"
                  aria-expanded={chainOpen}
                  onClick={() => { if (!props.disabled) setChainOpen((v) => !v); }}
                >
                  {chainLoading ? '.loading...' : `.Click here to add a call`}
                </button>
              ) : null}
            </div>
            {chainSteps.length > 0 ? (
              <button
                type="button"
                className="sqe-invoke-undo"
                disabled={props.disabled}
                title="Remove last chained call"
                onClick={() => props.onChange(popDotNetChainSegment(m))}
              >
                ⌫
              </button>
            ) : null}
            {invOpen && !props.disabled ? (
              <SearchablePopover
                anchor={invBtnRef.current}
                options={invComboOptions}
                value={currentInvKey}
                filterPlaceholder="Filter members..."
                minWidth={420}
                onSelect={handleSelectInvocation}
                onClose={() => setInvOpen(false)}
              />
            ) : null}
            {chainOpen && !props.disabled ? (
              <SearchablePopover
                anchor={chainBtnRef.current}
                options={chainComboOptions}
                filterPlaceholder={`Filter ${shortClassName(primaryRetType ?? '')} members...`}
                minWidth={380}
                onSelect={(key) => {
                  const hit = chainEntries.find((o) => o.key === key);
                  if (!hit) return;
                  props.onChange(appendDotNetChainSegment(m, selectedType?.name ?? m.className ?? '', hit.member, hit.access));
                }}
                onClose={() => setChainOpen(false)}
              />
            ) : null}
          </div>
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
    </>
  );
}
