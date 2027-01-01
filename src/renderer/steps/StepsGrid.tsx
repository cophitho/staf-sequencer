// The Sequence File window's Steps grid (Task 42): STEP / DESCRIPTION / SETTINGS,
// 20px virtualised rows, Setup/Main/Cleanup groups, <End Group> and <Insert Steps Here>, block indentation,
// comment lines, multi-select, drag and drop, inline rename, context menus.
import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { SequenceDoc, StepGroupName } from '../../shared/model/doc';
import { getStepType, stepTypes } from '../../shared/steps/registry';
import { setDefaultEditTarget, setEditTarget, type EditTarget } from '../shell/builtins';
import { Icon, adapterIcon, stepTypeIcon } from '../shell/icons';
import { showContextMenu, type MenuItem } from '../shell/overlays';
import { notify, saveSetting, useShell } from '../shell/store';
import { useDocs } from '../store/docs';
import { MIME, getDrag, hasDrag, setDrag } from '../palette/dnd';
import { createStep, stepForFile } from '../palette/model';
import { getTemplate } from '../palette/templates';
import { insertStepType, insertTemplate, selectedAdapter } from '../palette/InsertionPalette';
import {
  applyOps, canPaste, copySteps, cutSteps, deleteSteps, editComment, insertSteps, newSubsequenceFromSelection, pasteSteps,
  renameStep, selectAll, setRunMode, surround, useStepsUi,
} from './actions';
import { buildRows, cloneSteps, describeStep, dropTarget, rangeIds, settingsSummary, stepNames, uniqueName, type Row } from './model';
import { useMcpStore } from './mcpStore';
import type { PendingChange } from '../../shared/ipc/mcp';
import { templateFromSteps } from '../palette/model';
import { addTemplate } from '../palette/templates';

const SURROUND: { kind: Parameters<typeof surround>[0]; label: string }[] = [
  { kind: 'If', label: 'If' }, { kind: 'For', label: 'For' }, { kind: 'ForEach', label: 'For Each' },
  { kind: 'While', label: 'While' }, { kind: 'DoWhile', label: 'Do While' }, { kind: 'Select', label: 'Select' },
  { kind: 'Case', label: 'Case' },
];

/** Stable default (a fresh array in a selector re-renders forever under zustand 5). */
const COLS_DEFAULT: [number, number] = [300, 240];

function rowHeight(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-h'));
  return Number.isFinite(v) && v > 0 ? v : 20;
}

/** The grid's Cut/Copy/Paste/Delete/Select All/Rename (claimed while the grid has focus). */
const gridEditTarget: EditTarget = {
  can(a) {
    const s = useDocs.getState().selection;
    if (!s.docId) return 'No sequence file is open.';
    if (a === 'paste') return canPaste();
    if (a === 'selectAll') return true;
    if (!s.stepIds.length) return 'Select steps first.';
    if (a === 'rename' && s.stepIds.length !== 1) return 'Select one step to rename.';
    return true;
  },
  run(a) {
    if (a === 'cut') void cutSteps();
    else if (a === 'copy') copySteps();
    else if (a === 'paste') void pasteSteps();
    else if (a === 'delete') void deleteSteps();
    else if (a === 'selectAll') selectAll();
    else if (a === 'rename') useStepsUi.setState({ renaming: useDocs.getState().selection.stepIds[0] ?? null });
  },
};
setDefaultEditTarget(gridEditTarget);

type DisplayRow =
  | Row
  | { kind: 'ghostStep'; key: string; group: StepGroupName; change: PendingChange };

