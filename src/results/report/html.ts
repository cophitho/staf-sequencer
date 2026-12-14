// HTML report (Task 49). Markup uses classes only, no style attributes, so the same body renders inside the
// app's Report view (whose CSP forbids inline styles) and, wrapped with REPORT_CSS, as a standalone file.
// Every value, limit and status printed here is read from the UutResult (provenance rule).
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';
import { compLabel, dateParts, escapeHtml as esc, formatNumber, formatValue, seconds } from '../format';
import { anchorOf, anySimulated, countResults, failureChain } from '../model';
import { extrasOf, included, reportCtx, type ReportCtx } from './common';
import { defaultReportOptions, type ReportOptions } from './options';
import { arrayGraph, lineGraph } from './svg';

const statusClass = (s: string) => `sqr-s sqr-s-${s.toLowerCase()}`;

function columns(o: ReportOptions): string[] {
  const c = ['Step', 'Status'];
  if (o.includeMeasurements) c.push('Measurement', 'Units');
  if (o.includeLimits) c.push('Nominal Value', 'Low Limit', 'High Limit', 'Comparison Type');
  if (o.includeExecutionTimes) c.push('Module Time');
  return c;
}

function thead(o: ReportOptions): string {
  const limits = o.includeLimits;
  const head1: string[] = [];
  const head2: string[] = [];
  for (const c of columns(o)) {
    if (limits && ['Nominal Value', 'Low Limit', 'High Limit', 'Comparison Type'].includes(c)) {
      if (c === 'Nominal Value') head1.push('<th colspan="4">Limits</th>');
      head2.push(`<th>${c}</th>`);
    } else head1.push(`<th${limits ? ' rowspan="2"' : ''}>${c}</th>`);
  }
  return `<thead><tr>${head1.join('')}</tr>${limits ? `<tr>${head2.join('')}</tr>` : ''}</thead>`;
}

function numText(v: unknown, m: Measurement | undefined, o: ReportOptions): string {
  if (typeof v === 'number') return formatNumber(v, m?.format ?? o.numericFormat);
  return formatValue(v, o.numericFormat);
}

function measCells(rec: ResultRecord, m: Measurement | undefined, o: ReportOptions, extraValue?: string): string {
  const cells: string[] = [];
  if (o.includeMeasurements) {
    let mv = '';
    if (m) mv = `<span class="sqr-mv">${esc(numText(m.value, m, o))}</span>`;
    else if (extraValue !== undefined) mv = esc(extraValue);
    if (m && rec.simulated) mv += ' <span class="sqr-simtag">Simulated</span>';
    cells.push(`<td class="sqr-num">${mv}</td>`, `<td>${esc(m?.units ?? '')}</td>`);
  }
  if (o.includeLimits) {
    const lim = (v: unknown) => (v === undefined ? '' : esc(numText(v, m, o)));
    cells.push(
      `<td class="sqr-num">${m?.nominal !== undefined ? lim(m.nominal) : ''}</td>`,
      `<td class="sqr-num">${m ? lim(m.low) : ''}</td>`,
      `<td class="sqr-num">${m ? lim(m.high) : ''}</td>`,
      `<td>${esc(m?.comp ? compLabel(m.comp) : '')}</td>`,
    );
  }
  return cells.join('');
}

function timeCell(rec: ResultRecord, o: ReportOptions): string {
  if (!o.includeExecutionTimes) return '';
  const ms = rec.moduleTimeMs ?? rec.durationMs;
  return `<td class="sqr-num">${esc(formatNumber(seconds(ms), '%.4g'))}</td>`;
}

