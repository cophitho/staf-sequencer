// Time-Travel Execution Trace (.staftrace.json) store and Golden-Run vs. Target-Run Diff engine.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ResultRecord, UutResult } from '../engine/contracts';
import type {
  TraceDiffEntry, TraceDiffResult, TraceMeasurementDelta, TraceSnapshot, TraceStepEntry, TraceSummary,
} from '../shared/ipc/station';

const MAX_NON_GOLDEN_TRACES = 50;

function flattenSteps(records: ResultRecord[], out: TraceStepEntry[]): void {
  for (const r of records) {
    out.push({
      index: out.length,
      stepId: r.stepId,
      stepName: r.stepName,
      stepType: r.stepType,
      sequencePath: [...(r.sequencePath ?? [])],
      group: r.group,
      status: r.status,
      durationMs: Math.round((r.durationMs ?? 0) * 100) / 100,
      ...(r.measurements?.length ? { measurements: r.measurements.map((m) => ({ ...m })) } : {}),
      ...(r.passFail !== undefined ? { passFail: r.passFail } : {}),
      ...(r.error ? { error: { ...r.error } } : {}),
      ...(r.reportText ? { reportText: r.reportText } : {}),
      simulated: !!r.simulated,
    });
    if (r.loopIterations?.length) flattenSteps(r.loopIterations, out);
    if (r.children?.length) flattenSteps(r.children, out);
  }
}

function toSummary(t: TraceSnapshot): TraceSummary {
  return {
    id: t.id,
    serialNumber: t.serialNumber,
    sequenceFile: t.sequenceFile,
    entryPoint: t.entryPoint,
    status: t.status,
    startedAt: t.startedAt,
    durationMs: t.durationMs,
    ...(t.socket !== undefined ? { socket: t.socket } : {}),
    stepCount: t.steps.length,
    golden: !!t.golden,
    simulated: t.simulated,
  };
}

function writeAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, file);
}

export class StationTraceStore {
  private readonly dir: string;
  private readonly indexFile: string;
  private index: TraceSummary[];

  constructor(localAppDataDir: string) {
    this.dir = join(localAppDataDir, 'Traces');
    this.indexFile = join(this.dir, 'index.json');
    this.index = this.loadIndex();
  }