export function StepsGrid({ docId, seq }: { docId: string; seq: SequenceDoc }) {
  const key = `${docId}/${seq.name}`;
  const toggles = useStepsUi((s) => s.toggles[key]);
  const renaming = useStepsUi((s) => s.renaming);
  const selection = useDocs((s) => s.selection);
  const active = selection.docId === docId && selection.sequence === seq.name;
  const selected = useMemo(() => new Set(active ? selection.stepIds : []), [active, selection.stepIds]);
  const allPending = useMcpStore((s) => s.pending);
  const acceptChange = useMcpStore((s) => s.accept);
  const rejectChange = useMcpStore((s) => s.reject);
  const pendingForSeq = useMemo(
    () => allPending.filter((c) => c.docId === docId && c.sequence === seq.name && c.targetKind === 'step'),
    [allPending, docId, seq.name],
  );
  const pendingByStepId = useMemo(() => {
    const m = new Map<string, PendingChange>();
    for (const c of pendingForSeq) if (c.stepId && c.kind !== 'removed') m.set(c.stepId, c);
    return m;
  }, [pendingForSeq]);
  const baseRows = useMemo(() => buildRows(seq, toggles), [seq, toggles]);
  const rows = useMemo<DisplayRow[]>(() => {
    const removed = pendingForSeq.filter((c) => c.kind === 'removed');
    if (!removed.length) return baseRows;
    const out: DisplayRow[] = [];
    const byGroup = new Map<StepGroupName, PendingChange[]>();
    for (const r of removed) {
      const g = r.group ?? 'Main';
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(r);
    }
    for (const r of baseRows) {
      if (r.kind === 'step') {
        const list = byGroup.get(r.group) ?? [];
        for (const rem of list) {
          if ((rem.originalIndex ?? 0) === r.index) {
            out.push({ kind: 'ghostStep', key: `ghost:${rem.id}`, group: r.group, change: rem });
          }
        }
      } else if (r.kind === 'endGroup' || r.kind === 'insertHere') {
        const list = byGroup.get(r.group) ?? [];
        for (const rem of list) {
          if (!out.some((x) => x.key === `ghost:${rem.id}`)) {
            out.push({ kind: 'ghostStep', key: `ghost:${rem.id}`, group: r.group, change: rem });
          }
        }
      }
      out.push(r);
    }
    return out;
  }, [baseRows, pendingForSeq]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [rowH] = useState(rowHeight);
  const [drop, setDrop] = useState<{ row: number; upper: boolean } | null>(null);
  const cols = useShell((s) => (s.settings['grid.cols'] as [number, number] | undefined) ?? COLS_DEFAULT);

  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => rowH, overscan: 12 });

  // Keep the focused step visible after keyboard moves.
  const focusIndex = rows.findIndex((r) => r.kind === 'step' && r.step.id === selection.stepIds[selection.stepIds.length - 1]);
  useEffect(() => { if (active && focusIndex >= 0) virt.scrollToIndex(focusIndex, { align: 'auto' }); }, [focusIndex, active]);

  const selectOnly = (group: StepGroupName, ids: string[]) => {
    useDocs.getState().select({ docId, sequence: seq.name, group, stepIds: ids });
    if (ids.length) useStepsUi.setState({ anchor: ids[ids.length - 1] });
  };

  const onRowClick = (e: MouseEvent, r: Row) => {
    if (r.kind === 'group') { selectOnly(r.group, []); return; }
    if (r.kind === 'endGroup' || r.kind === 'insertHere') { selectOnly(r.group, []); return; }
    const id = r.kind === 'step' ? r.step.id : r.stepId;
    const mod = e.metaKey || e.ctrlKey;
    if (e.shiftKey && useStepsUi.getState().anchor && active) {
      useDocs.getState().select({ group: r.group, stepIds: rangeIds(baseRows, useStepsUi.getState().anchor!, id) });
    } else if (mod && active) {
      const ids = selected.has(id) ? selection.stepIds.filter((x) => x !== id) : [...selection.stepIds, id];
      useDocs.getState().select({ group: r.group, stepIds: ids });
      useStepsUi.setState({ anchor: id });
    } else selectOnly(r.group, [id]);
  };

  const toggleGroup = (g: StepGroupName, expanded: boolean) =>
    useStepsUi.setState((s) => ({ toggles: { ...s.toggles, [key]: { ...s.toggles[key], [g]: !expanded } } }));

  const onKey = (e: KeyboardEvent) => {
    if (renaming) return;
    const stepRows = baseRows.filter((r): r is Extract<Row, { kind: 'step' }> => r.kind === 'step');
    const cur = stepRows.findIndex((r) => r.step.id === selection.stepIds[selection.stepIds.length - 1]);
    const go = (i: number) => {
      const r = stepRows[Math.max(0, Math.min(stepRows.length - 1, i))];
      if (!r) return;
      if (e.shiftKey && useStepsUi.getState().anchor) useDocs.getState().select({ group: r.group, stepIds: rangeIds(baseRows, useStepsUi.getState().anchor!, r.step.id) });
      else selectOnly(r.group, [r.step.id]);
    };
    if (e.key === 'ArrowDown') { e.preventDefault(); go(cur + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(cur < 0 ? 0 : cur - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(stepRows.length - 1); }
    // Backspace is the Mac keyboard's Delete key.
    else if (e.key === 'Backspace' && !e.metaKey && selection.stepIds.length) { e.preventDefault(); void deleteSteps(); }
  };

  // ---- drag and drop ----

  const rowAt = (e: DragEvent): { row: number; upper: boolean } | null => {
    const el = (e.target as HTMLElement).closest('[data-row]') as HTMLElement | null;
    if (!el) return rows.length ? { row: rows.length - 1, upper: false } : null;
    const r = el.getBoundingClientRect();
    return { row: Number(el.dataset.row), upper: e.clientY < r.top + r.height / 2 };
  };
  const accepts = (e: DragEvent) =>
    hasDrag(e.dataTransfer, MIME.steps) || hasDrag(e.dataTransfer, MIME.stepType) || hasDrag(e.dataTransfer, MIME.template) ||
    Array.from(e.dataTransfer.types).includes('Files');
  const onDragOver = (e: DragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = hasDrag(e.dataTransfer, MIME.steps) && !(e.ctrlKey || e.altKey) ? 'move' : 'copy';
    const at = rowAt(e);
    if (at && (at.row !== drop?.row || at.upper !== drop?.upper)) setDrop(at);
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    const at = rowAt(e);
    setDrop(null);
    if (!at || !rows[at.row]) return;
    const hitRow = rows[at.row];
    if (hitRow.kind === 'ghostStep') return;
    const target = dropTarget(hitRow, at.upper, seq);
    useDocs.getState().select({ docId, sequence: seq.name });
    const steps = getDrag<{ docId: string; ids: string[] }>(e.dataTransfer, MIME.steps);
    const type = getDrag<{ type: string }>(e.dataTransfer, MIME.stepType);
    const tpl = getDrag<{ id: string }>(e.dataTransfer, MIME.template);
    try {
      if (steps) {
        if (steps.docId === docId && !(e.ctrlKey || e.altKey)) {
          await applyOps(docId, [{ op: 'moveSteps', stepIds: steps.ids, seq: seq.name, group: target.group, index: target.index }], 'Move Steps');
          useDocs.getState().select({ group: target.group, stepIds: steps.ids });
        } else {
          const from = useDocs.getState().docs[steps.docId];
          const all = from ? from.sequences.flatMap((q) => [...q.setup, ...q.main, ...q.cleanup]) : [];
          const src = steps.ids.map((id) => all.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s);
          const copies = cloneSteps(src);
          const names = stepNames(seq);
          for (const c of copies) { c.name = uniqueName(c.name, names); names.push(c.name); }
          await insertSteps(copies, target.group, target.index, 'Copy Steps');
        }
      } else if (type) {
        await insertSteps([createStep(type.type, selectedAdapter(), stepNames(seq), useDocs.getState().docs[docId]?.types ?? [])], target.group, target.index);
      } else if (tpl) {
        const t = getTemplate(tpl.id);
        if (t) await insertTemplate(t, target);
      } else if (e.dataTransfer.files.length) {
        const names = stepNames(seq);
        const made = Array.from(e.dataTransfer.files).map((f) => {
          const s = stepForFile(window.sq.shell.pathForFile(f) || f.name, names);
          names.push(s.name);
          return s;
        });
        await insertSteps(made, target.group, target.index, 'Insert Steps');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err));
    }
  };

  const onDragStart = (e: DragEvent, id: string, group: StepGroupName) => {
    const ids = selected.has(id) ? selection.stepIds : [id];
    if (!selected.has(id)) selectOnly(group, [id]);
    setDrag(e.dataTransfer, MIME.steps, { docId, ids });
  };

  // ---- context menu ----

  const onContext = (e: MouseEvent, r: Row | null) => {
    if (r && (r.kind === 'step' || r.kind === 'comment')) {
      const id = r.kind === 'step' ? r.step.id : r.stepId;
      if (!selected.has(id)) selectOnly(r.group, [id]);
    } else if (r) selectOnly(r.group, []);
    showContextMenu(e, gridMenu());
  };

  const resize = (which: 0 | 1, e: MouseEvent) => {
    e.preventDefault();
    const start = e.clientX;
    const base = cols[which];
    const move = (ev: globalThis.MouseEvent) => {
      const d = ev.clientX - start;
      const next: [number, number] = [...cols] as [number, number];
      next[which] = Math.max(80, which === 0 ? base + d : base - d);
      useShell.setState((s) => ({ settings: { ...s.settings, 'grid.cols': next } }));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      saveSetting('grid.cols', useShell.getState().settings['grid.cols']);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const template = `${cols[0]}px minmax(120px, 1fr) ${cols[1]}px`;
  return (
    <div className="sq-grid" data-testid="sq-steps-grid" tabIndex={0} onKeyDown={onKey}
      onFocus={() => setEditTarget(gridEditTarget)} onBlur={() => setEditTarget(null)}>
      <div className="sq-grid-head" data-testid="sq-steps-header" data-parity="gridHeader" style={{ gridTemplateColumns: template }}>
        <div className="sq-grid-hcell">STEP<span className="sq-grid-resize" onMouseDown={(e) => resize(0, e)} /></div>
        <div className="sq-grid-hcell">DESCRIPTION<span className="sq-grid-resize" onMouseDown={(e) => resize(1, e)} /></div>
        <div className="sq-grid-hcell">SETTINGS</div>
      </div>
      <div className="sq-grid-scroll" ref={scrollRef} onDragOver={onDragOver} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrop(null); }}
        onDrop={(e) => void onDrop(e)} onContextMenu={(e) => { if (e.target === e.currentTarget) onContext(e, null); }}>
        <div className="sq-grid-body" style={{ height: virt.getTotalSize() }}>
          {virt.getVirtualItems().map((v) => {
            const r = rows[v.index];
            if (r.kind === 'ghostStep') {
              return (
                <div
                  key={r.key}
                  className="sq-grid-row is-mcp-removed"
                  style={{ transform: `translateY(${v.start}px)`, height: rowH, gridTemplateColumns: template }}
                  data-testid={`sq-mcp-removed-${r.change.stepName}`}
                >
                  <div className="sq-grid-cell is-name" style={{ paddingLeft: 26 }}>
                    <span className="sq-mcp-badge is-removed">−</span>
                    <span className="sq-grid-text sq-mcp-strike">{r.change.stepName}</span>
                  </div>
                  <div className="sq-grid-cell is-muted"><span className="sq-grid-text">{r.change.summary}</span></div>
                  <div className="sq-grid-cell sq-mcp-inline-actions">
                    <button type="button" className="sq-mcp-btn is-accept" title="Confirm deletion" onClick={(e) => { e.stopPropagation(); void acceptChange(r.change.id); }}>✓</button>
                    <button type="button" className="sq-mcp-btn is-reject" title="Restore deleted step" onClick={(e) => { e.stopPropagation(); void rejectChange(r.change.id); }}>✕</button>
                  </div>
                </div>
              );
            }
            const pending = r.kind === 'step' ? pendingByStepId.get(r.step.id) : undefined;
            return (
              <GridRow key={r.key} row={r} index={v.index} top={v.start} height={rowH} template={template}
                selected={(r.kind === 'step' && selected.has(r.step.id)) || (r.kind === 'comment' && selected.has(r.stepId))}
                drop={drop?.row === v.index ? (drop.upper ? 'before' : 'after') : null}
                renaming={r.kind === 'step' && renaming === r.step.id}
                pending={pending}
                onAcceptPending={(id) => void acceptChange(id)}
                onRejectPending={(id) => void rejectChange(id)}
                onClick={onRowClick} onContext={onContext} onToggle={toggleGroup} onDragStart={onDragStart}
                onDoubleClick={(row) => { if (row.kind === 'step') useStepsUi.setState({ renaming: row.step.id }); }} />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  row: Row; index: number; top: number; height: number; template: string; selected: boolean; drop: 'before' | 'after' | null;
  renaming: boolean;
  pending?: PendingChange;
  onAcceptPending(id: string): void;
  onRejectPending(id: string): void;
  onClick(e: MouseEvent, r: Row): void;
  onContext(e: MouseEvent, r: Row): void;
  onToggle(g: StepGroupName, expanded: boolean): void;
  onDragStart(e: DragEvent, id: string, g: StepGroupName): void;
  onDoubleClick(r: Row): void;
}

const INDENT = 16;

const GridRow = memo(function GridRow(p: RowProps) {
  const r = p.row;
  const cls = ['sq-grid-row', `is-${r.kind}`, p.selected ? 'is-selected' : '', p.drop ? `is-drop-${p.drop}` : ''].filter(Boolean).join(' ');
  const style = { transform: `translateY(${p.top}px)`, height: p.height, gridTemplateColumns: p.template };
  const common = {
    className: cls, style, 'data-row': p.index, role: 'row',
    onClick: (e: MouseEvent) => p.onClick(e, r),
    onContextMenu: (e: MouseEvent) => p.onContext(e, r),
  };
  switch (r.kind) {
    case 'group':
      return (
        <div {...common} data-testid={`sq-group-${r.group}`}>
          <div className="sq-grid-cell is-span">
            <button type="button" className="sq-expander" aria-label={r.expanded ? 'Collapse' : 'Expand'}
              data-testid={`sq-expander-${r.group}`}
              onClick={(e) => { e.stopPropagation(); p.onToggle(r.group, r.expanded); }}>
              <Icon name={r.expanded ? 'boxMinus' : 'boxPlus'} size={12} />
            </button>
            <span className="sq-group-label">{r.group} ({r.count})</span>
          </div>
        </div>
      );
    case 'endGroup':
      return <div {...common}><div className="sq-grid-cell is-span is-muted" style={{ paddingLeft: 26 }}>&lt;End Group&gt;</div></div>;
    case 'insertHere':
      return <div {...common}><div className="sq-grid-cell is-span is-muted" style={{ paddingLeft: 26 }}>&lt;Insert Steps Here&gt;</div></div>;
    case 'comment':
      return (
        <div {...common}>
          <div className="sq-grid-cell is-span is-comment" style={{ paddingLeft: 26 + r.depth * INDENT }}>{`// ${r.text}`}</div>
        </div>
      );
    case 'step': {
      const s = r.step;
      const info = getStepType(s.type);
      const skipped = s.settings.runMode !== 'Normal';
      const pend = p.pending;
      const pendCls = pend ? ` is-mcp-${pend.kind}` : '';
      return (
        <div {...common} className={`${cls}${pendCls}`} draggable={!p.renaming} data-testid={`sq-step-${s.name}`} aria-selected={p.selected} data-parity="gridRow"
          onDragStart={(e) => p.onDragStart(e, s.id, r.group)} onDoubleClick={() => p.onDoubleClick(r)}>
          <div className={`sq-grid-cell is-name${r.flow ? ' is-flow' : ''}${skipped ? ' is-skipped' : ''}`} style={{ paddingLeft: 26 + r.depth * INDENT }}
            title={pend ? pend.summary : (r.error ?? info?.unsupportedReason ?? undefined)}>
            {pend ? (
              <span className={`sq-mcp-badge is-${pend.kind}`}>{pend.kind === 'added' ? '+' : '~'}</span>
            ) : null}
            <Icon name={stepTypeIcon(s.type, info?.category)} size={16} />
            {s.module && s.adapter !== 'None' && !r.flow ? <Icon name={adapterIcon(s.adapter)} size={12} className="sq-grid-adapter" /> : null}
            {p.renaming ? <RenameBox step={s.id} name={s.name} /> : <span className="sq-grid-text">{s.name}</span>}
            {r.error ? <Icon name="flag" size={12} className="sq-tone-bad" title={r.error} /> : null}
          </div>
          <div className="sq-grid-cell">
            <span className="sq-grid-text">{pend?.kind === 'modified' ? `${describeStep(s)}  [${pend.summary}]` : describeStep(s)}</span>
          </div>
          <div className={pend ? 'sq-grid-cell sq-mcp-inline-actions' : 'sq-grid-cell'}>
            {pend ? (
              <>
                <span className="sq-grid-text sq-muted" style={{ flex: 1, minWidth: 0 }}>{settingsSummary(s)}</span>
                <button type="button" className="sq-mcp-btn is-accept" title="Accept change" onClick={(e) => { e.stopPropagation(); p.onAcceptPending(pend.id); }}>✓</button>
                <button type="button" className="sq-mcp-btn is-reject" title={pend.kind === 'added' ? 'Reject & remove step' : 'Revert change'} onClick={(e) => { e.stopPropagation(); p.onRejectPending(pend.id); }}>✕</button>
              </>
            ) : (
              <span className="sq-grid-text">{settingsSummary(s)}</span>
            )}
          </div>
        </div>
      );
    }
  }
});

function RenameBox({ step, name }: { step: string; name: string }) {
  const [v, setV] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const done = (commit: boolean) => {
    useStepsUi.setState({ renaming: null });
    if (commit && v.trim() && v.trim() !== name) void renameStep(step, v);
    // Back to the grid so arrow keys keep working.
    setTimeout(() => (document.querySelector('[data-testid="sq-steps-grid"]') as HTMLElement | null)?.focus(), 0);
  };
  return (
    <input ref={ref} className="sq-input sq-grid-rename" value={v} data-testid="sq-rename-input"
      onChange={(e) => setV(e.target.value)} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); }}
      onBlur={() => done(true)} />
  );
}

/** Context menu of the Steps pane (Steps_Pane_Context_Menu.txt), trimmed to what we implement or flag. */
export function gridMenu(): MenuItem[] {
  const s = useDocs.getState().selection;
  const n = s.stepIds.length;
  const none = n ? false : 'Select steps first.';
  const doc = s.docId ? useDocs.getState().docs[s.docId] : undefined;
  const steps = doc?.sequences.find((q) => q.name === s.sequence)?.[s.group === 'Setup' ? 'setup' : s.group === 'Main' ? 'main' : 'cleanup'] ?? [];
  const runMode = n === 1 ? steps.find((x) => x.id === s.stepIds[0])?.settings.runMode : undefined;
  const insertMenu: MenuItem[] = insertStepItems();
  return [
    { label: 'Insert Step', items: insertMenu, testId: 'sq-ctx-insert' },
    { label: 'Surround Selection With', disabled: none, items: SURROUND.map((x) => ({ label: x.label, onClick: () => void surround(x.kind), testId: `sq-ctx-surround-${x.kind}` })), testId: 'sq-ctx-surround' },
    { label: 'New Subsequence from Steps...', disabled: none, onClick: () => void newSubsequenceFromSelection(), testId: 'sq-ctx-subsequence' },
    'separator',
    { label: 'Run Mode', disabled: none, items: (['Normal', 'Skip', 'ForcePass', 'ForceFail'] as const).map((m) => ({
      label: m === 'ForcePass' ? 'Force Pass' : m === 'ForceFail' ? 'Force Fail' : m, checked: runMode === m, onClick: () => void setRunMode(m),
    })) },
    { label: 'Step Settings / Properties...', icon: 'paneStepSettings', disabled: n === 1 ? false : 'Select one step.', onClick: () => { void import('../shell/dock').then((m) => m.dock.openPanel('editor.stepSettings')); } },
    { label: 'Edit Comment...', disabled: n === 1 ? false : 'Select one step.', onClick: () => void editComment() },
    { label: 'Save as Template', disabled: none, onClick: () => {
      const d = useDocs.getState();
      const seq = d.selection.docId ? d.docs[d.selection.docId]?.sequences.find((q) => q.name === d.selection.sequence) : undefined;
      if (!seq) return;
      const all = [...seq.setup, ...seq.main, ...seq.cleanup];
      try { addTemplate(templateFromSteps(all.filter((x) => d.selection.stepIds.includes(x.id)))); notify('Saved to Templates.'); }
      catch (e) { notify(e instanceof Error ? e.message : String(e)); }
    } },
    'separator',
    { label: 'Cut', disabled: none, onClick: () => void cutSteps(), accel: 'CmdOrCtrl+X' },
    { label: 'Copy', disabled: none, onClick: () => copySteps(), accel: 'CmdOrCtrl+C' },
    { label: 'Paste', disabled: canPaste() === true ? false : (canPaste() as string), onClick: () => void pasteSteps(), accel: 'CmdOrCtrl+V' },
    { label: 'Delete', disabled: none, onClick: () => void deleteSteps(), accel: 'Delete', testId: 'sq-ctx-delete' },
    { label: 'Rename', disabled: n === 1 ? false : 'Select one step.', onClick: () => useStepsUi.setState({ renaming: s.stepIds[0] }), accel: 'F2' },
    { label: 'Select All', onClick: () => selectAll(), accel: 'CmdOrCtrl+A' },
  ];
}

/** Insert Step submenu: the palette's categories, flat. */
function insertStepItems(): MenuItem[] {
  const byCat = new Map<string, MenuItem[]>();
  for (const t of stepTypes()) {
    const list = byCat.get(t.category) ?? [];
    list.push({ label: t.displayName, disabled: t.unsupported ? (t.unsupportedReason ?? 'Not supported.') : false,
      onClick: () => void insertStepType(t.type, 'below') });
    byCat.set(t.category, list);
  }
  return [...byCat.entries()].map(([cat, items]) => (items.length === 1 && cat !== 'Tests' ? items[0] : { label: cat, items }));
}
