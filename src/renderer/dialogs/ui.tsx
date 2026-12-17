// Small UI kit for the editor panes and dialogs (Tasks 43-47). Styling lives in editor.css and uses
// theme tokens only. Inputs commit on blur or Enter, so one edit is one undo entry, not one per keystroke.
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

export interface TabDef { id: string; label: string; disabled?: string }

export function Tabs(props: { tabs: TabDef[]; active: string; onChange(id: string): void; className?: string }) {
  return (
    <div className={cx('sqe-tabs', props.className)} role="tablist">
      {props.tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={t.id === props.active}
          className={cx('sqe-tab', t.id === props.active && 'is-active')}
          disabled={!!t.disabled}
          title={t.disabled}
          onClick={() => props.onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Field(props: { label: string; children: ReactNode; hint?: ReactNode; wide?: boolean }) {
  return (
    <label className={cx('sqe-field', props.wide && 'is-wide')}>
      <span className="sqe-field-label">{props.label}</span>
      <span className="sqe-field-body">
        {props.children}
        {props.hint ? <span className="sqe-field-hint">{props.hint}</span> : null}
      </span>
    </label>
  );
}

/** A text input that commits on blur or Enter and reverts on Escape. */
export function CommitInput(props: {
  value: string;
  onCommit(v: string): void;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  className?: string;
  ariaLabel?: string;
  onChangeLive?(v: string): void;
  multiline?: boolean;
}) {
  const [draft, setDraft] = useState(props.value);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(props.value); }, [props.value]);
  const commit = () => { if (draft !== props.value) props.onCommit(draft); };
  const common = {
    className: cx('sqe-input', props.mono && 'is-mono', props.className),
    value: draft,
    placeholder: props.placeholder,
    disabled: props.disabled,
    'aria-label': props.ariaLabel,
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; commit(); },
  };
  if (props.multiline)
    return (
      <textarea
        {...common}
        rows={3}
        onChange={(e) => { setDraft(e.target.value); props.onChangeLive?.(e.target.value); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setDraft(props.value); }}
      />
    );
  return (
    <input
      {...common}
      onChange={(e) => { setDraft(e.target.value); props.onChangeLive?.(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') setDraft(props.value);
      }}
    />
  );
}

export function NumberInput(props: { value: number; onCommit(v: number): void; disabled?: boolean; min?: number; ariaLabel?: string }) {
  return (
    <CommitInput
      value={String(props.value)}
      disabled={props.disabled}
      ariaLabel={props.ariaLabel}
      className="is-num"
      onCommit={(v) => {
        const n = Number(v);
        if (Number.isFinite(n) && (props.min === undefined || n >= props.min)) props.onCommit(n);
      }}
    />
  );
}

export function Check(props: { label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean | string }) {
  return (
    <label className={cx('sqe-check', props.disabled && 'is-disabled')} title={typeof props.disabled === 'string' ? props.disabled : undefined}>
      <input type="checkbox" checked={props.checked} disabled={!!props.disabled} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

export interface Option<T extends string> { value: T; label: string }

export function Select<T extends string>(props: { value: T; options: Option<T>[]; onChange(v: T): void; disabled?: boolean; ariaLabel?: string }) {
  const known = props.options.some((o) => o.value === props.value);
  return (
    <select className="sqe-select" value={props.value} disabled={props.disabled} aria-label={props.ariaLabel} onChange={(e) => props.onChange(e.target.value as T)}>
      {!known ? <option value={props.value}>{props.value || '(none)'}</option> : null}
      {props.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Button(props: { children: ReactNode; onClick(): void; disabled?: boolean | string; primary?: boolean; title?: string; small?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      className={cx('sqe-btn', props.primary && 'is-primary', props.small && 'is-small')}
      disabled={!!props.disabled}
      title={typeof props.disabled === 'string' ? props.disabled : props.title}
      data-testid={props.testId}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <div className="sqe-empty">{props.children}</div>;
}

export function PaneTitle(props: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="sqe-pane-title">
      <span className="sqe-pane-title-text">{props.children}</span>
      {props.actions ? <span className="sqe-pane-title-actions">{props.actions}</span> : null}
    </div>
  );
}

// ---- context menu --------------------------------------------------------------------------------

export type MenuItem =
  | { label: string; onClick(): void; disabled?: string | false; checked?: boolean }
  | { separator: true }
  | { label: string; submenu: MenuItem[] };

interface MenuState { x: number; y: number; items: MenuItem[] }
let setMenuGlobal: ((m: MenuState | null) => void) | null = null;

/** Opens a context menu at the mouse position. Requires <ContextMenuHost/> mounted (the dialog host does it). */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[]): void {
  e.preventDefault();
  setMenuGlobal?.({ x: e.clientX, y: e.clientY, items });
}

export function ContextMenuHost() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  useEffect(() => {
    setMenuGlobal = setMenu;
    const close = () => setMenu(null);
    window.addEventListener('blur', close);
    return () => { setMenuGlobal = null; window.removeEventListener('blur', close); };
  }, []);
  if (!menu) return null;
  return (
    <div className="sqe-menu-scrim" onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
      <MenuList items={menu.items} x={menu.x} y={menu.y} close={() => setMenu(null)} />
    </div>
  );
}

function MenuList(props: { items: MenuItem[]; x?: number; y?: number; close(): void }) {
  const [open, setOpen] = useState<number | null>(null);
  // Top-level menus are placed at the mouse, kept on screen; submenus are placed by CSS beside their item.
  const style = props.x === undefined ? undefined : {
    left: Math.max(0, Math.min(props.x, window.innerWidth - 260)),
    top: Math.max(0, Math.min(props.y ?? 0, window.innerHeight - 24 * props.items.length - 12)),
  };
  return (
    <div className={cx('sqe-menu', props.x !== undefined && props.x > window.innerWidth - 520 && 'opens-left')} role="menu" style={style} onMouseDown={(e) => e.stopPropagation()}>
      {props.items.map((it, i) => {
        if ('separator' in it) return <div key={i} className="sqe-menu-sep" />;
        if ('submenu' in it)
          return (
            <div key={i} className="sqe-menu-item has-sub" onMouseEnter={() => setOpen(i)}>
              {it.label}
              {open === i ? <MenuList items={it.submenu} close={props.close} /> : null}
            </div>
          );
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={cx('sqe-menu-item', it.checked && 'is-checked')}
            disabled={!!it.disabled}
            title={it.disabled || undefined}
            onMouseEnter={() => setOpen(null)}
            onClick={() => { props.close(); it.onClick(); }}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

// ---- simple data grid ----------------------------------------------------------------------------

export interface Column<R> { id: string; label: string; width?: string; render(row: R, index: number): ReactNode }

export function Grid<R>(props: {
  columns: Column<R>[];
  rows: R[];
  rowKey(row: R, i: number): string;
  selected?: string | null;
  onSelect?(key: string, row: R): void;
  onContextMenu?(e: React.MouseEvent, row: R | null, index: number): void;
  onDoubleClick?(row: R): void;
  empty?: ReactNode;
}) {
  const template = props.columns.map((c) => c.width ?? '1fr').join(' ');
  return (
    <div className="sqe-grid" role="grid" onContextMenu={(e) => { if (e.target === e.currentTarget) props.onContextMenu?.(e, null, -1); }}>
      <div className="sqe-grid-head" style={{ gridTemplateColumns: template }}>
        {props.columns.map((c) => <div key={c.id} className="sqe-grid-h">{c.label}</div>)}
      </div>
      {props.rows.map((r, i) => {
        const key = props.rowKey(r, i);
        return (
          <div
            key={key}
            role="row"
            className={cx('sqe-grid-row', props.selected === key && 'is-selected')}
            style={{ gridTemplateColumns: template }}
            onClick={() => props.onSelect?.(key, r)}
            onDoubleClick={() => props.onDoubleClick?.(r)}
            onContextMenu={(e) => { props.onSelect?.(key, r); props.onContextMenu?.(e, r, i); }}
          >
            {props.columns.map((c) => <div key={c.id} className="sqe-grid-c">{c.render(r, i)}</div>)}
          </div>
        );
      })}
      {props.rows.length === 0 && props.empty ? <div className="sqe-grid-empty">{props.empty}</div> : null}
    </div>
  );
}

/** A two-column list of section names, used by the Properties tab and the multi-tab dialogs. */
export function SideNav(props: { items: TabDef[]; active: string; onChange(id: string): void }) {
  return (
    <div className="sqe-sidenav" role="tablist" aria-orientation="vertical">
      {props.items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === props.active}
          className={cx('sqe-sidenav-item', t.id === props.active && 'is-active')}
          disabled={!!t.disabled}
          title={t.disabled}
          onClick={() => props.onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
