// Sequence File Properties and full Sequence Properties dialog boxes (Task 47 + Phase 2.4 Entry Point configuration).
// Values live in SequenceFileData members and Sequence.props / RTS; edits go through SeqEditOps so undo works.
import { useState } from 'react';
import type { ModelOption, SequenceDoc, SequenceFileDoc, SequenceKind } from '../../shared/model/doc';
import { ENGINE_CALLBACK_CATALOG } from '../../shared/model/process-model';
import type { PropertyObject, PropKind, Scalar } from '../../shared/model/property';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';
import { applyOps } from '../settings/edit';
import { setPropOps } from '../settings/stepOps';
import { useDocs } from '../store/docs';
import { openExpressionBrowser } from './ExpressionBrowser';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field, Select, Tabs, type Option } from './ui';

const field = (p: PropertyObject, name: string) => p.fields?.find((f) => f.name === name);
const subField = (p: PropertyObject, containerName: string, name: string) => {
  const c = field(p, containerName);
  return c ? field(c, name) : undefined;
};

/** Reads a member as a string, whatever kind it was stored as. */
const read = (p: PropertyObject, name: string, def: string) => {
  const v = field(p, name)?.value;
  return v === undefined || v === null ? def : String(v);
};

const readSub = (p: PropertyObject, c: string, name: string, def: string) => {
  const v = subField(p, c, name)?.value;
  return v === undefined || v === null ? def : String(v);
};

const readSubAny = (p: PropertyObject, c: string, names: string[], def: string) => {
  for (const name of names) {
    const v = subField(p, c, name)?.value;
    if (v !== undefined && v !== null && String(v) !== '') return String(v);
  }
  return def;
};

const readSubBoolAny = (p: PropertyObject, c: string, names: string[], def = false) => {
  for (const name of names) {
    const f = subField(p, c, name);
    if (f !== undefined && f.value !== undefined && f.value !== null) return Boolean(f.value);
  }
  return def;
};

/** Ops that store `value` at `name`, keeping the member's existing kind (number or string). */
function writeOps(root: PropertyObject, target: PropTarget, name: string, value: string, numeric: boolean): SeqEditOp[] {
  const existing = field(root, name);
  const kind: PropKind = existing ? existing.kind : numeric ? 'Number' : 'String';
  const v: Scalar = kind === 'Number' ? Number(value) : kind === 'Boolean' ? value === 'true' || value === '1' : value;
  if (existing && String(existing.value) === String(v)) return [];
  return setPropOps(root, target, name, v, kind);
}

/** Writes a property under `RTS.<name>`, creating `RTS` if absent when value differs from default. */
function writeRtsOps(root: PropertyObject, target: PropTarget, name: string, value: Scalar, kind: PropKind, onlyIfChangedFrom?: Scalar): SeqEditOp[] {
  const rts = field(root, 'RTS');
  const existing = rts ? field(rts, name) : undefined;
  if (!existing && onlyIfChangedFrom !== undefined && value === onlyIfChangedFrom) return [];
  if (existing && existing.value === value) return [];
  if (!rts) {
    return [{
      op: 'insertProperty',
      target,
      parentPath: '',
      prop: {
        name: 'RTS',
        kind: 'Container',
        flags: 0,
        fields: [{ name, kind, flags: 0, value }],
      },
    }];
  }
  return setPropOps(root, target, `RTS.${name}`, value, kind);
}

const LOAD_FILE: Option<string>[] = [
  { value: 'UseStepLoadOpt', label: 'Use the load option of each step' }, { value: 'PreloadWhenExecuted', label: 'Preload when execution begins' },
  { value: 'PreloadWhenOpened', label: 'Preload when opening the file' }, { value: 'LoadDynamically', label: 'Load dynamically' },
];
const UNLOAD_FILE: Option<string>[] = [
  { value: 'UseStepUnloadOpt', label: 'Use the unload option of each step' }, { value: 'UnloadWithFile', label: 'Unload when the file is closed' },
  { value: 'UnloadAfterSequence', label: 'Unload after the sequence runs' }, { value: 'UnloadAfterStep', label: 'Unload after the step runs' },
  { value: 'UnloadOnError', label: 'Unload when an error occurs' },
];
const FILE_TYPE: Option<string>[] = [
  { value: '0', label: 'Normal sequence file' }, { value: '1', label: 'Process model file' },
  { value: '2', label: 'Station callbacks file' }, { value: '3', label: 'Front-end callbacks file' },
];
const GLOBALS_SCOPE: Option<string>[] = [{ value: '0', label: 'Separate copy for each execution' }, { value: '1', label: 'Shared by all executions' }];
const BATCH_SYNC: Option<string>[] = [
  { value: '0', label: 'Use the model setting' }, { value: '1', label: 'No synchronization' }, { value: '2', label: 'Serial (one thread at a time)' },
  { value: '3', label: 'Parallel' }, { value: '4', label: 'One thread only' },
];

