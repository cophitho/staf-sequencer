// Station Configuration Bundle Transfer: imports/exports StationGlobals.ini, TestExec.ini, and SearchDirectories.cfg
// in TestStand-compatible Cfg layout for bench migration.
import { useState } from 'react';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

function StationConfigTransferBody({ close }: { close(): void }) {
  const [status, setStatus] = useState<string>('');
  const [details, setDetails] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const doImport = async () => {
    setBusy(true); setError(null); setStatus(''); setDetails([]);
    try {
      const r = await window.sq.editor.station.importCfg();
      if (!r) return;
      if (!r.ok) { setError(r.error ?? 'Import failed.'); return; }
      setStatus(`Imported ${r.found?.length ?? 0} station config file(s) and applied settings.`);
      setDetails([...(r.found ?? []), ...(r.warnings ?? []).map((w) => `Warning: ${w}`)]);
    } finally {
      setBusy(false);
    }
  };

  const doExport = async () => {
    setBusy(true); setError(null); setStatus(''); setDetails([]);
    try {
      const r = await window.sq.editor.station.exportCfg();
      if (!r) return;
      if (!r.ok) { setError(r.error ?? 'Export failed.'); return; }
      setStatus(`Exported ${r.files?.length ?? 0} TestStand-compatible Cfg file(s).`);
      setDetails(r.files ?? []);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogFrame
      title="Station Config Bundle (TestStand Cfg)"
      subtitle="Import or export StationGlobals.ini, TestExec.ini, and SearchDirectories.cfg."
      wide
      testId="station-cfg-transfer"
      onCancel={close}
    >
      <div className="sqe-dialog-cols">
        <div className="sqe-group-box">
          <strong>Import from TestStand / STAF Bench</strong>
          <p className="sqe-muted">Reads StationGlobals.ini, TestExec.ini, and SearchDirectories.cfg from a selected Cfg directory and merges them into this station.</p>
          <Button disabled={busy} onClick={() => void doImport()}>Import Cfg Folder...</Button>
        </div>
        <div className="sqe-group-box">
          <strong>Export Portable Station Cfg</strong>
          <p className="sqe-muted">Writes this station's StationGlobals, options, model path, and Search Directories in standard NI-compatible INI/Cfg files.</p>
          <Button disabled={busy} onClick={() => void doExport()}>Export Cfg Folder...</Button>
        </div>
      </div>

      {error && <div className="sqe-banner is-error">{error}</div>}
      {status && <div className="sqe-banner">{status}</div>}
      {details.length > 0 && (
        <ul className="sqe-dir-list">
          {details.map((d, i) => <li key={i}>{d}</li>)}
        </ul>
      )}
    </DialogFrame>
  );
}

export function openStationConfigTransfer(): Promise<void> {
  return openDialog<void>((api) => <StationConfigTransferBody close={() => api.close()} />).then(() => undefined);
}
