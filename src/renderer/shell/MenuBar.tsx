// The 39px renderer menu bar (Windows and Linux; macOS uses the native menu unless SQ_RENDERER_MENU=1).
// Items are computed when a menu opens, so enabled state and reasons are always current.
import { useEffect, useRef, useState } from 'react';
import { useCurrent } from '../store/docs';
import { currentMenus, toMenuItems } from './menuModel';
import { MenuList } from './overlays';
import { useShell } from './store';

export function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const platform = useShell((s) => s.platform);
  useShell((s) => s.menus);
  const { info } = useCurrent();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);
  const menus = currentMenus();
  return (
    <div className="sq-menubar" ref={ref} role="menubar" data-testid="sq-menubar" data-parity="menuBar">
      {menus.map((m) => (
        <div key={m.id} className="sq-menubar-entry">
          <button
            type="button"
            role="menuitem"
            className={open === m.id ? 'sq-menubar-item is-open' : 'sq-menubar-item'}
            data-testid={`sq-menu-${m.id}`}
            onMouseDown={(e) => { e.stopPropagation(); setOpen(open === m.id ? null : m.id); }}
            onMouseEnter={() => { if (open && open !== m.id) setOpen(m.id); }}
          >
            {m.label}
          </button>
          {open === m.id ? (
            <MenuList items={toMenuItems(m.items, platform, info?.name)} onDone={() => setOpen(null)} className="sq-menu is-drop" testId={`sq-menu-list-${m.id}`} />
          ) : null}
        </div>
      ))}
    </div>
  );
}
