// <sq-status-bar>: User, Environment and Model fields (Task 53 status bar data), plus the engine name.
import type { StationStatus } from '../../shared/ipc/station';
import { SqElement, h } from './base';

const CSS = `:host { display: flex; gap: 16px; align-items: center; height: 24px; padding: 0 12px; background: var(--st-header-bg); font-size: var(--st-fs-small); color: var(--st-table-header-fg); white-space: nowrap; overflow: hidden; }
.f b { color: var(--st-fg); font-weight: 600; } .sim { color: var(--st-warn); }`;

export class SqStatusBar extends SqElement {
  private _status: StationStatus | null = null;
  private _engine: { name: string; simulated: boolean } | null = null;
  constructor() { super(CSS); }
  get status(): StationStatus | null { return this._status; }
  set status(v: StationStatus | null) { this._status = v; this.render(); }
  get engine(): { name: string; simulated: boolean } | null { return this._engine; }
  set engine(v: { name: string; simulated: boolean } | null) { this._engine = v; this.render(); }
  protected render(): void {
    if (!this.isConnected) return;
    const s = this._status;
    const f = (label: string, value: string, title = '') => h('span', { class: 'f', title }, `${label}: `, h('b', {}, value));
    this.root.replaceChildren(
      f(this.t('USER', 'User'), s?.user ?? this.t('NOT_LOGGED_IN', 'Not logged in')),
      f(this.t('ENVIRONMENT', 'Environment'), s?.environment.text ?? 'Global', s?.environment.tooltip ?? ''),
      f(this.t('MODEL', 'Model'), s?.model ?? ''),
      this._engine ? h('span', { class: this._engine.simulated ? 'sim' : '' }, this._engine.name) : '',
    );
  }
}