function stepRows(rec: ResultRecord, index: number[], o: ReportOptions, nameSuffix = ''): string {
  const span = columns(o).length;
  const ms = rec.measurements ?? [];
  const rows: string[] = [];
  const stepCell = `<td class="sqr-step" id="${anchorOf(index)}">${esc(rec.stepName)}${esc(nameSuffix)}</td>`;
  const passFail = ms.length === 0 && rec.passFail !== undefined ? (rec.passFail ? 'True' : 'False') : undefined;
  if (ms.length <= 1) {
    rows.push(`<tr>${stepCell}<td class="${statusClass(rec.status)}">${esc(rec.status)}</td>${measCells(rec, ms[0], o, undefined)}${timeCell(rec, o)}</tr>`);
  } else {
    rows.push(`<tr>${stepCell}<td class="${statusClass(rec.status)}">${esc(rec.status)}</td>${measCells(rec, undefined, o)}${timeCell(rec, o)}</tr>`);
    ms.forEach((m, i) => {
      rows.push(`<tr class="sqr-sub"><td class="sqr-step sqr-indent">${esc(m.name ?? `Measurement[${i}]`)}</td><td class="${statusClass(m.status ?? rec.status)}">${esc(m.status ?? '')}</td>${measCells(rec, m, o)}${o.includeExecutionTimes ? '<td></td>' : ''}</tr>`);
    });
  }
  if (passFail !== undefined && o.includeMeasurements) rows.push(`<tr class="sqr-sub"><td class="sqr-note" colspan="${span}">Pass/Fail: ${passFail}${rec.simulated ? ' <span class="sqr-simtag">Simulated</span>' : ''}</td></tr>`);
  if (rec.error) rows.push(`<tr class="sqr-sub"><td class="sqr-err" colspan="${span}">Error Message: ${esc(rec.error.msg)} [Error Code: ${rec.error.code}]</td></tr>`);
  if (rec.reportText) rows.push(`<tr class="sqr-sub"><td class="sqr-note" colspan="${span}">${esc(rec.reportText)}</td></tr>`);
  const loops = rec.loopIterations;
  if (loops && loops.length) {
    const passed = loops.filter((l) => l.status === 'Passed').length, failed = loops.filter((l) => l.status === 'Failed').length;
    rows.push(`<tr class="sqr-sub"><td class="sqr-note" colspan="${span}">Number of Loops: ${loops.length}, Passed: ${passed}, Failed: ${failed}</td></tr>`);
    loops.forEach((l, i) => rows.push(...stepRows(l, [...index, 1000 + i], o, ` (Loop Index ${l.loopIndex ?? i})`).split('\n')));
  }
  for (const x of extrasOf(rec, o)) {
    let body = '';
    switch (x.kind) {
      case 'scalar': body = `${esc(x.name)}: ${esc(formatValue(x.value, o.numericFormat))}`; break;
      case 'link': body = `${esc(x.name)}: <a href="${esc(x.href)}">${esc(x.text)}</a>`; break;
      case 'image': body = `${esc(x.name)}:<br><img class="sqr-img" src="${esc(x.src)}" alt="${esc(x.alt)}">`; break;
      case 'array':
        body = `${esc(x.name)}${x.total > (Array.isArray(x.values) ? x.values.length : 0) ? ` (${x.values.length} of ${x.total} elements)` : ''}:<br>` +
          (o.arrays.mode === 'graph' ? arrayGraph(x.values, x.name) : arrayTable(x.values, o));
        break;
      case 'analog':
        body = `${esc(x.name)} (t0 ${esc(String(x.t0))}, dt ${esc(String(x.dt))}):<br>` +
          (o.arrays.mode === 'graph' ? lineGraph([x.Y], { title: x.name, x0: x.t0, dx: x.dt }) : arrayTable(x.Y, o));
        break;
      case 'digital': body = `${esc(x.name)}: digital waveform, ${x.transitions.length} transitions`; break;
    }
    if (rec.simulated && x.kind !== 'link' && x.kind !== 'image') body += ' <span class="sqr-simtag">Simulated</span>';
    rows.push(`<tr class="sqr-sub"><td class="sqr-note" colspan="${span}">${body}</td></tr>`);
  }
  return rows.join('\n');
}

function arrayTable(values: number[] | number[][], o: ReportOptions): string {
  const rows = Array.isArray(values[0]) ? (values as number[][]) : (values as number[]).map((v) => [v]);
  return `<table class="sqr-array">${rows.map((r, i) => `<tr><th>[${i}]</th>${r.map((v) => `<td class="sqr-num">${esc(formatNumber(v, o.numericFormat))}</td>`).join('')}</tr>`).join('')}</table>`;
}

