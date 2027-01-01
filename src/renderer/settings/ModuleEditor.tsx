// The Module tab body, per adapter. Controlled: it edits a ModuleCall value, so the Step Settings pane
// (apply on change) and the Specify Module dialog (apply on OK) share it.
import { useEffect, useState } from 'react';
import type { DotNetInspectResult } from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { CommitInput, Field, Select } from '../dialogs/ui';
import { ActiveXModuleEditor } from './ActiveXModuleEditor';
import { adapterBlocked, adapterInfo, ADAPTERS } from './adapters';
import { DllModuleEditor } from './DllModuleEditor';
import { DotNetModuleEditor } from './DotNetModuleEditor';
import { ExecutableModuleEditor } from './ExecutableModuleEditor';
import { LabViewModuleEditor } from './LabViewModuleEditor';
import { groupDotNetParams } from './modulePrototypes';
import { ParamsTable, type ObjectRefRow, type VirtualReturnRow } from './ParamsTable';
import { PathField } from './PathField';
import { PythonModuleEditor } from './PythonModuleEditor';
import { ScpiModuleEditor } from './ScpiModuleEditor';
import { SequenceCallEditor } from './SequenceCallEditor';

export interface ModuleEditorProps {
  adapter: string;
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  /** Change the adapter (the pane turns this into changeAdapterOp). Omit to hide the ring. */
  onAdapter?(adapter: string): void;
  /** When true, hides the Adapter form row (used when Step Settings places it on the tab bar). */
  hideAdapterRow?: boolean;
  self: { doc: SequenceFileDoc; path: string | null };
  openFiles: { path: string | null; name: string; doc: SequenceFileDoc }[];
  hasInBuf?: boolean;
  disabled?: boolean;
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function ModuleEditor(p: ModuleEditorProps) {
  const m = p.module;
  const info = adapterInfo(p.adapter);
  const [dotNetInspect, setDotNetInspect] = useState<DotNetInspectResult | null>(null);
  useEffect(() => { if (p.adapter !== 'DotNet') setDotNetInspect(null); }, [p.adapter]);
  const set = (patch: Partial<ModuleCall>) => p.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });
  const platform = typeof window !== 'undefined' ? window.sq?.app.platform ?? 'darwin' : 'darwin';
  const blocked = adapterBlocked(p.adapter, platform);
  const callType = str(m.extra?.callType, info.callTypes?.[0] ?? '');
  const path = (label: string) => (
    <Field label={label}><PathField value={m.path ?? ''} extensions={info.extensions} docPath={p.self.path} onCommit={(v) => set({ path: v })} disabled={p.disabled} ariaLabel={label} /></Field>
  );
  const text = (label: string, key: 'entry' | 'className' | 'member') => (
    <Field label={label}><CommitInput value={m[key] ?? ''} onCommit={(v) => set({ [key]: v })} disabled={p.disabled} ariaLabel={label} /></Field>
  );

  let body: React.ReactNode;
  switch (p.adapter) {
    case 'None':
      body = <p className="sqe-muted">This step does not call a code module.</p>;
      break;
    case 'Sequence':
      body = <SequenceCallEditor module={m} onChange={p.onChange} self={p.self} openFiles={p.openFiles} disabled={p.disabled} />;
      break;
    case 'LabVIEW':
      body = <LabViewModuleEditor module={m} onChange={p.onChange} self={p.self} callType={callType} hasInBuf={p.hasInBuf} disabled={p.disabled} />;
      break;
    case 'Python':
      body = <PythonModuleEditor module={m} onChange={p.onChange} self={p.self} disabled={p.disabled} />;
      break;
    case 'DotNet':
      body = <DotNetModuleEditor module={m} onChange={p.onChange} onInspect={setDotNetInspect} self={p.self} disabled={p.disabled} />;
      break;
    case 'ActiveX':
      body = <ActiveXModuleEditor module={m} onChange={p.onChange} self={p.self} disabled={p.disabled} />;
      break;
    case 'DLL':
    case 'CVI':
      body = <DllModuleEditor adapter={p.adapter} module={m} onChange={p.onChange} self={p.self} disabled={p.disabled} />;
      break;
    case 'SCPI':
      body = <ScpiModuleEditor module={m} onChange={p.onChange} disabled={p.disabled} />;
      break;
    case 'LabFlow':
      body = <>{path('LabFlow Program')}{text('Entry', 'entry')}</>;
      break;
    case 'Executable':
      body = <ExecutableModuleEditor module={m} onChange={p.onChange} self={p.self} disabled={p.disabled} />;
      break;
    default:
      body = <>{path('Module')}{text('Entry', 'entry')}{text('Class', 'className')}{text('Member', 'member')}</>;
  }

  // ---- .NET grouped tree table metadata (keeps Return Value & Class Object synced with extra.instance) ----
  const isDotNet = p.adapter === 'DotNet';
  const dotNetGroups = isDotNet && (m.className || m.member || m.params.length > 0) ? groupDotNetParams(m) : undefined;
  const memberKind = str(m.extra?.memberKind);
  const isCtor = isDotNet && (memberKind === 'constructor' || (!m.member && memberKind !== 'property' && memberKind !== 'field' && Boolean(m.className)));
  const isStatic = Boolean(m.extra?.static);
  const instanceExpr = str(m.extra?.instance) || str(m.extra?.objectRef);
  const hasSeg0Return = m.params.some((x) => x.direction === 'return' && Number(x.extra?.segmentIndex ?? 0) === 0);

  const virtualReturnRow: VirtualReturnRow | undefined = isCtor && !hasSeg0Return && m.className
    ? {
        type: m.className,
        valueExpr: instanceExpr,
        dispose: Boolean(m.extra?.dispose),
        onChange: (val) => setExtra({ instance: val, objectRef: undefined }),
        onDisposeChange: (v) => setExtra({ dispose: v }),
      }
    : undefined;

  const objectRefRow: ObjectRefRow | undefined = isDotNet && !isCtor && !isStatic && m.className
    ? {
        type: m.className,
        valueExpr: instanceExpr,
        onChange: (val) => setExtra({ instance: val, objectRef: undefined }),
      }
    : undefined;

  const isReflectedAdapter = ['Python', 'DLL', 'CVI', 'ActiveX', 'LabVIEW'].includes(p.adapter)
    && m.params.some((x) => Boolean(x.type) || Boolean(x.extra?.doc));

  return (
    <div className="sqe-module">
      <div className="sqe-form is-compact">
        {p.onAdapter && !p.hideAdapterRow ? (
          <Field label="Adapter">
            <Select value={p.adapter} options={ADAPTERS.map((a) => ({ value: a.id, label: a.label }))} onChange={(v) => p.onAdapter!(v)} disabled={p.disabled} ariaLabel="Adapter" />
          </Field>
        ) : null}
        {info.callTypes && info.callTypes.length > 1 && p.adapter !== 'DotNet' && p.adapter !== 'Python' && p.adapter !== 'ActiveX' && p.adapter !== 'SCPI' ? (
          <Field label="Call Type"><Select value={callType} options={info.callTypes.map((c) => ({ value: c, label: c }))} onChange={(v) => setExtra({ callType: v })} disabled={p.disabled} ariaLabel="Call Type" /></Field>
        ) : null}
        {blocked ? <div className="sqe-flag" role="note">{blocked}</div> : null}
        {body}
      </div>
      {p.adapter !== 'None' && p.adapter !== 'Sequence' ? (
        <ParamsTable
          params={m.params}
          onChange={(params) => set({ params })}
          disabled={p.disabled}
          showDispose={isDotNet}
          reflected={isReflectedAdapter}
          groups={dotNetGroups}
          virtualReturnRow={virtualReturnRow}
          objectRefRow={objectRefRow}
          dotNetTypes={isDotNet && dotNetInspect?.ok ? dotNetInspect.types : undefined}
          dotNetClassName={isDotNet ? m.className : undefined}
          dotNetMemberName={isDotNet ? m.member : undefined}
          dotNetInspectCtx={isDotNet ? {
            path: dotNetInspect?.resolvedPath || m.path || undefined,
            assemblyName: str(m.extra?.assemblyName) || undefined,
            baseDir: p.self.path ? p.self.path.replace(/[\\/][^\\/]*$/, '') : null,
          } : undefined}
          onReturnValueChange={isCtor ? (val) => setExtra({ instance: val, objectRef: undefined }) : undefined}
        />
      ) : null}
    </div>
  );
}