interface FileDraft { version: string; load: string; unload: string; type: string; scope: string; batch: string; model: ModelOption; protection?: 'none' | 'lockedForEdit' | 'lockedForView' }

function fileDraft(doc: SequenceFileDoc): FileDraft {
  const p = doc.props;
  return {
    version: read(p, 'Version', '0.0.0.0'), load: read(p, 'LoadOpt', 'UseStepLoadOpt'), unload: read(p, 'UnloadOpt', 'UseStepUnloadOpt'),
    type: read(p, 'Type', '0'), scope: read(p, 'SFGlobalsScope', '0'), batch: read(p, 'BatchSync', '0'), model: { ...doc.modelOption },
    protection: doc.protection ?? 'none',
  };
}

export function fileDraftOps(doc: SequenceFileDoc, d: FileDraft): SeqEditOp[] {
  const t: PropTarget = { tree: 'fileProps' };
  const ops = [
    ...writeOps(doc.props, t, 'Version', d.version, false), ...writeOps(doc.props, t, 'LoadOpt', d.load, false),
    ...writeOps(doc.props, t, 'UnloadOpt', d.unload, false), ...writeOps(doc.props, t, 'Type', d.type, true),
    ...writeOps(doc.props, t, 'SFGlobalsScope', d.scope, true), ...writeOps(doc.props, t, 'BatchSync', d.batch, true),
  ];
  const m = doc.modelOption;
  if (m.kind !== d.model.kind || (m.path ?? '') !== (d.model.path ?? '')) ops.push({ op: 'setModelOption', option: d.model.kind === 'file' ? d.model : { kind: d.model.kind } });
  if (d.protection !== undefined && (doc.protection ?? 'none') !== d.protection) ops.push({ op: 'setFileProtection', protection: d.protection });
  return ops;
}

export const VERSION_RE = /^\d+(\.\d+){0,3}$/;

function FilePropsBody(props: { docId: string; close(): void }) {
  const doc = useDocs.getState().docs[props.docId];
  const info = useDocs.getState().infos[props.docId];
  const [d, setD] = useState<FileDraft>(() => fileDraft(doc));
  const [tab, setTab] = useState('general');
  const set = (p: Partial<FileDraft>) => setD({ ...d, ...p });
  const versionError = VERSION_RE.test(d.version) ? null : 'Use up to four numbers separated by dots, for example 1.2.0.0.';
  const ok = async () => { const ops = fileDraftOps(doc, d); if (!ops.length || (await applyOps(props.docId, ops, 'Sequence File Properties'))) props.close(); };
  return (
    <DialogFrame title={`Sequence File Properties - ${info?.name ?? 'Untitled'}`} icon="sequenceFile" wide onOk={() => void ok()} okDisabled={versionError ?? false} onCancel={props.close} testId="file-props">
      <Tabs tabs={[{ id: 'general', label: 'General' }, { id: 'advanced', label: 'Advanced' }, { id: 'sync', label: 'Synchronization' }]} active={tab} onChange={setTab} />
      <div className="sqe-tab-body">
        {tab === 'general' ? (
          <>
            <Field label="Path"><span className="sqe-muted">{doc.path ?? 'Not saved yet'}</span></Field>
            <Field label="Format"><span className="sqe-muted">{doc.format === 'new' ? 'New file' : doc.format.toUpperCase()}{doc.fileVersion ? `, written by version ${doc.fileVersion}` : ''}</span></Field>
            <Field label="File Version" hint={versionError ?? undefined}><input className="sqe-input" value={d.version} onChange={(e) => set({ version: e.target.value })} aria-label="File Version" /></Field>
            <Field label="Load Option"><Select value={d.load} options={LOAD_FILE} onChange={(v) => set({ load: v })} /></Field>
            <Field label="Unload Option"><Select value={d.unload} options={UNLOAD_FILE} onChange={(v) => set({ unload: v })} /></Field>
            <Field label="Model Option">
              <Select<ModelOption['kind']> value={d.model.kind} onChange={(k) => set({ model: { ...d.model, kind: k } })} options={[{ value: 'station', label: 'Use the station model' }, { value: 'file', label: 'Require a specific model' }, { value: 'none', label: 'No model' }]} />
            </Field>
            {d.model.kind === 'file' ? (
              <Field label="Model File">
                <span className="sqe-inline">
                  <input className="sqe-input" value={d.model.path ?? ''} onChange={(e) => set({ model: { kind: 'file', path: e.target.value } })} aria-label="Model File" />
                  <button type="button" className="sqe-btn is-small" onClick={async () => { const r = await window.sq?.editor?.pickFiles({ title: 'Model File', extensions: ['seq'] }); if (r?.[0]) set({ model: { kind: 'file', path: r[0] } }); }}>...</button>
                </span>
              </Field>
            ) : null}
          </>
        ) : tab === 'advanced' ? (
          <>
            <Field label="Type" hint="A process model or callbacks file adds model and callback sequences to the Sequences list."><Select value={d.type} options={FILE_TYPE} onChange={(v) => set({ type: v })} /></Field>
            <Field label="File Globals"><Select value={d.scope} options={GLOBALS_SCOPE} onChange={(v) => set({ scope: v })} /></Field>
            <Field label="File Protection" hint="Lock editing or viewing on this sequence file.">
              <Select<'none' | 'lockedForEdit' | 'lockedForView'>
                value={d.protection ?? 'none'}
                onChange={(protection) => set({ protection })}
                options={[
                  { value: 'none', label: 'Not protected' },
                  { value: 'lockedForEdit', label: 'Locked for editing' },
                  { value: 'lockedForView', label: 'Locked for viewing' },
                ]}
              />
            </Field>
          </>
        ) : (
          <Field label="Batch Synchronization" hint="How steps in this file synchronize across test sockets in a batch model."><Select value={d.batch} options={BATCH_SYNC} onChange={(v) => set({ batch: v })} /></Field>
        )}
      </div>
    </DialogFrame>
  );
}

