// An expression control with VS Code-style IntelliSense autocomplete (Locals/Parameters/FileGlobals/
// StationGlobals/RunState/Step + all 84 functions with signatures), live diagnostics, drag-and-drop
// from the Variables pane, Expression Browser (fx), and compact mode for parameter grids.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../dialogs/ui';
import { openExpressionBrowser } from '../dialogs/ExpressionBrowser';
import { checkExpression } from './expr';
import { contextContainer } from './exprContext';
import {
  applyExprCompletion,
  getExprCompletions,
  type CompletionKind,
  type ExprCompletionItem,
} from './exprIntelliSense';
import { useExprScope } from './scope';

const KIND_BADGE: Record<CompletionKind, string> = {
  root: 'root',
  variable: 'var',
  property: 'prop',
  function: 'fn',
  constant: 'const',
};

export function ExprField(props: {
  value: string;
  onCommit(v: string): void;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  multiline?: boolean;
  compact?: boolean;
}) {
  const [draft, setDraft] = useState(props.value);
  const [focused, setFocused] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [range, setRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [items, setItems] = useState<ExprCompletionItem[]>([]);

  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const suppressBlurCommit = useRef(false);

  const scope = useExprScope();
  const ctx = useMemo(() => contextContainer(scope), [scope]);
  const diags = useMemo(() => checkExpression(draft, ctx), [draft, ctx]);
  const err = diags.find((d) => d.severity === 'error');

  useEffect(() => {
    if (!focused) setDraft(props.value);
  }, [props.value, focused]);

  useEffect(() => {
    if (!intelOpen) return;
    const el = listRef.current?.children[activeIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, intelOpen]);

  const commit = (val = draft) => {
    if (val !== props.value) props.onCommit(val);
  };

  const triggerIntel = (text: string, cursor: number, force = false) => {
    if (props.disabled) return;
    const res = getExprCompletions(text, cursor, scope);
    const tail = text.slice(0, cursor);
    const endsWithDot = tail.endsWith('.');
    const identMatch = /[A-Za-z_][A-Za-z0-9_]*$/.exec(tail);
    const shouldAuto = endsWithDot || (identMatch && identMatch[0].length >= 2);
    if ((force || shouldAuto) && res.items.length > 0) {
      setRange({ start: res.start, end: res.end });
      setItems(res.items);
      setActiveIdx(0);
      setIntelOpen(true);
    } else {
      setIntelOpen(false);
    }
  };

  const acceptItem = (item: ExprCompletionItem) => {
    const applied = applyExprCompletion(draft, range.start, range.end, item);
    setDraft(applied.value);
    setIntelOpen(false);
    suppressBlurCommit.current = true;
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        try { el.setSelectionRange(applied.cursor, applied.cursor); } catch { /* noop */ }
      }
      suppressBlurCommit.current = false;
      // If a root/container ending in `.` wasn't added yet, keep focus ready for typing.
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      const pos = e.currentTarget.selectionStart ?? draft.length;
      triggerIntel(draft, pos, true);
      return;
    }
    if (intelOpen && items.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(items.length - 1, i + 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        acceptItem(items[activeIdx] ?? items[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIntelOpen(false);
        return;
      }
    }
    if (!props.multiline && e.key === 'Enter') {
      commit(draft);
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setDraft(props.value);
      setIntelOpen(false);
    }
  };

  const activeItem = items[activeIdx];
  const rect = intelOpen ? inputRef.current?.getBoundingClientRect() : undefined;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const spaceBelow = rect ? vh - rect.bottom - 8 : 260;
  const openUp = rect ? spaceBelow < 180 && rect.top > spaceBelow : false;
  const popWidth = rect ? Math.min(Math.max(rect.width, 320), vw - 16) : 340;
  const popLeft = rect ? Math.max(8, Math.min(rect.left, vw - popWidth - 8)) : 8;
  const popStyle: React.CSSProperties = rect
    ? {
        position: 'fixed',
        left: popLeft,
        width: popWidth,
        ...(openUp ? { bottom: vh - rect.top + 2 } : { top: rect.bottom + 2 }),
      }
    : { position: 'fixed', left: 8, top: 8, width: popWidth };

  const popover = intelOpen && items.length > 0 ? (
    <div
      ref={popRef}
      className="sqe-intel-popover"
      style={popStyle}
      role="listbox"
      aria-label="Expression suggestions"
      onMouseDown={(e) => {
        // Keep focus inside the expression input while clicking suggestions.
        e.preventDefault();
        suppressBlurCommit.current = true;
      }}
    >
      <div ref={listRef} className="sqe-intel-list">
        {items.map((it, idx) => (
          <button
            key={`${it.kind}:${it.label}:${idx}`}
            type="button"
            role="option"
            aria-selected={idx === activeIdx}
            className={cx('sqe-intel-item', idx === activeIdx && 'is-active')}
            onMouseEnter={() => setActiveIdx(idx)}
            onClick={() => acceptItem(it)}
          >
            <span className={cx('sqe-intel-badge', `is-${it.kind}`)}>{KIND_BADGE[it.kind]}</span>
            <span className="sqe-intel-label">{it.label}</span>
            {it.detail ? <span className="sqe-intel-detail">{it.detail}</span> : null}
          </button>
        ))}
      </div>
      {activeItem?.detail || activeItem?.doc ? (
        <div className="sqe-intel-doc">
          {activeItem.detail ? <div className="sqe-intel-sig">{activeItem.detail}</div> : null}
          {activeItem.doc ? <div className="sqe-intel-note">{activeItem.doc}</div> : null}
        </div>
      ) : null}
    </div>
  ) : null;

  const commonProps = {
    className: cx('sqe-input', !props.compact && 'is-mono'),
    value: draft,
    disabled: props.disabled,
    placeholder: props.placeholder ?? (props.compact && err ? err.message : undefined),
    'aria-label': props.ariaLabel,
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      if (suppressBlurCommit.current) return;
      setIntelOpen(false);
      commit(draft);
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = e.target.value;
      const pos = e.target.selectionStart ?? next.length;
      setDraft(next);
      triggerIntel(next, pos, false);
    },
    onKeyDown,
  };

  return (
    <span
      className={cx('sqe-expr', props.compact && 'is-compact', err && 'has-error')}
      title={props.compact && err ? err.message : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const text = e.dataTransfer.getData('text/plain');
        if (!text || props.disabled) return;
        e.preventDefault();
        const next = props.value ? `${props.value}${/[\s(,=+\-*/]$/.test(props.value) ? '' : ' '}${text}` : text;
        setDraft(next);
        props.onCommit(next);
      }}
    >
      {props.multiline ? (
        <textarea ref={(el) => { inputRef.current = el; }} rows={3} {...commonProps} />
      ) : (
        <input ref={(el) => { inputRef.current = el; }} {...commonProps} />
      )}
      <button
        type="button"
        className="sqe-expr-btn"
        title="Expression Browser"
        disabled={props.disabled}
        onClick={async () => {
          const r = await openExpressionBrowser(props.value, scope);
          if (r !== undefined) { setDraft(r); props.onCommit(r); }
        }}
      >
        fx
      </button>
      <span
        className={cx('sqe-expr-state', err ? 'is-bad' : 'is-ok')}
        title={err ? err.message : 'No errors'}
        aria-label={err ? `Error: ${err.message}` : 'Expression is valid'}
      >
        {err ? '!' : '✓'}
      </span>
      {err && !props.compact ? <span className="sqe-expr-msg">{err.message}</span> : null}
      {popover && typeof document !== 'undefined' ? createPortal(popover, document.body) : popover}
    </span>
  );
}
