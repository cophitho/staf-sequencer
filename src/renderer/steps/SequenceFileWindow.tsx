// The Sequence File window (centre, one per open file): the current sequence's name with a picker, and
// its Steps grid. The Sequences pane (right) lists, creates, renames and deletes sequences.
import { useState, type MouseEvent } from 'react';
import type { SequenceDoc, SequenceKind } from '../../shared/model/doc';
import { field } from '../../shared/model/property';
import { Icon } from '../shell/icons';
import { Dialog, showContextMenu, showModal, type MenuItem } from '../shell/overlays';
import { lastSequenceOf, usePanel } from '../shell/dock';
import { useCurrent, useDocs } from '../store/docs';
import { MIME, setDrag } from '../palette/dnd';
import { addTemplate } from '../palette/templates';
import { templateFromSequence } from '../palette/model';
import { applyOps, current, deleteSequence, newSequenceInFile, renameSequence, useStepsUi } from './actions';
import { StepsGrid } from './StepsGrid';
import './steps.css';

export function SequenceFileWindow() {
  const { params } = usePanel();
  const docId = String(params['docId'] ?? '');
  const doc = useDocs((s) => s.docs[docId]);
  const selSeq = useDocs((s) => (s.selection.docId === docId ? s.selection.sequence : undefined));
  if (!doc) return <div className="sq-pane-empty">This file is closed.</div>;
  const name = selSeq ?? lastSequenceOf(docId);
  const seq = doc.sequences.find((q) => q.name === name) ?? doc.sequences[0];
  const pick = (e: MouseEvent) => showContextMenu(e, doc.sequences.map((q) => ({
    label: q.name, checked: q.name === seq?.name,
    onClick: () => useDocs.getState().select({ docId, sequence: q.name, stepIds: [] }),
  })));
  return (
    <div className="sq-seqfile" data-testid={`sq-seqfile-${docId}`}>
      <div className="sq-seqfile-title" data-testid="sq-steps-title" data-parity="paneTitle">
        <span>Steps:</span>
        <button type="button" className="sq-seq-picker" onClick={pick} data-testid="sq-seq-picker" title="Choose a sequence">
          <span>{seq?.name ?? 'No sequence'}</span>
          <Icon name="caretDown" size={12} />
        </button>
        {seq?.comment ? <span className="sq-seqfile-comment">{seq.comment}</span> : null}
      </div>
      <div className="sq-steps-toolbar" data-testid="sq-steps-toolbar" data-parity="stepsToolbar">
        <button type="button" className="sq-pane-btn" title="Expand All Groups" onClick={() => seq && setAll(docId, seq.name, true)}><Icon name="boxPlus" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Collapse All Groups" onClick={() => seq && setAll(docId, seq.name, false)}><Icon name="boxMinus" size={14} /></button>
        <span className="sq-toolbar-sep" />
        <button type="button" className="sq-pane-btn" title="Sequence Properties" onClick={() => seq && void openSequenceProperties(seq.name)}><Icon name="gear" size={14} /></button>
      </div>
      {seq ? <StepsGrid docId={docId} seq={seq} /> : <div className="sq-pane-empty">This file has no sequences.</div>}
    </div>
  );
}

/** Expands or collapses Setup, Main and Cleanup together. */
function setAll(docId: string, seqName: string, expanded: boolean): void {
  const key = `${docId}/${seqName}`;
  useStepsUi.setState((s) => ({ toggles: { ...s.toggles, [key]: { Setup: expanded, Main: expanded, Cleanup: expanded } } }));
}

// ---- Sequences pane ----

