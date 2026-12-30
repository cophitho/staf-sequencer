// Production shift/station yield telemetry (FPY %, Final Yield %, Pass/Fail/Error counts, Cycle Time, UPH).
// Provenance rule: every metric derives strictly from engine UutResult records.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ResultRecord, UutResult } from '../engine/contracts';
import type { ShiftScheduleConfig, SocketMetrics, StationMetricsView, UutMetricEntry } from '../shared/ipc/station';

interface SocketBucket {
  passCount: number;
  failCount: number;
  firstPassCount: number;
  firstPassTotal: number;
}

interface MetricsBucket {
  shiftStartedAt: number;
  shiftDate: string;
  shiftKey: string;
  shiftName: string;
  passCount: number;
  failCount: number;
  errorCount: number;
  terminatedCount: number;
  totalTested: number;
  unserializedCount: number;
  firstPassCount: number;
  firstPassTotal: number;
  retestCount: number;
  totalDurationMs: number;
  lastCycleTimeMs: number;
  firstSeenSerials: Record<string, boolean>;
  latestStatusByUnit: Record<string, 'Passed' | 'Failed'>;
  bySocket: Record<number, SocketBucket>;
  shiftLog: UutMetricEntry[];
}

interface PersistedMetrics {
  station: MetricsBucket;
  byTask: Record<string, MetricsBucket>;
  durationsBySeq: Record<string, { sum: number; count: number }>;
}

const MAX_RECENT_UI = 100;
const MAX_SHIFT_LOG = 5000;
const MAX_SERIAL_KEYS = 50_000;

