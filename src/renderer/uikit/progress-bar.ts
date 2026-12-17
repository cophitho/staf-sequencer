// <sq-progress-bar>: live sequence execution loading bar (percent, step X/Y, current step, elapsed + ETA).
import type { ExecutionProgress } from '../../shared/ipc/station';
import { SqElement, h } from './base';

const CSS = `
:host { display: block; background: var(--st-header-bg); border: 1px solid var(--st-border); border-radius: 3px; padding: 10px 12px; }
:host([compact]) { padding: 6px 8px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 6px; flex-wrap: wrap; }
.step { font-weight: 600; color: var(--st-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 65%; }
.meta { display: inline-flex; align-items: center; gap: 10px; font-size: var(--st-fs-small); color: var(--st-table-header-fg); }
.pct { font-weight: 700; font-size: 15px; color: var(--st-fg); }
.track { position: relative; height: 12px; width: 100%; background: var(--st-blocked); border-radius: 6px; overflow: hidden; }
:host([compact]) .track { height: 8px; }
.fill { height: 100%; background: var(--st-accent); transition: width 160ms linear; border-radius: 6px; }
.fill.pass { background: var(--st-pass); }
.fill.fail { background: var(--st-fail); }
.fill.warn { background: var(--st-warn); }
.pill { display: inline-block; padding: 1px 6px; border-radius: 2px; background: var(--st-section-bg); color: var(--st-fg); font-size: 11px; font-weight: 600; }
`;

function fmtSec(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return '--:--';
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export class SqProgressBar extends SqElement {
  private _progress: ExecutionProgress | null = null;
  private _state = '';
  private _result = '';
  private _compact = false;

  constructor() { super(CSS); }

  get progress(): ExecutionProgress | null { return this._progress; }
  set progress(v: ExecutionProgress | null) { this._progress = v; this.render(); }

  get state(): string { return this._state; }
  set state(v: string) { this._state = v; this.render(); }

  get result(): string { return this._result; }
  set result(v: string) { this._result = v; this.render(); }

  get compact(): boolean { return this._compact; }
  set compact(v: boolean) {
    this._compact = v;
    if (v) this.setAttribute('compact', '');
    else this.removeAttribute('compact');
    this.render();
  }

  protected render(): void {
    if (!this.isConnected) return;
    const p = this._progress;
    const pct = p ? Math.max(0, Math.min(100, p.percent)) : 0;
    const fillCls =
      this._state === 'Paused' ? 'warn'
        : this._state === 'Completed'
          ? (this._result === 'Passed' ? 'pass' : 'fail')
          : '';

    const stepLabel = p?.currentStepName
      ? p.currentStepName
      : this._state === 'Completed'
        ? `Execution ${this._result || 'Completed'}`
        : this.t('READY', 'Ready to execute');

    this.root.replaceChildren(
      h('div', { class: 'head' },
        h('span', { class: 'step', title: stepLabel },
          p?.currentGroup ? h('span', { class: 'pill', style: { marginRight: '8px' } }, p.currentGroup) : '',
          stepLabel,
        ),
        h('span', { class: 'meta' },
          h('span', {}, p ? `Step ${p.completedSteps} / ${p.totalSteps}` : 'Step 0 / 0'),
          h('span', {}, `Elapsed ${fmtSec(p?.elapsedMs)}`),
          p?.estimatedRemainingMs !== undefined ? h('span', {}, `ETA ${fmtSec(p.estimatedRemainingMs)}`) : '',
          h('span', { class: 'pct' }, `${pct}%`),
        ),
      ),
      h('div', { class: 'track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) },
        h('div', { class: `fill ${fillCls}`, style: { width: `${pct}%` } }),
      ),
    );
  }
}
