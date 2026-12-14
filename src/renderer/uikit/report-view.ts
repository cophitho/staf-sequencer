// <sq-report-view>: UUT verdicts and step results of an execution, read only from its result records
// (provenance rule). Report files written by the report plug-ins are listed by path.
import type { ExecutionView } from '../../shared/ipc/station';
import { SqElement, h, statusClass } from './base';

const CSS = `
:host { display: block; overflow: auto; padding: 8px 12px; }
h3 { margin: 8px 0 4px; font-size: 16px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0 8px; height: var(--st-row-h); border-top: 2px solid transparent; background: var(--st-blocked); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 360px; }
th { font: 600 var(--st-fs-small)/var(--st-control-h) var(--st-font); color: var(--st-table-header-fg); }
.pass { color: var(--st-pass); } .fail { color: var(--st-fail); } .info { color: var(--st-info); }
.note { color: var(--st-table-header-fg); margin: 4px 0; }
`;

export class SqReportView extends SqElement {
  private _exec: ExecutionView | null = null;
  constructor() { super(CSS); }
  get execution(): ExecutionView | null { return this._exec; }
  set execution(v: ExecutionView | null) { this._exec = v; this.render(); }
  protected render(): void {
    if (!this.isConnected) return;
    const v = this._exec;
    const uuts = v?.uuts.length ? v.uuts : v?.results ? [{ serialNumber: '', status: v.result ?? '', results: v.results }] : [];
    if (!v || !uuts.length) { this.root.replaceChildren(h('div', { class: 'note' }, this.t('NO_REPORT', 'No report yet. Run a UUT first.'))); return; }
    const out: Node[] = [h('h3', {}, `${v.name}: `, h('span', { class: statusClass(v.result) }, v.result ?? v.state))];
    if (v.simulated) out.push(h('div', { class: 'note' }, 'Values are simulated.'));
    for (const p of v.reportPaths ?? []) out.push(h('div', { class: 'note' }, p));
    for (const u of uuts) {
      out.push(h('h3', { 'data-testid': 'report-uut' }, `UUT ${u.serialNumber || '(no serial number)'}: `, h('span', { class: statusClass(u.status) }, u.status)));
      const tbody = h('tbody');
      for (const r of u.results) {
        const ms = (r.measurements ?? []).map((m) => `${m.name ? `${m.name} ` : ''}${m.value}${m.units ? ` ${m.units}` : ''}${m.low !== undefined || m.high !== undefined ? ` [${m.low ?? ''}, ${m.high ?? ''}]` : ''}`).join('; ');
        tbody.append(h('tr', {}, h('td', {}, r.stepName), h('td', {}, r.group), h('td', { class: statusClass(r.status) }, r.status), h('td', { title: ms }, ms || (r.error ? `${r.error.code}: ${r.error.msg}` : ''))));
      }
      out.push(h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Step'), h('th', {}, 'Group'), h('th', {}, this.t('STATUS', 'Status')), h('th', {}, 'Measurements'))), tbody));
    }
    this.root.replaceChildren(...out);
  }
}
