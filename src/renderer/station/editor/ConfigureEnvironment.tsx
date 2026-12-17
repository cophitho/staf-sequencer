// Configure Environment dialog (Task 53), unified onto the shell modal system.
import { useEffect, useState } from 'react';
import type { EnvView } from '../../../shared/ipc/station';
import { Dialog } from '../../shell/overlays';
import '../../users/users.css';

type Key = 'CommonAppData' | 'Public' | 'LocalAppData';
const KEYS: Key[] = ['CommonAppData', 'Public', 'LocalAppData'];

export function ConfigureEnvironmentDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState<EnvView | null>(null);
  const [path, setPath] = useState('');
  const [loaded, setLoaded] = useState<EnvView | null>(null);
  const [vals, setVals] = useState<Partial<Record<Key, string>>>({});
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void window.sq.station.env().then((e) => { setCurrent(e); setPath(e.path); setLoaded(e); setVals(e.settings); });
  }, []);

  const isGlobal = !path || path === '<Global>';
  const load = async (p = path) => {
    if (!p || p === '<Global>') {
      const e = await window.sq.station.envLoad('');
      if (!('error' in e)) { setLoaded(e); setVals({}); setDirty(false); }
      return;
    }
    const e = await window.sq.station.envLoad(p);
    if ('error' in e) { setMsg(e.error); return; }
    setLoaded(e); setVals(e.settings); setDirty(false); setMsg('');
  };
  const save = async (as = false) => {
    let p = path;
    if (as || isGlobal) {
      const picked = await window.sq.station.envBrowse('saveFile');
      if (!picked) return;
      p = picked;
      setPath(p);
    }
    const r = await window.sq.station.envSave(p, vals);
    if (r.ok) { setDirty(false); setMsg('Saved.'); await load(p); } else setMsg(r.error ?? '');
  };
  const setEngine = async () => {
    const r = await window.sq.station.envSet(isGlobal ? '' : path);
    if (!r.ok) setMsg(r.error ?? '');
  };

  return (
    <Dialog
      title="Configure Environment"
      subtitle={`Running in: ${current?.name || '<Global>'}${current?.path ? ` (${current.path})` : ''}`}
      icon="gear"
      wide
      onCancel={onClose}
      testId="sq-configure-environment"
      buttons={
        <>
          <button type="button" className="sq-btn" disabled={!dirty} onClick={() => void load()}>Load</button>
          <button type="button" className="sq-btn" disabled={!dirty || isGlobal} onClick={() => void save(false)}>Save</button>
          <button type="button" className="sq-btn" onClick={() => void save(true)}>Save As...</button>
          <button type="button" className="sq-btn is-primary" disabled={dirty} onClick={() => void setEngine()}>Set Engine Environment</button>
          <button type="button" className="sq-btn" onClick={onClose}>Close</button>
        </>
      }
    >
      <label className="sq-form-row">
        <span>Environment Path</span>
        <span className="sq-login-pw-wrap">
          <input
            className="sq-input"
            list="sq-env-paths"
            value={path || '<Global>'}
            onChange={(e) => { setPath(e.target.value); setDirty(true); }}
          />
          <button
            type="button"
            className="sq-btn"
            onClick={async () => { const p = await window.sq.station.envBrowse('file'); if (p) { setPath(p); await load(p); } }}
          >
            Browse...
          </button>
        </span>
      </label>
      <datalist id="sq-env-paths"><option value="<Global>" />{current?.path && <option value={current.path} />}</datalist>
      <fieldset className="sq-env-fieldset" disabled={isGlobal}>
        <legend>Custom Directories</legend>
        {KEYS.map((k) => (
          <label key={k} className="sq-env-row">
            <span className="sq-check">
              <input
                type="checkbox"
                checked={vals[k] !== undefined}
                onChange={(e) => { setVals({ ...vals, [k]: e.target.checked ? (vals[k] ?? '') : undefined }); setDirty(true); }}
              />
              {k}
            </span>
            <input
              className="sq-input"
              value={vals[k] ?? ''}
              placeholder={loaded?.resolved[k] ?? ''}
              disabled={vals[k] === undefined}
              onChange={(e) => { setVals({ ...vals, [k]: e.target.value }); setDirty(true); }}
            />
            <button
              type="button"
              className="sq-btn"
              disabled={vals[k] === undefined}
              onClick={async () => { const p = await window.sq.station.envBrowse('folder'); if (p) { setVals({ ...vals, [k]: p }); setDirty(true); } }}
            >
              ...
            </button>
          </label>
        ))}
      </fieldset>
      {msg && <div className="um-note" role="status">{msg}</div>}
    </Dialog>
  );
}
