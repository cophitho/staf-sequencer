// Shared Production widgets + Production Manufacturing Operator Interface (--oi=production).
// Uses var(--st-*) tokens and the UI Kit Web Components so operators get FPY/Pass/Fail telemetry,
// a live sequence loading bar, task/station configuration, multi-socket views, and barcode scan-to-test.
import { useState, type FormEvent } from 'react';
import type { ExecutionView, StationConfigSummary, StationTask } from '../../../shared/ipc/station';
import { canNow, useUsers } from '../../users/store';
import { Icon } from './Icon';
import { LoginHost, MessageLine, PopupDialog, RuntimeErrorDialog, SerialPrompt, VerdictBanner } from './Common';
import { Wc } from './Wc';
import {
  activateTask, activeFile, control, deleteTask, execute, exportMetricsCsv, logout, openFile, resetMetrics,
  saveTask, selectFile, submitBarcode, t, toggleTheme, useOi,
} from './store';

export function ProductionHeader({
  title,
  subtitle,
  kioskMode = false,
  onOpenConfig,
}: {
  title: string;
  subtitle?: string;
  kioskMode?: boolean;
  onOpenConfig?: () => void;
}) {
  const file = useOi(activeFile);
  const files = useOi((s) => s.files);
  const config = useOi((s) => s.configSummary);
  const engine = useOi((s) => s.engine);
  const status = useOi((s) => s.status);
  const executions = useOi((s) => s.executions);
  const user = useUsers((s) => s.state?.user);
  const running = executions.some((e) => e.state !== 'Completed');

  return (
    <header className="oi-top oi-prod-top" data-testid="oi-production-top">
      <div className="oi-top-left">
        <div className="oi-prod-brand">
          <span className="oi-title">{title}</span>
          {subtitle && <span className="oi-prod-sub">{subtitle}</span>}
        </div>
        {!kioskMode && (
          <>
            <span className="oi-divider" />
            <button className="oi-btn outline" disabled={!user || running} onClick={() => void openFile()}>
              <Icon name="folder" /><span className="lbl">{t('OPEN_FILE', 'Open Sequence')}</span>
            </button>
            {files.length > 1 ? (
              <select className="oi-select" value={file?.fileId ?? ''} onChange={(e) => void selectFile(e.target.value)}>
                {files.map((f) => <option key={f.fileId} value={f.fileId}>{f.name}</option>)}
              </select>
            ) : (
              <span className="oi-chip" title={file?.path ?? file?.name}>
                <Icon name="lines" /><span>{file?.name ?? t('NO_FILE', 'No sequence open')}</span>
              </span>
            )}
          </>
        )}
        <span className="oi-chip" title={config?.modelPath ?? status?.model ?? ''}>
          <span>Model: {config?.modelKind ?? status?.model ?? 'Sequential'}{config && config.numTestSockets > 1 ? ` (${config.numTestSockets} sockets)` : ''}</span>
        </span>
        {engine?.simulated && <span className="oi-chip warn"><span>SIMULATED ENGINE</span></span>}
      </div>
      <div className="oi-top-right">
        {!kioskMode && onOpenConfig && (
          <button className="oi-btn outline" data-testid="station-config-btn" onClick={onOpenConfig}>
            <Icon name="menu" /><span>Station Config & Tasks</span>
          </button>
        )}
        {user ? (
          <>
            <span className="oi-user" title={user.fullName || user.loginName}>
              <Icon name="user" /><span className="name">{user.loginName}</span>
            </span>
            <button className="oi-btn ghost" data-testid="logout" onClick={() => void logout()}>
              <Icon name="logout" /><span className="lbl">{t('LOGOUT', 'Logout')}</span>
            </button>
          </>
        ) : (
          <button className="oi-btn outline" data-testid="login" onClick={() => useOi.setState({ loginOpen: true })}>
            <Icon name="login" /><span>{t('LOGIN', 'Login')}</span>
          </button>
        )}
        <button className="oi-btn ghost" aria-label={t('TOGGLE_THEME', 'Toggle Theme')} onClick={toggleTheme}>
          <Icon name="theme" />
        </button>
      </div>
    </header>
  );
}

