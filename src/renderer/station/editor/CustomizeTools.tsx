// Customize Tools Menu dialog (Task 53), per NI's Customize Tools Menu and Add Tools Menu Item dialogs.
import { useEffect, useState } from 'react';
import type { ToolItemType, ToolMenuItem } from '../../../shared/ipc/station';
import '../../users/users.css';

const TYPES: [ToolItemType, string][] = [['command', 'Command'], ['sequence', 'Sequence'], ['submenu', 'Submenu'], ['sequenceFile', 'Sequence File']];
const uid = () => `tool${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function CustomizeToolsDialog({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<ToolMenuItem[]>([]);
  const [path, setPath] = useState<number[]>([]); // the submenu we are in (Expand / Collapse)
  const [sel, setSel] = useState(-1);
  const [addType, setAddType] = useState<ToolItemType>('command');
  const [msg, setMsg] = useState('');
  useEffect(() => { void window.sq.station.toolsItems().then(setItems); }, []);
  const level = (list: ToolMenuItem[], p: number[]): ToolMenuItem[] => (p.length ? level(list[p[0]].items ?? [], p.slice(1)) : list);
  const update = (f: (l: ToolMenuItem[]) => void) => {
    const next = structuredClone(items);
    f(level(next, path));
    setItems(next);
  };
  const list = level(items, path);
  const cur = list[sel];
  const set = (patch: Partial<ToolMenuItem>) => update((l) => { Object.assign(l[sel], patch); });
  const save = async () => { const r = await window.sq.station.toolsSet(items); setMsg(r.ok ? 'Saved.' : r.error ?? ''); if (r.ok) onClose(); };
  return (
    <div className="sq-scrim">
      <div className="sq-dlg" role="dialog" aria-label="Customize Tools Menu" style={{ width: 620 }}>
        <h3>Customize Tools Menu {path.length ? `> ${path.map((i, d) => level(items, path.slice(0, d))[i].textExpr).join(' > ')}` : ''}</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <div className="um-list" style={{ width: 300, height: 180, border: '1px solid var(--border)' }}>
            {list.map((it, i) => (
              <div key={it.id} className={`um-item${i === sel ? ' sel' : ''}`} onClick={() => setSel(i)}>{it.separatorBefore ? '---- ' : ''}{it.textExpr} <span className="um-note">{TYPES.find((t) => t[0] === it.type)?.[1]}</span></div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <select value={addType} onChange={(e) => setAddType(e.target.value as ToolItemType)}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <button onClick={() => update((l) => { l.splice(Math.max(sel, 0), 0, { id: uid(), type: addType, textExpr: '"New Item"', items: addType === 'submenu' ? [] : undefined }); })}>Add</button>
            <button disabled={!cur} onClick={() => { update((l) => { l.splice(sel, 1); }); setSel(-1); }}>Remove</button>
            <button disabled={sel <= 0} onClick={() => { update((l) => { [l[sel - 1], l[sel]] = [l[sel], l[sel - 1]]; }); setSel(sel - 1); }}>Move Up</button>
            <button disabled={!cur || sel >= list.length - 1} onClick={() => { update((l) => { [l[sel + 1], l[sel]] = [l[sel], l[sel + 1]]; }); setSel(sel + 1); }}>Move Down</button>
            <button disabled={cur?.type !== 'submenu'} onClick={() => { setPath([...path, sel]); setSel(-1); }}>Expand</button>
            <button disabled={!path.length} onClick={() => { setSel(path[path.length - 1]); setPath(path.slice(0, -1)); }}>Collapse</button>
          </div>
        </div>
        {cur && (
          <div>
            <label className="row">Item Text Expression <input value={cur.textExpr} onChange={(e) => set({ textExpr: e.target.value })} /></label>
            <label><input type="checkbox" checked={!!cur.separatorBefore} onChange={(e) => set({ separatorBefore: e.target.checked })} /> Insert Separator Before Item</label>
            <label className="row">Hidden Expression <input value={cur.hiddenExpr ?? ''} onChange={(e) => set({ hiddenExpr: e.target.value })} /></label>
            {(cur.type === 'command' || cur.type === 'sequence') && <label className="row">Enable Expression <input value={cur.enableExpr ?? ''} onChange={(e) => set({ enableExpr: e.target.value })} /></label>}
            {cur.type === 'command' && <>
              <label className="row">Command <input value={cur.command ?? ''} onChange={(e) => set({ command: e.target.value })} /></label>
              <label className="row">Arguments <input value={cur.arguments ?? ''} onChange={(e) => set({ arguments: e.target.value })} /></label>
              <label><input type="checkbox" checked={!!cur.useArgumentsExpr} onChange={(e) => set({ useArgumentsExpr: e.target.checked })} /> Use Arguments Expression</label>
              <label className="row">Initial Directory <input value={cur.initialDirectory ?? ''} onChange={(e) => set({ initialDirectory: e.target.value })} /></label>
            </>}
            {(cur.type === 'sequence' || cur.type === 'sequenceFile') && <>
              <label className="row">Sequence File <input value={cur.sequenceFile ?? ''} onChange={(e) => set({ sequenceFile: e.target.value })} /></label>
              {cur.type === 'sequence' && <label className="row">Sequence <input value={cur.sequence ?? ''} onChange={(e) => set({ sequence: e.target.value })} /></label>}
              <label><input type="checkbox" checked={!!cur.editsSelectedFile} onChange={(e) => set({ editsSelectedFile: e.target.checked })} /> Edits Selected File</label>
            </>}
          </div>
        )}
        {msg && <div className="um-note" role="status">{msg}</div>}
        <div className="actions">
          <button onClick={async () => { const r = await window.sq.station.toolsRestore(); if (r.ok) setItems(await window.sq.station.toolsItems()); else setMsg(r.error ?? ''); }}>Restore Defaults</button>
          <button onClick={async () => { const r = await window.sq.station.toolsExport(); if (!r.ok && r.error) setMsg(r.error); }}>Export Items To File...</button>
          <button onClick={async () => { const r = await window.sq.station.toolsImport(); if (r.ok) setItems(await window.sq.station.toolsItems()); else if (r.error) setMsg(r.error); }}>Import...</button>
          <button onClick={onClose}>Cancel</button>
          <button onClick={save}>OK</button>
        </div>
      </div>
    </div>
  );
}
