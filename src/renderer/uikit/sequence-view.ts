// <sq-sequence-view>: the grouped step table ( StepsPane / ExecutionStepsPane, 3.3 sizes).
// Groups Setup, Main, Cleanup with chevrons and <End Group> rows; with show-status it adds the active-step
// arrow, a status icon and a Status column, and the paused overlay.
import type { StepRow } from '../../shared/ipc/station';
import { SqElement, h, icon, statusClass } from './base';

const CSS = `
:host { display: block; position: relative; min-height: 0; overflow: auto; }
.grid { display: grid; grid-template-columns: 24px minmax(120px, 2fr) minmax(80px, 3fr); min-width: 100%; }
.grid.status { grid-template-columns: 24px minmax(120px, 2fr) minmax(80px, 3fr) 28px minmax(90px, 1fr); }
.cell { height: var(--st-row-h); line-height: 32px; border-top: 2px solid transparent; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; background: var(--st-blocked); color: var(--st-fg); }
.head { height: var(--st-control-h); line-height: var(--st-control-h); border-top: 0; font: 600 var(--st-fs-small)/var(--st-control-h) var(--st-font); color: var(--st-table-header-fg); position: sticky; top: 0; z-index: 1; }
.group { background: transparent; border-top: 2px solid var(--st-blocked); font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 4px; }
.group svg { width: 24px; height: 24px; }
.end { color: var(--st-table-header-fg); }
.row:hover > .cell, .row.sel > .cell { background: var(--st-hover); }
.row { display: contents; }
.row.sel > .cell { background: var(--st-selected); }
.arrow { color: var(--st-warn); display: flex; align-items: center; justify-content: center; }
.icon { display: flex; align-items: center; justify-content: center; }
.pass { color: var(--st-pass); } .fail { color: var(--st-fail); } .info { color: var(--st-info); } .warn { color: var(--st-warn); } .run { color: var(--st-accent); }
.empty { padding: 24px; text-align: center; color: var(--st-table-header-fg); }
.overlay { position: absolute; inset: 0; background: var(--st-paused-overlay); pointer-events: none; }
@keyframes spin { to { transform: rotate(360deg); } }
.spin { animation: spin 1.6s linear infinite; }
`;

export class SqSequenceView extends SqElement {
  private _steps: StepRow[] = [];
  private _showStatus = false;
  private _current: string | undefined;
  private _paused = false;
  private _selected: string | undefined;
  private collapsed = new Set<string>();
  emptyText = '';

  constructor() { super(CSS); }

  get steps(): StepRow[] { return this._steps; }
  set steps(v: StepRow[]) { this._steps = v ?? []; this.render(); }
  get showStatus(): boolean { return this._showStatus; }
  set showStatus(v: boolean) { this._showStatus = !!v; this.render(); }
  get currentStepId(): string | undefined { return this._current; }
  set currentStepId(v: string | undefined) { this._current = v; this.render(); }
  get paused(): boolean { return this._paused; }
  set paused(v: boolean) { this._paused = !!v; this.render(); }
  get selectedStepId(): string | undefined { return this._selected; }
  set selectedStepId(v: string | undefined) { this._selected = v; this.render(); }

  protected render(): void {
    if (!this.isConnected) return;
    const st = this._showStatus;
    if (!this._steps.length && this.emptyText) {
      this.root.replaceChildren(h('div', { class: 'empty' }, this.emptyText));
      return;
    }
    const grid = h('div', { class: `grid${st ? ' status' : ''}`, role: 'grid', part: 'grid' });
    const head = h('div', { class: 'row', role: 'row' },
      h('div', { class: 'cell head' }), h('div', { class: 'cell head', role: 'columnheader' }, this.t('NAME', 'Name')),
      h('div', { class: 'cell head', role: 'columnheader' }, this.t('DESCRIPTION', 'Description')));
    if (st) head.append(h('div', { class: 'cell head' }), h('div', { class: 'cell head', role: 'columnheader' }, this.t('STATUS', 'Status')));
    grid.append(head);
    const cols = st ? 5 : 3;
    for (const g of ['Setup', 'Main', 'Cleanup'] as const) {
      const rows = this._steps.filter((r) => r.group === g);
      const closed = this.collapsed.has(g);
      grid.append(h('div', { class: 'row', role: 'row', 'data-group': g },
        h('div', { class: 'cell group', style: { 'grid-column': `1 / span ${cols}` }, onclick: () => { if (closed) this.collapsed.delete(g); else this.collapsed.add(g); this.render(); } },
          icon(closed ? 'chevronRight' : 'chevronDown'), `${g} (${rows.length})`)));
      if (closed) continue;
      for (const r of rows) {
        const cur = st && r.stepId === this._current;
        const cls = statusClass(r.status);
        const row = h('div', { class: `row${r.stepId === this._selected ? ' sel' : ''}`, role: 'row', 'data-step-id': r.stepId, 'data-status': r.status ?? '',
          onclick: () => { this._selected = r.stepId; this.emit('sq-select', { stepId: r.stepId }); this.render(); } },
          h('div', { class: 'cell arrow' }, cur ? icon('arrow') : ''),
          h('div', { class: 'cell', title: r.name, style: { 'padding-left': `${6 + r.depth * 16}px` } }, r.name),
          h('div', { class: 'cell', title: r.description }, r.description));
        if (st) {
          const ic = !r.status ? '' : r.status === 'Running' ? icon('spinner', 'spin run') : icon(cls === 'pass' || cls === 'info' ? 'check' : cls === 'fail' ? 'cross' : 'lines', cls);
          row.append(h('div', { class: 'cell icon' }, ic), h('div', { class: `cell ${cls}`, 'data-testid': 'step-status' }, r.status ?? ''));
        }
        grid.append(row);
      }
      grid.append(h('div', { class: 'row', role: 'row' }, h('div', { class: 'cell end', style: { 'grid-column': `1 / span ${cols}`, 'padding-left': '30px' } }, '<End Group>')));
    }
    this.root.replaceChildren(grid);
    if (st && this._paused) this.root.append(h('div', { class: 'overlay', 'data-testid': 'paused-overlay' }));
  }
}
