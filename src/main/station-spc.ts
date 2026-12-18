// Built-in Statistical Process Control (SPC) & Yield Analytics store.
// Persists numeric measurement samples atomically to <localAppData>/station-spc.json,
// computes Mean / StdDev / Cp / Cpk / Drift Warnings, and builds the Failure Pareto.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Measurement, ResultRecord, UutResult } from '../engine/contracts';
import type { SpcMeasurementStat, SpcParetoItem, SpcSummaryView } from '../shared/ipc/station';

interface SpcSample {
  v: number;
  low?: number;
  high?: number;
  ok: boolean;
  ts: number;
  sn: string;
  sock?: number;
  sim: boolean;
}

interface SeriesBucket {
  key: string;
  sequenceFile: string;
  stepName: string;
  measurementName: string;
  units: string;
  low?: number;
  high?: number;
  samples: SpcSample[];
}

interface FailureBucket {
  key: string;
  sequenceFile: string;
  stepName: string;
  failCount: number;
}

interface PersistedSpc {
  series: Record<string, SeriesBucket>;
  failures: Record<string, FailureBucket>;
}

const MAX_SAMPLES_PER_SERIES = 1000;
const RECENT_SPARK_COUNT = 60;

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function detectDrift(
  vals: number[],
  mean: number,
  cpk: number | null,
  low: number | undefined,
  high: number | undefined,
): { status: 'ok' | 'warning' | 'critical'; reason?: string } {
  const latest = vals[vals.length - 1];
  if (latest !== undefined) {
    if (low !== undefined && latest < low) return { status: 'critical', reason: `Latest (${latest}) below LSL (${low})` };
    if (high !== undefined && latest > high) return { status: 'critical', reason: `Latest (${latest}) above USL (${high})` };
  }
  if (cpk !== null && cpk < 1.0) {
    return { status: 'critical', reason: `Cpk ${cpk.toFixed(2)} < 1.00` };
  }
  if (cpk !== null && cpk < 1.33) {
    return { status: 'warning', reason: `Cpk ${cpk.toFixed(2)} < 1.33` };
  }
  if (latest !== undefined && low !== undefined && high !== undefined && high > low) {
    const span = high - low;
    if (latest - low <= span * 0.1) return { status: 'warning', reason: 'Within 10% of LSL' };
    if (high - latest <= span * 0.1) return { status: 'warning', reason: 'Within 10% of USL' };
  }
  if (vals.length >= 5) {
    const tail = vals.slice(-5);
    const inc = tail.every((v, i) => i === 0 || v > tail[i - 1]);
    const dec = tail.every((v, i) => i === 0 || v < tail[i - 1]);
    if (inc && high !== undefined && latest >= mean) {
      return { status: 'warning', reason: '5 consecutive increasing samples trending toward USL' };
    }
    if (dec && low !== undefined && latest <= mean) {
      return { status: 'warning', reason: '5 consecutive decreasing samples trending toward LSL' };
    }
  }
  return { status: 'ok' };
}

function collectRecords(records: ResultRecord[], out: ResultRecord[]): void {
  for (const r of records) {
    out.push(r);
    if (r.loopIterations?.length) collectRecords(r.loopIterations, out);
    if (r.children?.length) collectRecords(r.children, out);
  }
}

export class StationSpcStore {
  private readonly file: string;
  private data: PersistedSpc;

  constructor(localAppDataDir: string) {
    this.file = join(localAppDataDir, 'station-spc.json');
    this.data = this.load();
  }

