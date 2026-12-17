// Custom Operator Interface renderer (--oi=custom --ui-profile=<id>) and live preview host for the
// Visual Operator UI Builder ("STAF UI Studio"). Renders a portable UiProfile JSON grid cleanly.
import { useEffect } from 'react';
import type { UiProfile, UiWidgetConfig } from '../../../shared/ipc/station';
import { LoginHost, MessageLine, PopupDialog, RuntimeErrorDialog, SerialPrompt, VerdictBanner } from './Common';
import {
  BarcodeInputWidget, EntryButtonsWidget, KpiSection, ProductionHeader, ProgressSection,
  SocketGridWidget, StationConfigCard, TaskSelectorWidget,
} from './ProductionOI';
import { Wc } from './Wc';
import { activeFile, t, useOi } from './store';

export function CustomOI({ profileId, inlineProfile }: { profileId?: string | null; inlineProfile?: UiProfile }) {
  const profiles = useOi((s) => s.uiProfiles);
  const requestedMissing = !inlineProfile && !!profileId && profiles.length > 0 && !profiles.some((p) => p.id === profileId);
  const profile = inlineProfile ?? (profileId ? profiles.find((p) => p.id === profileId) : profiles[0]) ?? null;

  const file = useOi(activeFile);
  const steps = useOi((s) => s.steps);
  const strings = useOi((s) => s.strings);
  const status = useOi((s) => s.status);
  const engine = useOi((s) => s.engine);
  const configSummary = useOi((s) => s.configSummary);
  const executions = useOi((s) => s.executions);

  const exec = [...executions].reverse().find((e) => !file || e.fileId === file.fileId) ?? executions[executions.length - 1] ?? null;

  useEffect(() => {
    if (profile?.theme) {
      document.documentElement.dataset.theme = profile.theme;
    }
  }, [profile?.theme]);

  if (requestedMissing) {
    return (
      <div className="oi-root oi-production" data-testid="oi-custom-missing">
        <div className="oi-empty">
          <h2>Custom UI Profile Not Found</h2>
          <p className="oi-muted">Requested profile "{profileId}" does not exist in this station configuration.</p>
          <div className="oi-actions">
            {profiles.map((p) => (
              <button key={p.id} className="oi-btn outline" onClick={() => void window.sq.station.openOperatorInterface('custom', p.id)}>
                Open {p.name}
              </button>
            ))}
            <button className="oi-btn primary" onClick={() => void window.sq.station.openOperatorInterface('production')}>
              Open Production OI
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="oi-root oi-production">
        <div className="oi-empty"><div>Loading custom Operator UI profile...</div></div>
      </div>
    );
  }

  const renderWidget = (w: UiWidgetConfig) => {
    switch (w.kind) {
      case 'header':
        return <ProductionHeader title={profile.stationTitle || profile.name} subtitle={profile.subtitle} kioskMode={profile.kioskMode} />;
      case 'kpiBar':
        return <KpiSection warnThreshold={profile.fpyWarnThreshold} failThreshold={profile.fpyFailThreshold} />;
      case 'progressBar':
        return <ProgressSection exec={exec} allExecs={executions} />;
      case 'taskSelector':
        return <TaskSelectorWidget />;
      case 'barcodeInput':
        return <BarcodeInputWidget />;
      case 'entryButtons':
        return <EntryButtonsWidget exec={exec} />;
      case 'verdictBanner':
        return <VerdictBanner exec={exec} />;
      case 'socketGrid':
        return <SocketGridWidget execs={executions} />;
      case 'stationConfig':
        return <StationConfigCard config={configSummary} />;
      case 'executionView':
        return (
          <div className="oi-prod-widget-box">
            {w.title && <div className="oi-prod-card-head"><strong>{w.title}</strong></div>}
            {exec ? (
              <Wc tag="sq-execution-view" className="oi-table" props={{ execution: exec, strings }} />
            ) : (
              <Wc tag="sq-sequence-view" className="oi-table" props={{ steps, showStatus: false, strings, emptyText: t('NO_FILE', 'No sequence file open') }} />
            )}
          </div>
        );
      case 'reportView':
        return (
          <div className="oi-prod-widget-box">
            {w.title && <div className="oi-prod-card-head"><strong>{w.title}</strong></div>}
            <Wc tag="sq-report-view" className="oi-table" props={{ execution: exec, strings }} />
          </div>
        );
      case 'statusBar':
        return <Wc tag="sq-status-bar" props={{ status, engine, strings }} />;
      default:
        return null;
    }
  };

  return (
    <div className="oi-root oi-production" data-testid="oi-custom">
      <MessageLine />
      <div className="oi-custom-grid">
        {profile.widgets.filter((w) => w.visible).map((w) => (
          <div key={w.id} className={`oi-custom-cell span-${w.colSpan}`}>
            {renderWidget(w)}
          </div>
        ))}
      </div>
      <SerialPrompt exec={exec?.waiting?.kind === 'uutInfo' ? exec : executions.find((e) => e.waiting?.kind === 'uutInfo') ?? null} />
      <RuntimeErrorDialog exec={exec} />
      <PopupDialog exec={exec} />
      <LoginHost />
    </div>
  );
}