export function KpiSection({ warnThreshold = 95, failThreshold = 90 }: { warnThreshold?: number; failThreshold?: number }) {
  const metrics = useOi((s) => s.metrics);
  const strings = useOi((s) => s.strings);
  const tasks = useOi((s) => s.tasks);
  const activeTaskId = useOi((s) => s.activeTaskId);
  const activeTask = tasks.find((x) => x.id === activeTaskId);
  useUsers((s) => s.state?.privileges);

  return (
    <div className="oi-prod-kpi-wrap" data-testid="kpi-strip">
      <div className="oi-prod-kpi-grid">
        <Wc
          tag="sq-kpi-bar"
          props={{
            metrics,
            strings,
            warnThreshold,
            failThreshold,
            targetQty: activeTask?.targetLotQty ?? 0,
          }}
        />
      </div>
      <div className="oi-prod-kpi-actions">
        {metrics?.shiftName ? (
          <span className="oi-chip" title={`Active shift window started ${new Date(metrics.shiftStartedAt).toLocaleString()}`} data-testid="active-shift-badge">
            Shift: {metrics.shiftName}
          </span>
        ) : null}
        <button className="oi-btn outline" onClick={() => void exportMetricsCsv()}>
          <Icon name="report" /><span>Export CSV</span>
        </button>
        <button className="oi-btn outline" disabled={!canNow('Configure.ConfigEngine')} title="Requires Configure Engine privilege" onClick={() => void resetMetrics()}>
          <Icon name="restart" /><span>Reset Shift</span>
        </button>
      </div>
    </div>
  );
}