  private load(): PersistedSpc {
    if (!existsSync(this.file)) return { series: {}, failures: {} };
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedSpc>;
      return {
        series: parsed.series && typeof parsed.series === 'object' ? parsed.series : {},
        failures: parsed.failures && typeof parsed.failures === 'object' ? parsed.failures : {},
      };
    } catch {
      return { series: {}, failures: {} };
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      renameSync(tmp, this.file);
    } catch { /* ignore read-only disk errors */ }
  }

  recordUut(uut: UutResult, simulated = false): SpcSummaryView {
    const seqBase = (uut.sequenceFile || 'Untitled.seq').replace(/^.*[\\/]/, '');
    const flat: ResultRecord[] = [];
    collectRecords(uut.results ?? [], flat);

    for (const r of flat) {
      const isSim = simulated || !!r.simulated;
      if (r.status === 'Failed' || r.status === 'Error') {
        const fKey = `${seqBase}::${r.stepName}`;
        const fb = this.data.failures[fKey] ?? { key: fKey, sequenceFile: seqBase, stepName: r.stepName, failCount: 0 };
        fb.failCount += 1;
        this.data.failures[fKey] = fb;
      }

      const meas: Measurement[] = r.measurements ?? [];
      for (let i = 0; i < meas.length; i++) {
        const m = meas[i];
        if (typeof m.value !== 'number' || !Number.isFinite(m.value)) continue;
        const mName = m.name?.trim() || (meas.length > 1 ? `Meas ${i}` : 'Value');
        const key = `${seqBase}::${r.stepName}::${mName}`;
        const low = typeof m.low === 'number' && Number.isFinite(m.low) ? m.low : undefined;
        const high = typeof m.high === 'number' && Number.isFinite(m.high) ? m.high : undefined;
        const bucket = this.data.series[key] ?? {
          key,
          sequenceFile: seqBase,
          stepName: r.stepName,
          measurementName: mName,
          units: m.units ?? '',
          ...(low !== undefined ? { low } : {}),
          ...(high !== undefined ? { high } : {}),
          samples: [],
        };
        if (m.units) bucket.units = m.units;
        if (low !== undefined) bucket.low = low;
        if (high !== undefined) bucket.high = high;
        bucket.samples.push({
          v: m.value,
          ...(low !== undefined ? { low } : {}),
          ...(high !== undefined ? { high } : {}),
          ok: m.status ? m.status === 'Passed' : r.status === 'Passed',
          ts: r.startedAt || uut.startedAt || Date.now(),
          sn: uut.serialNumber || '',
          ...(r.socket !== undefined ? { sock: r.socket } : {}),
          sim: isSim,
        });
        if (bucket.samples.length > MAX_SAMPLES_PER_SERIES) {
          bucket.samples.splice(0, bucket.samples.length - MAX_SAMPLES_PER_SERIES);
        }
        this.data.series[key] = bucket;
      }
    }

    this.save();
    return this.summary({ includeSimulated: true });
  }

  summary(filter: { sequenceFile?: string; includeSimulated?: boolean } = {}): SpcSummaryView {
    const includeSim = filter.includeSimulated ?? true;
    const seqFilter = filter.sequenceFile?.trim().toLowerCase() ?? '';
    const measurements: SpcMeasurementStat[] = [];
    let totalSamples = 0;
    let warningCount = 0;
    let criticalCount = 0;
    let lowestCpk: number | null = null;

    for (const b of Object.values(this.data.series)) {
      if (seqFilter && b.sequenceFile.toLowerCase() !== seqFilter) continue;
      const samples = includeSim ? b.samples : b.samples.filter((s) => !s.sim);
      if (!samples.length) continue;

      const vals = samples.map((s) => s.v);
      const n = vals.length;
      totalSamples += n;
      const passCount = samples.filter((s) => s.ok).length;
      const failCount = n - passCount;
      const mean = vals.reduce((a, x) => a + x, 0) / n;
      const variance = n > 1 ? vals.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) : 0;
      const stdDev = Math.sqrt(variance);
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const low = b.low;
      const high = b.high;

      let cp: number | null = null;
      let cpk: number | null = null;
      if (stdDev > 0) {
        if (low !== undefined && high !== undefined && high > low) {
          cp = round4((high - low) / (6 * stdDev));
          cpk = round4(Math.min((high - mean) / (3 * stdDev), (mean - low) / (3 * stdDev)));
        } else if (high !== undefined) {
          cpk = round4((high - mean) / (3 * stdDev));
        } else if (low !== undefined) {
          cpk = round4((mean - low) / (3 * stdDev));
        }
      }

      if (cpk !== null && (lowestCpk === null || cpk < lowestCpk)) lowestCpk = cpk;

      const drift = detectDrift(vals, mean, cpk, low, high);
      if (drift.status === 'critical') criticalCount++;
      else if (drift.status === 'warning') warningCount++;

      measurements.push({
        key: b.key,
        sequenceFile: b.sequenceFile,
        stepName: b.stepName,
        measurementName: b.measurementName,
        units: b.units,
        count: n,
        passCount,
        failCount,
        mean: round4(mean),
        stdDev: round4(stdDev),
        min: round4(min),
        max: round4(max),
        ...(low !== undefined ? { low } : {}),
        ...(high !== undefined ? { high } : {}),
        cp,
        cpk,
        recentValues: vals.slice(-RECENT_SPARK_COUNT),
        driftStatus: drift.status,
        ...(drift.reason ? { driftReason: drift.reason } : {}),
      });
    }

    measurements.sort((a, b) => {
      const rank = { critical: 0, warning: 1, ok: 2 };
      if (rank[a.driftStatus] !== rank[b.driftStatus]) return rank[a.driftStatus] - rank[b.driftStatus];
      return (a.cpk ?? 999) - (b.cpk ?? 999);
    });

    const failureRows = Object.values(this.data.failures)
      .filter((f) => !seqFilter || f.sequenceFile.toLowerCase() === seqFilter)
      .sort((a, b) => b.failCount - a.failCount);
    const totalFails = failureRows.reduce((acc, f) => acc + f.failCount, 0);
    const pareto: SpcParetoItem[] = failureRows.slice(0, 15).map((f) => ({
      stepName: f.stepName,
      sequenceFile: f.sequenceFile,
      failCount: f.failCount,
      percentOfFailures: totalFails > 0 ? Math.round((f.failCount / totalFails) * 1000) / 10 : 0,
    }));

    return {
      totalSamples,
      totalMeasurements: measurements.length,
      warningCount,
      criticalCount,
      lowestCpk,
      measurements,
      pareto,
    };
  }

  reset(): SpcSummaryView {
    this.data = { series: {}, failures: {} };
    this.save();
    return this.summary({ includeSimulated: true });
  }

  exportCsv(filter: { sequenceFile?: string; includeSimulated?: boolean } = {}): string {
    const view = this.summary(filter);
    const header = ['SequenceFile', 'StepName', 'Measurement', 'Units', 'Count', 'Pass', 'Fail', 'Mean', 'StdDev', 'Min', 'Max', 'LSL', 'USL', 'Cp', 'Cpk', 'DriftStatus', 'DriftReason'];
    const lines = [header.map(csvCell).join(',')];
    for (const m of view.measurements) {
      lines.push([
        m.sequenceFile, m.stepName, m.measurementName, m.units,
        m.count, m.passCount, m.failCount,
        m.mean, m.stdDev, m.min, m.max,
        m.low ?? '', m.high ?? '',
        m.cp ?? '', m.cpk ?? '',
        m.driftStatus, m.driftReason ?? '',
      ].map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
}
