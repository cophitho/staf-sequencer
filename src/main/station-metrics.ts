// Production shift/station yield telemetry (FPY %, Pass/Fail/Error counts, Cycle Time, UPH).
// Provenance rule: every metric derives strictly from engine UutResult records.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ResultRecord, UutResult } from '../engine/contracts';
import type { StationMetricsView, UutMetricEntry } from '../shared/ipc/station';

interface MetricsBucket {
  shiftStartedAt: number;
  passCount: number;
  failCount: number;
  errorCount: number;
  terminatedCount: number;
  totalTested: number;
  firstPassCount: number;
  firstPassTotal: number;
  retestCount: number;
  totalDurationMs: number;
  lastCycleTimeMs: number;
  firstSeenSerials: Record<string, boolean>;
  recentUuts: UutMetricEntry[];
}

interface PersistedMetrics {
  station: MetricsBucket;
  byTask: Record<string, MetricsBucket>;
  durationsBySeq: Record<string, { sum: number; count: number }>;
}

const MAX_RECENT = 100;

function emptyBucket(): MetricsBucket {
  return {
    shiftStartedAt: Date.now(),
    passCount: 0,
    failCount: 0,
    errorCount: 0,
    terminatedCount: 0,
    totalTested: 0,
    firstPassCount: 0,
    firstPassTotal: 0,
    retestCount: 0,
    totalDurationMs: 0,
    lastCycleTimeMs: 0,
    firstSeenSerials: {},
    recentUuts: [],
  };
}

function firstFailureName(results: ResultRecord[]): string | undefined {
  for (const r of results) {
    if (r.status === 'Failed' || r.status === 'Error') return r.stepName;
    if (r.children?.length) {
      const child = firstFailureName(r.children);
      if (child) return child;
    }
  }
  return undefined;
}

function toView(b: MetricsBucket, taskId: string | null): StationMetricsView {
  const fpyPercent = b.firstPassTotal > 0 ? Math.round((b.firstPassCount / b.firstPassTotal) * 1000) / 10 : 0;
  const finalYieldPercent = b.totalTested > 0 ? Math.round((b.passCount / b.totalTested) * 1000) / 10 : 0;
  const avgCycleTimeMs = b.totalTested > 0 ? Math.round(b.totalDurationMs / b.totalTested) : 0;
  const shiftHours = Math.max(1 / 3600, (Date.now() - b.shiftStartedAt) / 3_600_000);
  const uph = b.totalTested > 0 ? Math.round((b.totalTested / shiftHours) * 10) / 10 : 0;
  return {
    shiftStartedAt: b.shiftStartedAt,
    taskId,
    passCount: b.passCount,
    failCount: b.failCount,
    errorCount: b.errorCount,
    terminatedCount: b.terminatedCount,
    totalTested: b.totalTested,
    firstPassCount: b.firstPassCount,
    firstPassTotal: b.firstPassTotal,
    fpyPercent,
    finalYieldPercent,
    retestCount: b.retestCount,
    avgCycleTimeMs,
    lastCycleTimeMs: b.lastCycleTimeMs,
    uph,
    recentUuts: [...b.recentUuts],
  };
}

function applyUut(b: MetricsBucket, uut: UutResult, entry: UutMetricEntry): void {
  b.totalTested += 1;
  if (uut.status === 'Passed') b.passCount += 1;
  else if (uut.status === 'Failed') b.failCount += 1;
  else if (uut.status === 'Error') b.errorCount += 1;
  else b.terminatedCount += 1;

  const dur = Math.max(0, Math.round(uut.durationMs || 0));
  b.totalDurationMs += dur;
  b.lastCycleTimeMs = dur;

  const sn = uut.serialNumber?.trim();
  const serialKey = sn ? sn : `__anon_${b.totalTested}`;
  if (!(serialKey in b.firstSeenSerials)) {
    const passed = uut.status === 'Passed';
    b.firstSeenSerials[serialKey] = passed;
    b.firstPassTotal += 1;
    if (passed) b.firstPassCount += 1;
  } else {
    b.retestCount += 1;
  }

  b.recentUuts.unshift(entry);
  if (b.recentUuts.length > MAX_RECENT) b.recentUuts.length = MAX_RECENT;
}

export class StationMetricsStore {
  private file: string;
  private data: PersistedMetrics;

  constructor(localAppDataDir: string) {
    this.file = join(localAppDataDir, 'station-metrics.json');
    this.data = this.load();
  }

  private load(): PersistedMetrics {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedMetrics>;
        return {
          station: { ...emptyBucket(), ...(parsed.station ?? {}) },
          byTask: parsed.byTask ?? {},
          durationsBySeq: parsed.durationsBySeq ?? {},
        };
      }
    } catch { /* fall back to clean store */ }
    return { station: emptyBucket(), byTask: {}, durationsBySeq: {} };
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch { /* ignore transient disk errors */ }
  }

  private bucket(taskId?: string | null): MetricsBucket {
    if (!taskId) return this.data.station;
    if (!this.data.byTask[taskId]) this.data.byTask[taskId] = emptyBucket();
    return this.data.byTask[taskId];
  }

  recordUut(uut: UutResult, taskId?: string | null): StationMetricsView {
    const failingStep = uut.status === 'Failed' || uut.status === 'Error' ? firstFailureName(uut.results) : undefined;
    const entry: UutMetricEntry = {
      serialNumber: uut.serialNumber || '',
      status: uut.status,
      timestamp: Date.now(),
      durationMs: Math.max(0, Math.round(uut.durationMs || 0)),
      socket: uut.socket,
      taskId: taskId ?? undefined,
      failingStep,
      sequenceFile: uut.sequenceFile,
    };

    applyUut(this.data.station, uut, entry);
    if (taskId) applyUut(this.bucket(taskId), uut, entry);

    if (uut.status === 'Passed' || uut.status === 'Failed') {
      const key = `${uut.sequenceFile}::${uut.entryPoint ?? ''}`;
      const cur = this.data.durationsBySeq[key] ?? { sum: 0, count: 0 };
      cur.sum += entry.durationMs;
      cur.count += 1;
      this.data.durationsBySeq[key] = cur;
    }

    this.save();
    return this.view(taskId ?? null);
  }

  view(taskId?: string | null): StationMetricsView {
    const b = taskId ? this.data.byTask[taskId] ?? emptyBucket() : this.data.station;
    return toView(b, taskId ?? null);
  }

  reset(taskId?: string | null): StationMetricsView {
    if (taskId) this.data.byTask[taskId] = emptyBucket();
    else {
      this.data.station = emptyBucket();
      this.data.byTask = {};
    }
    this.save();
    return this.view(taskId ?? null);
  }

  avgDurationFor(sequenceFile: string, entryPoint: string | null): number | undefined {
    const rec = this.data.durationsBySeq[`${sequenceFile}::${entryPoint ?? ''}`];
    return rec && rec.count > 0 ? Math.round(rec.sum / rec.count) : undefined;
  }

  toCsv(taskId?: string | null): string {
    const v = this.view(taskId);
    const esc = (s: unknown) => {
      const t = String(s ?? '');
      return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const lines = [
      'Timestamp,SerialNumber,Status,DurationMs,Socket,TaskId,FailingStep,SequenceFile',
      ...v.recentUuts.map((u) =>
        [
          new Date(u.timestamp).toISOString(),
          u.serialNumber,
          u.status,
          u.durationMs,
          u.socket ?? '',
          u.taskId ?? '',
          u.failingStep ?? '',
          u.sequenceFile,
        ].map(esc).join(','),
      ),
    ];
    return lines.join('\n') + '\n';
  }
}
