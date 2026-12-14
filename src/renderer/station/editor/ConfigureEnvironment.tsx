// Configure Environment dialog (Task 53), per NI's Configure Environment Dialog Box: Environment Path
// (<Global> or a .tsenv), Save, Save As, Load, Custom Directories with check boxes, Set Engine Environment, Close.
import { useEffect, useState } from 'react';
import type { EnvView } from '../../../shared/ipc/station';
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
  useEffect(() => { void window.sq.station.env().then((e) => { setCurrent(e); setPath(e.path); setLoaded(e); setVals(e.settings); }); }, []);
  const isGlobal = !path || path === '<Global>';
  const load = async (p = path) => {
    if (!p || p === '<Global>') { const e = await window.sq.station.envLoad(''); if (!('error' in e)) { setLoaded(e); setVals({}); setDirty(false); } return; }
    const e = await window.sq.station.envLoad(p);
    if ('error' in e) { setMsg(e.error); return; }
    setLoaded(e); setVals(e.settings); setDirty(false); setMsg('');
  };
  const save = async (as = false) => {
    let p = path;
    if (as || isGlobal) { const picked = await window.sq.station.envBrowse('saveFile'); if (!picked) return; p = picked; setPath(p); }
    const r = await window.sq.station.envSave(p, vals);
    if (r.ok) { setDirty(false); setMsg('Saved.'); await load(p); } else setMsg(r.error ?? '');
  };
  const setEngine = async () => {
    const r = await window.sq.station.envSet(isGlobal ? '' : path);
    if (!r.ok) setMsg(r.error ?? '');
  };
  return (
    <div className="sq-scrim">
      <div className="sq-dlg" role="dialog" aria-label="Configure Environment" style={{ width: 560 }}>
        <h3>Configure Environment</h3>
        <div className="um-note">Running in: {current?.name ?? ''} {current?.path ? `(${current.path})` : ''}</div>
        <label>Environment Path
          <span style={{ display: 'flex', gap: 4 }}>
            <input list="sq-env-paths" style={{ flex: 1 }} value={path || '<Global>'} onChange={(e) => { setPath(e.target.value); setDirty(true); }} />
            <button onClick={async () => { const p = await window.sq.station.envBrowse('file'); if (p) { setPath(p); await load(p); } }}>Browse...</button>
          </span>
        </label>
        <datalist id="sq-env-paths"><option value="<Global>" />{current?.path && <option value={current.path} />}</datalist>
        <fieldset disabled={isGlobal}>
          <legend>Custom Directories</legend>
          {KEYS.map((k) => (
            <label key={k} className="row" style={{ display: 'grid', gridTemplateColumns: '140px 1fr auto', gap: 4, alignItems: 'center' }}>
              <span><input type="checkbox" checked={vals[k] !== undefined} onChange={(e) => { setVals({ ...vals, [k]: e.target.checked ? (vals[k] ?? '') : undefined }); setDirty(true); }} /> {k}</span>
              <input value={vals[k] ?? ''} placeholder={loaded?.resolved[k] ?? ''} disabled={vals[k] === undefined} onChange={(e) => { setVals({ ...vals, [k]: e.target.value }); setDirty(true); }} />
              <button disabled={vals[k] === undefined} onClick={async () => { const p = await window.sq.station.envBrowse('folder'); if (p) { setVals({ ...vals, [k]: p }); setDirty(true); } }}>...</button>
            </label>
          ))}
        </fieldset>
        {msg && <div className="um-note" role="status">{msg}</div>}
        <div className="actions">
          <button disabled={!dirty} onClick={() => load()}>Load</button>
          <button disabled={!dirty || isGlobal} onClick={() => save(false)}>Save</button>
          <button onClick={() => save(true)}>Save As...</button>
          <button disabled={dirty} onClick={setEngine}>Set Engine Environment</button>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
