// Visual Operator Interface Builder ("STAF UI Studio"): drag/reorder/configure 12-column Operator UI
// layouts, preview live widgets (FPY KPIs, Progress bar, Tasks, Barcode scan, Multi-socket grid), launch
// Production or Custom OIs directly, or export portable standalone UI bundles.
import { useEffect, useState } from 'react';
import type { StationMetricsView, StationTask, UiProfile, UiWidgetConfig, UiWidgetKind } from '../../../shared/ipc/station';
import { notify } from '../../shell/store';
import { useUsers } from '../../users/store';

interface WidgetMeta {
  kind: UiWidgetKind;
  label: string;
  defaultTitle: string;
  defaultSpan: UiWidgetConfig['colSpan'];
  description: string;
}

const WIDGET_PALETTE: WidgetMeta[] = [
  { kind: 'header', label: 'Station Header', defaultTitle: 'Station Header', defaultSpan: 12, description: 'Station title, sequence selector, model chip, login/logout' },
  { kind: 'kpiBar', label: 'FPY & Pass/Fail KPIs', defaultTitle: 'Shift Yield & FPY', defaultSpan: 12, description: 'First Pass Yield %, Pass, Fail/Error, Total, Avg Cycle & UPH' },
  { kind: 'progressBar', label: 'Sequence Progress Bar', defaultTitle: 'Execution Progress', defaultSpan: 12, description: 'Live loading bar with % done, step X/Y, elapsed & ETA' },
  { kind: 'taskSelector', label: 'Task / Job Selector', defaultTitle: 'Station Task', defaultSpan: 6, description: 'Switch preconfigured product recipes & test setups' },
  { kind: 'barcodeInput', label: 'Barcode Scan-to-Run', defaultTitle: 'UUT Barcode Scanner', defaultSpan: 6, description: 'Serial input with task regex validation & auto-start' },
  { kind: 'entryButtons', label: 'Execution Entry Buttons', defaultTitle: 'Run Controls', defaultSpan: 12, description: 'Test UUTs, Single Pass, Pause/Resume, Terminate, View Report' },
  { kind: 'verdictBanner', label: 'PASS / FAIL Verdict Banner', defaultTitle: 'Last UUT Verdict', defaultSpan: 12, description: 'High-contrast shop-floor Pass/Fail result banner' },
  { kind: 'socketGrid', label: 'Multi-Socket Tiles Grid', defaultTitle: 'Test Sockets', defaultSpan: 12, description: 'Parallel / Batch per-socket status & progress cards' },
  { kind: 'executionView', label: 'Live Step Execution Table', defaultTitle: 'Live Step Trace', defaultSpan: 8, description: 'Step-by-step Setup / Main / Cleanup execution statuses' },
  { kind: 'reportView', label: 'UUT Test Report View', defaultTitle: 'Latest Test Report', defaultSpan: 12, description: 'Inline formatted measurement & step report viewer' },
  { kind: 'stationConfig', label: 'Station Config Card', defaultTitle: 'Station Configuration', defaultSpan: 4, description: 'Environment, Process Model, sockets & enabled Result plugins' },
  { kind: 'statusBar', label: 'Station Status Bar', defaultTitle: 'Status Bar', defaultSpan: 12, description: 'Current operator, environment, model, and engine badge' },
];

