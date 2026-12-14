// The Properties tab of Step Settings: General, Run Options, Looping, Post Actions, Switching,
// Synchronization, Expressions, Preconditions, Requirements, Additional Results, Property Browser.
// Options follow NI's Step Settings pane panels; anything our StepSettings type does not model is kept
// in settings.extra so files round-trip.
import { useState } from 'react';
import type { PostAction, SequenceDoc, StepDoc, StepSettings } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { stepTypes } from '../../shared/steps/registry';
import { openAttributesDialog } from '../dialogs/Attributes';
import { openPreconditionBuilder } from '../dialogs/PreconditionBuilder';
import { Button, Check, CommitInput, Field, Grid, NumberInput, Select, SideNav, type Column } from '../dialogs/ui';
import { PropertyTree } from '../variables/PropertyTree';
import { ADAPTERS } from './adapters';
import { applyOps } from './edit';
import { ExprField } from './ExprField';
import type { ExprScope } from './exprContext';
import { changeAdapterOp, moduleOp, settingsOp, settingsSummary, stepTarget } from './stepOps';

export const PANELS = [
  { id: 'general', label: 'General' }, { id: 'runOptions', label: 'Run Options' }, { id: 'looping', label: 'Looping' },
  { id: 'postActions', label: 'Post Actions' }, { id: 'switching', label: 'Switching' }, { id: 'synchronization', label: 'Synchronization' },
  { id: 'expressions', label: 'Expressions' }, { id: 'preconditions', label: 'Preconditions' }, { id: 'requirements', label: 'Requirements' },
  { id: 'additionalResults', label: 'Additional Results' }, { id: 'propertyBrowser', label: 'Property Browser' },
] as const;
export type PanelId = (typeof PANELS)[number]['id'];

export interface PanelProps { docId: string; step: StepDoc; seq: SequenceDoc; scope: ExprScope; disabled?: boolean }

const save = (p: PanelProps, s: Partial<StepSettings>, label: string) => applyOps(p.docId, [settingsOp(p.step.id, s)], label);
const extra = (p: PanelProps) => (p.step.settings.extra ?? {}) as Record<string, unknown>;
const saveExtra = (p: PanelProps, patch: Record<string, unknown>, label: string) => save(p, { extra: { ...extra(p), ...patch } }, label);
const xs = (p: PanelProps, k: string, d: string) => (typeof extra(p)[k] === 'string' ? (extra(p)[k] as string) : d);

