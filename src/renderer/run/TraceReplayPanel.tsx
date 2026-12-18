// Time-Travel Trace Replay (.staftrace.json) & Golden-Run vs. Target-Run Diff dockview panel.
import { useCallback, useEffect, useState } from 'react';
import type { TraceDiffResult, TraceSnapshot, TraceSummary } from '../../shared/ipc/station';
import { Button, cx, Tabs } from '../dialogs/ui';
import { notify } from '../shell/store';

export function TraceReplayPanel() {
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [tab, setTab] = useState<'replay' | 'diff'>('replay');
  const [selectedId, setSelectedId] = useState<string>('');
  const [snap, setSnap] = useState<TraceSnapshot | null>(null);
  const [cursor, setCursor] = useState(0);

  const [goldenId, setGoldenId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [diff, setDiff] = useState<TraceDiffResult | null>(null);

  const refresh = useCallback(async () => {
    const list = await window.sq?.station?.tracesList?.();
    if (!list) return;
    setTraces(list);
    if (!selectedId && list[0]) setSelectedId(list[0].id);
    if (!goldenId) {
      const g = list.find((t) => t.golden) ?? list.find((t) => t.status === 'Passed') ?? list[0];
      if (g) setGoldenId(g.id);
    }
    if (!targetId) {
      const f = list.find((t) => t.status !== 'Passed') ?? list[1] ?? list[0];
      if (f) setTargetId(f.id);
    }
  }, [selectedId, goldenId, targetId]);

  useEffect(() => {
    void refresh();
    const off = window.sq?.station?.onEvent?.((m) => {
      if (m.kind === 'spcChanged' || m.kind === 'metricsChanged') void refresh();
    });
    return () => { off?.(); };
  }, [refresh]);

  useEffect(() => {
    if (!selectedId) { setSnap(null); return; }
    void window.sq?.station?.traceGet?.(selectedId).then((s) => {
      setSnap(s);
      setCursor(0);
    });
  }, [selectedId]);

  const toggleGolden = async (t: TraceSummary) => {
    const r = await window.sq.station.traceSetGolden(t.id, !t.golden);
    if (!r.ok) { notify(r.error ?? 'Could not update golden pin.'); return; }
    void refresh();
  };

  const onExport = async () => {
    if (!selectedId) return;
    const r = await window.sq.station.traceExport(selectedId);
    if (r.ok && r.path) notify(`Exported trace to ${r.path}`);
    else if (r.error) notify(r.error);
  };

  const onImport = async () => {
    const r = await window.sq.station.traceImport();
    if (r.ok && r.trace) {
      notify(`Imported trace ${r.trace.id}`);
      await refresh();
      setSelectedId(r.trace.id);
    } else if (r.error) notify(r.error);
  };

  const runDiff = async () => {
    if (!goldenId || !targetId) return;
    const res = await window.sq.station.traceDiff(goldenId, targetId);
    if ('error' in res) { notify(res.error); return; }
    setDiff(res);
  };

  const step = snap?.steps[cursor] ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, height: '100%', overflow: 'auto' }} data-testid="trace-replay-panel">
      <div className="sqe-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="sqe-inline">
          <b style={{ fontSize: 14 }}>Time-Travel Trace &amp; Golden Diff</b>
          <span className="sqe-muted">Replay .staftrace.json snapshots offline without hardware</span>
        </div>
        <div className="sqe-inline">
          <Button small onClick={() => void refresh()}>Refresh</Button>
          <Button small onClick={() => void onImport()}>Import...</Button>
          <Button small disabled={!selectedId} onClick={() => void onExport()}>Export...</Button>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: 'replay', label: 'Offline Time-Travel Replay' },
          { id: 'diff', label: 'Golden vs. Target Diff' },
        ]}
        active={tab}
        onChange={(id) => setTab(id as 'replay' | 'diff')}
      />

      {tab === 'replay' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 10, flex: 1, minHeight: 0 }}>
          <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'auto', padding: 4 }}>
            {traces.map((t) => (
              <div
                key={t.id}
                className={cx('sqe-tree-row', t.id === selectedId && 'is-selected')}
                style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 6, padding: '4px 6px' }}
                onClick={() => setSelectedId(t.id)}
              >
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontSize: 12, fontWeight: t.golden ? 600 : 400 }}>
                    {t.golden ? '★ ' : ''}{t.serialNumber || '(no serial)'}
                  </div>
                  <div className="sqe-muted" style={{ fontSize: 11 }}>{t.sequenceFile} · {t.stepCount} steps</div>
                </div>
                <span className={cx('sqe-badge', t.status === 'Passed' ? 'is-ok' : 'is-bad')}>{t.status}</span>
              </div>
            ))}
            {!traces.length ? <div className="sqe-empty">Run a sequence to record a trace snapshot.</div> : null}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {snap ? (
              <>
                <div className="sqe-group-box">
                  <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
                    <b>{snap.serialNumber || '(no serial)'} — {snap.sequenceFile}</b>
                    <Button small onClick={() => { const t = traces.find((x) => x.id === snap.id); if (t) void toggleGolden(t); }}>
                      {snap.golden ? 'Unpin Golden' : 'Pin as Golden ★'}
                    </Button>
                  </div>
                  <div className="sqe-inline" style={{ gap: 6 }}>
                    <Button small disabled={cursor <= 0} onClick={() => setCursor(0)}>|&lt;</Button>
                    <Button small disabled={cursor <= 0} onClick={() => setCursor(Math.max(0, cursor - 1))}>&lt;</Button>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, snap.steps.length - 1)}
                      value={cursor}
                      onChange={(e) => setCursor(Number(e.target.value))}
                      style={{ flex: 1 }}
                    />
                    <Button small disabled={cursor >= snap.steps.length - 1} onClick={() => setCursor(Math.min(snap.steps.length - 1, cursor + 1))}>&gt;</Button>
                    <Button small disabled={cursor >= snap.steps.length - 1} onClick={() => setCursor(Math.max(0, snap.steps.length - 1))}>&gt;|</Button>
                    <span className="sqe-muted">Step {snap.steps.length ? cursor + 1 : 0}/{snap.steps.length}</span>
                  </div>
                </div>

                {step ? (
                  <div className="sqe-group-box">
                    <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
                      <b>{step.stepName} <span className="sqe-muted">({step.stepType})</span></b>
                      <span className={cx('sqe-badge', step.status === 'Passed' ? 'is-ok' : step.status === 'Failed' || step.status === 'Error' ? 'is-bad' : '')}>
                        {step.status}
                      </span>
                    </div>
                    <div className="sqe-muted">
                      Path: {step.sequencePath.join(' / ')} · Group: {step.group} · Duration: {step.durationMs.toFixed(2)} ms
                    </div>
                    {step.error ? <div className="sqe-banner is-error">Error {step.error.code}: {step.error.msg}</div> : null}
                    {step.measurements?.length ? (
                      <table className="sqr-table" style={{ width: '100%' }}>
                        <thead><tr><th>Name</th><th>Value</th><th>Limits</th><th>Status</th></tr></thead>
                        <tbody>
                          {step.measurements.map((m, i) => (
                            <tr key={i}>
                              <td>{m.name || `Meas ${i}`}</td>
                              <td>{String(m.value)} {m.units ?? ''}</td>
                              <td>{m.low ?? '-'} .. {m.high ?? '-'}</td>
                              <td>{m.status ?? step.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : null}
                    {step.reportText ? <div className="sqe-muted">Report Text: {step.reportText}</div> : null}
                  </div>
                ) : (
                  <div className="sqe-empty">No steps recorded in this trace.</div>
                )}
              </>
            ) : (
              <div className="sqe-empty">Select a recorded trace snapshot to scrub offline.</div>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="sqe-inline" style={{ flexWrap: 'wrap', gap: 8 }}>
            <label className="sqe-inline">
              <span>Golden:</span>
              <select className="sqe-input" value={goldenId} onChange={(e) => setGoldenId(e.target.value)}>
                {traces.map((t) => (
                  <option key={t.id} value={t.id}>{t.golden ? '★ ' : ''}{t.serialNumber || t.id} ({t.status})</option>
                ))}
              </select>
            </label>
            <label className="sqe-inline">
              <span>Target:</span>
              <select className="sqe-input" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                {traces.map((t) => (
                  <option key={t.id} value={t.id}>{t.serialNumber || t.id} ({t.status})</option>
                ))}
              </select>
            </label>
            <Button primary onClick={() => void runDiff()} disabled={!goldenId || !targetId}>Compare Runs</Button>
          </div>

          {diff ? (
            <>
              {diff.firstDivergence ? (
                <div className="sqe-banner is-error">
                  First Divergence: <b>{diff.firstDivergence.stepName}</b> ({diff.firstDivergence.goldenStatus ?? '-'} → {diff.firstDivergence.targetStatus ?? '-'})
                </div>
              ) : (
                <div className="sqe-banner">No divergences detected — runs match closely.</div>
              )}
              <div style={{ border: '1px solid var(--border)', borderRadius: 4, overflow: 'auto' }}>
                <table className="sqr-table" style={{ width: '100%' }}>
                  <thead>
                    <tr><th>Step</th><th>Kind</th><th>Golden</th><th>Target</th><th>Measurement Delta</th><th>Δ Time</th></tr>
                  </thead>
                  <tbody>
                    {diff.entries.map((e) => (
                      <tr key={e.key}>
                        <td>{e.stepName}</td>
                        <td>
                          <span className={cx('sqe-badge', e.kind === 'regressed' ? 'is-bad' : e.kind === 'changed' || e.kind === 'missing' ? 'is-warn' : 'is-ok')}>
                            {e.kind}
                          </span>
                        </td>
                        <td>{e.goldenStatus ?? '-'}</td>
                        <td>{e.targetStatus ?? '-'}</td>
                        <td>
                          {e.measurementDeltas.map((d) => `${d.name}: ${d.goldenVal ?? '-'} → ${d.targetVal ?? '-'}${d.delta !== undefined ? ` (${d.delta >= 0 ? '+' : ''}${d.delta})` : ''}`).join('; ') || '-'}
                        </td>
                        <td>{e.durationDeltaMs >= 0 ? '+' : ''}{e.durationDeltaMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="sqe-empty">Choose a Golden Run and Target Run, then click Compare Runs.</div>
          )}
        </div>
      )}
    </div>
  );
}