export function openSequenceFileProperties(docId?: string | null): Promise<void> {
  const id = docId ?? useDocs.getState().selection.docId;
  if (!id || !useDocs.getState().docs[id]) return Promise.resolve();
  return openDialog<void>((api) => <FilePropsBody docId={id} close={() => api.close()} />).then(() => undefined);
}

// ---- Sequence Properties (full: General, Advanced, Model / Entry Point) --------------------------

const KINDS: Option<SequenceKind>[] = [
  { value: 'Normal', label: 'Normal' },
  { value: 'Callback', label: 'Callback' },
  { value: 'ExecutionEntryPoint', label: 'Execution Entry Point' },
  { value: 'ConfigurationEntryPoint', label: 'Configuration Entry Point' },
];

export interface SeqDraft {
  name: string;
  comment: string;
  record: boolean;
  failureAction: string;
  kind: SequenceKind;
  optimizeNonReentrant?: boolean;
  epNameExpr?: string;
  epEnabledExpr?: string;
  epHiddenExpr?: string;
  epIgnoreClient?: boolean;
  epHide?: boolean;
  epShowAll?: boolean;
  epDescription?: string;
}

export function seqDraftOps(seq: SequenceDoc, d: SeqDraft): SeqEditOp[] {
  const t: PropTarget = { tree: 'seqProps', seq: seq.name };
  const ops: SeqEditOp[] = [
    ...writeOps(seq.props, t, 'RecordResults', d.record ? '1' : '0', true),
    ...writeOps(seq.props, t, 'FailureAction', d.failureAction, true),
  ];
  if (d.optimizeNonReentrant !== undefined) {
    ops.push(...writeRtsOps(seq.props, t, 'OptimizeNonReentrantCalls', d.optimizeNonReentrant, 'Boolean', false));
  }
  if (d.kind !== seq.kind) {
    ops.push({ op: 'setSequenceKind', name: seq.name, kind: d.kind });
  }
  if (d.kind === 'ExecutionEntryPoint' || d.kind === 'ConfigurationEntryPoint') {
    if (d.epNameExpr !== undefined) ops.push(...writeRtsOps(seq.props, t, 'EPNameExpr', d.epNameExpr, 'Expression', ''));
    if (d.epEnabledExpr !== undefined) ops.push(...writeRtsOps(seq.props, t, 'EPEnabledExpr', d.epEnabledExpr, 'Expression', ''));
    if (d.epHiddenExpr !== undefined) ops.push(...writeRtsOps(seq.props, t, 'EntryPointHiddenExpr', d.epHiddenExpr, 'Expression', ''));
    if (d.epIgnoreClient !== undefined) ops.push(...writeRtsOps(seq.props, t, 'EPIgnoreClient', d.epIgnoreClient, 'Boolean', false));
    if (d.epHide !== undefined) ops.push(...writeRtsOps(seq.props, t, 'EntryPointHide', d.epHide, 'Boolean', false));
    if (d.epShowAll !== undefined) ops.push(...writeRtsOps(seq.props, t, 'ShowEPAlways', d.epShowAll, 'Boolean', false));
    if (d.epDescription !== undefined) ops.push(...writeRtsOps(seq.props, t, 'Description', d.epDescription, 'String', ''));
  }
  if ((seq.comment ?? '') !== d.comment) ops.push({ op: 'setSequenceComment', name: seq.name, comment: d.comment });
  if (d.name !== seq.name) ops.push({ op: 'renameSequence', name: seq.name, newName: d.name });
  return ops;
}

