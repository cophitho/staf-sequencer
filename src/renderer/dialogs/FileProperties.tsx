// Sequence File Properties and Sequence Properties dialog boxes (Task 47). Values live in the file's
// SequenceFileData members (LoadOpt, UnloadOpt, Version, BatchSync, SFGlobalsScope, Type) and each
// sequence's members; edits go through SeqEditOps so they undo and the agent sees them.
// Encodings of BatchSync, SFGlobalsScope and Type are UNVERIFIED (docs/format/probes.md items 37-39):
// we write numbers in NI's list order and keep whatever kind a loaded file already uses.
import { useState } from 'react';
import type { ModelOption, SequenceDoc, SequenceFileDoc, SequenceKind } from '../../shared/model/doc';
import type { PropertyObject, PropKind, Scalar } from '../../shared/model/property';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';
import { applyOps } from '../settings/edit';
import { setPropOps } from '../settings/stepOps';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Check, Field, Select, Tabs, type Option } from './ui';

const field = (p: PropertyObject, name: string) => p.fields?.find((f) => f.name === name);

/** Reads a member as a string, whatever kind it was stored as. */
const read = (p: PropertyObject, name: string, def: string) => {
  const v = field(p, name)?.value;
  return v === undefined || v === null ? def : String(v);
};

/** Ops that store `value` at `name`, keeping the member's existing kind (number or string). */
function writeOps(root: PropertyObject, target: PropTarget, name: string, value: string, numeric: boolean): SeqEditOp[] {
  const existing = field(root, name);
  const kind: PropKind = existing ? existing.kind : numeric ? 'Number' : 'String';
  const v: Scalar = kind === 'Number' ? Number(value) : kind === 'Boolean' ? value === 'true' || value === '1' : value;
  if (existing && String(existing.value) === String(v)) return [];
  return setPropOps(root, target, name, v, kind);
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

interface FileDraft { version: string; load: string; unload: string; type: string; scope: string; batch: string; model: ModelOption }

function fileDraft(doc: SequenceFileDoc): FileDraft {
  const p = doc.props;
  return {
    version: read(p, 'Version', '0.0.0.0'), load: read(p, 'LoadOpt', 'UseStepLoadOpt'), unload: read(p, 'UnloadOpt', 'UseStepUnloadOpt'),
    type: read(p, 'Type', '0'), scope: read(p, 'SFGlobalsScope', '0'), batch: read(p, 'BatchSync', '0'), model: { ...doc.modelOption },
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
    <DialogFrame title={`Sequence File Properties - ${info?.name ?? 'Untitled'}`} wide onOk={() => void ok()} okDisabled={versionError ?? false} onCancel={props.close} testId="file-props">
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
            <Field label="Protection"><span className="sqe-muted">{doc.protection && doc.protection !== 'none' ? `Locked (${doc.protection === 'lockedForView' ? 'for viewing' : 'for editing'}). The password is never bypassed.` : 'Not protected'}</span></Field>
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

// ---- Sequence Properties (full: General, Advanced, Model) ----------------------------------------

const KINDS: Option<SequenceKind>[] = [
  { value: 'Normal', label: 'Normal' }, { value: 'Callback', label: 'Callback' },
  { value: 'ExecutionEntryPoint', label: 'Execution Entry Point' }, { value: 'ConfigurationEntryPoint', label: 'Configuration Entry Point' },
];

interface SeqDraft { name: string; comment: string; record: boolean; failureAction: string; kind: SequenceKind }

export function seqDraftOps(seq: SequenceDoc, d: SeqDraft): SeqEditOp[] {
  const t: PropTarget = { tree: 'seqProps', seq: seq.name };
  const ops: SeqEditOp[] = [
    ...writeOps(seq.props, t, 'RecordResults', d.record ? '1' : '0', true),
    ...writeOps(seq.props, t, 'FailureAction', d.failureAction, true),
  ];
  if (d.kind !== seq.kind) ops.push(...setPropOps(seq.props, t, 'RTS.Type', KINDS.findIndex((k) => k.value === d.kind), 'Number'));
  if ((seq.comment ?? '') !== d.comment) ops.push({ op: 'setSequenceComment', name: seq.name, comment: d.comment });
  if (d.name !== seq.name) ops.push({ op: 'renameSequence', name: seq.name, newName: d.name });
  return ops;
}

function SeqPropsBody(props: { docId: string; seq: SequenceDoc; taken: string[]; close(): void }) {
  const s = props.seq;
  const [d, setD] = useState<SeqDraft>({ name: s.name, comment: s.comment ?? '', record: read(s.props, 'RecordResults', '1') !== '0', failureAction: read(s.props, 'FailureAction', '0'), kind: s.kind });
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
  return (
    <DialogFrame title={`Sequence Properties - ${s.name}`} wide onOk={() => void ok()} okDisabled={error} onCancel={props.close} testId="seq-props-full">
      <Tabs tabs={[{ id: 'general', label: 'General' }, { id: 'advanced', label: 'Advanced' }]} active={tab} onChange={setTab} />
      <div className="sqe-tab-body">
        {tab === 'general' ? (
          <>
            <Field label="Name" hint={error || undefined}><input className="sqe-input" value={d.name} onChange={(e) => set({ name: e.target.value })} aria-label="Name" /></Field>
            <Field label="Type"><Select<SequenceKind> value={d.kind} options={KINDS} onChange={(k) => set({ kind: k })} /></Field>
            <Field label="Comment"><textarea className="sqe-input" rows={4} value={d.comment} onChange={(e) => set({ comment: e.target.value })} aria-label="Comment" /></Field>
          </>
        ) : (
          <>
            <Check label="Record results of the steps in this sequence" checked={d.record} onChange={(v) => set({ record: v })} />
            <Field label="When a step fails"><Select value={d.failureAction} options={[{ value: '0', label: 'Continue with the next step' }, { value: '1', label: 'Go to cleanup' }]} onChange={(v) => set({ failureAction: v })} /></Field>
            <p className="sqe-muted">Entry point options (name expression, enabled and hidden expressions) are edited on the model file's entry point sequences.</p>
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
  return openDialog<void>((api) => <SeqPropsBody docId={docId} seq={seq} taken={doc.sequences.map((x) => x.name)} close={() => api.close()} />).then(() => undefined);
}
