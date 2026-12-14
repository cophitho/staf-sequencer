// <sq-execution-view>: one execution's steps with status, the active-step arrow and the paused overlay.
import type { ExecutionView } from '../../shared/ipc/station';
import { SqElement, h } from './base';
import { SqSequenceView } from './sequence-view';

export class SqExecutionView extends SqElement {
  private _exec: ExecutionView | null = null;
  private table = document.createElement('sq-sequence-view') as SqSequenceView;
  constructor() { super(':host { display: flex; flex-direction: column; min-height: 0; } sq-sequence-view { flex: 1; } .empty { padding: 24px; text-align: center; color: var(--st-table-header-fg); }'); }
  get execution(): ExecutionView | null { return this._exec; }
  set execution(v: ExecutionView | null) { this._exec = v; this.render(); }
  protected render(): void {
    if (!this.isConnected) return;
    const v = this._exec;
    if (!v) { this.root.replaceChildren(h('div', { class: 'empty' }, this.t('NO_SELECTED_EXECUTION', 'There is no selected execution...'))); return; }
    this.table.strings = this.strings;
    if (this.table.parentNode !== this.root) this.root.replaceChildren(this.table);
    this.table.showStatus = true;
    this.table.paused = v.state === 'Paused';
    this.table.currentStepId = v.state === 'Completed' ? undefined : v.currentStepId;
    this.table.steps = v.steps;
  }
}
