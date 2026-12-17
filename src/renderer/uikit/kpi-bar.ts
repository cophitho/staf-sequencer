// <sq-kpi-bar>: shop-floor production yield strip (FPY %, Pass, Fail/Error, Total/Lot, Cycle Time/UPH).
import type { StationMetricsView } from '../../shared/ipc/station';
import { SqElement, h } from './base';

const CSS = `
:host { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.card { background: var(--st-header-bg); border: 1px solid var(--st-border); border-left: 4px solid var(--st-border); border-radius: 3px; padding: 8px 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.card.pass { border-left-color: var(--st-pass); }
.card.fail { border-left-color: var(--st-fail); }
.card.warn { border-left-color: var(--st-warn); }
.card.info { border-left-color: var(--st-info); }
.lbl { font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; color: var(--st-table-header-fg); font-weight: 600; }
.val { font-size: 24px; line-height: 28px; font-weight: 700; color: var(--st-fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.val.pass { color: var(--st-pass); }
.val.fail { color: var(--st-fail); }
.val.warn { color: var(--st-warn); }
.sub { font-size: 11.5px; color: var(--st-table-header-fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

export class SqKpiBar extends SqElement {
  private _metrics: StationMetricsView | null = null;
  private _warnThreshold = 95;
  private _failThreshold = 90;
  private _targetQty = 0;

  constructor() { super(CSS); }

  get metrics(): StationMetricsView | null { return this._metrics; }
  set metrics(v: StationMetricsView | null) { this._metrics = v; this.render(); }

  get warnThreshold(): number { return this._warnThreshold; }
  set warnThreshold(v: number) { this._warnThreshold = Number.isFinite(v) ? v : 95; this.render(); }

  get failThreshold(): number { return this._failThreshold; }
  set failThreshold(v: number) { this._failThreshold = Number.isFinite(v) ? v : 90; this.render(); }

  get targetQty(): number { return this._targetQty; }
  set targetQty(v: number) { this._targetQty = Number.isFinite(v) ? v : 0; this.render(); }

  protected render(): void {
    if (!this.isConnected) return;
    const m = this._metrics;
    const fpy = m?.fpyPercent ?? 0;
    const fpyCls = !m || m.firstPassTotal === 0
      ? 'info'
      : fpy >= this._warnThreshold ? 'pass' : fpy >= this._failThreshold ? 'warn' : 'fail';
    const failErr = (m?.failCount ?? 0) + (m?.errorCount ?? 0);
    const avgSec = m && m.avgCycleTimeMs > 0 ? `${(m.avgCycleTimeMs / 1000).toFixed(1)}s` : '--';

    const card = (lbl: string, val: string, sub: string, cls = '', valCls = '') =>
      h('div', { class: `card ${cls}` },
        h('div', { class: 'lbl' }, lbl),
        h('div', { class: `val ${valCls}` }, val),
        h('div', { class: 'sub', title: sub }, sub),
      );

    this.root.replaceChildren(
      card(
        this.t('FPY', m?.simulated ? 'First Pass Yield (Sim)' : 'First Pass Yield'),
        m && m.firstPassTotal > 0 ? `${fpy.toFixed(1)}%` : '--%',
        m ? `${m.firstPassCount}/${m.firstPassTotal} 1st pass (Final ${m.finalYieldPercent.toFixed(1)}%)` : 'No UUTs tested yet',
        fpyCls,
        fpyCls === 'info' ? '' : fpyCls,
      ),
      card(
        this.t('PASS_COUNT', 'Pass'),
        String(m?.passCount ?? 0),
        m && m.retestCount > 0 ? `${m.retestCount} retest(s)` : 'Passed UUTs',
        'pass',
        'pass',
      ),
      card(
        this.t('FAIL_COUNT', 'Fail / Error'),
        String(failErr),
        m ? `${m.failCount} Fail · ${m.errorCount} Err · ${m.terminatedCount} Term` : 'Failed + Error UUTs',
        failErr > 0 ? 'fail' : '',
        failErr > 0 ? 'fail' : '',
      ),
      card(
        this.t('TOTAL_TESTED', 'Total Tested'),
        this._targetQty > 0 ? `${m?.totalTested ?? 0} / ${this._targetQty}` : String(m?.totalTested ?? 0),
        this._targetQty > 0 ? `Lot target: ${this._targetQty}` : 'Shift UUT runs',
        'info',
      ),
      card(
        this.t('CYCLE_UPH', 'Avg Cycle / UPH'),
        avgSec,
        m ? `${m.uph.toFixed(1)} UPH` : 'Throughput',
        '',
      ),
    );
  }
}
