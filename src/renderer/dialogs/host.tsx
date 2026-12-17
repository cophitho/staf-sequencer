// Dialog host: modal dialogs and context menus for every editor lane. It mounts itself into document.body
// so it does not depend on the docking shell. openDialog() resolves with the dialog's result.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';
import { Icon, type IconName } from '../shell/icons';
import { Button, ContextMenuHost, cx } from './ui';

export interface DialogApi<T> { close(result?: T): void }
type Render = (api: DialogApi<unknown>) => ReactNode;

interface Open { id: number; render: Render; resolve(v: unknown): void }
interface HostState { open: Open[] }
const useHost = create<HostState>(() => ({ open: [] }));
let nextId = 0;

/** Shows a dialog. The promise resolves with whatever the dialog passes to close(), or undefined. */
export function openDialog<T>(render: (api: DialogApi<T>) => ReactNode): Promise<T | undefined> {
  return new Promise((resolve) => {
    const id = ++nextId;
    useHost.setState((s) => ({ open: [...s.open, { id, render: render as Render, resolve: resolve as (v: unknown) => void }] }));
  });
}

function closeDialog(id: number, result?: unknown): void {
  const d = useHost.getState().open.find((o) => o.id === id);
  useHost.setState((s) => ({ open: s.open.filter((o) => o.id !== id) }));
  d?.resolve(result);
}

export function openDialogCount(): number {
  return useHost.getState().open.length;
}

function DialogHost() {
  const open = useHost((s) => s.open);
  return (
    <>
      {open.map((d) => <div key={d.id} className="sqe-dialog-scrim sq-scrim">{d.render({ close: (r) => closeDialog(d.id, r) })}</div>)}
      <ContextMenuHost />
    </>
  );
}

let mounted = false;
export function mountDialogHost(): void {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  const el = document.createElement('div');
  el.id = 'sqe-dialog-host';
  document.body.appendChild(el);
  createRoot(el).render(<DialogHost />);
}

/** Standard dialog frame: title, body, and OK / Cancel (or custom) buttons. Escape cancels. */
export function DialogFrame(props: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  children: ReactNode;
  onOk?(): void;
  onCancel(): void;
  okLabel?: string;
  okDisabled?: boolean | string;
  extraButtons?: ReactNode;
  wide?: boolean;
  tall?: boolean;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const all = document.querySelectorAll('.sq-modal, .sqe-dialog');
      if (all.length && ref.current && all[all.length - 1] !== ref.current) return;
      e.stopPropagation();
      props.onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div ref={ref} className={cx('sqe-dialog', props.wide && 'is-wide', props.tall && 'is-tall')} role="dialog" aria-label={props.title} data-testid={props.testId}>
      <div className="sqe-dialog-head">
        {props.icon ? <span className="sq-modal-icon"><Icon name={props.icon} size={18} /></span> : null}
        <div className="sq-modal-titles">
          <div className="sqe-dialog-title">{props.title}</div>
          {props.subtitle ? <div className="sq-modal-sub">{props.subtitle}</div> : null}
        </div>
        <button type="button" className="sq-modal-close" aria-label="Close" title="Close (Esc)" onClick={props.onCancel}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="sqe-dialog-body">{props.children}</div>
      <div className="sqe-dialog-foot">
        <span className="sqe-dialog-foot-extra">{props.extraButtons}</span>
        {props.onOk ? <Button primary onClick={props.onOk} disabled={props.okDisabled}>{props.okLabel ?? 'OK'}</Button> : null}
        <Button onClick={props.onCancel}>{props.onOk ? 'Cancel' : 'Close'}</Button>
      </div>
    </div>
  );
}

/** A yes/no prompt. */
export function confirmDialog(title: string, message: string, okLabel = 'OK'): Promise<boolean> {
  return openDialog<boolean>((api) => (
    <DialogFrame title={title} okLabel={okLabel} onOk={() => api.close(true)} onCancel={() => api.close(false)}>
      <p className="sqe-dialog-text">{message}</p>
    </DialogFrame>
  )).then((r) => r === true);
}

/** A one-line text prompt. Resolves with the text, or undefined on cancel. */
export function promptDialog(title: string, label: string, initial = '', validate?: (v: string) => string | null): Promise<string | undefined> {
  return openDialog<string>((api) => <PromptBody title={title} label={label} initial={initial} validate={validate} api={api} />);
}

function PromptBody(props: { title: string; label: string; initial: string; validate?(v: string): string | null; api: DialogApi<string> }) {
  const [v, setV] = useState(props.initial);
  const err = props.validate?.(v) ?? null;
  return (
    <DialogFrame title={props.title} onOk={() => { if (!err) props.api.close(v); }} okDisabled={err ?? false} onCancel={() => props.api.close()}>
      <label className="sqe-field">
        <span className="sqe-field-label">{props.label}</span>
        <span className="sqe-field-body">
          <input className="sqe-input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !err) props.api.close(v); }} />
          {err ? <span className="sqe-field-error">{err}</span> : null}
        </span>
      </label>
    </DialogFrame>
  );
}
