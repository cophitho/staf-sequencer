// Execution Profiler window (Tools > Profile Execution): aggregates timing from ProfileSamples or ResultRecords.
import { useMemo, useState } from 'react';
import type { ResultRecord } from '../../engine/contracts';
import { setProfilerEnabled, useDebug } from './commands';
import { useRun } from './store';
import './run.css';

interface RowStat {
  name: string;
  kind: string;
  calls: number;
  totalMs: number;
  moduleMs: number;
  overheadMs: number;
}

function collectFromResults(records: ResultRecord[], map: Map<string, RowStat>): void {
  for (const r of records) {
    const key = `step:${r.sequencePath.join('/')}:${r.stepName}`;
    const cur = map.get(key) ?? { name: `${r.sequencePath.at(-1) ?? ''} > ${r.stepName}`, kind: r.stepType, calls: 0, totalMs: 0, moduleMs: 0, overheadMs: 0 };
    const tot = Math.max(0, r.durationMs);
    const mod = Math.min(tot, Math.max(0, r.moduleTimeMs ?? 0));
    cur.calls += 1;
    cur.totalMs += tot;
    cur.moduleMs += mod;
    cur.overheadMs += Math.max(0, tot - mod);
    map.set(key, cur);
    if (r.children?.length) collectFromResults(r.children, map);
  }
}

