// ATML Test Results report (IEEE 1636.1), Task 49. TestResultsCollection > TestResults > ResultSet with
// TestGroup (sequence calls), Test (steps with data or a verdict) and SessionAction (action steps).
// Values are written exactly. Simulated steps carry <tr:Extension><ts:Simulated>true</ts:Simulated>
// whatever the extension option says, because the provenance rule is absolute.
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';
import { exactText, isoTime } from '../format';
import { calledSequence } from '../model';
import { included, reportCtx, type ReportCtx } from './common';
import { defaultReportOptions, type ReportFormat, type ReportOptions } from './options';
import { XmlWriter } from './xmlw';

const NS: Record<'atml2' | 'atml5' | 'atml6', { trc: string; tr: string; c: string }> = {
  atml6: { trc: 'urn:IEEE-1636.1:2013:TestResultsCollection', tr: 'urn:IEEE-1636.1:2013:TestResults', c: 'urn:IEEE-1671:2010:Common' },
  atml5: { trc: 'urn:IEEE-1636.1:2011:01:TestResultsCollection', tr: 'urn:IEEE-1636.1:2011:01:TestResults', c: 'urn:IEEE-1671:2010:Common' },
  atml2: { trc: 'urn:IEEE-1636.1:2006:TestResultsCollection', tr: 'urn:IEEE-1636.1:2006:TestResults', c: 'urn:IEEE-1671:2006:Common' },
};
export const SQ_ATML_NS = 'urn:testflowinc:TestSequencer:ATML:1.0';

/** Our status to an ATML outcome. Statuses ATML has no value for go in the qualifier. */
export function outcomeOf(status: string): { value: string; qualifier?: string } {
  switch (status) {
    case 'Passed': return { value: 'Passed' };
    case 'Failed': return { value: 'Failed' };
    case 'Done': return { value: 'Done' };
    case 'Error': return { value: 'Aborted', qualifier: 'Error' };
    case 'Terminated': return { value: 'Aborted', qualifier: 'Terminated' };
    case 'Aborted': return { value: 'Aborted' };
    case 'Skipped': return { value: 'UserDefined', qualifier: 'Skipped' };
    default: return { value: 'UserDefined', qualifier: status };
  }
}

const datumType = (v: unknown) => (typeof v === 'number' ? (Number.isInteger(v) ? 'c:integer' : 'c:double') : typeof v === 'boolean' ? 'c:boolean' : 'c:string');

function datum(w: XmlWriter, v: unknown, units?: string): void {
  w.leaf('c:Datum', { 'xsi:type': datumType(v), value: exactText(v), nonStandardUnit: units || undefined });
}

function limitsOf(w: XmlWriter, m: Measurement): void {
  const comp = m.comp ?? '';
  if (comp === 'LOG' || (m.low === undefined && m.high === undefined)) return;
  const single: Record<string, [string, 'low' | 'high']> = {
    EQ: ['EQ', 'low'], NE: ['NE', 'low'], GT: ['GT', 'low'], GE: ['GE', 'low'], LT: ['LT', m.high === undefined ? 'low' : 'high'], LE: ['LE', m.high === undefined ? 'low' : 'high'],
    IgnoreCase: ['EQ', 'low'], CaseSensitive: ['EQ', 'low'],
  };
  w.open('tr:TestLimits').open('tr:Limits');
  if (single[comp]) {
    const [c, which] = single[comp];
    w.open('c:SingleLimit', { comparator: c }); datum(w, m[which]); w.close();
  } else {
    const pairs: Record<string, [string, string, string]> = {
      GELE: ['AND', 'GE', 'LE'], GELT: ['AND', 'GE', 'LT'], GTLE: ['AND', 'GT', 'LE'], GTLT: ['AND', 'GT', 'LT'],
      LTGT: ['OR', 'LT', 'GT'], LEGE: ['OR', 'LE', 'GE'], LEGT: ['OR', 'LE', 'GT'], LTGE: ['OR', 'LT', 'GE'],
    };
    const [op, a, b] = pairs[comp] ?? ['AND', 'GE', 'LE'];
    w.open('c:LimitPair', { operator: op });
    w.open('c:Limit', { comparator: a }); datum(w, m.low); w.close();
    w.open('c:Limit', { comparator: b }); datum(w, m.high); w.close();
    w.close();
  }
  w.close().close();
}

function outcome(w: XmlWriter, tag: string, status: string): void {
  const o = outcomeOf(status);
  w.leaf(tag, { value: o.value, qualifier: o.qualifier });
}

function ext(ctx: ReportCtx, w: XmlWriter, rec: ResultRecord): void {
  if (!ctx.o.includeExtensionElements && !rec.simulated && !rec.error) return;
  w.open('tr:Extension');
  if (ctx.o.includeExtensionElements) {
    w.open('ts:TSStepProperties');
    w.leaf('ts:StepType', undefined, rec.stepType);
    w.leaf('ts:StepGroup', undefined, rec.group);
    w.leaf('ts:StepId', undefined, rec.stepId);
    w.leaf('ts:TotalTime', undefined, exactText(rec.durationMs / 1000));
    if (rec.moduleTimeMs !== undefined) w.leaf('ts:ModuleTime', undefined, exactText(rec.moduleTimeMs / 1000));
    if (rec.reportText) w.leaf('ts:ReportText', undefined, rec.reportText);
    w.close();
  }
  if (rec.error) w.leaf('ts:Error', { code: rec.error.code }, rec.error.msg);
  if (rec.simulated) w.leaf('ts:Simulated', undefined, 'true');
  w.close();
}

