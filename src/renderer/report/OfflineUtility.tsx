// Offline Results Processing Utility window (Task 51): watch folder, delete policy, log level, start/stop,
// process now, and the live log.
import { useEffect, useState } from 'react';
import type { OfflineStatus, OfflineUtilitySettings } from '../../results/offline';
import { notify } from '../shell/store';
import { loadResultsSettings } from './settings';
import { Browse, Field, Num, Select } from './ui';
import './report.css';

export function OfflineUtility() {
  const [s, setS] = useState<OfflineUtilitySettings | null>(null);
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [log, setLog] = useState<string[]>([]);
  useEffect(() => {
    void loadResultsSettings().then((v) => v && setS(v.offlineUtility));
    void window.sq.results.offlineStatus().then(setStatus);
    return window.sq.results.onOfflineEvent((e) => {
      if (e.t === 'status') setStatus(e.status);
      else if (e.t === 'log') setLog((l) => [...l.slice(-499), `[${e.level}] ${e.message}`]);
      else if (e.t === 'report') setLog((l) => [...l.slice(-499), `[Info] Report: ${e.path}`]);
      else if (e.t === 'error') setLog((l) => [...l.slice(-499), `[Error] ${e.message}`]);
    });
  }, []);
  if (!s) return <div className="sq-pane-empty">Loading.</div>;
  const set = (p: Partial<OfflineUtilitySettings>) => setS({ ...s, ...p });
  const apply = async () => { const r = await window.sq.results.offlineSettings(s); if (!r.ok) notify(r.error ?? 'Could not save.'); };
  const toggle = async () => {
    await apply();
    const r = status?.watching ? await window.sq.results.offlineStop() : await window.sq.results.offlineStart();
    if (!r.ok) notify(r.error ?? 'Could not change the utility state.');
    setStatus(await window.sq.results.offlineStatus());
  };
  const now = async () => { await apply(); const r = await window.sq.results.offlineProcess(); if ('error' in r) notify(r.error); };
  return (
    <div className="sqr-window" data-testid="offline-utility">
      <div className="sqr-window-bar">
        <button type="button" className="sq-btn is-primary" onClick={() => void toggle()}>{status?.watching ? 'Stop Watching' : 'Start Watching'}</button>
        <button type="button" className="sq-btn" onClick={() => void now()}>Process Now</button>
        <button type="button" className="sq-btn" onClick={() => void apply()}>Apply Settings</button>
        <span className="sq-muted">{status ? `${status.watching ? 'Watching' : 'Stopped'}. Processed ${status.processed}, failed ${status.failed}, queued ${status.queue.length}.` : ''}</span>
      </div>
      <div className="sqr-log">
        <div className="sqr-form">
          <Field label="Watch Folder"><Browse value={s.watchDir} onChange={(watchDir) => set({ watchDir })} /></Field>
          <Field label="Processed Files Folder"><Browse value={s.outboxDir} onChange={(outboxDir) => set({ outboxDir })} /></Field>
          <Field label="Delete Processed Files"><div className="sqr-row">
            <Select value={s.deleteProcessed.mode} options={[{ id: 'never', label: 'Never' }, { id: 'immediately', label: 'Immediately' }, { id: 'olderThanDays', label: 'When older than (days)' }, { id: 'moreThanFiles', label: 'When more than (files)' }]}
              onChange={(mode) => set({ deleteProcessed: { ...s.deleteProcessed, mode } })} />
            {s.deleteProcessed.mode === 'olderThanDays' ? <Num value={s.deleteProcessed.days} min={1} onChange={(days) => set({ deleteProcessed: { ...s.deleteProcessed, days } })} /> : null}
            {s.deleteProcessed.mode === 'moreThanFiles' ? <Num value={s.deleteProcessed.files} min={1} onChange={(files) => set({ deleteProcessed: { ...s.deleteProcessed, files } })} /> : null}
          </div></Field>
          <Field label="Files Processed at Once"><Num value={s.filesSimultaneously} min={1} onChange={(filesSimultaneously) => set({ filesSimultaneously })} /></Field>
          <Field label="Log Level"><Select value={s.minLogLevel} options={(['Disable', 'Debug', 'Info', 'Warning', 'Error', 'Fatal'] as const).map((l) => ({ id: l, label: l }))} onChange={(minLogLevel) => set({ minLogLevel })} /></Field>
          <Field label="Log File"><Browse value={s.logFile} onChange={(logFile) => set({ logFile })} kind="saveFile" /></Field>
        </div>
        <div>{log.map((l, i) => <div key={i}>{l}</div>)}</div>
      </div>
    </div>
  );
}
