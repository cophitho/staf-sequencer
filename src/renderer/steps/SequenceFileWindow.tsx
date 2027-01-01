// The Sequence File window (centre, one per open file): the current sequence's name with a picker, and
// its Steps grid. The Sequences pane (right) lists, creates, renames and deletes sequences and entry points.
import { useEffect, useState, type MouseEvent } from 'react';
import type { SequenceDoc, SequenceKind } from '../../shared/model/doc';
import { ENGINE_CALLBACK_CATALOG } from '../../shared/model/process-model';
import { invoke } from '../shell/commandState';
import { Icon } from '../shell/icons';
import { showContextMenu, type MenuItem } from '../shell/overlays';
import { dock, lastSequenceOf, usePanel } from '../shell/dock';
import { useCurrent, useDocs } from '../store/docs';
import { MIME, setDrag } from '../palette/dnd';
import { addTemplate } from '../palette/templates';
import { templateFromSequence } from '../palette/model';
import { openSequencePropertiesFull } from '../dialogs/FileProperties';
import { applyOps, deleteSequence, newSequenceInFile, renameSequence, useStepsUi } from './actions';
import { useMcpStore } from './mcpStore';
import { StepsGrid } from './StepsGrid';
import './steps.css';

export function SequenceFileWindow() {
  const { panelId, params } = usePanel();
  const docId = String(params['docId'] || (panelId.startsWith('doc:') ? panelId.slice(4) : ''));
  const doc = useDocs((s) => s.docs[docId]);
  const selSeq = useDocs((s) => (s.selection.docId === docId ? s.selection.sequence : undefined));
  useEffect(() => {
    if (!doc && panelId) {
      queueMicrotask(() => dock.syncDocs());
    }
  }, [doc, panelId]);
  if (!doc) {
    return (
      <div className="sq-pane-empty" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center' }}>
        <span>This file is closed.</span>
        {panelId ? (
          <button type="button" className="sq-pane-btn" style={{ width: 'auto', padding: '2px 10px' }} onClick={() => void dock.requestClose(panelId)}>
            Close Tab
          </button>
        ) : null}
      </div>
    );
  }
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
        {seq ? kindBadge(seq) : null}
        {seq?.comment ? <span className="sq-seqfile-comment">{seq.comment}</span> : null}
      </div>
      <div className="sq-steps-toolbar" data-testid="sq-steps-toolbar" data-parity="stepsToolbar">
        <button type="button" className="sq-pane-btn" title="Expand All Groups" onClick={() => seq && setAll(docId, seq.name, true)}><Icon name="boxPlus" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Collapse All Groups" onClick={() => seq && setAll(docId, seq.name, false)}><Icon name="boxMinus" size={14} /></button>
        <span className="sq-toolbar-sep" />
        <button type="button" className="sq-pane-btn" title="Sequence Properties" onClick={() => seq && void openSequenceProperties(seq.name)}><Icon name="gear" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Sequence File Callbacks..." data-testid="sq-steps-callbacks" onClick={() => invoke('edit.sequenceFileCallbacks')} style={{ width: 'auto', gap: 4, padding: '0 6px' }}><Icon name="stepSequenceCall" size={13} /><span style={{ fontSize: 11 }}>Callbacks...</span></button>
        <button
          type="button"
          className="sq-pane-btn"
          title="Compare Open Sequences & Merge"
          data-testid="sq-steps-compare"
          onClick={() => {
            const { order } = useDocs.getState();
            const other = order.find((id) => id !== docId);
            void import('../diff/store').then(async (m) => {
              if (other) await m.diffOpenDocs(docId, other);
              else void import('../shell/dock').then((d) => d.dock.openPanel('tools.diff'));
            });
          }}
          style={{ width: 'auto', gap: 4, padding: '0 6px' }}
        >
          <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', fontWeight: 700 }}>±</span>
          <span style={{ fontSize: 11 }}>Compare...</span>
        </button>
      </div>
      <PendingReviewBar docId={docId} />
      {seq ? <StepsGrid docId={docId} seq={seq} /> : <div className="sq-pane-empty">This file has no sequences.</div>}
    </div>
  );
}