  private tracePath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '');
    return join(this.dir, `${safe}.staftrace.json`);
  }

  private loadIndex(): TraceSummary[] {
    if (!existsSync(this.indexFile)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.indexFile, 'utf8'));
      return Array.isArray(parsed) ? (parsed as TraceSummary[]) : [];
    } catch {
      return [];
    }
  }

  private saveIndex(): void {
    try {
      writeAtomic(this.indexFile, JSON.stringify(this.index, null, 2));
    } catch { /* ignore read-only disk */ }
  }

  private prune(): void {
    const nonGolden = this.index.filter((t) => !t.golden);
    if (nonGolden.length <= MAX_NON_GOLDEN_TRACES) return;
    const dropIds = new Set(nonGolden.slice(MAX_NON_GOLDEN_TRACES).map((t) => t.id));
    this.index = this.index.filter((t) => !dropIds.has(t.id));
    for (const id of dropIds) {
      try {
        const p = this.tracePath(id);
        if (existsSync(p)) unlinkSync(p);
      } catch { /* ignore */ }
    }
  }

  recordUut(uut: UutResult, simulated = false): TraceSummary {
    const steps: TraceStepEntry[] = [];
    flattenSteps(uut.results ?? [], steps);
    const id = `tr_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
    const snapshot: TraceSnapshot = {
      format: 'staftrace-v1',
      id,
      serialNumber: uut.serialNumber || '',
      sequenceFile: (uut.sequenceFile || 'Untitled.seq').replace(/^.*[\\/]/, ''),
      entryPoint: uut.entryPoint || '',
      status: uut.status,
      startedAt: uut.startedAt || Date.now(),
      durationMs: Math.round((uut.durationMs ?? 0) * 100) / 100,
      ...(uut.socket !== undefined ? { socket: uut.socket } : {}),
      stationId: uut.stationId || '',
      loginName: uut.loginName || '',
      golden: false,
      simulated: simulated || steps.some((s) => s.simulated),
      steps,
    };
    try {
      writeAtomic(this.tracePath(id), JSON.stringify(snapshot, null, 2));
    } catch { /* ignore write errors */ }
    const summary = toSummary(snapshot);
    this.index.unshift(summary);
    this.prune();
    this.saveIndex();
    return summary;
  }

  list(): TraceSummary[] {
    return [...this.index];
  }

  get(id: string): TraceSnapshot | null {
    const p = this.tracePath(id);
    if (!existsSync(p)) return null;
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as TraceSnapshot;
    } catch {
      return null;
    }
  }

  setGolden(id: string, golden: boolean): TraceSummary | null {
    const snap = this.get(id);
    if (!snap) return null;
    snap.golden = golden;
    writeAtomic(this.tracePath(id), JSON.stringify(snap, null, 2));
    const summary = toSummary(snap);
    const idx = this.index.findIndex((t) => t.id === id);
    if (idx >= 0) this.index[idx] = summary;
    else this.index.unshift(summary);
    this.saveIndex();
    return summary;
  }

  exportTrace(id: string): string | null {
    const snap = this.get(id);
    return snap ? JSON.stringify(snap, null, 2) : null;
  }

  importTrace(jsonText: string): TraceSummary {
    const parsed = JSON.parse(jsonText) as Partial<TraceSnapshot>;
    if (!parsed || !Array.isArray(parsed.steps)) {
      throw new Error('Invalid .staftrace.json file: missing steps array.');
    }
    const id = parsed.id && /^[a-zA-Z0-9_-]+$/.test(parsed.id) && !existsSync(this.tracePath(parsed.id))
      ? parsed.id
      : `tr_imp_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const snapshot: TraceSnapshot = {
      format: 'staftrace-v1',
      id,
      serialNumber: String(parsed.serialNumber ?? ''),
      sequenceFile: String(parsed.sequenceFile ?? 'Imported.seq'),
      entryPoint: String(parsed.entryPoint ?? ''),
      status: parsed.status === 'Passed' || parsed.status === 'Failed' || parsed.status === 'Error' || parsed.status === 'Terminated' ? parsed.status : 'Passed',
      startedAt: Number(parsed.startedAt) || Date.now(),
      durationMs: Number(parsed.durationMs) || 0,
      ...(typeof parsed.socket === 'number' ? { socket: parsed.socket } : {}),
      stationId: String(parsed.stationId ?? ''),
      loginName: String(parsed.loginName ?? ''),
      golden: !!parsed.golden,
      simulated: !!parsed.simulated,
      steps: parsed.steps,
    };
    writeAtomic(this.tracePath(id), JSON.stringify(snapshot, null, 2));
    const summary = toSummary(snapshot);
    this.index.unshift(summary);
    this.prune();
    this.saveIndex();
    return summary;
  }
}

function stepKeys(steps: TraceStepEntry[]): Map<string, TraceStepEntry> {
  const counts = new Map<string, number>();
  const out = new Map<string, TraceStepEntry>();
  for (const s of steps) {
    const base = `${(s.sequencePath ?? []).join('/')}::${s.stepName}`;
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    out.set(`${base}#${n}`, s);
  }
  return out;
}

const isFailLike = (status: string) => status === 'Failed' || status === 'Error' || status === 'Terminated';