function SeqPropsBody(props: { docId: string; doc: SequenceFileDoc; seq: SequenceDoc; taken: string[]; close(): void }) {
  const s = props.seq;
  const [d, setD] = useState<SeqDraft>({
    name: s.name,
    comment: s.comment ?? '',
    record: read(s.props, 'RecordResults', '1') !== '0',
    failureAction: read(s.props, 'FailureAction', '0'),
    kind: s.kind,
    optimizeNonReentrant: readSubBoolAny(s.props, 'RTS', ['OptimizeNonReentrantCalls'], false),
    epNameExpr: readSubAny(s.props, 'RTS', ['EPNameExpr', 'EntryPointNameExpr'], ''),
    epEnabledExpr: readSubAny(s.props, 'RTS', ['EPEnabledExpr', 'EntryPointEnabledExpr'], ''),
    epHiddenExpr: readSub(s.props, 'RTS', 'EntryPointHiddenExpr', ''),
    epIgnoreClient: readSubBoolAny(s.props, 'RTS', ['EPIgnoreClient', 'EntryPointIgnoreClientFile'], false),
    epHide: readSubBoolAny(s.props, 'RTS', ['EntryPointHide'], false) || read(s.props, 'Hidden', '0') === 'true' || read(s.props, 'Hidden', '0') === '1',
    epShowAll: readSubBoolAny(s.props, 'RTS', ['ShowEPAlways', 'EntryPointShowForAllWindows'], false),
    epDescription: readSubAny(s.props, 'RTS', ['Description', 'EPMenuHint'], ''),
  });
  const [tab, setTab] = useState('general');
  const set = (p: Partial<SeqDraft>) => setD({ ...d, ...p });
  const n = d.name.trim();
  const error = !n ? 'A sequence needs a name.' : n !== s.name && props.taken.includes(n) ? `A sequence named "${n}" already exists.` : false;
  const ok = async () => {
    const ops = seqDraftOps(s, { ...d, name: n });
    if (ops.length && !(await applyOps(props.docId, ops, 'Sequence Properties'))) return;
    if (n !== s.name) useDocs.getState().select({ sequence: n });
    props.close();
  };
  const browseExpr = async (key: 'epNameExpr' | 'epEnabledExpr' | 'epHiddenExpr') => {
    const res = await openExpressionBrowser(d[key] ?? '', { doc: props.doc, seq: s });
    if (res !== undefined) set({ [key]: res });
  };
  const isEp = d.kind === 'ExecutionEntryPoint' || d.kind === 'ConfigurationEntryPoint';
  const isEngineCb = d.kind === 'Callback' && ENGINE_CALLBACK_CATALOG.some((c) => c.name === n);
  return (
    <DialogFrame
      title={`Sequence Properties - ${s.name}`}
      subtitle={`Kind: ${KINDS.find((k) => k.value === d.kind)?.label ?? d.kind}`}
      icon="sequence"
      wide
      onOk={() => void ok()}
      okDisabled={error}
      onCancel={props.close}
      testId="seq-props-full"
    >
      <Tabs
        tabs={[
          { id: 'general', label: 'General' },
          { id: 'advanced', label: 'Advanced' },
          { id: 'model', label: 'Model / Entry Point' },
        ]}
        active={tab}
        onChange={setTab}
      />
      <div className="sqe-tab-body">
        {tab === 'general' ? (
          <>
            <Field label="Name" hint={error || undefined}><input className="sqe-input" value={d.name} onChange={(e) => set({ name: e.target.value })} aria-label="Name" /></Field>
            <Field label="Type"><Select<SequenceKind> value={d.kind} options={KINDS} onChange={(k) => set({ kind: k })} /></Field>
            <Field label="Comment"><textarea className="sqe-input" rows={4} value={d.comment} onChange={(e) => set({ comment: e.target.value })} aria-label="Comment" /></Field>
          </>
        ) : tab === 'advanced' ? (
          <>
            <Check label="Record results of the steps in this sequence" checked={d.record} onChange={(v) => set({ record: v })} />
            <Check label="Optimize non-reentrant calls to this sequence" checked={!!d.optimizeNonReentrant} onChange={(v) => set({ optimizeNonReentrant: v })} />
            <Field label="When a step fails">
              <Select value={d.failureAction} options={[{ value: '0', label: 'Continue with the next step' }, { value: '1', label: 'Go to cleanup' }]} onChange={(v) => set({ failureAction: v })} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Sequence Type" hint="Entry points appear in the Execute and Configure menus when this file is used as a Process Model.">
              <Select<SequenceKind> value={d.kind} options={KINDS} onChange={(k) => set({ kind: k })} />
            </Field>
            {isEp ? (
              <>
                <Field label="Menu Name Expression" hint='Optional display expression, e.g. "Test UUTs" or ResStr(...). Leave blank to use sequence name.'>
                  <span className="sqe-inline">
                    <input className="sqe-input is-mono" value={d.epNameExpr ?? ''} onChange={(e) => set({ epNameExpr: e.target.value })} placeholder={`"${n}"`} />
                    <Button small onClick={() => void browseExpr('epNameExpr')}>f(x)</Button>
                  </span>
                </Field>
                <Field label="Enabled Expression" hint="Menu/toolbar item is enabled when empty or evaluating to True.">
                  <span className="sqe-inline">
                    <input className="sqe-input is-mono" value={d.epEnabledExpr ?? ''} onChange={(e) => set({ epEnabledExpr: e.target.value })} placeholder="True" />
                    <Button small onClick={() => void browseExpr('epEnabledExpr')}>f(x)</Button>
                  </span>
                </Field>
                <Field label="Hidden Expression" hint="Entry point is hidden from menus when evaluating to True.">
                  <span className="sqe-inline">
                    <input className="sqe-input is-mono" value={d.epHiddenExpr ?? ''} onChange={(e) => set({ epHiddenExpr: e.target.value })} placeholder="False" />
                    <Button small onClick={() => void browseExpr('epHiddenExpr')}>f(x)</Button>
                  </span>
                </Field>
                <Field label="Description">
                  <input className="sqe-input" value={d.epDescription ?? ''} onChange={(e) => set({ epDescription: e.target.value })} placeholder="Tooltip / entry point description" />
                </Field>
                <Check label="Hide Entry Point (internal / test socket entry point)" checked={!!d.epHide} onChange={(v) => set({ epHide: v })} />
                <Check label="Ignore Client Sequence File (runs without a client file)" checked={!!d.epIgnoreClient} onChange={(v) => set({ epIgnoreClient: v })} />
                <Check label="Show Entry Point for All Windows" checked={!!d.epShowAll} onChange={(v) => set({ epShowAll: v })} />
              </>
            ) : d.kind === 'Callback' ? (
              <div className="sqe-group-box">
                <b>{isEngineCb ? 'Engine Callback' : 'Process Model Callback'}</b>
                <p className="sqe-muted">
                  {isEngineCb
                    ? 'The STAF engine invokes this sequence automatically at the matching execution lifecycle event.'
                    : 'This sequence overrides the process model callback of the same name when run under a process model.'}
                </p>
                <p className="sqe-muted">
                  Parameters: {(s.parameters.fields ?? []).length ? (s.parameters.fields ?? []).map((f) => `${f.name} (${f.kind})`).join(', ') : 'None'}
                </p>
              </div>
            ) : (
              <p className="sqe-muted">
                Change Sequence Type to Execution Entry Point, Configuration Entry Point, or Callback to configure process model options.
              </p>
            )}
          </>
        )}
      </div>
    </DialogFrame>
  );
}

export function openSequencePropertiesFull(seqName?: string): Promise<void> {
  const { selection, docs } = useDocs.getState();
  const doc = selection.docId ? docs[selection.docId] : undefined;
  const seq = doc?.sequences.find((x) => x.name === (seqName ?? selection.sequence));
  if (!selection.docId || !doc || !seq) return Promise.resolve();
  const docId = selection.docId;
  return openDialog<void>((api) => (
    <SeqPropsBody docId={docId} doc={doc} seq={seq} taken={doc.sequences.map((x) => x.name)} close={() => api.close()} />
  )).then(() => undefined);
}
