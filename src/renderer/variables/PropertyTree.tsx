// The NAME | VALUE (| TYPE) property tree used by Variables, Station Globals, Types, the Property Browser
// and the Expression Browser. Rows drag their lookup string into expression controls.
import { useMemo, useState } from 'react';
import type { PropertyObject } from '../../shared/model/property';
import { CommitInput, cx } from '../dialogs/ui';
import { flatten, parseValue, typeText, valueText, type TreeRoot, type TreeRow } from './tree';

export interface PropertyTreeProps {
  roots: TreeRoot[];
  filter?: string;
  showType?: boolean;
  /** Values can be edited (edit mode, or run mode while paused). */
  editable?: boolean | ((row: TreeRow) => boolean);
  onSetValue?(row: TreeRow, value: PropertyObject['value']): void;
  onContextMenu?(e: React.MouseEvent, row: TreeRow): void;
  onSelect?(row: TreeRow): void;
  onActivate?(row: TreeRow): void;
  selectedKey?: string | null;
  isHidden?(p: PropertyObject): boolean;
  /** Initially expanded root keys. */
  initiallyExpanded?: string[];
  numericFormat?(p: PropertyObject): string | undefined;
  onError?(message: string): void;
  ariaLabel?: string;
}

export function PropertyTree(props: PropertyTreeProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set((props.initiallyExpanded ?? []).map((k) => `${k}|`)));
  const [editing, setEditing] = useState<string | null>(null);
  const rows = useMemo(() => flatten(props.roots, expanded, { filter: props.filter, isHidden: props.isHidden }), [props.roots, expanded, props.filter, props.isHidden]);
  const toggle = (key: string) => setExpanded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const canEdit = (r: TreeRow) => (typeof props.editable === 'function' ? props.editable(r) : !!props.editable);
  const cols = props.showType ? 'sqe-ptree-3' : 'sqe-ptree-2';
  return (
    <div className={cx('sqe-ptree', cols)} role="tree" aria-label={props.ariaLabel}>
      <div className="sqe-ptree-head">
        <span>Name</span><span>Value</span>{props.showType ? <span>Type</span> : null}
      </div>
      {rows.map((r) => {
        const p = r.prop;
        const scalar = p && p.kind !== 'Container' && p.kind !== 'Array';
        const isEditing = editing === r.key;
        return (
          <div
            key={r.key}
            role="treeitem"
            aria-expanded={r.hasChildren ? expanded.has(r.key) || !!props.filter : undefined}
            className={cx('sqe-ptree-row', props.selectedKey === r.key && 'is-selected', r.hint && 'is-hint', r.depth === 0 && 'is-root')}
            draggable={!r.hint}
            onDragStart={(e) => e.dataTransfer.setData('text/plain', r.lookup)}
            onClick={() => props.onSelect?.(r)}
            onDoubleClick={() => (scalar && canEdit(r) ? setEditing(r.key) : props.onActivate?.(r))}
            onContextMenu={(e) => { props.onSelect?.(r); props.onContextMenu?.(e, r); }}
          >
            <span className="sqe-ptree-name" style={{ paddingLeft: 4 + r.depth * 14 }}>
              {r.hasChildren ? (
                <button type="button" className="sqe-twisty" aria-label={expanded.has(r.key) ? 'Collapse' : 'Expand'} onClick={(e) => { e.stopPropagation(); toggle(r.key); }}>
                  {expanded.has(r.key) || props.filter ? '−' : '+'}
                </button>
              ) : <span className="sqe-twisty-space" />}
              <span className={cx('sqe-kind-dot', p && `is-${p.kind.toLowerCase()}`)} />
              <span className="sqe-ptree-label">{r.label}</span>
            </span>
            <span className="sqe-ptree-value" onBlur={() => setEditing(null)}>
              {isEditing && p ? (
                p.kind === 'Boolean' ? (
                  <input type="checkbox" autoFocus checked={!!p.value} onChange={(e) => { props.onSetValue?.(r, e.target.checked); setEditing(null); }} onBlur={() => setEditing(null)} />
                ) : (
                  <CommitInput
                    value={p.kind === 'String' || p.kind === 'Path' || p.kind === 'Expression' ? String(p.value ?? '') : valueText(p)}
                    mono
                    onCommit={(text) => {
                      setEditing(null);
                      const v = parseValue(p, text);
                      if ('error' in v) props.onError?.(v.error); else props.onSetValue?.(r, v.value);
                    }}
                  />
                )
              ) : (
                valueText(p, p ? props.numericFormat?.(p) : undefined)
              )}
            </span>
            {props.showType ? <span className="sqe-ptree-type">{p ? typeText(p) : ''}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
