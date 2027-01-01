// Reusable compact searchable dropdown combobox + popover for Step Settings and module pickers.
// Uses theme tokens only; supports keyboard navigation, live search, and viewport-aware placement.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './ui';

export interface ComboOption {
  value: string;
  label: string;
  sublabel?: string;
  title?: string;
}

export function SearchablePopover(props: {
  anchor: HTMLElement | null;
  options: ComboOption[];
  value?: string;
  filterPlaceholder?: string;
  emptyText?: string;
  onSelect(value: string): void;
  onClose(): void;
  minWidth?: number;
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const popRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const showSearch = props.options.length > 8;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.options;
    return props.options.filter(
      (o) => o.label.toLowerCase().includes(q)
        || (o.sublabel?.toLowerCase().includes(q) ?? false)
        || o.value.toLowerCase().includes(q),
    );
  }, [props.options, query]);

  useEffect(() => {
    const sel = filtered.findIndex((o) => o.value === props.value);
    setActiveIdx(sel >= 0 ? sel : 0);
  }, [query, props.value, filtered.length]);

  useEffect(() => {
    if (showSearch) searchRef.current?.focus();
    else popRef.current?.focus();
  }, [showSearch]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target)) return;
      if (props.anchor?.contains(target)) return;
      props.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [props.anchor, props.onClose]);

  useEffect(() => {
    const el = listRef.current?.children[activeIdx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const rect = props.anchor?.getBoundingClientRect();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxPopH = 310;
  const spaceBelow = rect ? vh - rect.bottom - 8 : maxPopH;
  const openUp = rect ? spaceBelow < 180 && rect.top > spaceBelow : false;
  const width = Math.min(Math.max(rect?.width ?? 280, props.minWidth ?? 280), vw - 16);
  const left = rect ? Math.max(8, Math.min(rect.left, vw - width - 8)) : 8;
  const style: React.CSSProperties = rect
    ? {
        position: 'fixed',
        left,
        width,
        maxHeight: Math.max(120, Math.min(maxPopH, openUp ? rect.top - 8 : spaceBelow)),
        ...(openUp ? { bottom: vh - rect.top + 2 } : { top: rect.bottom + 2 }),
      }
    : { position: 'fixed', left: 8, top: 8, width };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = filtered[activeIdx];
      if (pick) {
        props.onSelect(pick.value);
        props.onClose();
      }
    }
  };

  const node = (
    <div
      ref={popRef}
      className="sqe-combo-popover"
      style={style}
      tabIndex={-1}
      role="listbox"
      onKeyDown={handleKeyDown}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {showSearch ? (
        <input
          ref={searchRef}
          className="sqe-combo-search"
          placeholder={props.filterPlaceholder ?? 'Filter...'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : null}
      <div ref={listRef} className="sqe-combo-list">
        {filtered.length === 0 ? (
          <div className="sqe-combo-empty">{props.emptyText ?? 'No matching items.'}</div>
        ) : (
          filtered.map((opt, idx) => (
            <button
              key={`${idx}:${opt.value}`}
              type="button"
              role="option"
              aria-selected={opt.value === props.value}
              title={opt.title ?? opt.label}
              className={cx(
                'sqe-combo-item',
                idx === activeIdx && 'is-active',
                opt.value === props.value && 'is-selected',
              )}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                props.onSelect(opt.value);
                props.onClose();
              }}
            >
              <span className="sqe-combo-item-label">{opt.label}</span>
              {opt.sublabel ? <span className="sqe-combo-item-sub">{opt.sublabel}</span> : null}
            </button>
          ))
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return node;
  return createPortal(node, document.body);
}

export function SearchableCombo(props: {
  value: string;
  options: ComboOption[];
  onChange(value: string): void;
  placeholder?: string;
  filterPlaceholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  allowFreeText?: boolean;
  className?: string;
  minPopoverWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  const selected = useMemo(
    () => props.options.find((o) => o.value === props.value),
    [props.options, props.value],
  );
  const display = selected?.label ?? (props.value || props.placeholder || 'Select...');
  const isPlaceholder = !selected && !props.value;

  return (
    <span className={cx('sqe-combo-wrap', props.className)}>
      <button
        ref={btnRef}
        type="button"
        className={cx('sqe-combo', isPlaceholder && 'is-placeholder', open && 'is-open')}
        disabled={props.disabled}
        aria-label={props.ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={props.title ?? selected?.title ?? (typeof display === 'string' ? display : undefined)}
        onClick={() => { if (!props.disabled) setOpen((v) => !v); }}
      >
        <span className="sqe-combo-text">{display}</span>
        <span className="sqe-combo-chevron" aria-hidden="true">▾</span>
      </button>
      {open && !props.disabled ? (
        <SearchablePopover
          anchor={btnRef.current}
          options={props.options}
          value={props.value}
          filterPlaceholder={props.filterPlaceholder}
          onSelect={(val) => props.onChange(val)}
          onClose={() => setOpen(false)}
          minWidth={props.minPopoverWidth}
        />
      ) : null}
    </span>
  );
}
