// SPC & Yield Analytics dockview panel: Cp, Cpk, Mean, StdDev, inline SVG Run Chart, Drift Alerts, and Failure Pareto.
import { useCallback, useEffect, useState } from 'react';
import type { SpcMeasurementStat, SpcSummaryView } from '../../shared/ipc/station';
import { Button, cx } from '../dialogs/ui';
import { notify } from '../shell/store';

function RunChart({ stat }: { stat: SpcMeasurementStat }) {
  const vals = stat.recentValues;
  const w = 520;
  const h = 130;
  const pad = 16;
  const all = [...vals];
  if (stat.low !== undefined) all.push(stat.low);
  if (stat.high !== undefined) all.push(stat.high);
  if (!all.length) return <div className="sqe-muted">No samples yet.</div>;

  const minV = Math.min(...all);
  const maxV = Math.max(...all);
  const span = maxV - minV || 1;
  const xOf = (i: number) => pad + (vals.length <= 1 ? (w - 2 * pad) / 2 : (i / (vals.length - 1)) * (w - 2 * pad));
  const yOf = (v: number) => h - pad - ((v - minV) / span) * (h - 2 * pad);
  const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', maxHeight: 150, display: 'block' }} role="img" aria-label={`Run chart for ${stat.stepName}`}>
      {stat.low !== undefined ? (
        <line x1={pad} x2={w - pad} y1={yOf(stat.low)} y2={yOf(stat.low)} stroke="var(--bad)" strokeDasharray="4 3" strokeWidth="1" />
      ) : null}
      {stat.high !== undefined ? (
        <line x1={pad} x2={w - pad} y1={yOf(stat.high)} y2={yOf(stat.high)} stroke="var(--bad)" strokeDasharray="4 3" strokeWidth="1" />
      ) : null}
      <line x1={pad} x2={w - pad} y1={yOf(stat.mean)} y2={yOf(stat.mean)} stroke="var(--muted)" strokeDasharray="2 2" strokeWidth="1" />
      {vals.length > 1 ? <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.75" /> : null}
      {vals.map((v, i) => {
        const out = (stat.low !== undefined && v < stat.low) || (stat.high !== undefined && v > stat.high);
        return (
          <circle
            key={i}
            cx={xOf(i)}
            cy={yOf(v)}
            r={out ? 3.5 : 2.3}
            fill={out ? 'var(--bad)' : 'var(--accent)'}
          />
        );
      })}
    </svg>
  );
}