function General(p: PanelProps) {
  const types = stepTypes();
  return (
    <div className="sqe-form">
      <Field label="Name"><CommitInput value={p.step.name} disabled={p.disabled} ariaLabel="Step name" onCommit={(v) => v.trim() && void applyOps(p.docId, [{ op: 'renameStep', stepId: p.step.id, name: v.trim() }], 'Rename step')} /></Field>
      <Field label="Type">
        <span className="sqe-inline">
          <span className="sqe-readonly">{p.step.type}</span>
          <Select value="" ariaLabel="Change Step Type" disabled={p.disabled || types.length === 0} options={[{ value: '', label: types.length ? 'Change Step Type...' : 'No step types registered' }, ...types.filter((t) => t.type !== p.step.type).map((t) => ({ value: t.type, label: t.displayName }))]}
            onChange={(v) => {
              const t = types.find((x) => x.type === v);
              if (!t) return;
              // Change type: keep id, name, settings, module and comment; take the new type's properties.
              const fresh = t.create(p.step.name);
              const loc = STEP_GROUPS.map((g) => ({ g, arr: p.seq[g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup'] })).find((x) => x.arr.some((s) => s.id === p.step.id));
              if (!loc) return;
              const index = loc.arr.findIndex((s) => s.id === p.step.id);
              const next: StepDoc = { ...fresh, id: p.step.id, name: p.step.name, settings: p.step.settings, comment: p.step.comment, adapter: t.fixedAdapter ?? p.step.adapter, module: t.usesModule ? p.step.module : undefined };
              void applyOps(p.docId, [{ op: 'deleteSteps', stepIds: [p.step.id] }, { op: 'insertSteps', seq: p.seq.name, group: loc.g, index, steps: [next] }], 'Change step type');
            }} />
        </span>
      </Field>
      <Field label="Adapter"><Select value={p.step.adapter} options={ADAPTERS.map((a) => ({ value: a.id, label: a.label }))} disabled={p.disabled} ariaLabel="Adapter" onChange={(v) => void applyOps(p.docId, [changeAdapterOp(p.step, v)], 'Change adapter')} /></Field>
      <Field label="Icon"><Select value={xs(p, 'icon', '')} disabled={p.disabled} options={[{ value: '', label: 'Default for type' }, ...['test', 'action', 'call', 'flow', 'message', 'database', 'instrument', 'python', 'labview', 'dotnet', 'dll'].map((i) => ({ value: i, label: i }))]} onChange={(v) => void saveExtra(p, { icon: v }, 'Change icon')} /></Field>
      <Field label="Attributes"><Button small disabled={p.disabled} onClick={async () => { const r = await openAttributesDialog(`Attributes of ${p.step.name}`, (extra(p).attributes as Record<string, string>) ?? {}); if (r) void saveExtra(p, { attributes: r }, 'Edit attributes'); }}>Edit Attributes...</Button></Field>
      <Field label="Description"><span className="sqe-readonly">{[p.step.type, p.step.module?.path, p.step.module?.entry].filter(Boolean).join(', ')}</span></Field>
      <Field label="Settings"><span className="sqe-readonly">{settingsSummary(p.step).join(', ') || 'None'}</span></Field>
      <Field label="Comment"><CommitInput multiline value={p.step.comment ?? ''} disabled={p.disabled} ariaLabel="Comment" onCommit={(v) => void applyOps(p.docId, [{ op: 'setStepComment', stepId: p.step.id, comment: v }], 'Edit comment')} /></Field>
    </div>
  );
}

function RunOptions(p: PanelProps) {
  const s = p.step.settings;
  const m = p.step.module;
  return (
    <div className="sqe-form">
      {m ? (
        <>
          <Field label="Load Option"><Select value={m.loadOption ?? 'preload'} disabled={p.disabled} onChange={(v) => void applyOps(p.docId, [moduleOp(p.step, { loadOption: v as never })], 'Load option')} options={[
            { value: 'preloadWhenOpening', label: 'Preload when opening sequence file' }, { value: 'preload', label: 'Preload when execution begins' }, { value: 'loadDynamically', label: 'Load dynamically' }]} /></Field>
          <Field label="Unload Option"><Select value={m.unloadOption ?? 'withSequenceFile'} disabled={p.disabled} onChange={(v) => void applyOps(p.docId, [moduleOp(p.step, { unloadOption: v as never })], 'Unload option')} options={[
            { value: 'onError', label: 'Unload when precondition fails' }, { value: 'afterStep', label: 'Unload after step executes' }, { value: 'afterSequence', label: 'Unload after sequence executes' }, { value: 'withSequenceFile', label: 'Unload when sequence file is unloaded' }]} /></Field>
        </>
      ) : null}
      <Field label="Run Mode"><Select value={s.runMode} disabled={p.disabled} onChange={(v) => void save(p, { runMode: v as StepSettings['runMode'] }, 'Run mode')} options={[
        { value: 'Normal', label: 'Normal' }, { value: 'Skip', label: 'Skip' }, { value: 'ForcePass', label: 'Force Pass' }, { value: 'ForceFail', label: 'Force Fail' }]} /></Field>
      <Field label="Precondition Evaluation in Interactive Mode"><Select value={xs(p, 'interactivePrecondition', 'station')} disabled={p.disabled} onChange={(v) => void saveExtra(p, { interactivePrecondition: v }, 'Interactive precondition')} options={[
        { value: 'station', label: 'Use station option' }, { value: 'evaluate', label: 'Evaluate precondition' }, { value: 'skip', label: "Don't evaluate precondition" }]} /></Field>
      <Field label="Window Activation"><Select value={xs(p, 'windowActivation', 'none')} disabled={p.disabled} onChange={(v) => void saveExtra(p, { windowActivation: v }, 'Window activation')} options={[
        { value: 'none', label: 'None' }, { value: 'activateWhenDone', label: 'Activate when step completes' }, { value: 'activateIfDeactivated', label: 'If initially active, re-activate when step completes' }]} /></Field>
      <Field label="Result Recording Option"><Select value={!s.recordResult ? 'disabled' : extra(p).recordOverride ? 'override' : 'enabled'} disabled={p.disabled}
        onChange={(v) => void save(p, { recordResult: v !== 'disabled', extra: { ...extra(p), recordOverride: v === 'override' } }, 'Result recording')}
        options={[{ value: 'disabled', label: 'Disabled' }, { value: 'enabled', label: 'Enabled' }, { value: 'override', label: 'Enabled (override sequence setting)' }]} /></Field>
      <Check label="Step Failure Causes Sequence Failure" checked={s.stepFailureCausesSequenceFailure} disabled={p.disabled} onChange={(v) => void save(p, { stepFailureCausesSequenceFailure: v }, 'Step failure option')} />
      <Check label="Ignore Run-Time Errors" checked={s.ignoreRunTimeErrors} disabled={p.disabled} onChange={(v) => void save(p, { ignoreRunTimeErrors: v }, 'Ignore run-time errors')} />
      <Check label="Ignore Termination" checked={extra(p).ignoreTermination === true} disabled={p.disabled} onChange={(v) => void saveExtra(p, { ignoreTermination: v }, 'Ignore termination')} />
      <Field label="Sequence Call Trace Setting"><Select value={xs(p, 'traceSetting', 'current')} disabled={p.disabled} onChange={(v) => void saveExtra(p, { traceSetting: v }, 'Trace setting')} options={[
        { value: 'current', label: 'Use current trace setting' }, { value: 'enable', label: 'Enable tracing in sequence' }, { value: 'disable', label: 'Disable tracing in sequence' }, { value: 'initial', label: 'Use initial execution setting' }]} /></Field>
    </div>
  );
}

function Looping(p: PanelProps) {
  const l = p.step.settings.looping;
  const set = (patch: Partial<StepSettings['looping']>) => save(p, { looping: { ...l, ...patch } }, 'Looping');
  return (
    <div className="sqe-form">
      <Field label="Loop Type"><Select value={l.type} disabled={p.disabled} onChange={(v) => void set({ type: v as never })} options={[
        { value: 'None', label: 'None' }, { value: 'FixedIterations', label: 'Fixed number of loops' }, { value: 'PassFailCount', label: 'Pass/Fail count' }, { value: 'Custom', label: 'Custom' }]} /></Field>
      {l.type === 'FixedIterations' ? (
        <>
          <Field label="Number of Loops"><NumberInput min={0} value={l.iterations ?? 5} disabled={p.disabled} onCommit={(v) => void set({ iterations: Math.trunc(v) })} /></Field>
          <Field label="Loop Result is Fail if Passes Less Than"><NumberInput min={0} value={l.passCount ?? l.iterations ?? 5} disabled={p.disabled} onCommit={(v) => void set({ passCount: Math.trunc(v) })} /></Field>
        </>
      ) : null}
      {l.type === 'PassFailCount' ? (
        <>
          <Field label="Loop Until"><Select value={l.stopOn ?? 'pass'} disabled={p.disabled} onChange={(v) => void set({ stopOn: v as never })} options={[{ value: 'pass', label: 'Pass count reached' }, { value: 'fail', label: 'Fail count reached' }, { value: 'never', label: 'Maximum loops reached' }]} /></Field>
          <Field label="Pass Count"><NumberInput min={0} value={l.passCount ?? 1} disabled={p.disabled} onCommit={(v) => void set({ passCount: Math.trunc(v) })} /></Field>
          <Field label="Fail Count"><NumberInput min={0} value={l.failCount ?? 1} disabled={p.disabled} onCommit={(v) => void set({ failCount: Math.trunc(v) })} /></Field>
          <Field label="Maximum Number of Loops"><NumberInput min={0} value={l.iterations ?? 10} disabled={p.disabled} onCommit={(v) => void set({ iterations: Math.trunc(v) })} /></Field>
        </>
      ) : null}
      {l.type === 'Custom' ? (
        <>
          <Field label="Loop Initialization Expression"><ExprField value={l.initExpr ?? ''} disabled={p.disabled} onCommit={(v) => void set({ initExpr: v })} /></Field>
          <Field label="Loop Increment Expression"><ExprField value={l.incrementExpr ?? ''} disabled={p.disabled} onCommit={(v) => void set({ incrementExpr: v })} /></Field>
          <Field label="Loop While Expression"><ExprField value={l.whileExpr ?? ''} disabled={p.disabled} onCommit={(v) => void set({ whileExpr: v })} /></Field>
          <Field label="Loop Status Expression"><ExprField value={l.statusExpr ?? ''} disabled={p.disabled} onCommit={(v) => void set({ statusExpr: v })} /></Field>
        </>
      ) : null}
      {l.type !== 'None' ? <Check label="Record Result of Each Iteration" checked={l.recordIterationResults ?? true} disabled={p.disabled} onChange={(v) => void set({ recordIterationResults: v })} /> : null}
    </div>
  );
}

const PA_KINDS = [
  { value: 'next', label: 'Goto next step' }, { value: 'goto', label: 'Goto step' }, { value: 'terminate', label: 'Terminate execution' },
  { value: 'callback', label: 'Call sequence' }, { value: 'break', label: 'Break' },
];

function PostActionEditor(p: { value: PostAction; onChange(v: PostAction): void; seq: SequenceDoc; label: string; disabled?: boolean; allowCustom?: boolean }) {
  const v = p.value;
  const steps = STEP_GROUPS.flatMap((g) => p.seq[g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup']);
  if (v.kind === 'customCondition')
    return (
      <div className="sqe-subform">
        <Field label="Condition"><ExprField value={v.condition} disabled={p.disabled} onCommit={(c) => p.onChange({ ...v, condition: c })} /></Field>
        <PostActionEditor label="On Condition True" value={v.onTrue} seq={p.seq} disabled={p.disabled} onChange={(x) => p.onChange({ ...v, onTrue: x })} />
        <PostActionEditor label="On Condition False" value={v.onFalse} seq={p.seq} disabled={p.disabled} onChange={(x) => p.onChange({ ...v, onFalse: x })} />
      </div>
    );
  return (
    <Field label={p.label}>
      <span className="sqe-inline">
        <Select value={v.kind} options={PA_KINDS} disabled={p.disabled} ariaLabel={p.label} onChange={(k) => {
          if (k === 'goto') p.onChange({ kind: 'goto', stepId: steps[0]?.id ?? '' });
          else if (k === 'callback') p.onChange({ kind: 'callback', sequence: p.seq.name });
          else p.onChange({ kind: k as 'next' | 'terminate' | 'break' });
        }} />
        {v.kind === 'goto' ? <Select value={v.stepId} disabled={p.disabled} ariaLabel="Destination step" options={[{ value: '<Cleanup>', label: '<Cleanup>' }, ...steps.map((s) => ({ value: s.id, label: s.name }))]} onChange={(id) => p.onChange({ kind: 'goto', stepId: id })} /> : null}
        {v.kind === 'callback' ? <CommitInput value={v.sequence} disabled={p.disabled} ariaLabel="Sequence to call" onCommit={(s) => p.onChange({ kind: 'callback', sequence: s })} /> : null}
      </span>
    </Field>
  );
}

function PostActions(p: PanelProps) {
  const s = p.step.settings;
  const custom = s.onPass.kind === 'customCondition';
  return (
    <div className="sqe-form">
      <Check label="Use Custom Condition" checked={custom} disabled={p.disabled} onChange={(v) => void save(p, v
        ? { onPass: { kind: 'customCondition', condition: '', onTrue: s.onPass, onFalse: s.onFail }, onFail: { kind: 'next' } }
        : { onPass: s.onPass.kind === 'customCondition' ? s.onPass.onTrue : s.onPass, onFail: s.onPass.kind === 'customCondition' ? s.onPass.onFalse : s.onFail }, 'Post action')} />
      {custom ? (
        <PostActionEditor label="Custom" value={s.onPass} seq={p.seq} disabled={p.disabled} onChange={(v) => void save(p, { onPass: v }, 'Post action')} />
      ) : (
        <>
          <PostActionEditor label="On Pass" value={s.onPass} seq={p.seq} disabled={p.disabled} onChange={(v) => void save(p, { onPass: v }, 'On pass')} />
          <PostActionEditor label="On Fail" value={s.onFail} seq={p.seq} disabled={p.disabled} onChange={(v) => void save(p, { onFail: v }, 'On fail')} />
        </>
      )}
    </div>
  );
}

function Switching(p: PanelProps) {
  const sw = p.step.settings.switching;
  const x = (extra(p).switching ?? {}) as Record<string, string | boolean>;
  const setSw = (patch: Partial<NonNullable<StepSettings['switching']>>) => save(p, { switching: { routes: [], operation: 'connect', lifetime: 'step', ...sw, ...patch } }, 'Switching');
  const setX = (patch: Record<string, string | boolean>) => saveExtra(p, { switching: { ...x, ...patch } }, 'Switching');
  return (
    <div className="sqe-form">
      <Check label="Enable Switching" checked={!!sw} disabled={p.disabled} onChange={(v) => void save(p, { switching: v ? { routes: [], operation: 'connect', lifetime: 'step' } : undefined }, 'Switching')} />
      {sw ? (
        <>
          <Field label="Switch Virtual Device"><ExprField value={String(x.virtualDevice ?? '')} disabled={p.disabled} onCommit={(v) => void setX({ virtualDevice: v })} /></Field>
          <Field label="Operation"><Select value={sw.operation} disabled={p.disabled} onChange={(v) => void setSw({ operation: v as never })} options={[{ value: 'connect', label: 'Connect' }, { value: 'disconnect', label: 'Disconnect' }, { value: 'connectDisconnect', label: 'Connect/Disconnect' }]} /></Field>
          <Field label="Route(s)" hint="One route or route group per line."><CommitInput multiline value={sw.routes.join('\n')} disabled={p.disabled} onCommit={(v) => void setSw({ routes: v.split('\n').map((r) => r.trim()).filter(Boolean) })} /></Field>
          <Field label="Multiconnect Mode"><Select value={String(x.multiconnect ?? 'default')} disabled={p.disabled} onChange={(v) => void setX({ multiconnect: v })} options={[{ value: 'default', label: 'Use Default Setting for Route' }, { value: 'none', label: 'No Multiconnect' }, { value: 'multi', label: 'Multiconnect Routes' }]} /></Field>
          <Field label="Operation Order"><Select value={String(x.order ?? 'before')} disabled={p.disabled} onChange={(v) => void setX({ order: v })} options={[{ value: 'before', label: 'Disconnect before Connect' }, { value: 'after', label: 'Disconnect after Connect' }]} /></Field>
          <Field label="Connection Lifetime"><Select value={sw.lifetime} disabled={p.disabled} onChange={(v) => void setSw({ lifetime: v as never })} options={[{ value: 'step', label: 'Step' }, { value: 'sequence', label: 'Sequence' }, { value: 'execution', label: 'Execution' }, { value: 'manual', label: 'Manual' }]} /></Field>
          <Check label="Wait for Debounce before Executing Step" checked={x.waitForDebounce !== false} disabled={p.disabled} onChange={(v) => void setX({ waitForDebounce: v })} />
        </>
      ) : null}
    </div>
  );
}

function Synchronization(p: PanelProps) {
  const s = p.step.settings;
  const useLock = s.lock?.lockType === 'useLockName';
  const batch = s.batchSync ?? (extra(p).batchSyncUseModel ? 'model' : 'file');
  return (
    <div className="sqe-form">
      <Check label="Use Lock to Allow Only One Thread at a Time to Execute the Step" checked={useLock} disabled={p.disabled}
        onChange={(v) => void save(p, { lock: v ? { name: s.lock?.name ?? '"MyLock"', lockType: 'useLockName' } : { name: s.lock?.name ?? '', lockType: 'none' } }, 'Lock')} />
      {useLock ? <Field label="Lock Name or Reference Expression"><ExprField value={s.lock?.name ?? ''} disabled={p.disabled} onCommit={(v) => void save(p, { lock: { name: v, lockType: 'useLockName' } }, 'Lock name')} /></Field> : null}
      <Field label="Batch Synchronization"><Select value={batch} disabled={p.disabled}
        onChange={(v) => void save(p, { batchSync: v === 'model' || v === 'file' ? undefined : (v as StepSettings['batchSync']), extra: { ...extra(p), batchSyncUseModel: v === 'model' } }, 'Batch synchronization')}
        options={[{ value: 'file', label: 'Use sequence file setting' }, { value: 'model', label: 'Use model setting' }, { value: 'none', label: 'No synchronization' }, { value: 'serial', label: 'Serial (one thread at a time)' }, { value: 'parallel', label: 'Parallel (all threads enter simultaneously)' }, { value: 'oneThreadOnly', label: 'One thread only (first thread executes step, remaining threads skip)' }]} /></Field>
    </div>
  );
}

function Expressions(p: PanelProps) {
  const s = p.step.settings;
  return (
    <div className="sqe-form">
      <Field label="Pre-Expression"><ExprField multiline value={s.preExpression} disabled={p.disabled} onCommit={(v) => void save(p, { preExpression: v }, 'Pre-expression')} /></Field>
      <Field label="Post-Expression"><ExprField multiline value={s.postExpression} disabled={p.disabled} onCommit={(v) => void save(p, { postExpression: v }, 'Post-expression')} /></Field>
      <Field label="Status Expression"><ExprField multiline value={s.statusExpression} disabled={p.disabled} placeholder="Step type default" onCommit={(v) => void save(p, { statusExpression: v }, 'Status expression')} /></Field>
    </div>
  );
}

function Preconditions(p: PanelProps) {
  return (
    <div className="sqe-form">
      <Field label="Precondition Expression"><ExprField multiline value={p.step.settings.precondition} disabled={p.disabled} placeholder="Always run" onCommit={(v) => void save(p, { precondition: v }, 'Precondition')} /></Field>
      <div className="sqe-form-row">
        <Button disabled={p.disabled} onClick={async () => { const r = await openPreconditionBuilder(p.step.settings.precondition, p.seq, p.scope); if (r !== undefined) void save(p, { precondition: r }, 'Precondition'); }}>Precondition Builder...</Button>
      </div>
    </div>
  );
}

function Requirements(p: PanelProps) {
  return (
    <div className="sqe-form">
      <Field label="Requirements List" hint="One requirement ID per line."><CommitInput multiline value={p.step.settings.requirements.join('\n')} disabled={p.disabled} onCommit={(v) => void save(p, { requirements: v.split('\n').map((x) => x.trim()).filter(Boolean) }, 'Requirements')} /></Field>
    </div>
  );
}

type AR = StepSettings['additionalResults'][number];

function AdditionalResults(p: PanelProps) {
  const rows = p.step.settings.additionalResults;
  const [sel, setSel] = useState<string | null>(null);
  const setRows = (r: AR[]) => save(p, { additionalResults: r }, 'Additional results');
  const set = (i: number, patch: Partial<AR>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const i = sel === null ? -1 : Number(sel);
  const params = p.step.module?.params ?? [];
  const columns: Column<AR>[] = [
    { id: 'name', label: 'Name', width: '1fr', render: (r, k) => <CommitInput value={r.name} disabled={p.disabled} onCommit={(v) => set(k, { name: v })} ariaLabel="Result name" /> },
    { id: 'value', label: 'Value to Log', width: '1.6fr', render: (r, k) => <ExprField value={r.valueExpr} disabled={p.disabled} onCommit={(v) => set(k, { valueExpr: v })} ariaLabel="Value to log" /> },
    { id: 'cond', label: 'Condition', width: '1fr', render: (r, k) => <ExprField value={r.condition ?? ''} disabled={p.disabled} placeholder="Always" onCommit={(v) => set(k, { condition: v || undefined })} ariaLabel="Condition" /> },
    { id: 'report', label: 'In Report', width: '0.5fr', render: (r, k) => <Check label="" checked={r.includeInReport ?? true} disabled={p.disabled} onChange={(v) => set(k, { includeInReport: v })} /> },
    { id: 'meas', label: 'Measurement', width: '0.6fr', render: (r, k) => <Check label="" checked={!!r.isMeasurement} disabled={p.disabled} onChange={(v) => set(k, { isMeasurement: v })} /> },
    { id: 'limit', label: 'Limit', width: '0.4fr', render: (r, k) => <Check label="" checked={!!r.isLimit} disabled={p.disabled} onChange={(v) => set(k, { isLimit: v })} /> },
  ];
  const listed = params.filter((x) => !rows.some((r) => r.name === x.name));
  return (
    <div className="sqe-form">
      <div className="sqe-toolbar">
        <Select value="" ariaLabel="Add Result From List" disabled={p.disabled || listed.length === 0} options={[{ value: '', label: listed.length ? 'Add Result From List...' : 'No parameters to add' }, ...listed.map((x) => ({ value: x.name, label: `Parameter: ${x.name}` }))]}
          onChange={(name) => { const x = params.find((q) => q.name === name); if (x) void setRows([...rows, { name: x.name, valueExpr: x.valueExpr, includeInReport: true, type: x.type }]); }} />
        <Button small disabled={p.disabled} onClick={() => void setRows([...rows, { name: `Result${rows.length}`, valueExpr: '', includeInReport: true }])}>Add Custom Result</Button>
        <Button small disabled={i < 0 ? 'Select a result.' : p.disabled} onClick={() => { void setRows(rows.filter((_, k) => k !== i)); setSel(null); }}>Remove</Button>
        <Button small disabled={i <= 0 ? 'Select a result below the first.' : p.disabled} onClick={() => { const n = [...rows]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; void setRows(n); setSel(String(i - 1)); }}>Move Up</Button>
        <Button small disabled={i < 0 || i >= rows.length - 1 ? 'Select a result above the last.' : p.disabled} onClick={() => { const n = [...rows]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; void setRows(n); setSel(String(i + 1)); }}>Move Down</Button>
      </div>
      <Grid columns={columns} rows={rows} rowKey={(_r, k) => String(k)} selected={sel} onSelect={setSel} empty="No additional results." />
    </div>
  );
}

function PropertyBrowser(p: PanelProps) {
  const [filter, setFilter] = useState('');
  return (
    <div className="sqe-form sqe-fill">
      <input className="sqe-input" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter properties" />
      <PropertyTree
        roots={[{ key: 'Step', label: `Step ('${p.step.name}')`, prop: p.step.props, lookup: 'Step' }]}
        filter={filter}
        showType
        initiallyExpanded={['Step']}
        editable={!p.disabled}
        onSetValue={(row, value) => void applyOps(p.docId, [{ op: 'setValue', target: stepTarget(p.step.id), path: row.path, value: value ?? null }], `Edit ${row.lookup}`)}
      />
    </div>
  );
}

const BODIES: Record<PanelId, (p: PanelProps) => React.ReactElement> = {
  general: General, runOptions: RunOptions, looping: Looping, postActions: PostActions, switching: Switching,
  synchronization: Synchronization, expressions: Expressions, preconditions: Preconditions, requirements: Requirements,
  additionalResults: AdditionalResults, propertyBrowser: PropertyBrowser,
};

export function PropertiesTab(p: PanelProps & { panel: PanelId; onPanel(id: PanelId): void }) {
  const Body = BODIES[p.panel];
  return (
    <div className="sqe-props">
      <SideNav items={PANELS.map((x) => ({ id: x.id, label: x.label }))} active={p.panel} onChange={(id) => p.onPanel(id as PanelId)} />
      <div className="sqe-props-body"><Body {...p} /></div>
    </div>
  );
}