export function SequencesPane() {
  const { docId, doc, seq } = useCurrent();
  const [renaming, setRenaming] = useState<string | null>(null);
  if (!docId || !doc) return <div className="sq-pane-empty">No sequence file is open.</div>;
  const menu = (q: SequenceDoc | null): MenuItem[] => [
    { label: 'Insert Sequence...', onClick: () => void newSequenceInFile(), testId: 'sq-seq-new' },
    'separator',
    { label: 'Rename', disabled: q ? false : 'Select a sequence.', onClick: () => q && setRenaming(q.name) },
    { label: 'Delete', disabled: !q ? 'Select a sequence.' : doc.sequences.length <= 1 ? 'A sequence file keeps at least one sequence.' : false,
      onClick: () => q && void deleteSequence(q.name), testId: 'sq-seq-delete' },
    { label: 'Save as Template', disabled: q ? false : 'Select a sequence.', onClick: () => q && addTemplate(templateFromSequence(q)) },
    'separator',
    { label: 'Sequence Properties...', disabled: q ? false : 'Select a sequence.', onClick: () => q && void openSequenceProperties(q.name) },
  ];
  return (
    <div className="sq-seqlist" data-testid="sq-sequences" onContextMenu={(e) => showContextMenu(e, menu(null))}>
      <div className="sq-seqlist-tools">
        <button type="button" className="sq-pane-btn" title="Insert Sequence" data-testid="sq-seq-add" onClick={() => void newSequenceInFile()}><Icon name="plus" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Delete Sequence" disabled={doc.sequences.length <= 1}
          onClick={() => seq && void deleteSequence(seq.name)}><Icon name="delete" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Sequence Properties" onClick={() => seq && void openSequenceProperties(seq.name)}><Icon name="gear" size={14} /></button>
      </div>
      <div className="sq-seqlist-body" role="listbox">
        {doc.sequences.map((q) => (
          <div key={q.name} role="option" aria-selected={q.name === seq?.name} draggable
            className={q.name === seq?.name ? 'sq-listrow is-selected' : 'sq-listrow'} data-testid={`sq-seq-${q.name}`}
            onClick={() => useDocs.getState().select({ docId, sequence: q.name, stepIds: [] })}
            onDoubleClick={() => setRenaming(q.name)}
            onDragStart={(e) => setDrag(e.dataTransfer, MIME.sequence, { docId, name: q.name })}
            onContextMenu={(e) => { useDocs.getState().select({ docId, sequence: q.name, stepIds: [] }); showContextMenu(e, menu(q)); }}>
            <Icon name="sequence" size={16} />
            {renaming === q.name ? (
              <InlineName initial={q.name} onDone={(v) => {
                setRenaming(null);
                if (v && v !== q.name) void applyOps(docId, [{ op: 'renameSequence', name: q.name, newName: v }], 'Rename Sequence')
                  .then((ok) => { if (ok) useDocs.getState().select({ sequence: v }); });
              }} />
            ) : <span>{q.name}</span>}
            {q.kind !== 'Normal' ? <span className="sq-muted">{kindLabel(q.kind)}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function InlineName({ initial, onDone }: { initial: string; onDone(v: string | null): void }) {
  const [v, setV] = useState(initial);
  return (
    <input className="sq-input sq-grid-rename" autoFocus value={v} data-testid="sq-seq-rename"
      onChange={(e) => setV(e.target.value)} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') onDone(v.trim()); else if (e.key === 'Escape') onDone(null); }}
      onBlur={() => onDone(v.trim())} />
  );
}

const kindLabel = (k: SequenceKind) =>
  k === 'ExecutionEntryPoint' ? 'Execution Entry Point' : k === 'ConfigurationEntryPoint' ? 'Configuration Entry Point' : k;

// ---- Sequence Properties dialog ----

export async function openSequenceProperties(name?: string): Promise<void> {
  const { docId, doc, seq } = current();
  const q = name ? doc?.sequences.find((s) => s.name === name) : seq;
  if (!docId || !doc || !q) return;
  const r = await showModal<{ name: string; comment: string; record: boolean }>((close) => <SequenceProps seq={q} taken={doc.sequences.map((s) => s.name)} close={close} />);
  if (!r) return;
  const ops: import('../../shared/ops/seq-edit-op').SeqEditOp[] = [];
  if ((q.comment ?? '') !== r.comment) ops.push({ op: 'setSequenceComment', name: q.name, comment: r.comment });
  const rec = field(q.props, 'RecordResults');
  if (rec && Boolean(rec.value) !== r.record) ops.push({ op: 'setValue', target: { tree: 'seqProps', seq: q.name }, path: 'RecordResults', value: r.record ? 1 : 0 });
  if (r.name !== q.name) ops.push({ op: 'renameSequence', name: q.name, newName: r.name });
  if (ops.length && await applyOps(docId, ops, 'Sequence Properties') && r.name !== q.name) useDocs.getState().select({ sequence: r.name });
}

function SequenceProps(p: { seq: SequenceDoc; taken: string[]; close(v?: { name: string; comment: string; record: boolean }): void }) {
  const [name, setName] = useState(p.seq.name);
  const [comment, setComment] = useState(p.seq.comment ?? '');
  const recField = field(p.seq.props, 'RecordResults');
  const [record, setRecord] = useState(recField ? Boolean(recField.value) : true);
  const n = name.trim();
  const error = !n ? 'A sequence needs a name.' : n !== p.seq.name && p.taken.includes(n) ? `A sequence named "${n}" already exists.` : undefined;
  return (
    <Dialog title={`Sequence Properties - ${p.seq.name}`} onCancel={() => p.close()} testId="sq-seq-props"
      buttons={<><button type="button" className="sq-btn is-primary" disabled={!!error} onClick={() => p.close({ name: n, comment, record })}>OK</button>
        <button type="button" className="sq-btn" onClick={() => p.close()}>Cancel</button></>}>
      <label className="sq-form-row"><span>Name</span><input className="sq-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="sq-form-row"><span>Type</span><span>{kindLabel(p.seq.kind)}</span></div>
      <label className="sq-form-row"><span>Comment</span><textarea className="sq-input sq-textarea" value={comment} rows={4} onChange={(e) => setComment(e.target.value)} /></label>
      {recField ? <label className="sq-check"><input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Record results of the steps in this sequence</label> : null}
      {error ? <p className="sq-form-error">{error}</p> : null}
    </Dialog>
  );
}

export { renameSequence };