const TEMPLATES: { id: string; label: string; make: () => UiProfile }[] = [
  {
    id: 'mfg',
    label: 'Manufacturing Production Line',
    make: () => ({
      id: `ui-${Date.now()}`,
      name: 'Manufacturing Line UI',
      description: 'FPY KPIs, Sequence Loading Bar, Barcode Scan-to-Test & Step Trace.',
      stationTitle: 'Manufacturing Test Station',
      subtitle: 'Automated Production Line',
      theme: 'station-dark',
      kioskMode: false,
      fpyWarnThreshold: 95,
      fpyFailThreshold: 90,
      widgets: [
        { id: 'w-1', kind: 'header', title: 'Station Header', colSpan: 12, visible: true },
        { id: 'w-2', kind: 'kpiBar', title: 'Shift Yield & FPY', colSpan: 12, visible: true },
        { id: 'w-3', kind: 'progressBar', title: 'Sequence Progress', colSpan: 12, visible: true },
        { id: 'w-4', kind: 'taskSelector', title: 'Station Task', colSpan: 6, visible: true },
        { id: 'w-5', kind: 'barcodeInput', title: 'Barcode Scanner', colSpan: 6, visible: true },
        { id: 'w-6', kind: 'entryButtons', title: 'Run Controls', colSpan: 12, visible: true },
        { id: 'w-7', kind: 'verdictBanner', title: 'UUT Verdict', colSpan: 12, visible: true },
        { id: 'w-8', kind: 'executionView', title: 'Step Trace', colSpan: 8, visible: true },
        { id: 'w-9', kind: 'stationConfig', title: 'Station Config', colSpan: 4, visible: true },
        { id: 'w-10', kind: 'statusBar', title: 'Status Bar', colSpan: 12, visible: true },
      ],
      updatedAt: Date.now(),
    }),
  },
  {
    id: 'kiosk',
    label: 'Kiosk Minimal (Operator Locked)',
    make: () => ({
      id: `kiosk-${Date.now()}`,
      name: 'Operator Kiosk UI',
      description: 'Locked production kiosk with scan-to-test, loading bar and FPY/Pass/Fail.',
      stationTitle: 'Production Test Kiosk',
      subtitle: 'Scan UUT to Begin',
      theme: 'station-light',
      kioskMode: true,
      fpyWarnThreshold: 97,
      fpyFailThreshold: 92,
      widgets: [
        { id: 'w-1', kind: 'header', title: 'Station Header', colSpan: 12, visible: true },
        { id: 'w-2', kind: 'kpiBar', title: 'FPY & Counts', colSpan: 12, visible: true },
        { id: 'w-3', kind: 'barcodeInput', title: 'Scan Barcode', colSpan: 8, visible: true },
        { id: 'w-4', kind: 'entryButtons', title: 'Run Controls', colSpan: 4, visible: true },
        { id: 'w-5', kind: 'progressBar', title: 'Sequence Progress', colSpan: 12, visible: true },
        { id: 'w-6', kind: 'verdictBanner', title: 'Verdict', colSpan: 12, visible: true },
      ],
      updatedAt: Date.now(),
    }),
  },
  {
    id: 'blank',
    label: 'Blank Canvas',
    make: () => ({
      id: `custom-${Date.now()}`,
      name: 'New Custom Operator UI',
      description: 'Custom operator layout built in STAF UI Studio.',
      stationTitle: 'Custom Test Station',
      subtitle: '',
      theme: 'station-dark',
      kioskMode: false,
      fpyWarnThreshold: 95,
      fpyFailThreshold: 90,
      widgets: [
        { id: 'w-1', kind: 'header', title: 'Station Header', colSpan: 12, visible: true },
        { id: 'w-2', kind: 'progressBar', title: 'Sequence Progress', colSpan: 12, visible: true },
        { id: 'w-3', kind: 'statusBar', title: 'Status Bar', colSpan: 12, visible: true },
      ],
      updatedAt: Date.now(),
    }),
  },
];