let idSeq = 0;
const nextId = (p: string) => `${p}${++idSeq}`;

function element(ctx: ReportCtx, w: XmlWriter, rec: ResultRecord): void {
  if (!included(ctx, rec)) return;
  const times = { startDateTime: isoTime(rec.startedAt), endDateTime: isoTime(rec.startedAt + rec.durationMs) };
  if (rec.children) {
    const called = calledSequence(rec);
    w.open('tr:TestGroup', { ID: nextId('TG'), name: rec.stepName, callerName: called?.name, ...times });
    ext(ctx, w, rec);
    rec.children.forEach((c) => element(ctx, w, c));
    outcome(w, 'tr:Outcome', rec.status);
    w.close();
    return;
  }
  const ms = rec.measurements ?? [];
  const isTest = ms.length > 0 || rec.passFail !== undefined || rec.status === 'Passed' || rec.status === 'Failed';
  if (!isTest) {
    w.open('tr:SessionAction', { ID: nextId('SA'), name: rec.stepName, ...times });
    ext(ctx, w, rec);
    outcome(w, 'tr:ActionOutcome', rec.status);
    w.close();
    return;
  }
  w.open('tr:Test', { ID: nextId('T'), name: rec.stepName, ...times });
  ext(ctx, w, rec);
  if (ms.length) {
    ms.forEach((m, i) => {
      w.open('tr:TestResult', { ID: nextId('TR'), name: m.name ?? (ms.length === 1 ? (typeof m.value === 'string' ? 'String' : 'Numeric') : `Measurement${i}`) });
      if (ctx.o.includeMeasurements) { w.open('tr:TestData'); datum(w, m.value, m.units); w.close(); }
      if (ctx.o.includeLimits) limitsOf(w, m);
      if (m.status) outcome(w, 'tr:Outcome', m.status);
      w.close();
    });
  } else if (rec.passFail !== undefined && ctx.o.includeMeasurements) {
    w.open('tr:TestResult', { ID: nextId('TR'), name: 'PassFail' }).open('tr:TestData'); datum(w, rec.passFail); w.close().close();
  }
  for (const a of rec.additional ?? []) {
    if (a.value === null || typeof a.value === 'object') continue;
    w.open('tr:TestResult', { ID: nextId('TR'), name: a.name }).open('tr:TestData'); datum(w, a.value); w.close().close();
  }
  outcome(w, 'tr:Outcome', rec.status);
  w.close();
}

function uutResults(w: XmlWriter, u: UutResult, o: ReportOptions): void {
  const ctx = reportCtx(o);
  w.open('trc:TestResults', { uuid: `sq-${u.executionId}-${u.socket ?? 0}-${u.serialNumber}` });
  w.open('tr:Personnel').leaf('tr:SystemOperator', { ID: u.loginName, name: u.loginName }).close();
  const top = u.results[0];
  w.open('tr:ResultSet', { ID: nextId('RS'), name: top?.sequencePath[top.sequencePath.length - 1] ?? u.entryPoint, startDateTime: isoTime(u.startedAt), endDateTime: isoTime(u.startedAt + u.durationMs) });
  if (o.includeExtensionElements) {
    w.open('tr:Extension').open('ts:TSResultSetProperties');
    w.leaf('ts:SequenceFile', undefined, u.sequenceFile);
    w.leaf('ts:EntryPoint', undefined, u.entryPoint);
    if (u.batchSerialNumber) w.leaf('ts:BatchSerialNumber', undefined, u.batchSerialNumber);
    if (u.socket !== undefined) w.leaf('ts:TestSocketIndex', undefined, String(u.socket));
    w.close().close();
  }
  if (o.includeStepResults) u.results.forEach((r) => element(ctx, w, r));
  outcome(w, 'tr:Outcome', u.status);
  w.close();
  w.open('tr:TestStation').leaf('c:SerialNumber', undefined, u.stationId).close();
  w.open('tr:UUT', { UutType: 'Part' }).leaf('c:SerialNumber', undefined, u.serialNumber || 'NONE');
  if (u.partNumber) w.leaf('c:PartNumber', undefined, u.partNumber);
  w.close();
  w.close();
}

export function generateAtml(uuts: UutResult[], o: ReportOptions = defaultReportOptions(), styleSheetHref?: string): string {
  idSeq = 0;
  const fmt = (['atml2', 'atml5', 'atml6'].includes(o.format) ? o.format : 'atml6') as Extract<ReportFormat, 'atml2' | 'atml5' | 'atml6'>;
  const ns = NS[fmt];
  const w = new XmlWriter();
  w.raw('<?xml version="1.0" encoding="utf-8"?>\n');
  const href = styleSheetHref ?? (o.styleSheet && o.styleSheet !== 'horizontal.xsl' ? o.styleSheet : '');
  if (href) w.raw(`<?xml-stylesheet type="text/xsl" href="${href.replace(/"/g, '&quot;')}"?>\n`);
  w.open('trc:TestResultsCollection', { 'xmlns:trc': ns.trc, 'xmlns:tr': ns.tr, 'xmlns:c': ns.c, 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xmlns:ts': SQ_ATML_NS });
  uuts.forEach((u) => uutResults(w, u, o));
  w.close();
  return w.toString();
}