/** VS Code-style bulk Accept/Reject bar shown whenever MCP / AI edits await review on this file. */
function PendingReviewBar({ docId }: { docId: string }) {
  const allPending = useMcpStore((s) => s.pending);
  const accept = useMcpStore((s) => s.accept);
  const reject = useMcpStore((s) => s.reject);
  const acceptAll = useMcpStore((s) => s.acceptAll);
  const rejectAll = useMcpStore((s) => s.rejectAll);
  const items = allPending.filter((c) => c.docId === docId);
  if (!items.length) return null;

  const added = items.filter((c) => c.kind === 'added').length;
  const modified = items.filter((c) => c.kind === 'modified').length;
  const removed = items.filter((c) => c.kind === 'removed').length;
  const varItems = items.filter((c) => c.targetKind === 'variable');

  return (
    <div className="sq-mcp-review-bar" data-testid="sq-mcp-review-bar">
      <div className="sq-mcp-review-top">
        <span className="sq-mcp-review-title">Pending Agent Changes:</span>
        {added ? <span className="sq-mcp-pill is-added">+{added}</span> : null}
        {modified ? <span className="sq-mcp-pill is-modified">~{modified}</span> : null}
        {removed ? <span className="sq-mcp-pill is-removed">−{removed}</span> : null}
        <span className="sq-mcp-review-spacer" />
        <button type="button" className="sq-mcp-action is-accept" onClick={() => void acceptAll(docId)}>
          ✓ Accept All
        </button>
        <button type="button" className="sq-mcp-action is-reject" onClick={() => void rejectAll(docId)}>
          ✕ Reject All
        </button>
      </div>
      {varItems.length ? (
        <div className="sq-mcp-var-chips">
          {varItems.map((v) => (
            <span key={v.id} className={`sq-mcp-var-chip is-${v.kind}`} title={v.summary}>
              <span>{v.kind === 'added' ? '+' : v.kind === 'removed' ? '−' : '~'} {v.summary}</span>
              <button type="button" title="Accept change" onClick={() => void accept(v.id)}>✓</button>
              <button type="button" title="Reject change" onClick={() => void reject(v.id)}>✕</button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Expands or collapses Setup, Main and Cleanup together. */
function setAll(docId: string, seqName: string, expanded: boolean): void {
  const key = `${docId}/${seqName}`;
  useStepsUi.setState((s) => ({ toggles: { ...s.toggles, [key]: { Setup: expanded, Main: expanded, Cleanup: expanded } } }));
}

const isEngineCallback = (name: string) => ENGINE_CALLBACK_CATALOG.some((c) => c.name === name);

function kindBadge(q: SequenceDoc) {
  if (q.kind === 'ExecutionEntryPoint') return <span className="sq-kind-badge is-ep" title="Execution Entry Point">EP</span>;
  if (q.kind === 'ConfigurationEntryPoint') return <span className="sq-kind-badge is-cfg" title="Configuration Entry Point">CFG</span>;
  if (q.kind === 'Callback') {
    return isEngineCallback(q.name)
      ? <span className="sq-kind-badge is-eng" title="Engine Callback">Engine CB</span>
      : <span className="sq-kind-badge is-cb" title="Process Model Callback">Model CB</span>;
  }
  return null;
}

function kindIcon(q: SequenceDoc) {
  if (q.kind === 'ExecutionEntryPoint') return 'run';
  if (q.kind === 'ConfigurationEntryPoint') return 'gear';
  if (q.kind === 'Callback') return 'stepSequenceCall';
  return 'sequence';
}

// ---- Sequences pane ----

export function SequencesPane() {
  const { docId, doc, seq } = useCurrent();
  const [renaming, setRenaming] = useState<string | null>(null);
  if (!docId || !doc) return <div className="sq-pane-empty">No sequence file is open.</div>;
  const menu = (q: SequenceDoc | null): MenuItem[] => [
    { label: 'Insert Sequence...', onClick: () => void newSequenceInFile('Normal'), testId: 'sq-seq-new' },
    {
      label: 'Insert Special Sequence',
      items: [
        { label: 'Execution Entry Point...', icon: 'run', onClick: () => void newSequenceInFile('ExecutionEntryPoint') },
        { label: 'Configuration Entry Point...', icon: 'gear', onClick: () => void newSequenceInFile('ConfigurationEntryPoint') },
      ],
    },
    { label: 'Sequence File Callbacks...', icon: 'stepSequenceCall', onClick: () => invoke('edit.sequenceFileCallbacks') },
    'separator',
    {
      label: q ? `Run ${q.name}` : 'Run Sequence',
      icon: 'run',
      disabled: q ? false : 'Select a sequence.',
      onClick: () => {
        if (!q) return;
        useDocs.getState().select({ docId, sequence: q.name, stepIds: [] });
        void import('../run/commands').then((m) => m.startCurrent(null, { sequence: q.name }));
      },
    },
    'separator',
    { label: 'Rename', disabled: q ? false : 'Select a sequence.', onClick: () => q && setRenaming(q.name) },
    { label: 'Delete', disabled: !q ? 'Select a sequence.' : doc.sequences.length <= 1 ? 'A sequence file keeps at least one sequence.' : false,
      onClick: () => q && void deleteSequence(q.name), testId: 'sq-seq-delete' },
    { label: 'Save as Template', disabled: q ? false : 'Select a sequence.', onClick: () => q && addTemplate(templateFromSequence(q)) },
    'separator',
    { label: 'Sequence Properties...', disabled: q ? false : 'Select a sequence.', onClick: () => q && void openSequenceProperties(q.name) },
  ];

  const openInsertMenu = (e: MouseEvent) => showContextMenu(e, [
    { label: 'Normal Sequence...', icon: 'sequence', onClick: () => void newSequenceInFile('Normal') },
    { label: 'Execution Entry Point...', icon: 'run', onClick: () => void newSequenceInFile('ExecutionEntryPoint') },
    { label: 'Configuration Entry Point...', icon: 'gear', onClick: () => void newSequenceInFile('ConfigurationEntryPoint') },
    'separator',
    { label: 'Sequence File Callbacks...', icon: 'stepSequenceCall', onClick: () => invoke('edit.sequenceFileCallbacks') },
  ]);

  return (
    <div className="sq-seqlist" data-testid="sq-sequences" onContextMenu={(e) => showContextMenu(e, menu(null))}>
      <div className="sq-seqlist-tools">
        <button type="button" className="sq-pane-btn" title="Insert Sequence" data-testid="sq-seq-add" onClick={() => void newSequenceInFile('Normal')}><Icon name="plus" size={14} /></button>
        <button type="button" className="sq-pane-btn" title="Insert Entry Point or Callback..." data-testid="sq-seq-add-special" onClick={openInsertMenu}><Icon name="caretDown" size={12} /></button>
        <button type="button" className="sq-pane-btn" title="Sequence File Callbacks..." data-testid="sq-seq-callbacks" onClick={() => invoke('edit.sequenceFileCallbacks')} style={{ width: 'auto', gap: 4, padding: '0 6px' }}><Icon name="stepSequenceCall" size={13} /><span style={{ fontSize: 11 }}>Callbacks</span></button>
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
            <Icon name={kindIcon(q)} size={15} />
            {renaming === q.name ? (
              <InlineName initial={q.name} onDone={(v) => {
                setRenaming(null);
                if (v && v !== q.name) void applyOps(docId, [{ op: 'renameSequence', name: q.name, newName: v }], 'Rename Sequence')
                  .then((ok) => { if (ok) useDocs.getState().select({ sequence: v }); });
              }} />
            ) : <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.name}</span>}
            {kindBadge(q)}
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

export function openSequenceProperties(name?: string): Promise<void> {
  return openSequencePropertiesFull(name);
}

export const kindLabel = (k: SequenceKind) =>
  k === 'ExecutionEntryPoint' ? 'Execution Entry Point' : k === 'ConfigurationEntryPoint' ? 'Configuration Entry Point' : k;

export { renameSequence };