/** Pure diff between a Golden Trace snapshot and a Target Trace snapshot. */
export function diffTraces(golden: TraceSnapshot, target: TraceSnapshot): TraceDiffResult {
  const gMap = stepKeys(golden.steps);
  const tMap = stepKeys(target.steps);
  const allKeys: string[] = [...gMap.keys()];
  for (const k of tMap.keys()) if (!gMap.has(k)) allKeys.push(k);

  const entries: TraceDiffEntry[] = [];
  let firstDivergence: TraceDiffEntry | null = null;
  let regressedCount = 0;
  let changedCount = 0;
  let missingCount = 0;
  let addedCount = 0;

  for (const key of allKeys) {
    const g = gMap.get(key);
    const t = tMap.get(key);
    const ref = t ?? g!;
    const seqPath = (ref.sequencePath ?? []).join(' / ');

    if (g && !t) {
      missingCount++;
      const entry: TraceDiffEntry = {
        key,
        stepName: ref.stepName,
        sequencePath: seqPath,
        kind: 'missing',
        goldenStatus: g.status,
        statusChanged: true,
        measurementDeltas: [],
        durationDeltaMs: -g.durationMs,
      };
      entries.push(entry);
      if (!firstDivergence) firstDivergence = entry;
      continue;
    }

    if (!g && t) {
      addedCount++;
      const entry: TraceDiffEntry = {
        key,
        stepName: ref.stepName,
        sequencePath: seqPath,
        kind: 'added',
        targetStatus: t.status,
        statusChanged: true,
        measurementDeltas: [],
        durationDeltaMs: t.durationMs,
      };
      entries.push(entry);
      if (!firstDivergence && isFailLike(t.status)) firstDivergence = entry;
      continue;
    }

    const gStep = g!;
    const tStep = t!;
    const statusChanged = gStep.status !== tStep.status;
    const regressed = gStep.status === 'Passed' && isFailLike(tStep.status);

    const deltas: TraceMeasurementDelta[] = [];
    const gMeas = gStep.measurements ?? [];
    const tMeas = tStep.measurements ?? [];
    const maxLen = Math.max(gMeas.length, tMeas.length);
    let hasMeasChange = false;
    let hasMeasRegression = false;

    for (let i = 0; i < maxLen; i++) {
      const gm = gMeas[i];
      const tm = tMeas[i];
      const name = tm?.name || gm?.name || (maxLen > 1 ? `Meas ${i}` : 'Value');
      const gv = gm?.value;
      const tv = tm?.value;
      const isNum = typeof gv === 'number' && typeof tv === 'number';
      const delta = isNum ? Math.round((tv - gv) * 10000) / 10000 : undefined;
      const mRegressed = gm?.status === 'Passed' && tm?.status === 'Failed';
      if (mRegressed) hasMeasRegression = true;
      if (gv !== tv && (delta === undefined || Math.abs(delta) > 1e-6)) hasMeasChange = true;
      deltas.push({
        name,
        ...(gv !== undefined ? { goldenVal: gv } : {}),
        ...(tv !== undefined ? { targetVal: tv } : {}),
        ...(delta !== undefined ? { delta } : {}),
        ...(tm?.units || gm?.units ? { units: tm?.units || gm?.units } : {}),
        regressed: mRegressed,
      });
    }

    const durationDeltaMs = Math.round((tStep.durationMs - gStep.durationMs) * 100) / 100;
    const slowdownRatio = gStep.durationMs > 1 ? Math.round((tStep.durationMs / gStep.durationMs) * 100) / 100 : undefined;

    let kind: TraceDiffEntry['kind'] = 'same';
    if (regressed || hasMeasRegression) {
      kind = 'regressed';
      regressedCount++;
    } else if (statusChanged || hasMeasChange) {
      kind = 'changed';
      changedCount++;
    }

    const entry: TraceDiffEntry = {
      key,
      stepName: ref.stepName,
      sequencePath: seqPath,
      kind,
      goldenStatus: gStep.status,
      targetStatus: tStep.status,
      statusChanged,
      measurementDeltas: deltas,
      durationDeltaMs,
      ...(slowdownRatio !== undefined ? { slowdownRatio } : {}),
    };
    entries.push(entry);
    if (!firstDivergence && (kind === 'regressed' || kind === 'changed')) {
      firstDivergence = entry;
    }
  }

  return {
    goldenId: golden.id,
    targetId: target.id,
    goldenSerial: golden.serialNumber,
    targetSerial: target.serialNumber,
    firstDivergence,
    regressedCount,
    changedCount,
    missingCount,
    addedCount,
    entries,
  };
}
