// XML report (Task 49), in the shape TestStand's XML reports use: <Reports><Report> with a <Prop> tree,
// each step result a Prop of type TEResult, sequence call results in TS.SequenceCall.ResultList. Values are
// written exactly (never rounded); our own style sheets (xsl/) render it. Simulated values carry a
// Simulated=True property (provenance rule).
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';
import { exactText, isoTime, seconds } from '../format';
import { asAnalogWaveform, asNumericArray, calledSequence, countResults, failureChain } from '../model';
import { included, reportCtx, type ReportCtx } from './common';
import { defaultReportOptions, type ReportOptions } from './options';
import { XmlWriter } from './xmlw';

const F = { Flags: '0x0' };

function scalar(w: XmlWriter, name: string, v: unknown): void {
  if (v === undefined || v === null) return;
  const type = typeof v === 'number' || typeof v === 'bigint' ? 'Number' : typeof v === 'boolean' ? 'Boolean' : 'String';
  w.open('Prop', { Name: name, Type: type, ...F }).leaf('Value', undefined, exactText(v)).close();
}

function numArray(w: XmlWriter, name: string, arr: number[] | number[][]): void {
  const twoD = Array.isArray(arr[0]);
  const rows = twoD ? (arr as number[][]) : [arr as number[]];
  const hb = twoD ? `[${rows.length - 1}][${(rows[0]?.length ?? 1) - 1}]` : `[${(arr as number[]).length - 1}]`;
  w.open('Prop', { Name: name, Type: 'Array', LBound: twoD ? '[0][0]' : '[0]', HBound: hb, ElementType: 'Number', ...F });
  rows.forEach((r, i) => r.forEach((v, j) => w.leaf('Value', { ID: twoD ? `[${i}][${j}]` : `[${j}]` }, exactText(v))));
  w.close();
}

function limits(w: XmlWriter, m: Measurement): void {
  if (m.low === undefined && m.high === undefined) return;
  w.open('Prop', { Name: 'Limits', Type: 'Obj', ...F });
  scalar(w, 'Low', m.low);
  scalar(w, 'High', m.high);
  if (typeof m.value === 'string' && typeof m.low === 'string') scalar(w, 'String', m.low);
  w.close();
}

function teResult(ctx: ReportCtx, w: XmlWriter, rec: ResultRecord, name?: string, id?: string): void {
  w.open('Prop', { Name: name, Type: 'TEResult', TypeName: rec.stepType || 'TEResult', ...F, ...(id ? { ID: id } : {}) });
  scalar(w, 'Status', rec.status);
  w.open('Prop', { Name: 'TS', Type: 'Obj', ...F });
  scalar(w, 'StepName', rec.stepName);
  scalar(w, 'StepType', rec.stepType);
  scalar(w, 'StepId', rec.stepId);
  scalar(w, 'StepGroup', rec.group);
  if (rec.stepIndex !== undefined) scalar(w, 'Index', rec.stepIndex);
  scalar(w, 'StartTime', isoTime(rec.startedAt));
  scalar(w, 'TotalTime', seconds(rec.durationMs));
  if (rec.moduleTimeMs !== undefined) scalar(w, 'ModuleTime', seconds(rec.moduleTimeMs));
  if (rec.loopIndex !== undefined) scalar(w, 'LoopIndex', rec.loopIndex);
  if (rec.children) {
    const called = calledSequence(rec);
    w.open('Prop', { Name: 'SequenceCall', Type: 'Obj', ...F });
    scalar(w, 'Sequence', called?.name ?? '');
    scalar(w, 'SequenceFile', called?.file ?? '');
    scalar(w, 'Status', rec.status);
    const kids = rec.children.filter((c) => included(ctx, c));
    w.open('Prop', { Name: 'ResultList', Type: 'Array', LBound: '[0]', HBound: `[${kids.length - 1}]`, ElementType: 'Obj', ...F });
    kids.forEach((c, i) => { w.open('Value', { ID: `[${i}]` }); teResult(ctx, w, c); w.close(); });
    w.close().close();
  }
  w.close(); // TS
  w.open('Prop', { Name: 'Error', Type: 'Obj', TypeName: 'Error', ...F });
  scalar(w, 'Occurred', !!rec.error);
  scalar(w, 'Code', rec.error?.code ?? 0);
  scalar(w, 'Msg', rec.error?.msg ?? '');
  w.close();
  if (rec.reportText) scalar(w, 'ReportText', rec.reportText);
  const ms = rec.measurements ?? [];
  if (ms.length === 1) {
    const m = ms[0];
    scalar(w, typeof m.value === 'string' ? 'String' : typeof m.value === 'boolean' ? 'PassFail' : 'Numeric', m.value);
    limits(w, m);
    if (m.nominal !== undefined) scalar(w, 'Nominal', m.nominal);
    scalar(w, 'Comp', m.comp);
    scalar(w, 'Units', m.units);
  } else if (ms.length > 1) {
    w.open('Prop', { Name: 'Measurement', Type: 'Array', LBound: '[0]', HBound: `[${ms.length - 1}]`, ElementType: 'Obj', ...F });
    ms.forEach((m, i) => {
      w.open('Value', { ID: `[${i}]` }).open('Prop', { Name: m.name ?? `Measurement${i}`, Type: 'Obj', TypeName: 'NI_LimitMeasurement', ...F });
      scalar(w, 'Data', m.value);
      limits(w, m);
      if (m.nominal !== undefined) scalar(w, 'Nominal', m.nominal);
      scalar(w, 'Comp', m.comp);
      scalar(w, 'Units', m.units);
      scalar(w, 'Status', m.status);
      w.close().close();
    });
    w.close();
  }
  if (ms.length === 0 && rec.passFail !== undefined) scalar(w, 'PassFail', rec.passFail);
  if (rec.simulated) scalar(w, 'Simulated', true);
  for (const a of rec.additional ?? []) {
    const wf = asAnalogWaveform(a.value);
    const arr = asNumericArray(a.value);
    if (wf) {
      w.open('Prop', { Name: a.name, Type: 'Obj', TypeName: 'AnalogWaveform', ...F });
      scalar(w, 't0', wf.t0); scalar(w, 'dt', wf.dt); numArray(w, 'Y', wf.Y);
      w.close();
    } else if (arr) numArray(w, a.name, arr);
    else scalar(w, a.name, typeof a.value === 'object' ? JSON.stringify(a.value) : a.value);
  }
  if (rec.loopIterations?.length) {
    w.open('Prop', { Name: 'LoopResults', Type: 'Array', LBound: '[0]', HBound: `[${rec.loopIterations.length - 1}]`, ElementType: 'Obj', ...F });
    rec.loopIterations.forEach((l, i) => { w.open('Value', { ID: `[${i}]` }); teResult(ctx, w, l); w.close(); });
    w.close();
  }
  w.close();
}