export function SpcPanel() {
  const [spc, setSpc] = useState<SpcSummaryView | null>(null);
  const [includeSim, setIncludeSim] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>('');

  const load = useCallback(async () => {
    const data = await window.sq?.station?.spcGet?.({ includeSimulated: includeSim });
    if (data) setSpc(data);
  }, [includeSim]);

  useEffect(() => {
    void load();
    const off = window.sq?.station?.onEvent?.((m) => {
      if (m.kind === 'spcChanged' || m.kind === 'metricsChanged') void load();
    });
    return () => { off?.(); };
  }, [load]);

  const onReset = async () => {
    const r = await window.sq.station.spcReset();
    if (!r.ok) { notify(r.error ?? 'Could not reset SPC data.'); return; }
    if (r.spc) setSpc(r.spc);
    notify('SPC analytics reset.');
  };

  const onExport = async () => {
    const r = await window.sq.station.spcExportCsv({ includeSimulated: includeSim });
    if (r.ok && r.path) notify(`Exported SPC CSV to ${r.path}`);
    else if (r.error) notify(r.error);
  };

  const selected = spc?.measurements.find((m) => m.key === selectedKey) ?? spc?.measurements[0] ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, height: '100%', overflow: 'auto' }} data-testid="spc-panel">
      <div className="sqe-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="sqe-inline">
          <b style={{ fontSize: 14 }}>SPC &amp; Yield Analytics</b>
          <span className="sqe-muted">Live Cp / Cpk / Drift Alerts / Failure Pareto</span>
        </div>
        <div className="sqe-inline">
          <label className="sqe-inline" style={{ fontSize: 12 }}>
            <input type="checkbox" checked={includeSim} onChange={(e) => setIncludeSim(e.target.checked)} />
            <span>Include Simulated</span>
          </label>
          <Button small onClick={() => void load()}>Refresh</Button>
          <Button small onClick={() => void onExport()}>Export CSV</Button>
          <Button small onClick={() => void onReset()}>Reset</Button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(120px, 1fr))', gap: 8 }}>
        <div className="sqe-group-box">
          <span className="sqe-muted">Measurements</span>
          <b style={{ fontSize: 20 }}>{spc?.totalMeasurements ?? 0}</b>
        </div>
        <div className="sqe-group-box">
          <span className="sqe-muted">Total Samples</span>
          <b style={{ fontSize: 20 }}>{spc?.totalSamples ?? 0}</b>
        </div>
        <div className="sqe-group-box">
          <span className="sqe-muted">Drift Alerts</span>
          <b style={{ fontSize: 20 }}>{(spc?.warningCount ?? 0) + (spc?.criticalCount ?? 0)}</b>
        </div>
        <div className="sqe-group-box">
          <span className="sqe-muted">Lowest Cpk</span>
          <b style={{ fontSize: 20 }}>{spc?.lowestCpk !== null && spc?.lowestCpk !== undefined ? spc.lowestCpk.toFixed(2) : '-'}</b>
        </div>
      </div>

      <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'auto', maxHeight: 280 }}>
        <table className="sqr-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>Step</th>
              <th>Measurement</th>
              <th>N</th>
              <th>Mean</th>
              <th>StdDev</th>
              <th>Limits</th>
              <th>Cp</th>
              <th>Cpk</th>
              <th>Drift</th>
            </tr>
          </thead>
          <tbody>
            {(spc?.measurements ?? []).map((m) => {
              const active = selected?.key === m.key;
              return (
                <tr
                  key={m.key}
                  style={{ cursor: 'pointer', background: active ? 'var(--bg-sel)' : undefined }}
                  onClick={() => setSelectedKey(m.key)}
                >
                  <td>{m.stepName}</td>
                  <td>{m.measurementName}{m.units ? ` (${m.units})` : ''}</td>
                  <td>{m.count}</td>
                  <td>{m.mean}</td>
                  <td>{m.stdDev}</td>
                  <td>{m.low ?? '-'} .. {m.high ?? '-'}</td>
                  <td>{m.cp !== null ? m.cp.toFixed(2) : '-'}</td>
                  <td>{m.cpk !== null ? m.cpk.toFixed(2) : '-'}</td>
                  <td>
                    <span className={cx('sqe-badge', m.driftStatus === 'critical' ? 'is-bad' : m.driftStatus === 'warning' ? 'is-warn' : 'is-ok')}>
                      {m.driftStatus.toUpperCase()}
                    </span>
                  </td>
                </tr>
              );
            })}
            {!spc?.measurements.length ? (
              <tr><td colSpan={9} className="sqe-empty">Run a sequence with Numeric Limit Tests to populate live SPC analytics.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
        <div className="sqe-group-box">
          <b>{selected ? `Run Chart — ${selected.stepName} / ${selected.measurementName}` : 'Run Chart'}</b>
          {selected?.driftReason ? <span className="sqe-muted">{selected.driftReason}</span> : null}
          {selected ? <RunChart stat={selected} /> : <span className="sqe-muted">Select a measurement above.</span>}
        </div>
        <div className="sqe-group-box">
          <b>Top Failing Steps (Pareto)</b>
          {(spc?.pareto ?? []).length ? (
            <table className="sqr-table" style={{ width: '100%' }}>
              <thead><tr><th>Step</th><th>Fails</th><th>Share</th></tr></thead>
              <tbody>
                {(spc?.pareto ?? []).map((p) => (
                  <tr key={`${p.sequenceFile}::${p.stepName}`}>
                    <td>{p.stepName}</td>
                    <td>{p.failCount}</td>
                    <td>{p.percentOfFailures}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <span className="sqe-muted">No failures recorded yet.</span>
          )}
        </div>
      </div>
    </div>
  );
}