function WidgetPreview({
  w,
  profile,
  metrics,
  tasks,
}: {
  w: UiWidgetConfig;
  profile: UiProfile;
  metrics: StationMetricsView | null;
  tasks: StationTask[];
}) {
  switch (w.kind) {
    case 'header':
      return (
        <div className="sqe-uib-prev-header">
          <div>
            <strong>{profile.stationTitle || profile.name}</strong>
            {profile.subtitle && <span className="sqe-muted"> — {profile.subtitle}</span>}
          </div>
          <span className="sqe-muted">{profile.kioskMode ? 'Kiosk Locked' : 'Standard'} · {profile.theme}</span>
        </div>
      );
    case 'kpiBar': {
      const hasLive = !!metrics && metrics.totalTested > 0;
      return (
        <div className="sqe-uib-prev-kpis">
          <div className="sqe-uib-kpi is-ok"><span>FPY {hasLive ? '' : '(Sample)'}</span><b>{hasLive && metrics.firstPassTotal > 0 ? `${metrics.fpyPercent.toFixed(1)}%` : '--%'}</b></div>
          <div className="sqe-uib-kpi is-ok"><span>PASS {hasLive ? '' : '(Sample)'}</span><b>{metrics?.passCount ?? 0}</b></div>
          <div className="sqe-uib-kpi is-bad"><span>FAIL {hasLive ? '' : '(Sample)'}</span><b>{metrics ? metrics.failCount + metrics.errorCount : 0}</b></div>
          <div className="sqe-uib-kpi"><span>TOTAL</span><b>{metrics?.totalTested ?? 0}</b></div>
          <div className="sqe-uib-kpi"><span>CYCLE</span><b>{hasLive && metrics.avgCycleTimeMs > 0 ? `${(metrics.avgCycleTimeMs / 1000).toFixed(1)}s` : '--'}</b></div>
        </div>
      );
    }
    case 'progressBar':
      return (
        <div className="sqe-uib-prev-prog">
          <div className="sqe-uib-prev-row"><span>Main · Step 7 / 12 — Voltage Regulation Check</span><b>58%</b></div>
          <div className="sqe-uib-track"><div className="sqe-uib-fill" /></div>
        </div>
      );
    case 'taskSelector':
      return (
        <div className="sqe-uib-prev-box">
          <b>{w.title || 'Station Task'}</b>
          <span className="sqe-muted">{tasks[0]?.name ?? 'PowerBoard_EOL_Test'} ({tasks.length} saved task{tasks.length === 1 ? '' : 's'})</span>
        </div>
      );
    case 'barcodeInput':
      return (
        <div className="sqe-uib-prev-box">
          <b>{w.title || 'Barcode Scanner'}</b>
          <span className="sqe-preview">SN-2026-000482 [Scan & Auto-Start]</span>
        </div>
      );
    case 'entryButtons':
      return (
        <div className="sqe-inline">
          <span className="sqe-btn is-primary is-small">Test UUTs</span>
          <span className="sqe-btn is-small">Single Pass</span>
          <span className="sqe-btn is-small">Terminate</span>
        </div>
      );
    case 'verdictBanner':
      return <div className="sqe-uib-prev-verdict">PASSED — Serial#: SN-2026-000481</div>;
    case 'socketGrid':
      return (
        <div className="sqe-uib-prev-kpis">
          <div className="sqe-uib-kpi is-ok"><span>Socket 0</span><b>Passed</b></div>
          <div className="sqe-uib-kpi"><span>Socket 1</span><b>Running 64%</b></div>
          <div className="sqe-uib-kpi"><span>Socket 2</span><b>Running 52%</b></div>
          <div className="sqe-uib-kpi"><span>Socket 3</span><b>Waiting</b></div>
        </div>
      );
    default:
      return (
        <div className="sqe-uib-prev-box">
          <b>{w.title || w.kind}</b>
          <span className="sqe-muted">Connected to StationCore live data stream</span>
        </div>
      );
  }
}