export function ProfilerWindow() {
  const order = useRun((s) => s.order);
  const execs = useRun((s) => s.execs);
  const active = useRun((s) => s.active);
  const profiles = useRun((s) => s.profiles);
  const profilerEnabled = useDebug((s) => s.profilerEnabled);
  const [selectedExec, setSelectedExec] = useState<string>('');
  const [sortBy, setSortBy] = useState<'totalMs' | 'moduleMs' | 'calls' | 'name'>('totalMs');

  const execId = selectedExec && execs[selectedExec] ? selectedExec : active ?? order.at(-1) ?? '';
  const exec = execId ? execs[execId] : undefined;

  const stats = useMemo(() => {
    if (!exec) return [];
    const samples = profiles[exec.id];
    const map = new Map<string, RowStat>();
    if (samples?.length) {
      for (const s of samples) {
        const key = `${s.kind}:${s.name}`;
        const cur = map.get(key) ?? { name: s.name, kind: s.kind, calls: 0, totalMs: 0, moduleMs: 0, overheadMs: 0 };
        const dur = Math.max(0, s.end - s.start);
        cur.calls += 1;
        cur.totalMs += dur;
        if (s.kind === 'module') cur.moduleMs += dur;
        else cur.overheadMs += dur;
        map.set(key, cur);
      }
    } else {
      const allRecords = exec.uuts.length ? exec.uuts.flatMap((u) => u.results) : exec.results;
      collectFromResults(allRecords, map);
    }
    const list = [...map.values()];
    list.sort((a, b) => (sortBy === 'name' ? a.name.localeCompare(b.name) : b[sortBy] - a[sortBy]));
    return list;
  }, [exec, profiles, sortBy]);

  const totals = useMemo(() => {
    const total = stats.reduce((acc, r) => acc + r.totalMs, 0);
    const mod = stats.reduce((acc, r) => acc + r.moduleMs, 0);
    const calls = stats.reduce((acc, r) => acc + r.calls, 0);
    const slowest = stats.reduce<RowStat | null>((best, r) => (!best || r.totalMs > best.totalMs ? r : best), null);
    return { total, mod, overhead: Math.max(0, total - mod), calls, slowest };
  }, [stats]);

  const exportCsv = async () => {
    const rows = [
      ['Name', 'Kind', 'Calls', 'TotalMs', 'ModuleMs', 'OverheadMs'].join(','),
      ...stats.map((r) => [`"${r.name.replace(/"/g, '""')}"`, r.kind, r.calls, r.totalMs.toFixed(2), r.moduleMs.toFixed(2), r.overheadMs.toFixed(2)].join(',')),
    ].join('\n');
    await window.sq?.editor?.copyText(rows);
  };

  return (
    <div className="sqx" data-testid="run-profiler">
      <div className="sqx-bar">
        <label className="sq-check" style={{ marginRight: 8 }}>
          <input
            type="checkbox"
            checked={profilerEnabled}
            onChange={(e) => void setProfilerEnabled(e.target.checked)}
          />
          <span>Enable Engine Profiler</span>
        </label>
        <select className="sq-input" value={execId} onChange={(e) => setSelectedExec(e.target.value)} style={{ maxWidth: 260 }}>
          {order.length ? order.map((id) => <option key={id} value={id}>{execs[id]?.name ?? id} ({execs[id]?.state})</option>) : <option value="">No executions</option>}
        </select>
        <span className="sq-toolbar-sep" />
        <button type="button" className="sq-btn is-small" disabled={!stats.length} onClick={() => void exportCsv()}>Copy CSV</button>
      </div>

      <div className="sqx-kpi-grid">
        <div className="sqx-kpi">
          <div className="sqx-kpi-label">Total Time</div>
          <div className="sqx-kpi-val">{totals.total.toFixed(1)} ms</div>
        </div>
        <div className="sqx-kpi">
          <div className="sqx-kpi-label">Code Modules</div>
          <div className="sqx-kpi-val">{totals.mod.toFixed(1)} ms</div>
        </div>
        <div className="sqx-kpi">
          <div className="sqx-kpi-label">Engine Overhead</div>
          <div className="sqx-kpi-val">{totals.overhead.toFixed(1)} ms</div>
        </div>
        <div className="sqx-kpi">
          <div className="sqx-kpi-label">Calls Recorded</div>
          <div className="sqx-kpi-val">{totals.calls}</div>
        </div>
        <div className="sqx-kpi">
          <div className="sqx-kpi-label">Slowest Item</div>
          <div className="sqx-kpi-val" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {totals.slowest ? `${totals.slowest.name} (${totals.slowest.totalMs.toFixed(1)} ms)` : '-'}
          </div>
        </div>
      </div>

      <div className="sqx-body">
        {stats.length ? (
          <table className="sqx-list">
            <thead>
              <tr>
                <th onClick={() => setSortBy('name')} style={{ cursor: 'pointer' }}>Step / Sequence</th>
                <th style={{ width: 110 }}>Type</th>
                <th onClick={() => setSortBy('calls')} style={{ width: 70, cursor: 'pointer' }}>Calls</th>
                <th onClick={() => setSortBy('totalMs')} style={{ width: 95, cursor: 'pointer' }}>Total (ms)</th>
                <th onClick={() => setSortBy('moduleMs')} style={{ width: 95, cursor: 'pointer' }}>Module (ms)</th>
                <th style={{ width: 95 }}>Overhead (ms)</th>
                <th style={{ width: 140 }}>Share</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((r, i) => {
                const pct = totals.total > 0 ? Math.min(100, (r.totalMs / totals.total) * 100) : 0;
                return (
                  <tr key={`${r.name}:${i}`}>
                    <td>{r.name}</td>
                    <td>{r.kind}</td>
                    <td>{r.calls}</td>
                    <td>{r.totalMs.toFixed(2)}</td>
                    <td>{r.moduleMs.toFixed(2)}</td>
                    <td>{r.overheadMs.toFixed(2)}</td>
                    <td>
                      <div className="sqx-row">
                        <div className="sqx-bar-track" style={{ flex: 1 }}>
                          <div className="sqx-bar-fill" style={{ width: `${pct.toFixed(1)}%` }} />
                        </div>
                        <span style={{ width: 40, textAlign: 'right', fontSize: 11 }}>{pct.toFixed(0)}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="sqx-empty">
            {exec ? 'No timing records for this execution yet. Run a sequence to profile step and module durations.' : 'Run a sequence to inspect execution timing.'}
          </div>
        )}
      </div>
    </div>
  );
}