export function ProgressSection({ exec, allExecs }: { exec: ExecutionView | null; allExecs: ExecutionView[] }) {
  const strings = useOi((s) => s.strings);
  const multi = allExecs.filter((e) => e.state !== 'Completed');
  return (
    <div className="oi-prod-progress-wrap" data-testid="progress-panel">
      <Wc
        tag="sq-progress-bar"
        props={{
          progress: exec?.progress ?? null,
          state: exec?.state ?? '',
          result: exec?.result ?? '',
          strings,
        }}
      />
      {multi.length > 1 && (
        <div className="oi-socket-progress-list">
          {multi.map((e) => (
            <div key={e.executionId} className="oi-socket-progress-row">
              <span className="oi-chip">Socket {e.socket ?? 0}</span>
              <Wc tag="sq-progress-bar" props={{ progress: e.progress ?? null, state: e.state, result: e.result ?? '', compact: true, strings }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TaskSelectorWidget() {
  const tasks = useOi((s) => s.tasks);
  const activeTaskId = useOi((s) => s.activeTaskId);
  const activeTask = tasks.find((x) => x.id === activeTaskId);

  return (
    <div className="oi-prod-card" data-testid="task-selector">
      <div className="oi-prod-card-head">
        <strong>Station Task / Job</strong>
        {activeTask && <span className="oi-chip">{activeTask.productCode || 'Task'}</span>}
      </div>
      <div className="oi-prod-task-row">
        <select
          className="oi-select oi-prod-select"
          value={activeTaskId ?? ''}
          onChange={(e) => void activateTask(e.target.value || null)}
          aria-label="Select Station Task"
        >
          <option value="">-- Ad-hoc / Active Sequence File --</option>
          {tasks.map((tk) => (
            <option key={tk.id} value={tk.id}>
              {tk.name}{tk.productCode ? ` (${tk.productCode})` : ''}
            </option>
          ))}
        </select>
        {activeTask?.description && <span className="oi-muted">{activeTask.description}</span>}
      </div>
    </div>
  );
}

export function BarcodeInputWidget() {
  const barcodeText = useOi((s) => s.barcodeText);
  const barcodeError = useOi((s) => s.barcodeError);
  const activeTask = useOi((s) => s.tasks.find((x) => x.id === s.activeTaskId));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitBarcode(barcodeText);
  };

  return (
    <form className="oi-prod-card" onSubmit={onSubmit} data-testid="barcode-bar">
      <div className="oi-prod-card-head">
        <strong>Barcode Scan-to-Test</strong>
        {activeTask?.barcodeRegex && <span className="oi-muted">Pattern: {activeTask.barcodeRegex}</span>}
      </div>
      <div className="oi-barcode-row">
        <input
          className="oi-barcode-input"
          placeholder="Scan or enter UUT serial number and press Enter..."
          value={barcodeText}
          onChange={(e) => useOi.setState({ barcodeText: e.target.value, barcodeError: '' })}
        />
        <button type="submit" className="oi-btn primary" disabled={!canNow('Operate.Execute')}>
          <Icon name="play" className="pass" /><span>Scan / Start</span>
        </button>
      </div>
      {barcodeError && <div className="oi-barcode-err">{barcodeError}</div>}
    </form>
  );
}

export function EntryButtonsWidget({ exec }: { exec: ExecutionView | null }) {
  const file = useOi(activeFile);
  const showReport = useOi((s) => s.showReport);
  const activeTask = useOi((s) => s.tasks.find((x) => x.id === s.activeTaskId));
  useUsers((s) => s.state?.privileges);

  const running = !!exec && exec.state !== 'Completed';
  const paused = exec?.state === 'Paused';
  const eps = file?.entryPoints.length ? file.entryPoints : ['Test UUTs', 'Single Pass'];

  return (
    <div className="oi-entry-row oi-prod-entry" data-testid="entry-controls">
      {eps.map((ep) => (
        <button
          key={ep}
          className={`oi-btn big ${ep === (activeTask?.entryPoint ?? 'Test UUTs') ? 'primary' : 'outline'}`}
          disabled={!file || running || !canNow('Operate.Execute') || (/single pass/i.test(ep) && !canNow('Debug.SinglePass'))}
          onClick={() => void execute(ep, activeTask?.sequence || 'MainSequence')}
        >
          <Icon name="play" className="pass" /><span>{ep}</span>
        </button>
      ))}
      {running && !paused && (
        <button className="oi-btn big outline" disabled={!canNow('Debug.ControlExecFlow')} onClick={() => { useOi.setState({ selectedExecId: exec!.executionId }); void control('break'); }}>
          <Icon name="pause" className="warn" /><span>Pause</span>
        </button>
      )}
      {paused && (
        <button className="oi-btn big primary" disabled={!canNow('Debug.ControlExecFlow')} onClick={() => { useOi.setState({ selectedExecId: exec!.executionId }); void control('resume'); }}>
          <Icon name="play" className="pass" /><span>Resume</span>
        </button>
      )}
      {running && (
        <button className="oi-btn big outline" disabled={!canNow('Operate.Terminate')} onClick={() => { useOi.setState({ selectedExecId: exec!.executionId }); void control('terminate'); }}>
          <Icon name="stop" className="fail" /><span>{t('TERMINATE', 'Terminate')}</span>
        </button>
      )}
      <span className="oi-spacer" />
      <button className="oi-btn outline" disabled={!exec?.uuts.length} onClick={() => useOi.setState({ showReport: !showReport })}>
        <Icon name="report" /><span>{showReport ? 'Hide Report' : t('REPORTS', 'View Report')}</span>
      </button>
    </div>
  );
}

export function SocketGridWidget({ execs }: { execs: ExecutionView[] }) {
  if (!execs.length) return null;
  return (
    <div className="oi-socket-grid" data-testid="socket-grid">
      {execs.map((e, i) => {
        const verdict = e.state === 'Completed' ? e.result ?? 'Completed' : e.state;
        const cls = verdict === 'Passed' ? 'pass' : verdict === 'Failed' || verdict === 'Error' ? 'fail' : verdict === 'Paused' ? 'warn' : 'run';
        return (
          <div key={e.executionId} className={`oi-socket-tile ${cls}`} onClick={() => useOi.setState({ selectedExecId: e.executionId })}>
            <div className="oi-socket-head">
              <strong>Socket {e.socket ?? i}</strong>
              <span className={cls}>{verdict}</span>
            </div>
            <div className="oi-muted">SN: {e.serialNumber || '--'}</div>
            <div className="oi-muted">{e.progress ? `${e.progress.percent}% (${e.progress.completedSteps}/${e.progress.totalSteps})` : '--'}</div>
          </div>
        );
      })}
    </div>
  );
}

export function StationConfigCard({ config }: { config: StationConfigSummary | null }) {
  if (!config) return null;
  return (
    <div className="oi-prod-card" data-testid="station-config-summary">
      <div className="oi-prod-card-head"><strong>Station Configuration</strong><span>{config.stationId}</span></div>
      <div className="oi-cfg-kv">
        <span>Environment</span><b>{config.environment}</b>
        <span>Process Model</span><b>{config.modelKind} ({config.numTestSockets} socket{config.numTestSockets > 1 ? 's' : ''})</b>
        <span>Result Processing</span><b>{config.resultConfigName}</b>
        <span>Active Task</span><b>{config.activeTaskName ?? 'None'}</b>
      </div>
      {!!config.resultPlugins.length && (
        <div className="oi-plugin-pills">
          {config.resultPlugins.map((p) => (
            <span key={p.name} className={`oi-chip ${p.enabled ? 'pass' : ''}`}>
              {p.name}: {p.enabled ? 'ON' : 'OFF'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function StationConfigDrawer({ open, onClose }: { open: boolean; onClose(): void }) {
  const config = useOi((s) => s.configSummary);
  const tasks = useOi((s) => s.tasks);
  const activeTaskId = useOi((s) => s.activeTaskId);
  const file = useOi(activeFile);
  useUsers((s) => s.state?.privileges);
  const canEdit = canNow('Configure.ConfigEngine');

  const [editing, setEditing] = useState<(Partial<StationTask> & { globalsText?: string }) | null>(null);
  if (!open) return null;

  const formatGlobals = (g?: Record<string, string | number | boolean>) =>
    Object.entries(g ?? {}).map(([k, v]) => `${k}=${v}`).join('\n');

  const parseGlobals = (txt?: string): Record<string, string | number | boolean> | undefined => {
    if (!txt?.trim()) return undefined;
    const out: Record<string, string | number | boolean> = {};
    for (const line of txt.split(/\r?\n/)) {
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      const raw = line.slice(eq + 1).trim();
      if (!k) continue;
      if (raw === 'true') out[k] = true;
      else if (raw === 'false') out[k] = false;
      else if (raw !== '' && !Number.isNaN(Number(raw))) out[k] = Number(raw);
      else out[k] = raw;
    }
    return Object.keys(out).length ? out : undefined;
  };

  const startNew = () => {
    setEditing({
      id: '',
      name: '',
      productCode: '',
      description: '',
      sequenceFile: file?.path ?? '',
      sequence: 'MainSequence',
      entryPoint: 'Test UUTs',
      processModelOverride: '',
      numTestSockets: 1,
      barcodeRegex: '',
      autoStartOnScan: true,
      targetLotQty: 100,
      resultConfigName: '',
      globalsText: '',
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing?.name?.trim()) return;
    const { globalsText, ...rest } = editing;
    const ok = await saveTask({
      ...rest,
      id: editing.id ?? '',
      name: editing.name.trim(),
      productCode: editing.productCode ?? '',
      description: editing.description,
      sequenceFile: editing.sequenceFile ?? '',
      sequence: editing.sequence || 'MainSequence',
      entryPoint: editing.entryPoint ?? 'Test UUTs',
      processModelOverride: editing.processModelOverride ?? '',
      numTestSockets: editing.numTestSockets ?? 1,
      enabledSockets: editing.enabledSockets,
      barcodeRegex: editing.barcodeRegex ?? '',
      autoStartOnScan: editing.autoStartOnScan ?? true,
      targetLotQty: editing.targetLotQty ?? 0,
      resultConfigName: editing.resultConfigName?.trim() || undefined,
      stationGlobalsOverrides: parseGlobals(globalsText),
    });
    if (ok) setEditing(null);
  };

  return (
    <div className="oi-scrim" onClick={onClose}>
      <aside className="oi-config-drawer" onClick={(e) => e.stopPropagation()} data-testid="station-config-drawer">
        <div className="oi-drawer-header">
          <h2>Station Configuration & Tasks</h2>
          <button className="oi-btn ghost" onClick={onClose}><Icon name="close" /></button>
        </div>

        <StationConfigCard config={config} />

        {config && config.searchDirectories.length > 0 && (
          <div className="oi-prod-card">
            <strong>Search Directories</strong>
            <ul className="oi-dir-list">
              {config.searchDirectories.map((d) => <li key={d}>{d}</li>)}
            </ul>
          </div>
        )}

        <div className="oi-prod-card">
          <div className="oi-prod-card-head">
            <strong>Configured Station Tasks ({tasks.length})</strong>
            {canEdit ? (
              <button className="oi-btn primary" onClick={startNew}>+ New Task</button>
            ) : (
              <span className="oi-muted">Read-only (login with Configure privilege to edit)</span>
            )}
          </div>

          {!tasks.length && <div className="oi-muted">No station tasks configured yet. Engineers can create tasks here.</div>}

          <div className="oi-task-list">
            {tasks.map((tk) => (
              <div key={tk.id} className={`oi-task-item ${tk.id === activeTaskId ? 'sel' : ''}`}>
                <div className="oi-task-meta">
                  <strong>{tk.name}</strong> {tk.productCode && <span>({tk.productCode})</span>}
                  <div className="oi-muted">{tk.sequenceFile || '(current file)'} · {tk.entryPoint || tk.sequence}</div>
                </div>
                <div className="oi-task-actions">
                  <button className="oi-btn outline" onClick={() => void activateTask(tk.id)}>Activate</button>
                  {canEdit && <button className="oi-btn outline" onClick={() => setEditing({ ...tk, globalsText: formatGlobals(tk.stationGlobalsOverrides) })}>Edit</button>}
                  {canEdit && <button className="oi-btn outline" onClick={() => void deleteTask(tk.id)}>Delete</button>}
                </div>
              </div>
            ))}
          </div>

          {editing && canEdit && (
            <form className="oi-task-form" onSubmit={(e) => void handleSave(e)}>
              <h3>{editing.id ? 'Edit Task' : 'New Station Task'}</h3>
              <label>Task Name<input required value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
              <label>Product / Part Code<input value={editing.productCode ?? ''} onChange={(e) => setEditing({ ...editing, productCode: e.target.value })} /></label>
              <label>Sequence File Path<input value={editing.sequenceFile ?? ''} onChange={(e) => setEditing({ ...editing, sequenceFile: e.target.value })} /></label>
              <label>Sequence Name<input value={editing.sequence ?? 'MainSequence'} onChange={(e) => setEditing({ ...editing, sequence: e.target.value })} /></label>
              <label>Entry Point
                <select value={editing.entryPoint ?? ''} onChange={(e) => setEditing({ ...editing, entryPoint: e.target.value || null })}>
                  <option value="Test UUTs">Test UUTs</option>
                  <option value="Single Pass">Single Pass</option>
                  <option value="">Run Sequence Directly</option>
                </select>
              </label>
              <label>Process Model Override
                <select value={editing.processModelOverride ?? ''} onChange={(e) => setEditing({ ...editing, processModelOverride: (e.target.value || '') as StationTask['processModelOverride'] })}>
                  <option value="">Station / File Default</option>
                  <option value="Sequential">Sequential</option>
                  <option value="Parallel">Parallel</option>
                  <option value="Batch">Batch</option>
                </select>
              </label>
              <label>Test Sockets<input type="number" min={1} max={16} value={editing.numTestSockets ?? 1} onChange={(e) => setEditing({ ...editing, numTestSockets: Number(e.target.value) })} /></label>
              <label>Result Processing Config<input placeholder="e.g. Inline (optional)" value={editing.resultConfigName ?? ''} onChange={(e) => setEditing({ ...editing, resultConfigName: e.target.value })} /></label>
              <label>Barcode Regex (optional)<input placeholder="e.g. ^SN-[0-9]{6}$" value={editing.barcodeRegex ?? ''} onChange={(e) => setEditing({ ...editing, barcodeRegex: e.target.value })} /></label>
              <label>Target Lot Quantity<input type="number" min={0} value={editing.targetLotQty ?? 0} onChange={(e) => setEditing({ ...editing, targetLotQty: Number(e.target.value) })} /></label>
              <label className="oi-check-inline">
                <input type="checkbox" checked={editing.autoStartOnScan !== false} onChange={(e) => setEditing({ ...editing, autoStartOnScan: e.target.checked })} />
                <span>Auto-start on barcode scan</span>
              </label>
              <label style={{ gridColumn: '1 / -1' }}>StationGlobals Overrides (key=value per line)
                <textarea rows={2} placeholder="LineVoltage=24&#10;FixtureId=BAY-3" value={editing.globalsText ?? ''} onChange={(e) => setEditing({ ...editing, globalsText: e.target.value })} />
              </label>
              <div className="oi-actions">
                <button type="button" className="oi-btn outline" onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" className="oi-btn primary">Save Task</button>
              </div>
            </form>
          )}
        </div>
      </aside>
    </div>
  );
}

export function ProductionOI() {
  const file = useOi(activeFile);
  const steps = useOi((s) => s.steps);
  const strings = useOi((s) => s.strings);
  const status = useOi((s) => s.status);
  const engine = useOi((s) => s.engine);
  const metrics = useOi((s) => s.metrics);
  const showReport = useOi((s) => s.showReport);
  const executions = useOi((s) => s.executions);
  const selectedExecId = useOi((s) => s.selectedExecId);
  const drawerOpen = useOi((s) => s.configDrawerOpen);

  const exec =
    executions.find((e) => e.executionId === selectedExecId)
    ?? [...executions].reverse().find((e) => !file || e.fileId === file.fileId)
    ?? executions[executions.length - 1]
    ?? null;

  const [dismissedWarnKey, setDismissedWarnKey] = useState('');
  const pluginWarn = exec?.pluginWarnings?.at(-1);
  const warnKey = pluginWarn ? `${exec?.executionId}:${pluginWarn.timestamp}:${pluginWarn.message}` : '';

  return (
    <div className="oi-root oi-production" data-testid="oi-production">
      <ProductionHeader
        title="STAF Sequencer — Production Operator"
        subtitle={useOi.getState().configSummary?.activeTaskName ?? undefined}
        onOpenConfig={() => useOi.setState({ configDrawerOpen: true })}
      />
      <MessageLine />
      {pluginWarn && dismissedWarnKey !== warnKey ? (
        <div
          className="oi-banner oi-banner-fail"
          role="alert"
          data-testid="oi-plugin-warning"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 16px' }}
        >
          <span><strong>Result Plug-In Warning:</strong> {pluginWarn.message}</span>
          <button className="oi-btn outline" onClick={() => setDismissedWarnKey(warnKey)}>Dismiss</button>
        </div>
      ) : null}

      <div className="oi-prod-body">
        <KpiSection />
        <ProgressSection exec={exec} allExecs={executions} />

        <div className="oi-prod-controls-grid">
          <TaskSelectorWidget />
          <BarcodeInputWidget />
        </div>

        <EntryButtonsWidget exec={exec} />
        <VerdictBanner exec={exec} />
        {executions.length > 1 && <SocketGridWidget execs={executions} />}

        <div className="oi-prod-workspace">
          <section className="oi-main oi-prod-main">
            {showReport ? (
              <Wc tag="sq-report-view" className="oi-table" props={{ execution: exec, strings }} />
            ) : exec ? (
              <Wc tag="sq-execution-view" className="oi-table" props={{ execution: exec, strings }} />
            ) : (
              <Wc tag="sq-sequence-view" className="oi-table" props={{ steps, showStatus: false, strings, emptyText: t('NO_FILE', 'Open a sequence file or activate a Station Task to begin.') }} />
            )}
          </section>

          <aside className="oi-history" data-testid="recent-uuts">
            <div className="oi-side-title"><h4>Recent UUTs</h4></div>
            <div className="oi-history-list">
              {(metrics?.recentUuts ?? []).slice(0, 20).map((u, idx) => {
                const cls = u.status === 'Passed' ? 'pass' : 'fail';
                return (
                  <div key={`${u.timestamp}-${idx}`} className="oi-history-row">
                    <span className={`oi-dot ${cls}`} />
                    <div className="oi-history-info">
                      <strong>{u.serialNumber || '(no serial)'}</strong>
                      <span className="oi-muted">
                        {(u.durationMs / 1000).toFixed(1)}s{u.failingStep ? ` · Failed: ${u.failingStep}` : ''}
                      </span>
                    </div>
                    <span className={cls}>{u.status}</span>
                  </div>
                );
              })}
              {!(metrics?.recentUuts.length) && <div className="oi-empty-small">No tested UUTs yet in this shift.</div>}
            </div>
          </aside>
        </div>
      </div>

      <Wc tag="sq-status-bar" props={{ status, engine, strings }} />
      <StationConfigDrawer open={drawerOpen} onClose={() => useOi.setState({ configDrawerOpen: false })} />
      <SerialPrompt exec={exec?.waiting?.kind === 'uutInfo' ? exec : executions.find((e) => e.waiting?.kind === 'uutInfo') ?? null} />
      <RuntimeErrorDialog exec={exec} />
      <PopupDialog exec={exec} />
      <LoginHost />
    </div>
  );
}
