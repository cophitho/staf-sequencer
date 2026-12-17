// Shell overlays: modal dialogs, context menus and the toast. One host renders them all above the dock.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Icon } from './icons';
import { useShell } from './store';

// ---- modal dialogs ----

interface ModalEntry { id: number; render: (close: (v?: unknown) => void) => ReactNode; resolve(v: unknown): void }
const useModals = create<{ list: ModalEntry[] }>(() => ({ list: [] }));
let modalId = 0;

/** Shows a modal; resolves with what the dialog passes to close(). */
export function showModal<T>(render: (close: (v?: T) => void) => ReactNode): Promise<T | undefined> {
  return new Promise((resolve) => {
    const id = ++modalId;
    const entry: ModalEntry = { id, render: render as ModalEntry['render'], resolve: resolve as (v: unknown) => void };
    useModals.setState((s) => ({ list: [...s.list, entry] }));
  });
}

function closeModal(id: number, v?: unknown) {
  const e = useModals.getState().list.find((m) => m.id === id);
  useModals.setState((s) => ({ list: s.list.filter((m) => m.id !== id) }));
  e?.resolve(v);
}

export function Dialog(props: {
  title: string; subtitle?: string; icon?: import('./icons').IconName; children: ReactNode; buttons: ReactNode; onCancel(): void; testId?: string; wide?: boolean;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const all = document.querySelectorAll('.sq-modal, .sqe-dialog');
      if (all.length && modalRef.current && all[all.length - 1] !== modalRef.current) return;
      e.stopPropagation();
      props.onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div ref={modalRef} className={props.wide ? 'sq-modal is-wide' : 'sq-modal'} role="dialog" aria-label={props.title} data-testid={props.testId}>
      <div className="sq-modal-head">
        {props.icon ? <span className="sq-modal-icon"><Icon name={props.icon} size={18} /></span> : null}
        <div className="sq-modal-titles">
          <div className="sq-modal-title">{props.title}</div>
          {props.subtitle ? <div className="sq-modal-sub">{props.subtitle}</div> : null}
        </div>
        <button type="button" className="sq-modal-close" aria-label="Close" title="Close (Esc)" onClick={props.onCancel}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="sq-modal-body">{props.children}</div>
      <div className="sq-modal-buttons">{props.buttons}</div>
    </div>
  );
}

/** Asks for a line of text (names). Resolves to undefined on Cancel. */
export function promptText(title: string, label: string, initial = '', validate?: (v: string) => string | undefined): Promise<string | undefined> {
  return showModal<string>((close) => <PromptBody title={title} label={label} initial={initial} validate={validate} close={close} />);
}

function PromptBody(p: { title: string; label: string; initial: string; validate?: (v: string) => string | undefined; close(v?: string): void }) {
  const [v, setV] = useState(p.initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  const error = p.validate?.(v.trim());
  const ok = () => { if (!error && v.trim()) p.close(v.trim()); };
  return (
    <Dialog title={p.title} onCancel={() => p.close()} testId="sq-prompt"
      buttons={<><button type="button" className="sq-btn is-primary" disabled={!!error || !v.trim()} onClick={ok}>OK</button>
        <button type="button" className="sq-btn" onClick={() => p.close()}>Cancel</button></>}>
      <label className="sq-form-row"><span>{p.label}</span>
        <input ref={ref} className="sq-input" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} />
      </label>
      {error ? <div className="sq-form-error">{error}</div> : null}
    </Dialog>
  );
}

/** Yes/No/Cancel for unsaved changes. */
export function askSave(name: string): Promise<'save' | 'discard' | 'cancel'> {
  return showModal<'save' | 'discard' | 'cancel'>((close) => (
    <Dialog title="STAF Sequencer" onCancel={() => close('cancel')} testId="sq-ask-save"
      buttons={<>
        <button type="button" className="sq-btn is-primary" onClick={() => close('save')}>Save</button>
        <button type="button" className="sq-btn" onClick={() => close('discard')}>Don't Save</button>
        <button type="button" className="sq-btn" onClick={() => close('cancel')}>Cancel</button>
      </>}>
      <p>Save the changes to {name}?</p>
    </Dialog>
  )).then((v) => v ?? 'cancel');
}

