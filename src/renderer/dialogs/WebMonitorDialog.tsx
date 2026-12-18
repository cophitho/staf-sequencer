// Live Web Station Monitor control dialog: starts/stops the built-in zero-dep HTTP/SSE monitoring server
// for watching live FPY, socket progress, SPC drift alerts, Pareto, and recent UUTs from any browser or tablet.
import { useEffect, useState } from 'react';
import type { WebMonitorStatus } from '../../shared/ipc/station';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field } from './ui';

function WebMonitorBody({ close }: { close(): void }) {
  const [status, setStatus] = useState<WebMonitorStatus | null>(null);
  const [port, setPort] = useState('50480');
  const [allowLan, setAllowLan] = useState(false);
  const [allowControl, setAllowControl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.sq?.station?.webMonitorStatus?.().then((s) => {
      setStatus(s);
      if (s.port) setPort(String(s.port));
      setAllowLan(s.allowLan);
      setAllowControl(s.allowControl);
    });
  }, []);

  const start = async () => {
    setBusy(true);
    setError(null);
    const p = Math.max(0, Math.min(65535, Math.floor(Number(port) || 50480)));
    const r = await window.sq.station.webMonitorStart({ port: p, allowLan, allowControl });
    setBusy(false);
    if (!r.ok || !r.status) { setError(r.error ?? 'Failed to start Web Station Monitor.'); return; }
    setStatus(r.status);
    notify(`Web Station Monitor listening on ${r.status.urls[0]}`);
  };

  const stop = async () => {
    setBusy(true);
    setError(null);
    const r = await window.sq.station.webMonitorStop();
    setBusy(false);
    if (!r.ok || !r.status) { setError(r.error ?? 'Failed to stop Web Station Monitor.'); return; }
    setStatus(r.status);
    notify('Web Station Monitor stopped.');
  };

  const copy = (text: string, label: string) => {
    void window.sq.editor.copyText(text);
    notify(`${label} copied.`);
  };

  return (
    <DialogFrame
      title="Live Web Station Monitor"
      subtitle="Zero-install browser dashboard streaming live FPY, socket progress, SPC drift alerts, and Pareto over SSE."
      icon="stationGlobals"
      wide
      onCancel={close}
      testId="web-monitor-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <div className="sqe-group-box">
        <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
          <b>Status</b>
          <span className={status?.running ? 'sqe-badge is-ok' : 'sqe-badge'}>
            {status?.running ? `LIVE (${status.clients} viewer${status.clients === 1 ? '' : 's'})` : 'STOPPED'}
          </span>
        </div>
      </div>

      <Field label="HTTP Port">
        <input
          className="sqe-input is-num"
          type="number"
          min={1}
          max={65535}
          value={port}
          disabled={!!status?.running}
          onChange={(e) => setPort(e.target.value)}
        />
      </Field>

      <div className="sqe-group-box">
        <Check
          label="Allow LAN / Tablet Access (bind 0.0.0.0 instead of localhost only)"
          checked={allowLan}
          disabled={!!status?.running}
          onChange={setAllowLan}
        />
        <Check
          label="Allow Remote Pause / Resume / Terminate (protected by one-time access token)"
          checked={allowControl}
          disabled={!!status?.running}
          onChange={setAllowControl}
        />
      </div>

      <div className="sqe-inline">
        {status?.running ? (
          <Button primary disabled={busy} onClick={() => void stop()}>{busy ? 'Stopping...' : 'Stop Monitor'}</Button>
        ) : (
          <Button primary disabled={busy} onClick={() => void start()}>{busy ? 'Starting...' : 'Start Web Monitor'}</Button>
        )}
      </div>

      {status?.running ? (
        <div className="sqe-group-box">
          <b>Monitor URLs</b>
          {status.urls.map((u) => (
            <div key={u} className="sqe-inline" style={{ justifyContent: 'space-between' }}>
              <span className="is-mono">{u}</span>
              <div className="sqe-inline">
                <Button small onClick={() => copy(u, 'URL')}>Copy</Button>
                <Button small onClick={() => window.open(u, '_blank', 'noopener')}>Open</Button>
              </div>
            </div>
          ))}
          {status.allowControl && status.accessToken ? (
            <div className="sqe-inline" style={{ justifyContent: 'space-between', marginTop: 6 }}>
              <span>Control Token: <b className="is-mono">{status.accessToken}</b></span>
              <Button small onClick={() => copy(status.accessToken!, 'Control token')}>Copy Token</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </DialogFrame>
  );
}

export function openWebMonitorDialog(): Promise<void> {
  return openDialog<void>((api) => <WebMonitorBody close={() => api.close()} />).then(() => undefined);
}