function writeUut(w: XmlWriter, u: UutResult, o: ReportOptions, link: number): void {
  const ctx = reportCtx({ ...o, resultFilter: 'all' }); // XML keeps every result; style sheets filter (NI note)
  w.open('Report', {
    Type: 'UUT', Title: u.serialNumber ? 'UUT Report' : 'Report', Link: link, UUTResult: u.status,
    StepCount: countResults(u.results), StationID: u.stationId, UUTSerialNumber: u.serialNumber,
    ExecutionTime: seconds(u.durationMs), Generator: 'Test Sequencer',
  });
  w.open('Prop', { Name: 'UUT', Type: 'Obj', TypeName: 'UUT', ...F });
  scalar(w, 'SerialNumber', u.serialNumber);
  if (u.batchSerialNumber) scalar(w, 'BatchSerialNumber', u.batchSerialNumber);
  if (u.socket !== undefined) scalar(w, 'TestSocketIndex', u.socket);
  if (u.partNumber) scalar(w, 'PartNumber', u.partNumber);
  w.close();
  w.open('Prop', { Name: 'StationInfo', Type: 'Obj', ...F });
  scalar(w, 'StationID', u.stationId);
  scalar(w, 'LoginName', u.loginName);
  w.close();
  scalar(w, 'StartDateTime', isoTime(u.startedAt));
  scalar(w, 'ExecutionTime', seconds(u.durationMs));
  scalar(w, 'SequenceFile', u.sequenceFile);
  scalar(w, 'EntryPoint', u.entryPoint);
  if (u.error) { w.open('Prop', { Name: 'Error', Type: 'Obj', ...F }); scalar(w, 'Code', u.error.code); scalar(w, 'Msg', u.error.msg); w.close(); }
  const chain = failureChain(u);
  if (chain.length) {
    w.open('Prop', { Name: 'FailureChain', Type: 'Array', LBound: '[0]', HBound: `[${chain.length - 1}]`, ElementType: 'Obj', ...F });
    chain.forEach((c, i) => {
      w.open('Value', { ID: `[${i}]` }).open('Prop', { Type: 'Obj', ...F });
      scalar(w, 'StepName', c.stepName); scalar(w, 'Sequence', c.sequence); scalar(w, 'SequenceFile', c.sequenceFile); scalar(w, 'ResultId', c.anchor);
      w.close().close();
    });
    w.close();
  }
  // The client sequence's results, as a sequence-level TEResult (MainSequence Callback in TestStand).
  w.open('Prop', { Name: 'MainSequenceResults', Type: 'TEResult', TypeName: 'TEResult', ...F });
  scalar(w, 'Status', u.status);
  w.open('Prop', { Name: 'TS', Type: 'Obj', ...F });
  scalar(w, 'StepName', u.entryPoint || 'MainSequence');
  w.open('Prop', { Name: 'SequenceCall', Type: 'Obj', ...F });
  const top = u.results[0];
  scalar(w, 'Sequence', top?.sequencePath[top.sequencePath.length - 1] ?? 'MainSequence');
  scalar(w, 'SequenceFile', u.sequenceFile);
  const recs = o.includeStepResults ? u.results : [];
  w.open('Prop', { Name: 'ResultList', Type: 'Array', LBound: '[0]', HBound: `[${recs.length - 1}]`, ElementType: 'Obj', ...F });
  recs.forEach((r, i) => { w.open('Value', { ID: `[${i}]` }); teResult(ctx, w, r, undefined, `r-${i}`); w.close(); });
  w.close().close().close().close();
  w.close(); // Report
}

export function generateXml(uuts: UutResult[], o: ReportOptions = defaultReportOptions(), styleSheetHref?: string, batch?: { serial: string; uuts: UutResult[] }): string {
  const w = new XmlWriter();
  w.raw('<?xml version="1.0" encoding="utf-8"?>\n');
  const href = styleSheetHref ?? o.styleSheet;
  if (href) w.raw(`<?xml-stylesheet type="text/xsl" href="${href.replace(/"/g, '&quot;')}"?>\n`);
  w.open('Reports');
  if (batch) {
    w.open('Report', { Type: 'Batch', Title: 'Batch Report', BatchSerialNumber: batch.serial, Link: -1 });
    batch.uuts.forEach((u, i) => w.leaf('UUTLink', { Socket: u.socket ?? i, SerialNumber: u.serialNumber, UUTResult: u.status, Link: i }));
    w.close();
  }
  uuts.forEach((u, i) => writeUut(w, u, o, batch ? i : -1));
  w.close();
  return w.toString();
}