/** A message with OK. */
export function showMessage(title: string, body: ReactNode): Promise<void> {
  return showModal<void>((close) => (
    <Dialog title={title} onCancel={() => close()} buttons={<button type="button" className="sq-btn is-primary" onClick={() => close()}>OK</button>}>
      {body}
    </Dialog>
  )).then(() => undefined);
}

// ---- context menus ----

export type MenuItem =
  | { label: string; onClick?(): void; disabled?: string | boolean; icon?: string; accel?: string; checked?: boolean; testId?: string; items?: MenuItem[] }
  | 'separator';

interface CtxState { x: number; y: number; items: MenuItem[] }
const useCtx = create<{ menu: CtxState | null }>(() => ({ menu: null }));

/** Opens a context menu at the mouse position. */
export function showContextMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]): void {
  e.preventDefault();
  e.stopPropagation();
  useCtx.setState({ menu: { x: e.clientX, y: e.clientY, items } });
}
export function closeContextMenu(): void {
  useCtx.setState({ menu: null });
}

export function MenuList(props: { items: MenuItem[]; onDone(): void; className?: string; testId?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className={props.className ?? 'sq-menu'} role="menu" data-testid={props.testId} onMouseDown={(e) => e.stopPropagation()}>
      {props.items.map((it, i) => {
        if (it === 'separator') return <div key={i} className="sq-menu-sep" role="separator" />;
        const disabled = !!it.disabled;
        const reason = typeof it.disabled === 'string' ? it.disabled : undefined;
        return (
          <div key={i} className="sq-menu-entry" onMouseEnter={() => setOpen(it.items ? i : null)}>
            <button
              type="button"
              role="menuitem"
              className={disabled ? 'sq-menu-item is-disabled' : 'sq-menu-item'}
              aria-disabled={disabled}
              title={reason}
              data-testid={it.testId}
              onClick={() => {
                if (disabled || it.items) return;
                props.onDone();
                it.onClick?.();
              }}
            >
              <span className="sq-menu-check">{it.checked ? <Icon name="statusDone" size={12} /> : it.icon ? <Icon name={it.icon} size={14} /> : null}</span>
              <span className="sq-menu-label">{it.label}</span>
              <span className="sq-menu-accel">{it.accel}</span>
              <span className="sq-menu-arrow">{it.items ? <Icon name="chevronRight" size={12} /> : null}</span>
            </button>
            {it.items && open === i && !disabled ? <MenuList items={it.items} onDone={props.onDone} className="sq-menu is-sub" /> : null}
          </div>
        );
      })}
    </div>
  );
}

function ContextMenuHost() {
  const menu = useCtx((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!menu || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(menu.x, window.innerWidth - r.width - 4), y: Math.min(menu.y, window.innerHeight - r.height - 4) });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = () => closeContextMenu();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', onKey); };
  }, [menu]);
  if (!menu) return null;
  return (
    <div ref={ref} className="sq-ctx" style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}>
      <MenuList items={menu.items} onDone={closeContextMenu} testId="sq-context-menu" />
    </div>
  );
}

function Toast() {
  const toast = useShell((s) => s.toast);
  if (!toast) return null;
  return <div key={toast.id} className="sq-toast" role="status" data-testid="sq-toast">{toast.text}</div>;
}

export function OverlayHost() {
  const list = useModals((s) => s.list);
  return (
    <>
      {list.map((m) => <div key={m.id} className="sq-scrim">{m.render((v) => closeModal(m.id, v))}</div>)}
      <ContextMenuHost />
      <Toast />
    </>
  );
}