export function UiBuilderWindow() {
  const [profiles, setProfiles] = useState<UiProfile[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState<UiProfile | null>(null);
  const [selectedWidgetId, setSelectedWidgetId] = useState<string>('');
  const [mode, setMode] = useState<'design' | 'preview'>('design');
  const [metrics, setMetrics] = useState<StationMetricsView | null>(null);
  const [tasks, setTasks] = useState<StationTask[]>([]);
  const [dirty, setDirty] = useState(false);

  useUsers((s) => s.state?.privileges);

  const loadAll = async () => {
    const s = window.sq?.station;
    if (!s) return;
    const [list, m, tRes] = await Promise.all([s.uiProfilesList(), s.metricsGet(null), s.tasksList()]);
    setProfiles(list);
    setMetrics(m);
    setTasks(tRes.tasks);
    const first = list.find((p) => p.id === selectedId) ?? list[0] ?? null;
    if (first) {
      setSelectedId(first.id);
      setDraft(structuredClone(first));
      setSelectedWidgetId(first.widgets[0]?.id ?? '');
      setDirty(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const selectProfile = (p: UiProfile) => {
    setSelectedId(p.id);
    setDraft(structuredClone(p));
    setSelectedWidgetId(p.widgets[0]?.id ?? '');
    setDirty(false);
  };

  const patchDraft = (fn: (p: UiProfile) => UiProfile) => {
    setDraft((cur) => {
      if (!cur) return cur;
      setDirty(true);
      return fn(cur);
    });
  };

  const addWidget = (meta: WidgetMeta) => {
    const id = `w-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    patchDraft((p) => ({
      ...p,
      widgets: [...p.widgets, { id, kind: meta.kind, title: meta.defaultTitle, colSpan: meta.defaultSpan, visible: true }],
    }));
    setSelectedWidgetId(id);
  };

  const moveWidget = (id: string, delta: -1 | 1) => {
    patchDraft((p) => {
      const idx = p.widgets.findIndex((w) => w.id === id);
      const next = idx + delta;
      if (idx < 0 || next < 0 || next >= p.widgets.length) return p;
      const copy = [...p.widgets];
      const [item] = copy.splice(idx, 1);
      copy.splice(next, 0, item);
      return { ...p, widgets: copy };
    });
  };

  const updateWidget = (id: string, patch: Partial<UiWidgetConfig>) => {
    patchDraft((p) => ({
      ...p,
      widgets: p.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
  };

  const removeWidget = (id: string) => {
    patchDraft((p) => ({ ...p, widgets: p.widgets.filter((w) => w.id !== id) }));
    if (selectedWidgetId === id) setSelectedWidgetId('');
  };

  const saveProfile = async () => {
    if (!draft) return;
    const r = await window.sq.station.uiProfileSave(draft);
    if (!r.ok) { notify(r.error ?? 'Failed to save UI profile.'); return; }
    if (r.profiles) setProfiles(r.profiles);
    setDirty(false);
    notify(`Saved UI profile "${draft.name}".`);
  };

  const createFromTemplate = (tplId: string) => {
    const tpl = TEMPLATES.find((t) => t.id === tplId) ?? TEMPLATES[0];
    const next = tpl.make();
    setDraft(next);
    setSelectedId(next.id);
    setSelectedWidgetId(next.widgets[0]?.id ?? '');
    setDirty(true);
  };

  const deleteProfile = async () => {
    if (!draft) return;
    const r = await window.sq.station.uiProfileDelete(draft.id);
    if (!r.ok) { notify(r.error ?? 'Failed to delete UI profile.'); return; }
    if (r.profiles?.length) {
      setProfiles(r.profiles);
      selectProfile(r.profiles[0]);
    }
  };

  const launchCustom = async () => {
    if (!draft) return;
    if (dirty) await saveProfile();
    await window.sq.station.openOperatorInterface('custom', draft.id);
  };

  const exportProject = async () => {
    if (!draft) return;
    if (dirty) await saveProfile();
    const r = await window.sq.station.uiProfileExportProject(draft.id);
    if (r.ok && r.path) notify(`Exported Custom Operator UI project to ${r.path}`);
    else if (r.error) notify(r.error);
  };

  const selectedWidget = draft?.widgets.find((w) => w.id === selectedWidgetId) ?? null;

  return (
    <div className="sqe-pane sqe-uib" data-testid="ui-builder">
      <div className="sqe-pane-title">
        <span className="sqe-pane-title-text">Operator Interface Visual Builder (STAF UI Studio)</span>
        <div className="sqe-pane-title-actions">
          <button className={`sqe-btn is-small ${mode === 'design' ? 'is-primary' : ''}`} onClick={() => setMode('design')}>Design Grid</button>
          <button className={`sqe-btn is-small ${mode === 'preview' ? 'is-primary' : ''}`} onClick={() => setMode('preview')}>Live Preview</button>
          <button className="sqe-btn is-small is-primary" disabled={!draft} onClick={() => void saveProfile()}>
            {dirty ? 'Save Profile*' : 'Saved'}
          </button>
          <button className="sqe-btn is-small" disabled={!draft} onClick={() => void launchCustom()}>Launch Custom OI</button>
          <button className="sqe-btn is-small" onClick={() => void window.sq.station.openOperatorInterface('production')}>Launch Production OI</button>
          <button className="sqe-btn is-small" disabled={!draft} onClick={() => void exportProject()}>Export UI Bundle...</button>
        </div>
      </div>

      <div className="sqe-uib-layout">
        {/* Left: Profiles & Widget Palette */}
        <aside className="sqe-uib-side">
          <div className="sqe-uib-sec">
            <div className="sqe-uib-sec-head">
              <strong>UI Profiles ({profiles.length})</strong>
              <select
                className="sqe-select"
                value=""
                onChange={(e) => { if (e.target.value) createFromTemplate(e.target.value); }}
                aria-label="New profile from template"
              >
                <option value="">+ New Template...</option>
                {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
            <div className="sqe-uib-list">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`sqe-sidenav-item ${draft?.id === p.id ? 'is-active' : ''}`}
                  onClick={() => selectProfile(p)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div className="sqe-uib-sec">
            <div className="sqe-uib-sec-head"><strong>Add Widget</strong></div>
            <div className="sqe-uib-palette">
              {WIDGET_PALETTE.map((meta) => (
                <button
                  key={meta.kind}
                  type="button"
                  className="sqe-uib-pal-item"
                  title={meta.description}
                  disabled={!draft}
                  onClick={() => addWidget(meta)}
                >
                  <span>+ {meta.label}</span>
                  <span className="sqe-muted">{meta.defaultSpan} cols</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Center: 12-col Design Canvas or Live Preview */}
        <main className="sqe-uib-canvas">
          {!draft ? (
            <div className="sqe-empty">Loading UI Builder profiles...</div>
          ) : (
            <div className="sqe-uib-grid">
              {draft.widgets.map((w, idx) => (
                <div
                  key={w.id}
                  className={`sqe-uib-cell span-${w.colSpan} ${selectedWidgetId === w.id ? 'is-selected' : ''} ${w.visible ? '' : 'is-hidden'}`}
                  onClick={() => setSelectedWidgetId(w.id)}
                >
                  {mode === 'design' ? (
                    <>
                      <div className="sqe-uib-cell-head">
                        <span>{w.title || w.kind}</span>
                        <div className="sqe-inline">
                          <span className="sqe-muted">{w.colSpan}/12</span>
                          <button type="button" className="sqe-btn is-small" disabled={idx === 0} onClick={(e) => { e.stopPropagation(); moveWidget(w.id, -1); }}>↑</button>
                          <button type="button" className="sqe-btn is-small" disabled={idx === draft.widgets.length - 1} onClick={(e) => { e.stopPropagation(); moveWidget(w.id, 1); }}>↓</button>
                          <button type="button" className="sqe-btn is-small" onClick={(e) => { e.stopPropagation(); removeWidget(w.id); }}>×</button>
                        </div>
                      </div>
                      <WidgetPreview w={w} profile={draft} metrics={metrics} tasks={tasks} />
                    </>
                  ) : w.visible ? (
                    <WidgetPreview w={w} profile={draft} metrics={metrics} tasks={tasks} />
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </main>

        {/* Right: Profile & Widget Inspector */}
        <aside className="sqe-uib-inspector">
          {draft && (
            <>
              <div className="sqe-uib-sec">
                <div className="sqe-uib-sec-head">
                  <strong>Profile Settings</strong>
                  <button type="button" className="sqe-btn is-small" onClick={() => void deleteProfile()}>Delete</button>
                </div>
                <label className="sqe-uib-field">Profile Name
                  <input className="sqe-input" value={draft.name} onChange={(e) => patchDraft((p) => ({ ...p, name: e.target.value }))} />
                </label>
                <label className="sqe-uib-field">Station Title
                  <input className="sqe-input" value={draft.stationTitle} onChange={(e) => patchDraft((p) => ({ ...p, stationTitle: e.target.value }))} />
                </label>
                <label className="sqe-uib-field">Subtitle
                  <input className="sqe-input" value={draft.subtitle ?? ''} onChange={(e) => patchDraft((p) => ({ ...p, subtitle: e.target.value }))} />
                </label>
                <label className="sqe-uib-field">Operator Theme
                  <select className="sqe-select" value={draft.theme} onChange={(e) => patchDraft((p) => ({ ...p, theme: e.target.value as UiProfile['theme'] }))}>
                    <option value="station-dark">Station Dark</option>
                    <option value="station-light">Station Light</option>
                  </select>
                </label>
                <label className="sqe-uib-field">FPY Warn Threshold (%)
                  <input type="number" className="sqe-input is-num" value={draft.fpyWarnThreshold} onChange={(e) => patchDraft((p) => ({ ...p, fpyWarnThreshold: Number(e.target.value) }))} />
                </label>
                <label className="sqe-uib-field">FPY Fail Threshold (%)
                  <input type="number" className="sqe-input is-num" value={draft.fpyFailThreshold} onChange={(e) => patchDraft((p) => ({ ...p, fpyFailThreshold: Number(e.target.value) }))} />
                </label>
                <label className="sqe-check">
                  <input type="checkbox" checked={draft.kioskMode} onChange={(e) => patchDraft((p) => ({ ...p, kioskMode: e.target.checked }))} />
                  <span>Kiosk Mode (hide file open & config)</span>
                </label>
              </div>

              {selectedWidget && (
                <div className="sqe-uib-sec">
                  <div className="sqe-uib-sec-head"><strong>Selected Widget ({selectedWidget.kind})</strong></div>
                  <label className="sqe-uib-field">Widget Title
                    <input className="sqe-input" value={selectedWidget.title ?? ''} onChange={(e) => updateWidget(selectedWidget.id, { title: e.target.value })} />
                  </label>
                  <label className="sqe-uib-field">Grid Width (out of 12 cols)
                    <select className="sqe-select" value={selectedWidget.colSpan} onChange={(e) => updateWidget(selectedWidget.id, { colSpan: Number(e.target.value) as UiWidgetConfig['colSpan'] })}>
                      <option value={4}>4 Columns (1/3)</option>
                      <option value={6}>6 Columns (1/2)</option>
                      <option value={8}>8 Columns (2/3)</option>
                      <option value={12}>12 Columns (Full Width)</option>
                    </select>
                  </label>
                  <label className="sqe-check">
                    <input type="checkbox" checked={selectedWidget.visible} onChange={(e) => updateWidget(selectedWidget.id, { visible: e.target.checked })} />
                    <span>Visible on Operator Screen</span>
                  </label>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
