// The Module tab body, per adapter. Controlled: it edits a ModuleCall value, so the Step Settings pane
// (apply on change) and the Specify Module dialog (apply on OK) share it.
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { openOptionalParameters } from '../dialogs/OptionalParameters';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { adapterBlocked, adapterInfo, ADAPTERS } from './adapters';
import { ExprField } from './ExprField';
import { ParamsTable } from './ParamsTable';
import { PathField } from './PathField';
import { SequenceCallEditor } from './SequenceCallEditor';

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
      body = (
        <>
          <Field label="Project Path (Optional)"><PathField value={str(m.extra?.projectPath)} extensions={['lvproj']} docPath={p.self.path} onCommit={(v) => setExtra({ projectPath: v })} disabled={p.disabled} /></Field>
          {path(callType === 'Class Member Call' ? 'Class Path' : 'VI Path')}
          {callType === 'Class Member Call' ? text('Member', 'member') : null}
          <div className="sqe-form-row"><Button small onClick={async () => { const r = await openOptionalParameters(m.extra?.optional as Record<string, boolean> | undefined, !!p.hasInBuf); if (r) setExtra({ optional: r }); }} disabled={p.disabled}>Optional Parameters...</Button></div>
        </>
      );
      break;
    case 'Python':
      body = (
        <>
          {path('Module')}
          {callType !== 'Call Function' ? text('Class Name', 'className') : null}
          {text(callType === 'Get Attribute' || callType === 'Set Attribute' ? 'Attribute' : callType === 'Create Class Instance' ? 'Constructor' : 'Function', 'entry')}
          {callType !== 'Call Function' ? <Field label="Class Instance"><ExprField value={str(m.extra?.instanceExpr)} onCommit={(v) => setExtra({ instanceExpr: v })} disabled={p.disabled} placeholder="Locals.MyObject" /></Field> : null}
          <Field label="Interpreter Session"><ExprField value={str(m.extra?.session)} onCommit={(v) => setExtra({ session: v })} disabled={p.disabled} placeholder="Default session" /></Field>
        </>
      );
      break;
    case 'DotNet':
    case 'ActiveX':
      body = (
        <>
          {path(p.adapter === 'DotNet' ? 'Assembly' : 'Automation Server')}
          {text(p.adapter === 'DotNet' ? 'Class Name' : 'Object Class', 'className')}
          {callType !== 'Create Object' ? <Field label="Object Reference"><ExprField value={str(m.extra?.objectRef)} onCommit={(v) => setExtra({ objectRef: v })} disabled={p.disabled} placeholder="Locals.MyObject" /></Field> : null}
          {text(callType.includes('Property') ? 'Property' : 'Member', 'member')}
        </>
      );
      break;
    case 'DLL':
    case 'CVI':
      body = (
        <>
          {path('Module')}
          {text('Function', 'entry')}
          <Field label="Calling Convention">
            <Select value={str(m.extra?.callingConvention, 'cdecl')} options={[{ value: 'cdecl', label: 'C (cdecl)' }, { value: 'stdcall', label: 'Standard (stdcall)' }]} onChange={(v) => setExtra({ callingConvention: v })} disabled={p.disabled} />
          </Field>
          {p.adapter === 'CVI' ? <Field label="Source File"><PathField value={str(m.extra?.sourceFile)} extensions={['c']} docPath={p.self.path} onCommit={(v) => setExtra({ sourceFile: v })} disabled={p.disabled} /></Field> : null}
        </>
      );
      break;
    case 'SCPI':
      body = (
        <>
          <Field label="Instrument Session"><ExprField value={str(m.extra?.resource)} onCommit={(v) => setExtra({ resource: v })} disabled={p.disabled} placeholder='"TCPIP0::192.168.1.10::INSTR"' /></Field>
          {text('Command', 'entry')}
          <Field label="Timeout (ms)"><CommitInput value={String(m.extra?.timeoutMs ?? '')} onCommit={(v) => setExtra({ timeoutMs: v === '' ? undefined : Number(v) })} disabled={p.disabled} /></Field>
        </>
      );
      break;
    case 'LabFlow':
      body = <>{path('LabFlow Program')}{text('Entry', 'entry')}</>;
      break;
    case 'Executable':
      body = <>{path('Executable')}{text('Arguments', 'entry')}</>;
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
        {info.callTypes && info.callTypes.length > 1 ? (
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