/** One sequence's block: Begin Sequence, tables split around nested sequence calls, End Sequence. */
function sequenceBlock(ctx: ReportCtx, name: string, file: string, recs: ResultRecord[], prefix: number[], depth: number): string {
  const o = ctx.o;
  const out: string[] = [`<div class="sqr-seq sqr-d${Math.min(depth, 6)}">`, `<div class="sqr-begin">Begin Sequence: ${esc(name)}</div>`];
  if (file) out.push(`<div class="sqr-file">${esc(file)}</div>`);
  let open = false;
  const openTable = () => { if (!open) { out.push(`<table class="sqr-steps">${thead(o)}<tbody>`); open = true; } };
  const closeTable = () => { if (open) { out.push('</tbody></table>'); open = false; } };
  recs.forEach((rec, i) => {
    if (!included(ctx, rec)) return;
    const index = [...prefix, i];
    if (ctx.keep(rec) || rec.children?.length) { openTable(); out.push(stepRows(rec, index, o)); }
    if (rec.children && rec.children.length && rec.children.some((c) => included(ctx, c))) {
      closeTable();
      const c0 = rec.children[0];
      out.push(sequenceBlock(ctx, c0.sequencePath[c0.sequencePath.length - 1] ?? rec.stepName, c0.sequenceFile !== file ? c0.sequenceFile : '', rec.children, index, depth + 1));
    }
  });
  closeTable();
  out.push(`<div class="sqr-end">End Sequence: ${esc(name)}</div>`, '</div>');
  return out.join('\n');
}

export function uutHeader(u: UutResult, o: ReportOptions, id: string): string {
  const { date, time } = dateParts(u.startedAt);
  const rows: [string, string][] = [['Station ID', u.stationId]];
  if (u.batchSerialNumber) rows.push(['Batch Serial Number', u.batchSerialNumber]);
  if (u.socket !== undefined) rows.push(['Test Socket Index', String(u.socket)]);
  rows.push(['Serial Number', u.serialNumber || 'NONE']);
  if (u.partNumber) rows.push(['Part Number', u.partNumber]);
  rows.push(['Date', date], ['Time', time], ['Operator', u.loginName], ['Execution Time', `${formatNumber(seconds(u.durationMs), '%.4g')} seconds`],
    ['Number of Results', String(countResults(u.results))]);
  const head = rows.map(([k, v]) => `<tr><th>${esc(k)}:</th><td>${esc(v)}</td></tr>`);
  head.push(`<tr><th>UUT Result:</th><td class="${statusClass(u.status)}">${esc(u.status)}</td></tr>`);
  if (u.error) head.push(`<tr><th>Error Message:</th><td class="sqr-err">${esc(u.error.msg)} [Error Code: ${u.error.code}]</td></tr>`);
  const out = [`<h3 class="sqr-title" id="${id}">${u.serialNumber ? 'UUT Report' : 'Report'}</h3>`, `<table class="sqr-header">${head.join('')}</table>`];
  if (anySimulated(u.results)) out.push('<p class="sqr-simnote">Simulated: this report contains values recorded through a simulated session.</p>');
  const chain = failureChain(u);
  if (chain.length) {
    out.push('<table class="sqr-chain"><caption>Failure Chain</caption><thead><tr><th>Step</th><th>Sequence</th><th>Sequence File</th></tr></thead><tbody>');
    for (const c of chain) out.push(`<tr><td><a href="#${c.anchor}">${esc(c.stepName)}</a></td><td>${esc(c.sequence)}</td><td>${esc(c.sequenceFile)}</td></tr>`);
    out.push('</tbody></table>');
  }
  return out.join('\n');
}

/** Report body for one UUT (no <html>, no <style>): what the Report view shows. */
export function renderUutBody(u: UutResult, o: ReportOptions = defaultReportOptions(), uutIndex = 0): string {
  const ctx = reportCtx(o);
  const out = [`<section class="sqr-uut" data-serial="${esc(u.serialNumber)}">`, uutHeader(u, o, `uut-${uutIndex}`)];
  if (o.includeStepResults && u.results.length) {
    const top = u.results[0];
    out.push(sequenceBlock(ctx, top.sequencePath[top.sequencePath.length - 1] ?? u.entryPoint, u.sequenceFile, u.results, [], 0));
  }
  out.push('<div class="sqr-endreport">End UUT Report</div>', '</section>');
  return out.join('\n');
}

/** Body for several UUTs. Anchor ids are prefixed per UUT so links stay unique. */
export function renderReportBody(uuts: UutResult[], o: ReportOptions = defaultReportOptions()): string {
  return `<div class="sqr">${uuts.map((u, i) => (i === 0 ? renderUutBody(u, o, i) : renderUutBody(u, o, i).replace(/(id|href)="(#?)r-/g, `$1="$2u${i}-r-`))).join('\n<hr class="sqr-sep">\n')}</div>`;
}

