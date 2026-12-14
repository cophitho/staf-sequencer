// View > Customize Toolbars/Menus (Task 3): add, remove and reorder toolbar buttons and menu items, and
// choose what Lock UI Configuration locks. Saved to settings on OK.
import { useMemo, useState } from 'react';
import { COMMANDS, DEFAULT_MENUS, DEFAULT_TOOLBAR, effectiveMenus, type MenuEntry, type MenuId } from '../../shared/commands';
import { Icon } from './icons';
import { Dialog, showModal } from './overlays';
import { saveSetting, useShell, type LockState } from './store';

type Tab = 'toolbar' | 'menus' | 'lock';

export function openCustomize(tab: Tab = 'toolbar'): void {
  void showModal<void>((close) => <CustomizeDialog initialTab={tab} close={() => close()} />);
}

const entryLabel = (e: MenuEntry) => (e.kind === 'sep' ? '──────' : e.kind === 'sub' ? `${e.label} ▸` : COMMANDS[e.id]?.label ?? e.id);

function move<T>(list: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

function CustomizeDialog(props: { initialTab: Tab; close(): void }) {
  const st = useShell.getState();
  const [tab, setTab] = useState<Tab>(props.initialTab);
  const [toolbar, setToolbar] = useState<string[]>(st.toolbar);
  const [menus, setMenus] = useState<Record<MenuId, MenuEntry[]>>(() =>
    Object.fromEntries(effectiveMenus(st.menus).map((m) => [m.id, m.items])) as Record<MenuId, MenuEntry[]>);
  const [lock, setLock] = useState<LockState>(st.lock);
  const [menuId, setMenuId] = useState<MenuId>('file');
  const [sel, setSel] = useState(0);
  const [filter, setFilter] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const all = useMemo(() => Object.values(COMMANDS).filter((c) => `${c.id} ${c.label}`.toLowerCase().includes(filter.toLowerCase())), [filter]);
  const toolbarLocked = st.lock.toolbars;
  const menusLocked = st.lock.menus;

  const ok = () => {
    if (!toolbarLocked) { useShell.setState({ toolbar }); saveSetting('toolbar', toolbar); }
    if (!menusLocked) {
      // Store only menus that differ from the defaults.
      const custom: Partial<Record<MenuId, MenuEntry[]>> = {};
      for (const m of DEFAULT_MENUS) if (JSON.stringify(menus[m.id]) !== JSON.stringify(m.items)) custom[m.id] = menus[m.id];
      useShell.setState({ menus: custom });
      saveSetting('menus', custom);
    }
    useShell.setState({ lock });
    saveSetting('lock', lock);
    props.close();
  };

  const list = tab === 'toolbar' ? toolbar.map((id) => (id === '|' ? '──────' : COMMANDS[id]?.label ?? id)) : menus[menuId].map(entryLabel);
  const setList = (f: (l: (string | MenuEntry)[]) => (string | MenuEntry)[]) => {
    if (tab === 'toolbar') setToolbar(f(toolbar) as string[]);
    else setMenus({ ...menus, [menuId]: f(menus[menuId]) as MenuEntry[] });
  };
  const locked = tab === 'toolbar' ? toolbarLocked : menusLocked;

  return (
    <Dialog title="Customize" wide onCancel={props.close} testId="sq-customize"
      buttons={<><button type="button" className="sq-btn is-primary" data-testid="sq-customize-ok" onClick={ok}>OK</button>
        <button type="button" className="sq-btn" onClick={props.close}>Cancel</button></>}>
      <div className="sq-tabs-row">
        {(['toolbar', 'menus', 'lock'] as Tab[]).map((t) => (
          <button key={t} type="button" className={t === tab ? 'sq-tabbtn is-active' : 'sq-tabbtn'} data-testid={`sq-customize-tab-${t}`}
            onClick={() => { setTab(t); setSel(0); }}>{t === 'toolbar' ? 'Toolbar' : t === 'menus' ? 'Menus' : 'Lock'}</button>
        ))}
      </div>
      {tab === 'lock' ? (
        <div className="sq-customize-lock">
          <p>Lock UI Configuration disables these changes:</p>
          {(['toolbars', 'menus', 'panes'] as (keyof LockState)[]).map((k) => (
            <label key={k} className="sq-check"><input type="checkbox" checked={lock[k]} data-testid={`sq-lock-${k}`}
              onChange={(e) => setLock({ ...lock, [k]: e.target.checked })} /> Lock {k === 'panes' ? 'pane docking' : k}</label>
          ))}
        </div>
      ) : (
        <div className="sq-customize">
          <div className="sq-customize-col">
            {tab === 'menus' ? (
              <select className="sq-input" value={menuId} onChange={(e) => { setMenuId(e.target.value as MenuId); setSel(0); }} data-testid="sq-customize-menu">
                {DEFAULT_MENUS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            ) : <div className="sq-customize-caption">Toolbar buttons</div>}
            <div className="sq-listbox" role="listbox" data-testid="sq-customize-current">
              {list.map((l, i) => (
                <div key={i} role="option" aria-selected={i === sel} className={i === sel ? 'sq-listrow is-selected' : 'sq-listrow'} onClick={() => setSel(i)}>{l}</div>
              ))}
            </div>
            <div className="sq-btnrow">
              <button type="button" className="sq-btn" disabled={locked} onClick={() => { setList((l) => move(l, sel, -1)); setSel(Math.max(0, sel - 1)); }}><Icon name="chevronUp" size={12} /> Up</button>
              <button type="button" className="sq-btn" disabled={locked} onClick={() => { setList((l) => move(l, sel, 1)); setSel(Math.min(list.length - 1, sel + 1)); }}><Icon name="chevronDown" size={12} /> Down</button>
              <button type="button" className="sq-btn" disabled={locked || !list.length} data-testid="sq-customize-remove" onClick={() => setList((l) => l.filter((_, i) => i !== sel))}>Remove</button>
              <button type="button" className="sq-btn" disabled={locked} onClick={() => setList((l) => { const o = [...l]; o.splice(sel + 1, 0, tab === 'toolbar' ? '|' : { kind: 'sep' }); return o; })}>Separator</button>
              <button type="button" className="sq-btn" disabled={locked} onClick={() => (tab === 'toolbar' ? setToolbar(DEFAULT_TOOLBAR) : setMenus({ ...menus, [menuId]: DEFAULT_MENUS.find((m) => m.id === menuId)!.items }))}>Reset</button>
            </div>
          </div>
          <div className="sq-customize-col">
            <input className="sq-input" placeholder="Filter commands" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <div className="sq-listbox" role="listbox" data-testid="sq-customize-all">
              {all.map((c) => (
                <div key={c.id} role="option" aria-selected={pick === c.id} data-testid={`sq-customize-cmd-${c.id}`}
                  className={pick === c.id ? 'sq-listrow is-selected' : 'sq-listrow'} onClick={() => setPick(c.id)}>
                  <Icon name={c.icon ?? 'dot'} size={14} /> {c.label} <span className="sq-muted">{c.id}</span>
                </div>
              ))}
            </div>
            <div className="sq-btnrow">
              <button type="button" className="sq-btn" disabled={locked || !pick} data-testid="sq-customize-add"
                onClick={() => pick && setList((l) => { const o = [...l]; o.splice(Math.min(sel + 1, o.length), 0, tab === 'toolbar' ? pick : { kind: 'cmd', id: pick }); return o; })}>Add</button>
            </div>
            {locked ? <p className="sq-muted">{tab === 'toolbar' ? 'Toolbars' : 'Menus'} are locked. Clear the lock on the Lock tab first.</p> : null}
          </div>
        </div>
      )}
    </Dialog>
  );
}
