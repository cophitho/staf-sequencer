// The Module tab body, per adapter. Controlled: it edits a ModuleCall value, so the Step Settings pane
// (apply on change) and the Specify Module dialog (apply on OK) share it.
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { Field, Select } from '../dialogs/ui';
import { ActiveXModuleEditor } from './ActiveXModuleEditor';
import { adapterBlocked, adapterInfo, ADAPTERS } from './adapters';
import { DllModuleEditor } from './DllModuleEditor';
import { DotNetModuleEditor } from './DotNetModuleEditor';
import { ExecutableModuleEditor } from './ExecutableModuleEditor';
import { LabViewModuleEditor } from './LabViewModuleEditor';
import { ParamsTable } from './ParamsTable';
import { PathField } from './PathField';
import { PythonModuleEditor } from './PythonModuleEditor';
import { ScpiModuleEditor } from './ScpiModuleEditor';
import { SequenceCallEditor } from './SequenceCallEditor';
import { CommitInput } from '../dialogs/ui';

export interface ModuleEditorProps {
  adapter: string;
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  /** Change the adapter (the pane turns this into changeAdapterOp). Omit to hide the ring. */
  onAdapter?(adapter: string): void;
  self: { doc: SequenceFileDoc; path: string | null };
  openFiles: { path: string | null; name: string; doc: SequenceFileDoc }[];
  hasInBuf?: boolean;
  disabled?: boolean;
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function ModuleEditor(p: ModuleEditorProps) {
  const m = p.module;
  const info = adapterInfo(p.adapter);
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
      body = <DotNetModuleEditor module={m} onChange={p.onChange} self={p.self} disabled={p.disabled} />;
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

  return (
    <div className="sqe-module">
      <div className="sqe-form">
        {p.onAdapter ? (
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
        <ParamsTable params={m.params} onChange={(params) => set({ params })} disabled={p.disabled} />
      ) : null}
    </div>
  );
}
