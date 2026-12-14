// Run results as the agent reads them (RunOps.cs Walk): one row per step result, flattened through Sequence Calls.
// Provenance rule (plan A8): every value, limit and verdict here is copied from a ResultRecord; nothing is computed
// or filled in. A record without a measurement has no value; a record without limits has no limits.
import type { Measurement, ResultRecord } from '../../../engine/contracts';
import { cap, fmt, limitText, tsTypeName } from './tree';

export const MAX_RESULTS = 300;

export interface ResultRow {
  step: string;
  status: string;
  in?: string;
  value?: number | string | boolean;
  string?: string;
  units?: string;
  limits?: string;
  passFail?: boolean;
  measurements?: { name?: string; value: number | string | boolean; units?: string; limits?: string; status?: string }[];
  error?: string;
  type?: string;
  loopIndex?: number;
  simulated?: true;
}

const limitOf = (m: Measurement): string | null => {
  if (typeof m.value === 'string' || m.comp === 'IgnoreCase' || m.comp === 'CaseSensitive') {
    return m.low !== undefined ? `"${String(m.low)}" (${m.comp ?? 'string'})` : null;
  }
  const low = m.low === undefined ? null : typeof m.low === 'number' ? fmt(m.low) : String(m.low);
  const high = m.high === undefined ? null : typeof m.high === 'number' ? fmt(m.high) : String(m.high);
  return limitText(m.comp ?? null, low, high, m.units ?? null);
};

function row(r: ResultRecord, path: string): ResultRow {
  const o: ResultRow = { step: r.stepName || '?', status: r.status };
  if (path) o.in = path;
  const ms = r.measurements ?? [];
  if (ms.length === 1) {
    const m = ms[0];
    if (typeof m.value === 'string') o.string = cap(m.value, 200);
    else o.value = m.value;
    if (m.units) o.units = m.units;
    const lim = limitOf(m);
    if (lim) o.limits = lim;
  } else if (ms.length > 1) {
    o.measurements = ms.map((m) => {
      const x: { name?: string; value: number | string | boolean; units?: string; limits?: string; status?: string } = { value: m.value };
      if (m.name) x.name = m.name;
      if (m.units) x.units = m.units;
      const lim = limitOf(m);
      if (lim) x.limits = lim;
      if (m.status) x.status = m.status;
      return x;
    });
  }
  if (typeof r.passFail === 'boolean') o.passFail = r.passFail;
  if (r.error && (r.error.code !== 0 || r.status === 'Error') && r.error.msg) o.error = cap(r.error.msg, 300);
  if (r.stepType) o.type = tsTypeName(r.stepType);
  if (typeof r.loopIndex === 'number') o.loopIndex = r.loopIndex;
  if (r.simulated) o.simulated = true;
  return o;
}

/** Flattens a result list depth first: a Sequence Call's children follow it, with `in` naming the call path. */
export function flatten(records: ResultRecord[], path = '', into: ResultRow[] = []): ResultRow[] {
  for (const r of records) {
    if (into.length >= MAX_RESULTS) break;
    into.push(row(r, path));
    if (r.children?.length) flatten(r.children, (path ? path + ' > ' : '') + (r.stepName || '?'), into);
  }
  return into;
}

/** Live records (stepFinished events) carry their sequence path instead of a tree. */
export function flattenLive(records: ResultRecord[]): ResultRow[] {
  return records.slice(0, MAX_RESULTS).map((r) => row(r, r.sequencePath.length > 1 ? r.sequencePath.slice(0, -1).join(' > ') : ''));
}

/** Error when any step errored, else Failed when any failed, else the run's own status (RunOps.cs overall). */
export function overall(rows: ResultRow[], status: string | undefined): string | undefined {
  if (rows.some((r) => r.status === 'Error')) return 'Error';
  if (rows.some((r) => r.status === 'Failed')) return 'Failed';
  return status;
}