/** Batch report: summary of every UUT in a batch, linking to each UUT report (NI "Batch Reports"). */
export function renderBatchBody(batchSerial: string, uuts: UutResult[], o: ReportOptions, links?: (u: UutResult, i: number) => string): string {
  const any = uuts.some((u) => u.status !== 'Passed');
  const rows = uuts.map((u, i) => {
    const href = links ? links(u, i) : `#uut-${i}`;
    return `<tr><td class="sqr-num">${u.socket ?? i}</td><td><a href="${esc(href)}">${esc(u.serialNumber || 'NONE')}</a></td><td class="${statusClass(u.status)}">${esc(u.status)}</td></tr>`;
  });
  const first = uuts[0];
  const { date, time } = dateParts(first?.startedAt ?? 0);
  return [
    '<section class="sqr-batch">',
    '<h3 class="sqr-title">Batch Report</h3>',
    `<table class="sqr-header"><tr><th>Station ID:</th><td>${esc(first?.stationId ?? '')}</td></tr><tr><th>Batch Serial Number:</th><td>${esc(batchSerial || 'NONE')}</td></tr>` +
      `<tr><th>Date:</th><td>${esc(date)}</td></tr><tr><th>Time:</th><td>${esc(time)}</td></tr><tr><th>Operator:</th><td>${esc(first?.loginName ?? '')}</td></tr>` +
      `<tr><th>Batch Result:</th><td class="${statusClass(any ? 'Failed' : 'Passed')}">${any ? 'Failed' : 'Passed'}</td></tr></table>`,
    `<table class="sqr-steps"><thead><tr><th>Test Socket</th><th>UUT Serial Number</th><th>UUT Result</th></tr></thead><tbody>${rows.join('')}</tbody></table>`,
    '</section>',
  ].join('\n');
}

/** Stylesheet for standalone report files. Colours come from the Report Options (report data, not UI theme). */
export function reportCss(o: ReportOptions = defaultReportOptions()): string {
  const c = o.colors;
  return `body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;margin:16px}
.sqr table{border-collapse:collapse;margin:6px 0}
.sqr th,.sqr td{border:1px solid #ddd;padding:3px 8px;text-align:left;vertical-align:top}
.sqr th{font-weight:600;font-size:11px;text-transform:uppercase;color:#555}
.sqr-header th{text-transform:none;border:none;font-size:12px;color:${c.header}}
.sqr-header td{border:none}
.sqr-num{text-align:right}
.sqr-s-passed{color:${c.passed}}.sqr-s-failed{color:${c.failed};font-weight:600}.sqr-s-error{color:${c.error};font-weight:600}
.sqr-s-done{color:${c.done}}.sqr-s-skipped{color:${c.skipped}}.sqr-s-terminated,.sqr-s-aborted{color:${c.terminated}}
.sqr-err{color:${c.error}}.sqr-note{color:#444}.sqr-indent{padding-left:24px}
.sqr-simtag{font-size:10px;border:1px solid #b7791f;color:#b7791f;border-radius:3px;padding:0 3px}
.sqr-simnote{color:#b7791f}
.sqr-seq{margin:8px 0}.sqr-d1{margin-left:24px}.sqr-d2{margin-left:48px}.sqr-d3{margin-left:72px}.sqr-d4,.sqr-d5,.sqr-d6{margin-left:96px}
.sqr-begin,.sqr-end{font-weight:600;margin:6px 0}.sqr-file{color:#666}
.sqr-chain caption{text-align:left;font-weight:600}
.sqr-graph{color:#20a671;display:block;margin:4px 0}.sqr-img{max-width:480px}
.sqr-sep{margin:24px 0}`;
}

/** Complete standalone HTML document. */
export function generateHtml(uuts: UutResult[], o: ReportOptions = defaultReportOptions(), batch?: { serial: string; uuts: UutResult[] }): string {
  const title = uuts.length === 1 ? `UUT Report ${uuts[0].serialNumber}` : 'Test Report';
  const body = (batch ? `<div class="sqr">${renderBatchBody(batch.serial, batch.uuts, o)}</div>\n` : '') + renderReportBody(uuts, o);
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${reportCss(o)}</style></head>\n<body>\n${body}\n</body></html>\n`;
}
