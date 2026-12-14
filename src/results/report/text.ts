// ASCII text report (Task 49). Same content rules as the HTML report: values exactly as recorded,
// simulated values labelled, failure chain in the header.
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';
import { compLabel, dateParts, formatNumber, formatValue, seconds } from '../format';
import { anySimulated, countResults, failureChain } from '../model';
import { extrasOf, included, reportCtx, type ReportCtx } from './common';
import { defaultReportOptions, type ReportOptions } from './options';

const RULE = '-'.repeat(78);

function num(v: unknown, m: Measurement | undefined, o: ReportOptions): string {
  return typeof v === 'number' ? formatNumber(v, m?.format ?? o.numericFormat) : formatValue(v, o.numericFormat);
}

function measLines(rec: ResultRecord, m: Measurement, o: ReportOptions, ind: string, label?: string): string[] {
  const out: string[] = [];
  if (o.includeMeasurements) out.push(`${ind}${label ? `${label}: ` : 'Measurement: '}${num(m.value, m, o)}${m.units ? ` ${m.units}` : ''}${rec.simulated ? ' [Simulated]' : ''}${label && m.status ? `  ${m.status}` : ''}`);
  if (o.includeLimits && (m.low !== undefined || m.high !== undefined || m.comp)) {
    const parts: string[] = [];
    if (m.nominal !== undefined) parts.push(`Nominal ${num(m.nominal, m, o)}`);
    if (m.low !== undefined) parts.push(`Low ${num(m.low, m, o)}`);
    if (m.high !== undefined) parts.push(`High ${num(m.high, m, o)}`);
    if (m.comp) parts.push(`Comparison Type ${compLabel(m.comp)}`);
    out.push(`${ind}  Limits: ${parts.join(', ')}`);
  }
  return out;
}

function recLines(ctx: ReportCtx, rec: ResultRecord, depth: number, suffix = ''): string[] {
  const o = ctx.o;
  const ind = '  '.repeat(depth);
  const out: string[] = [];
  const time = o.includeExecutionTimes ? `  (${formatNumber(seconds(rec.moduleTimeMs ?? rec.durationMs), '%.4g')} s)` : '';
  out.push(`${ind}${(rec.stepName + suffix).padEnd(Math.max(32 - ind.length, 1))} ${rec.status}${time}`);
  const ms = rec.measurements ?? [];
  if (ms.length === 1) out.push(...measLines(rec, ms[0], o, `${ind}    `));
  else ms.forEach((m, i) => out.push(...measLines(rec, m, o, `${ind}    `, m.name ?? `Measurement[${i}]`)));
  if (ms.length === 0 && rec.passFail !== undefined && o.includeMeasurements) out.push(`${ind}    Pass/Fail: ${rec.passFail ? 'True' : 'False'}${rec.simulated ? ' [Simulated]' : ''}`);
  if (rec.error) out.push(`${ind}    Error Message: ${rec.error.msg} [Error Code: ${rec.error.code}]`);
  if (rec.reportText) out.push(`${ind}    Report Text: ${rec.reportText}`);
  for (const x of extrasOf(rec, o)) {
    const sim = rec.simulated ? ' [Simulated]' : '';
    switch (x.kind) {
      case 'scalar': out.push(`${ind}    ${x.name}: ${formatValue(x.value, o.numericFormat)}${sim}`); break;
      case 'link': out.push(`${ind}    ${x.name}: ${x.text} <${x.href}>`); break;
      case 'image': out.push(`${ind}    ${x.name}: image ${x.src.startsWith('data:') ? '(embedded)' : x.src}`); break;
      case 'array': out.push(`${ind}    ${x.name}: [${(x.values as unknown[]).map((v) => (Array.isArray(v) ? `[${v.map((e) => formatNumber(e, o.numericFormat)).join(', ')}]` : formatNumber(v as number, o.numericFormat))).join(', ')}]${sim}`); break;
      case 'analog': out.push(`${ind}    ${x.name}: t0 ${x.t0}, dt ${x.dt}, Y [${x.Y.map((v) => formatNumber(v, o.numericFormat)).join(', ')}]${sim}`); break;
      case 'digital': out.push(`${ind}    ${x.name}: digital waveform, ${x.transitions.length} transitions${sim}`); break;
    }
  }
  rec.loopIterations?.forEach((l, i) => out.push(...recLines(ctx, l, depth + 1, ` (Loop Index ${l.loopIndex ?? i})`)));
  return out;
}

function seqLines(ctx: ReportCtx, name: string, recs: ResultRecord[], depth: number): string[] {
  const ind = '  '.repeat(depth);
  const out = [`${ind}Begin Sequence: ${name}`];
  for (const rec of recs) {
    if (!included(ctx, rec)) continue;
    out.push(...recLines(ctx, rec, depth + 1));
    if (rec.children?.length && rec.children.some((c) => included(ctx, c))) {
      const c0 = rec.children[0];
      out.push(...seqLines(ctx, c0.sequencePath[c0.sequencePath.length - 1] ?? rec.stepName, rec.children, depth + 2));
    }
  }
  out.push(`${ind}End Sequence: ${name}`);
  return out;
}

export function uutText(u: UutResult, o: ReportOptions = defaultReportOptions()): string {
  const ctx = reportCtx(o);
  const { date, time } = dateParts(u.startedAt);
  const out = [u.serialNumber ? 'UUT Report' : 'Report', RULE, `Station ID: ${u.stationId}`];
  if (u.batchSerialNumber) out.push(`Batch Serial Number: ${u.batchSerialNumber}`);
  if (u.socket !== undefined) out.push(`Test Socket Index: ${u.socket}`);
  out.push(`Serial Number: ${u.serialNumber || 'NONE'}`);
  if (u.partNumber) out.push(`Part Number: ${u.partNumber}`);
  out.push(`Date: ${date}`, `Time: ${time}`, `Operator: ${u.loginName}`,
    `Execution Time: ${formatNumber(seconds(u.durationMs), '%.4g')} seconds`, `Number of Results: ${countResults(u.results)}`, `UUT Result: ${u.status}`);
  if (u.error) out.push(`Error Message: ${u.error.msg} [Error Code: ${u.error.code}]`);
  if (anySimulated(u.results)) out.push('Simulated: this report contains values recorded through a simulated session.');
  const chain = failureChain(u);
  if (chain.length) {
    out.push('', 'Failure Chain:');
    for (const c of chain) out.push(`  Step: ${c.stepName}  Sequence: ${c.sequence}  Sequence File: ${c.sequenceFile}`);
  }
  out.push(RULE);
  if (o.includeStepResults && u.results.length) {
    const top = u.results[0];
    out.push(...seqLines(ctx, top.sequencePath[top.sequencePath.length - 1] ?? u.entryPoint, u.results, 0));
  }
  out.push(RULE, 'End UUT Report', '');
  return out.join('\n');
}

export function generateText(uuts: UutResult[], o: ReportOptions = defaultReportOptions(), batch?: { serial: string; uuts: UutResult[] }): string {
  const parts: string[] = [];
  if (batch) {
    parts.push(['Batch Report', RULE, `Batch Serial Number: ${batch.serial || 'NONE'}`,
      ...batch.uuts.map((u, i) => `  Test Socket ${u.socket ?? i}: ${u.serialNumber || 'NONE'}  ${u.status}`), RULE, ''].join('\n'));
  }
  parts.push(...uuts.map((u) => uutText(u, o)));
  return parts.join('\n');
}
