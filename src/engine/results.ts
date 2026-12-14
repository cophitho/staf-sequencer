// Step results (Result_Collection.txt, Standard_Result_Properties.txt, Loop_Results.txt): the container the
// executor appends to Locals.ResultList before a step runs and fills after it, and the plain ResultRecord
// every report, log, panel and agent answer reads (provenance rule).
import { bool, clone, container, field, num, str, type PropertyObject } from '../shared/model/property';
import type { StepStatus } from '../shared/model/doc';
import type { ResultRecord } from './contracts';
import type { StepRun } from './step-actions';

let nextResultId = 1;

/** Copies Step.Result into a result list entry and adds the standard TS properties. */
export function fillEntry(entry: PropertyObject, sr: StepRun, extra: { loopIndex?: number; iteration?: boolean } = {}): void {
  const res = clone(sr.result);
  const name = entry.name;
  entry.kind = 'Container';
  entry.fields = res.fields ?? [];
  entry.name = name;
  const now = performance.now();
  const ts = container('TS', [
    num('StartTime', sr.engineStart),
    num('TotalTime', (now - sr.t0) / 1000),
    num('ModuleTime', sr.moduleTimeMs / 1000),
    num('Index', sr.index),
    str('StepName', sr.step.name),
    str('StepGroup', sr.group),
    str('StepId', sr.step.id),
    num('Id', nextResultId++),
    str('StepType', sr.step.type),
    num('BlockLevel', sr.blocks.level[sr.index] ?? 0),
  ]);
  if (sr.interactiveExeNum !== undefined) ts.fields!.push(num('InteractiveExeNum', sr.interactiveExeNum));
  if (sr.server) ts.fields!.push(str('Server', sr.server));
  if (extra.iteration && extra.loopIndex !== undefined) ts.fields!.push(num('LoopIndex', extra.loopIndex));
  if (!extra.iteration && sr.looping) {
    ts.fields!.push(
      num('EndingLoopIndex', sr.loop.endingIndex), num('NumLoops', sr.loop.numIter),
      num('NumPassed', sr.loop.numPassed), num('NumFailed', sr.loop.numFailed),
    );
  }
  if (!extra.iteration && statusOf(sr) === 'Failed') ts.fields!.push(bool('StepCausedSequenceFailure', sr.causedSeqFail));
  if (!extra.iteration && sr.childResultList) {
    // For a Sequence Call step TestStand adds the subsequence's ResultList.
    ts.fields!.push(container('SequenceCall', [{ ...sr.childResultList, name: 'ResultList' }, str('Sequence', sr.childSequence ?? '')]));
  }
  for (const a of extra.iteration ? [] : sr.additional) {
    entry.fields!.push(toProp(a.name, a.value));
  }
  entry.fields!.push(ts);
}

function toProp(name: string, v: unknown): PropertyObject {
  if (v && typeof v === 'object' && 'kind' in (v as object)) return { ...clone(v as PropertyObject), name };
  if (typeof v === 'number') return num(name, v);
  if (typeof v === 'boolean') return bool(name, v);
  return str(name, v === null || v === undefined ? '' : String(v));
}

export function statusOf(sr: StepRun): StepStatus | '' {
  const s = field(sr.result, 'Status')?.value;
  return (typeof s === 'string' ? s : '') as StepStatus | '';
}

/** Builds the plain record for a step (or one loop iteration). */
export function toRecord(sr: StepRun, iteration?: { loopIndex: number; startedAt: number; t0: number }): ResultRecord {
  const err = field(sr.result, 'Error');
  const occurred = Boolean(err && field(err, 'Occurred')?.value);
  const code = err ? Number(field(err, 'Code')?.value ?? 0) : 0;
  const msg = err ? String(field(err, 'Msg')?.value ?? '') : '';
  const pf = field(sr.result, 'PassFail')?.value;
  const rt = field(sr.result, 'ReportText')?.value;
  const now = performance.now();
  const rec: ResultRecord = {
    stepId: sr.step.id,
    stepName: sr.step.name,
    stepType: sr.step.type,
    status: (statusOf(sr) || 'Done') as StepStatus,
    sequencePath: [...sr.frame.path],
    sequenceFile: sr.frame.file.path ?? '',
    group: sr.group,
    startedAt: iteration ? iteration.startedAt : sr.startedAt,
    durationMs: now - (iteration ? iteration.t0 : sr.t0),
    simulated: sr.simulated,
    stepIndex: sr.index,
    blockLevel: sr.blocks.level[sr.index] ?? 0,
  };
  if (occurred) rec.error = { code, msg };
  if (sr.measurements.length) rec.measurements = sr.measurements.map((m) => ({ ...m }));
  if (typeof pf === 'boolean') rec.passFail = pf;
  if (typeof rt === 'string' && rt) rec.reportText = rt;
  if (sr.moduleTimeMs) rec.moduleTimeMs = sr.moduleTimeMs;
  if (sr.thread.exec.socket !== undefined) rec.socket = sr.thread.exec.socket;
  if (sr.interactiveExeNum !== undefined) rec.interactiveExeNum = sr.interactiveExeNum;
  if (iteration) { rec.loopIndex = iteration.loopIndex; return rec; }
  if (sr.additional.length) rec.additional = sr.additional.map((a) => ({ ...a }));
  if (sr.children) rec.children = sr.children;
  if (sr.server) rec.server = sr.server;
  if (sr.looping) {
    rec.loop = { numLoops: sr.loop.numIter, numPassed: sr.loop.numPassed, numFailed: sr.loop.numFailed, endingLoopIndex: sr.loop.endingIndex };
    if (sr.loop.records.length) rec.loopIterations = sr.loop.records;
  }
  if (rec.status === 'Failed') rec.causedSeqFail = sr.causedSeqFail;
  if (!sr.record) rec.recorded = false;
  return rec;
}