export function localShiftDate(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseHhMm(raw: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function localTimeMs(dateMs: number, minsOfDay: number): number {
  const d = new Date(dateMs);
  d.setHours(Math.floor(minsOfDay / 60), minsOfDay % 60, 0, 0);
  return d.getTime();
}

export function resolveActiveShift(
  now = Date.now(),
  schedule?: ShiftScheduleConfig | null,
): { key: string; name: string; shiftDate: string; windowStartMs: number } {
  const today = localShiftDate(now);
  if (!schedule || schedule.mode !== 'shifts' || !schedule.shifts.length) {
    return { key: today, name: today, shiftDate: today, windowStartMs: localTimeMs(now, 0) };
  }
  const d = new Date(now);
  const curMin = d.getHours() * 60 + d.getMinutes();

  for (const s of schedule.shifts) {
    const start = parseHhMm(s.startTime);
    const end = parseHhMm(s.endTime);
    if (start === null || end === null || start === end) continue;
    if (start < end) {
      // Standard daytime shift (e.g. 06:00 -> 14:00)
      if (curMin >= start && curMin < end) {
        return { key: `${today}:${s.id}`, name: s.name || s.id, shiftDate: today, windowStartMs: localTimeMs(now, start) };
      }
    } else {
      // Overnight shift crossing midnight (e.g. 22:00 -> 06:00)
      if (curMin >= start) {
        return { key: `${today}:${s.id}`, name: s.name || s.id, shiftDate: today, windowStartMs: localTimeMs(now, start) };
      }
      if (curMin < end) {
        const yday = new Date(now);
        yday.setDate(yday.getDate() - 1);
        const ydayStr = localShiftDate(yday.getTime());
        return { key: `${ydayStr}:${s.id}`, name: s.name || s.id, shiftDate: ydayStr, windowStartMs: localTimeMs(yday.getTime(), start) };
      }
    }
  }
  return { key: `${today}:offshift`, name: 'Off-Shift', shiftDate: today, windowStartMs: localTimeMs(now, 0) };
}

function emptyBucket(now = Date.now(), schedule?: ShiftScheduleConfig | null): MetricsBucket {
  const active = resolveActiveShift(now, schedule);
  return {
    shiftStartedAt: now,
    shiftDate: active.shiftDate,
    shiftKey: active.key,
    shiftName: active.name,
    passCount: 0,
    failCount: 0,
    errorCount: 0,
    terminatedCount: 0,
    totalTested: 0,
    unserializedCount: 0,
    firstPassCount: 0,
    firstPassTotal: 0,
    retestCount: 0,
    totalDurationMs: 0,
    lastCycleTimeMs: 0,
    firstSeenSerials: {},
    latestStatusByUnit: {},
    bySocket: {},
    shiftLog: [],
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

function ensureCurrentShift(b: MetricsBucket, now = Date.now(), schedule?: ShiftScheduleConfig | null): MetricsBucket {
  const active = resolveActiveShift(now, schedule);
  const key = b.shiftKey || b.shiftDate;
  if (key === active.key) {
    if (!b.shiftKey || !b.shiftName) {
      b.shiftKey = active.key;
      b.shiftName = active.name;
    }
    return b;
  }
  return emptyBucket(now, schedule);
}

function toView(b: MetricsBucket, taskId: string | null, simulated: boolean, schedule?: ShiftScheduleConfig | null, now = Date.now()): StationMetricsView {
  const cur = ensureCurrentShift(b, now, schedule);
  const fpyPercent = cur.firstPassTotal > 0 ? Math.round((cur.firstPassCount / cur.firstPassTotal) * 1000) / 10 : 0;
  const uniqueEntries = Object.values(cur.latestStatusByUnit);
  const uniquePassed = uniqueEntries.filter((s) => s === 'Passed').length;
  const finalYieldPercent = uniqueEntries.length > 0 ? Math.round((uniquePassed / uniqueEntries.length) * 1000) / 10 : 0;
  const avgCycleTimeMs = cur.totalTested > 0 ? Math.round(cur.totalDurationMs / cur.totalTested) : 0;
  const shiftHours = Math.max(1 / 3600, (now - cur.shiftStartedAt) / 3_600_000);
  const uph = cur.totalTested > 0 ? Math.round((cur.totalTested / shiftHours) * 10) / 10 : 0;

  const bySocket: SocketMetrics[] = Object.entries(cur.bySocket)
    .map(([sock, sb]) => ({
      socket: Number(sock),
      passCount: sb.passCount,
      failCount: sb.failCount,
      firstPassCount: sb.firstPassCount,
      firstPassTotal: sb.firstPassTotal,
      fpyPercent: sb.firstPassTotal > 0 ? Math.round((sb.firstPassCount / sb.firstPassTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b2) => a.socket - b2.socket);

  return {
    shiftStartedAt: cur.shiftStartedAt,
    shiftDate: cur.shiftDate,
    shiftKey: cur.shiftKey,
    shiftName: cur.shiftName,
    taskId,
    passCount: cur.passCount,
    failCount: cur.failCount,
    errorCount: cur.errorCount,
    terminatedCount: cur.terminatedCount,
    totalTested: cur.totalTested,
    unserializedCount: cur.unserializedCount,
    firstPassCount: cur.firstPassCount,
    firstPassTotal: cur.firstPassTotal,
    fpyPercent,
    finalYieldPercent,
    retestCount: cur.retestCount,
    avgCycleTimeMs,
    lastCycleTimeMs: cur.lastCycleTimeMs,
    uph,
    simulated,
    bySocket,
    recentUuts: cur.shiftLog.slice(0, MAX_RECENT_UI),
  };
}

function applyUut(b: MetricsBucket, uut: UutResult, entry: UutMetricEntry, unitKey: string | null): void {
  b.totalTested += 1;
  if (uut.status === 'Passed') b.passCount += 1;
  else if (uut.status === 'Failed') b.failCount += 1;
  else if (uut.status === 'Error') b.errorCount += 1;
  else b.terminatedCount += 1;

  const dur = Math.max(0, Math.round(uut.durationMs || 0));
  b.totalDurationMs += dur;
  b.lastCycleTimeMs = dur;

  const sn = uut.serialNumber?.trim();
  if (!sn) {
    b.unserializedCount += 1;
  } else if (unitKey && (uut.status === 'Passed' || uut.status === 'Failed')) {
    const passed = uut.status === 'Passed';
    const isFirst = !(unitKey in b.firstSeenSerials);
    if (isFirst) {
      if (Object.keys(b.firstSeenSerials).length < MAX_SERIAL_KEYS) {
        b.firstSeenSerials[unitKey] = passed;
      }
      b.firstPassTotal += 1;
      if (passed) b.firstPassCount += 1;
    } else {
      b.retestCount += 1;
    }
    if (Object.keys(b.latestStatusByUnit).length < MAX_SERIAL_KEYS || unitKey in b.latestStatusByUnit) {
      b.latestStatusByUnit[unitKey] = uut.status;
    }

    if (uut.socket !== undefined) {
      const sb = b.bySocket[uut.socket] ?? { passCount: 0, failCount: 0, firstPassCount: 0, firstPassTotal: 0 };
      if (passed) sb.passCount += 1;
      else sb.failCount += 1;
      if (isFirst) {
        sb.firstPassTotal += 1;
        if (passed) sb.firstPassCount += 1;
      }
      b.bySocket[uut.socket] = sb;
    }
  }

  b.shiftLog.unshift(entry);
  if (b.shiftLog.length > MAX_SHIFT_LOG) b.shiftLog.length = MAX_SHIFT_LOG;
}

export function escapeCsvCell(raw: unknown): string {
  let t = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export class StationMetricsStore {
  private file: string;
  private data: PersistedMetrics;
  private schedule: ShiftScheduleConfig = { mode: 'calendar', shifts: [] };

  constructor(localAppDataDir: string, schedule?: ShiftScheduleConfig) {
    if (schedule) this.schedule = schedule;
    this.file = join(localAppDataDir, 'station-metrics.json');
    this.data = this.load();
  }

  setSchedule(schedule: ShiftScheduleConfig): void {
    this.schedule = schedule;
  }

  getSchedule(): ShiftScheduleConfig {
    return this.schedule;
  }

  private normalizeBucket(raw?: Partial<MetricsBucket> & { recentUuts?: UutMetricEntry[] }): MetricsBucket {
    const base = emptyBucket(raw?.shiftStartedAt, this.schedule);
    const merged: MetricsBucket = {
      ...base,
      ...raw,
      shiftDate: raw?.shiftDate || localShiftDate(raw?.shiftStartedAt ?? Date.now()),
      shiftKey: raw?.shiftKey || raw?.shiftDate || base.shiftKey,
      shiftName: raw?.shiftName || raw?.shiftDate || base.shiftName,
      firstSeenSerials: raw?.firstSeenSerials ?? {},
      latestStatusByUnit: raw?.latestStatusByUnit ?? {},
      bySocket: raw?.bySocket ?? {},
      shiftLog: Array.isArray(raw?.shiftLog) ? raw.shiftLog : Array.isArray(raw?.recentUuts) ? raw.recentUuts : [],
    };
    return ensureCurrentShift(merged, Date.now(), this.schedule);
  }

  private load(): PersistedMetrics {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedMetrics>;
        const byTask: Record<string, MetricsBucket> = {};
        for (const [k, v] of Object.entries(parsed.byTask ?? {})) byTask[k] = this.normalizeBucket(v);
        return {
          station: this.normalizeBucket(parsed.station),
          byTask,
          durationsBySeq: parsed.durationsBySeq ?? {},
        };
      }
    } catch { /* fall back to clean store */ }
    return { station: emptyBucket(), byTask: {}, durationsBySeq: {} };
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      renameSync(tmp, this.file);
    } catch { /* ignore transient disk errors */ }
  }

  private bucket(taskId?: string | null, now = Date.now()): MetricsBucket {
    if (!taskId) {
      this.data.station = ensureCurrentShift(this.data.station, now, this.schedule);
      return this.data.station;
    }
    const cur = this.data.byTask[taskId]
      ? ensureCurrentShift(this.data.byTask[taskId], now, this.schedule)
      : emptyBucket(now, this.schedule);
    this.data.byTask[taskId] = cur;
    return cur;
  }

  recordUut(uut: UutResult, taskId?: string | null, simulated = false, now = Date.now()): StationMetricsView {
    const failingStep = uut.status === 'Failed' || uut.status === 'Error' ? firstFailureName(uut.results) : undefined;
    const entry: UutMetricEntry = {
      serialNumber: uut.serialNumber || '',
      status: uut.status,
      timestamp: now,
      durationMs: Math.max(0, Math.round(uut.durationMs || 0)),
      socket: uut.socket,
      taskId: taskId ?? undefined,
      failingStep,
      sequenceFile: uut.sequenceFile,
    };

    const sn = uut.serialNumber?.trim();
    const globalKey = sn ? `${taskId || '*'}::${sn}` : null;
    const taskKey = sn ? sn : null;

    applyUut(this.bucket(null, now), uut, entry, globalKey);
    if (taskId) applyUut(this.bucket(taskId, now), uut, entry, taskKey);

    if (uut.status === 'Passed' || uut.status === 'Failed') {
      const key = `${uut.sequenceFile}::${uut.entryPoint ?? ''}`;
      const cur = this.data.durationsBySeq[key] ?? { sum: 0, count: 0 };
      cur.sum += entry.durationMs;
      cur.count += 1;
      this.data.durationsBySeq[key] = cur;
    }

    this.save();
    return this.view(taskId ?? null, simulated, now);
  }

  view(taskId?: string | null, simulated = false, now = Date.now()): StationMetricsView {
    const b = taskId
      ? ensureCurrentShift(this.data.byTask[taskId] ?? emptyBucket(now, this.schedule), now, this.schedule)
      : ensureCurrentShift(this.data.station, now, this.schedule);
    return toView(b, taskId ?? null, simulated, this.schedule, now);
  }

  reset(taskId?: string | null, simulated = false, now = Date.now()): StationMetricsView {
    if (taskId) this.data.byTask[taskId] = emptyBucket(now, this.schedule);
    else {
      this.data.station = emptyBucket(now, this.schedule);
      this.data.byTask = {};
    }
    this.save();
    return this.view(taskId ?? null, simulated, now);
  }

  avgDurationFor(sequenceFile: string, entryPoint: string | null): number | undefined {
    const rec = this.data.durationsBySeq[`${sequenceFile}::${entryPoint ?? ''}`];
    return rec && rec.count > 0 ? Math.round(rec.sum / rec.count) : undefined;
  }

  toCsv(taskId?: string | null, now = Date.now()): string {
    const b = taskId
      ? ensureCurrentShift(this.data.byTask[taskId] ?? emptyBucket(now, this.schedule), now, this.schedule)
      : ensureCurrentShift(this.data.station, now, this.schedule);
    const lines = [
      'Timestamp,SerialNumber,Status,DurationMs,Socket,TaskId,FailingStep,SequenceFile',
      ...b.shiftLog.map((u) =>
        [
          new Date(u.timestamp).toISOString(),
          u.serialNumber,
          u.status,
          u.durationMs,
          u.socket ?? '',
          u.taskId ?? '',
          u.failingStep ?? '',
          u.sequenceFile,
        ].map(escapeCsvCell).join(','),
      ),
    ];
    return lines.join('\n') + '\n';
  }
}
