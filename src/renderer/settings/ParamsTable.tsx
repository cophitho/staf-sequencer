// The Module tab parameters table: clean TestStand-style spreadsheet/tree grid with optional
// collapsible invocation groups, DISPOSE checkboxes for object references, borderless reflected
// text cells, compact Expression inputs, and full context menu support.
import { useState } from 'react';
import type { DotNetMemberInfo } from '../../shared/ipc/editor';
import type { ModuleParam, ParamDirection } from '../../shared/model/doc';
import { openAttributesDialog } from '../dialogs/Attributes';
import { Check, CommitInput, cx, Grid, openContextMenu, Select, type Column } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { formatFriendlyDotNetType, isExpandableDotNetType, isObjectRefType, type DotNetParamGroup } from './modulePrototypes';
import { insertParam, moveParam, removeParam, updateParam } from './stepOps';

const DIRECTIONS: { value: ParamDirection; label: string }[] = [
  { value: 'in', label: 'in' }, { value: 'out', label: 'out' }, { value: 'inout', label: 'in/out' }, { value: 'return', label: 'return' },
];
const TYPES = ['Number', 'String', 'Boolean', 'Container', 'Reference', 'Path', 'Enum', 'Array of Number', 'Array of String', 'Array of Boolean', 'Int32', 'UInt32', 'Int64', 'Double', 'Object'];

/** Asks the shell to show a Properties panel of Step Settings (Advanced Logging). */
export function showSettingsPanel(panel: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sq:step-settings-panel', { detail: { panel } }));
}

export interface VirtualReturnRow {
  type: string;
  valueExpr: string;
  dispose?: boolean;
  doc?: string;
  onChange(val: string): void;
  onDisposeChange?(v: boolean): void;
}

export interface ObjectRefRow {
  type: string;
  valueExpr: string;
  onChange(val: string): void;
}

export interface DotNetInspectCtx {
  path?: string;
  assemblyName?: string;
  baseDir?: string | null;
}

export function ParamsTable(props: {
  params: ModuleParam[];
  onChange(params: ModuleParam[]): void;
  fixed?: boolean;
  disabled?: boolean;
  showLog?: boolean;
  showDispose?: boolean;
  reflected?: boolean;
  groups?: DotNetParamGroup[];
  virtualReturnRow?: VirtualReturnRow;
  objectRefRow?: ObjectRefRow;
  dotNetInspectCtx?: DotNetInspectCtx;
  onReturnValueChange?(val: string): void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [expandedParams, setExpandedParams] = useState<Record<number, boolean>>({});
  const [typeCache, setTypeCache] = useState<Record<string, { loading?: boolean; members?: DotNetMemberInfo[]; error?: string }>>({});
  const p = props.params;
  const set = (i: number, patch: Partial<ModuleParam>) => props.onChange(updateParam(p, i, patch));

  const toggleExpandParam = (paramIdx: number, clrType: string) => {
    const nextOpen = !expandedParams[paramIdx];
    setExpandedParams((prev) => ({ ...prev, [paramIdx]: nextOpen }));
    if (!nextOpen || !props.dotNetInspectCtx || typeCache[clrType]) return;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectDotNetType) {
      setTypeCache((prev) => ({ ...prev, [clrType]: { error: 'Type inspection unavailable.' } }));
      return;
    }
    setTypeCache((prev) => ({ ...prev, [clrType]: { loading: true } }));
    void api.inspectDotNetType({
      path: props.dotNetInspectCtx.path,
      assemblyName: props.dotNetInspectCtx.assemblyName,
      baseDir: props.dotNetInspectCtx.baseDir,
      typeName: clrType,
    })
      .then((res) => {
        if (res.ok && res.type) {
          setTypeCache((prev) => ({ ...prev, [clrType]: { members: res.type!.members } }));
        } else {
          setTypeCache((prev) => ({ ...prev, [clrType]: { error: res.error ?? 'Could not inspect type members.' } }));
        }
      })
      .catch((e) => {
        setTypeCache((prev) => ({ ...prev, [clrType]: { error: e instanceof Error ? e.message : String(e) } }));
      });
  };

  const setFieldBinding = (paramIdx: number, memberName: string, exprVal: string) => {
    const cur = p[paramIdx];
    if (!cur) return;
    const prev = (cur.extra?.fieldBindings && typeof cur.extra.fieldBindings === 'object' && !Array.isArray(cur.extra.fieldBindings))
      ? { ...(cur.extra.fieldBindings as Record<string, string>) }
      : {};
    const trimmed = exprVal.trim();
    if (trimmed) prev[memberName] = trimmed;
    else delete prev[memberName];
    const nextExtra: Record<string, unknown> = { ...cur.extra };
    if (Object.keys(prev).length > 0) nextExtra.fieldBindings = prev;
    else delete nextExtra.fieldBindings;
    set(paramIdx, { extra: nextExtra });
  };

  const menu = (e: React.MouseEvent, _row: ModuleParam | null, i: number) => {
    const none = i < 0 ? 'Right-click a parameter.' : false;
    const fixed = props.fixed ? 'The module defines these parameters.' : false;
    openContextMenu(e, [
      { label: 'Insert Parameter Above', onClick: () => props.onChange(insertParam(p, Math.max(0, i))), disabled: fixed || (props.disabled ? 'Read only.' : false) },
      { label: 'Insert Parameter Below', onClick: () => props.onChange(insertParam(p, i < 0 ? p.length : i + 1)), disabled: fixed || (props.disabled ? 'Read only.' : false) },
      { label: 'Delete Parameter', onClick: () => props.onChange(removeParam(p, i)), disabled: none || fixed },
      { label: 'Move Up', onClick: () => props.onChange(moveParam(p, i, -1)), disabled: none || fixed || (i === 0 ? 'Already first.' : false) },
      { label: 'Move Down', onClick: () => props.onChange(moveParam(p, i, 1)), disabled: none || fixed || (i === p.length - 1 ? 'Already last.' : false) },
      { separator: true },
      { label: 'Advanced Logging', onClick: () => showSettingsPanel('additionalResults'), disabled: none },
      { label: 'Edit Attributes...', onClick: async () => {
        const r = await openAttributesDialog(`Attributes of ${p[i].name}`, (p[i].extra?.attributes as Record<string, string> | undefined) ?? {});
        if (r) set(i, { extra: { ...p[i].extra, attributes: r } });
      }, disabled: none },
    ]);
  };

  // ---- Clean spreadsheet/tree grid mode (for .NET grouped calls & reflected adapters) ----
  const useCleanGrid = Boolean(props.groups?.length || props.reflected);
  if (useCleanGrid) {
    const showLog = props.showLog !== false;
    const showDispose = Boolean(props.showDispose);
    const gridCols = [
      'minmax(145px, 1.25fr)',
      'minmax(150px, 1.35fr)',
      '56px',
      ...(showLog ? ['40px'] : []),
      ...(showDispose ? ['58px'] : []),
      '58px',
      'minmax(170px, 1.65fr)',
      'minmax(120px, 1.4fr)',
    ].join(' ');

    const renderParamRow = (paramIdx: number, indented: boolean) => {
      const r = p[paramIdx];
      if (!r) return null;
      const isRet = r.direction === 'return';
      const displayName = isRet ? 'Return Value' : r.name;
      const displayType = props.showDispose ? formatFriendlyDotNetType(r.type) : (r.type ?? '');
      const displayDir = r.direction === 'return' ? 'out' : r.direction === 'inout' ? 'in/out' : r.direction;
      const canDispose = showDispose && isObjectRefType(r.type);
      const doc = typeof r.extra?.doc === 'string' ? r.extra.doc : '';
      const rowKey = String(paramIdx);
      const expandable = Boolean(props.dotNetInspectCtx && isExpandableDotNetType(r.type));
      const isExpanded = expandable && Boolean(expandedParams[paramIdx]);
      const bindings = (r.extra?.fieldBindings && typeof r.extra.fieldBindings === 'object' && !Array.isArray(r.extra.fieldBindings))
        ? (r.extra.fieldBindings as Record<string, string>)
        : {};
      const mappedCount = Object.values(bindings).filter((v) => typeof v === 'string' && v.trim()).length;
      const cached = expandable && r.type ? typeCache[r.type] : undefined;
      const subMembers = (cached?.members ?? []).filter((m) => {
        if (m.isStatic || (m.kind !== 'property' && m.kind !== 'field')) return false;
        if (r.direction === 'out' || r.direction === 'return') return m.canRead !== false;
        if (r.direction === 'in') return m.canWrite !== false;
        return true;
      });

      return (
        <div key={rowKey} className="sqe-pgrid-param-wrap">
          <div
            role="row"
            style={{ gridTemplateColumns: gridCols }}
            className={cx('sqe-pgrid-row', sel === rowKey && 'is-selected', indented && 'is-indented')}
            onClick={() => setSel(rowKey)}
            onContextMenu={(e) => { setSel(rowKey); menu(e, r, paramIdx); }}
          >
            <span className={cx('sqe-pgrid-cell sqe-pgrid-name', indented && 'sqe-pgrid-branch')} title={mappedCount > 0 ? `${displayName} (${mappedCount} mapped)` : displayName}>
              {expandable && r.type ? (
                <button
                  type="button"
                  className="sqe-pgrid-expand"
                  aria-label={isExpanded ? `Collapse ${displayName} members` : `Expand ${displayName} members`}
                  aria-expanded={isExpanded}
                  onClick={(e) => { e.stopPropagation(); toggleExpandParam(paramIdx, r.type!); }}
                >
                  {isExpanded ? '▾' : '▸'}
                </button>
              ) : null}
              <span>{displayName}</span>
              {!isExpanded && mappedCount > 0 ? (
                <span className="sqe-pgrid-mapped-count"> ({mappedCount})</span>
              ) : null}
            </span>
            <span className="sqe-pgrid-cell sqe-muted" title={r.type ?? displayType}>
              {displayType}
            </span>
            <span className="sqe-pgrid-cell sqe-muted">
              {displayDir}
            </span>
            {showLog ? (
              <span className="sqe-pgrid-cell is-center">
                <Check label="" checked={!!r.extra?.log} onChange={(v) => set(paramIdx, { extra: { ...r.extra, log: v } })} disabled={props.disabled} />
              </span>
            ) : null}
            {showDispose ? (
              <span className="sqe-pgrid-cell is-center">
                {canDispose ? (
                  <Check label="" checked={!!r.extra?.dispose} onChange={(v) => set(paramIdx, { extra: { ...r.extra, dispose: v } })} disabled={props.disabled} />
                ) : null}
              </span>
            ) : null}
            <span className="sqe-pgrid-cell is-center">
              {r.direction !== 'out' && r.direction !== 'return' ? (
                <Check label="" checked={!!r.useDefault} onChange={(v) => set(paramIdx, { useDefault: v })} disabled={props.disabled} />
              ) : null}
            </span>
            <span className="sqe-pgrid-cell is-expr">
              {r.useDefault ? (
                <span className="sqe-muted" style={{ paddingLeft: 4 }}>(default)</span>
              ) : (
                <ExprField
                  compact
                  value={r.valueExpr}
                  ariaLabel={`Value of ${displayName}`}
                  onCommit={(v) => {
                    set(paramIdx, { valueExpr: v });
                    if (isRet && props.onReturnValueChange) props.onReturnValueChange(v);
                  }}
                  disabled={props.disabled}
                />
              )}
            </span>
            <span className="sqe-pgrid-cell sqe-muted" title={doc}>
              {doc}
            </span>
          </div>
          {isExpanded ? (
            cached?.loading ? (
              <div className="sqe-pgrid-empty-indented sqe-pgrid-subempty">Loading members...</div>
            ) : cached?.error ? (
              <div className="sqe-pgrid-empty-indented sqe-pgrid-subempty">{cached.error}</div>
            ) : subMembers.length === 0 ? (
              <div className="sqe-pgrid-empty-indented sqe-pgrid-subempty">No mappable public members.</div>
            ) : (
              subMembers.map((mem) => {
                const subKey = `${rowKey}.${mem.name}`;
                const memType = formatFriendlyDotNetType(mem.type);
                return (
                  <div
                    key={subKey}
                    role="row"
                    style={{ gridTemplateColumns: gridCols }}
                    className={cx('sqe-pgrid-row is-submember', sel === subKey && 'is-selected')}
                    onClick={() => setSel(subKey)}
                  >
                    <span className="sqe-pgrid-cell sqe-pgrid-name sqe-pgrid-subbranch" title={`${displayName}.${mem.name}`}>
                      {mem.name}
                    </span>
                    <span className="sqe-pgrid-cell sqe-muted" title={mem.type ?? memType}>
                      {memType}
                    </span>
                    <span className="sqe-pgrid-cell sqe-muted">
                      {displayDir}
                    </span>
                    {showLog ? <span className="sqe-pgrid-cell is-center" /> : null}
                    {showDispose ? <span className="sqe-pgrid-cell is-center" /> : null}
                    <span className="sqe-pgrid-cell is-center" />
                    <span className="sqe-pgrid-cell is-expr">
                      <ExprField
                        compact
                        value={bindings[mem.name] ?? ''}
                        ariaLabel={`Value of ${displayName}.${mem.name}`}
                        onCommit={(v) => setFieldBinding(paramIdx, mem.name, v)}
                        disabled={props.disabled}
                      />
                    </span>
                    <span className="sqe-pgrid-cell sqe-muted" title={mem.doc ?? ''}>
                      {mem.doc ?? ''}
                    </span>
                  </div>
                );
              })
            )
          ) : null}
        </div>
      );
    };

    return (
      <div className="sqe-pgrid" role="table" onContextMenu={(e) => { if (e.target === e.currentTarget) menu(e, null, -1); }}>
        <div className="sqe-pgrid-head" role="row" style={{ gridTemplateColumns: gridCols }}>
          <span>Parameter Name</span>
          <span>Type</span>
          <span>In/Out</span>
          {showLog ? <span className="is-center">Log</span> : null}
          {showDispose ? <span className="is-center">Dispose</span> : null}
          <span className="is-center">Default</span>
          <span>Value</span>
          <span>XML Help</span>
        </div>
        <div className="sqe-pgrid-body">
          {props.objectRefRow ? (
            <div
              role="row"
              style={{ gridTemplateColumns: gridCols }}
              className={cx('sqe-pgrid-row', sel === '__objref__' && 'is-selected')}
              onClick={() => setSel('__objref__')}
            >
              <span className="sqe-pgrid-cell sqe-pgrid-name" title="Class Object">Class Object</span>
              <span className="sqe-pgrid-cell sqe-muted" title={props.objectRefRow.type}>
                {props.showDispose ? formatFriendlyDotNetType(props.objectRefRow.type) : props.objectRefRow.type}
              </span>
              <span className="sqe-pgrid-cell sqe-muted">in</span>
              {showLog ? <span className="sqe-pgrid-cell is-center" /> : null}
              {showDispose ? <span className="sqe-pgrid-cell is-center" /> : null}
              <span className="sqe-pgrid-cell is-center" />
              <span className="sqe-pgrid-cell is-expr">
                <ExprField
                  compact
                  value={props.objectRefRow.valueExpr}
                  placeholder="Locals.MyObject"
                  ariaLabel="Object Reference"
                  onCommit={props.objectRefRow.onChange}
                  disabled={props.disabled}
                />
              </span>
              <span className="sqe-pgrid-cell sqe-muted">Existing object instance</span>
            </div>
          ) : null}

          {props.groups?.length ? (
            props.groups.map((grp) => {
              const isCollapsed = !!collapsed[grp.segmentIndex];
              const showVirtualRet = grp.segmentIndex === 0 && props.virtualReturnRow;
              return (
                <div key={grp.segmentIndex} className="sqe-pgrid-group-wrap">
                  <div
                    role="row"
                    className="sqe-pgrid-group"
                    onClick={() => setCollapsed((prev) => ({ ...prev, [grp.segmentIndex]: !prev[grp.segmentIndex] }))}
                  >
                    <span className="sqe-pgrid-twisty" aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                    <span className="sqe-pgrid-group-title">{grp.title}</span>
                  </div>
                  {!isCollapsed ? (
                    <>
                      {showVirtualRet ? (
                        <div
                          role="row"
                          style={{ gridTemplateColumns: gridCols }}
                          className={cx('sqe-pgrid-row is-indented', sel === '__vret__' && 'is-selected')}
                          onClick={() => setSel('__vret__')}
                        >
                          <span className="sqe-pgrid-cell sqe-pgrid-name sqe-pgrid-branch">Return Value</span>
                          <span className="sqe-pgrid-cell sqe-muted" title={props.virtualReturnRow!.type}>
                            {formatFriendlyDotNetType(props.virtualReturnRow!.type)}
                          </span>
                          <span className="sqe-pgrid-cell sqe-muted">out</span>
                          {showLog ? <span className="sqe-pgrid-cell is-center" /> : null}
                          {showDispose ? (
                            <span className="sqe-pgrid-cell is-center">
                              {props.virtualReturnRow!.onDisposeChange ? (
                                <Check
                                  label=""
                                  checked={!!props.virtualReturnRow!.dispose}
                                  onChange={props.virtualReturnRow!.onDisposeChange}
                                  disabled={props.disabled}
                                />
                              ) : null}
                            </span>
                          ) : null}
                          <span className="sqe-pgrid-cell is-center" />
                          <span className="sqe-pgrid-cell is-expr">
                            <ExprField
                              compact
                              value={props.virtualReturnRow!.valueExpr}
                              placeholder="Locals.MyObject"
                              ariaLabel="Return Value"
                              onCommit={props.virtualReturnRow!.onChange}
                              disabled={props.disabled}
                            />
                          </span>
                          <span className="sqe-pgrid-cell sqe-muted" title={props.virtualReturnRow!.doc ?? ''}>
                            {props.virtualReturnRow!.doc ?? ''}
                          </span>
                        </div>
                      ) : null}
                      {grp.paramIndices.map((idx) => renderParamRow(idx, true))}
                      {!showVirtualRet && grp.paramIndices.length === 0 ? (
                        <div className="sqe-pgrid-empty-indented">No parameters.</div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              );
            })
          ) : p.length > 0 ? (
            p.map((_, idx) => renderParamRow(idx, false))
          ) : (
            <div className="sqe-grid-empty">{props.fixed ? 'This module takes no parameters.' : 'Right-click to insert a parameter.'}</div>
          )}
        </div>
      </div>
    );
  }

  // ---- Classic editable grid mode (for manual/untyped adapters) ----
  const columns: Column<ModuleParam>[] = [
    { id: 'name', label: 'Parameter Name', width: '1.2fr', render: (r, i) => (props.fixed ? <span>{r.name}</span> : <CommitInput value={r.name} ariaLabel="Parameter name" onCommit={(v) => set(i, { name: v })} disabled={props.disabled} />) },
    { id: 'type', label: 'Type', width: '0.9fr', render: (r, i) => (props.fixed ? <span>{r.type ?? ''}</span> : <Select value={r.type ?? 'Number'} options={[...(r.type && !TYPES.includes(r.type) ? [{ value: r.type, label: r.type }] : []), ...TYPES.map((t) => ({ value: t, label: t }))]} onChange={(v) => set(i, { type: v })} disabled={props.disabled} ariaLabel="Parameter type" />) },
    { id: 'dir', label: 'In/Out', width: '0.6fr', render: (r, i) => <Select<ParamDirection> value={r.direction} options={DIRECTIONS} onChange={(v) => set(i, { direction: v })} disabled={props.disabled || props.fixed} ariaLabel="Direction" /> },
    ...(props.showLog === false ? [] : [{ id: 'log', label: 'Log', width: '0.35fr', render: (r: ModuleParam, i: number) => <Check label="" checked={!!r.extra?.log} onChange={(v) => set(i, { extra: { ...r.extra, log: v } })} disabled={props.disabled} /> }]),
    { id: 'def', label: 'Default', width: '0.45fr', render: (r, i) => <Check label="" checked={!!r.useDefault} onChange={(v) => set(i, { useDefault: v })} disabled={props.disabled || r.direction === 'out' || r.direction === 'return'} /> },
    { id: 'value', label: 'Value', width: '2.0fr', render: (r, i) => (r.useDefault ? <span className="sqe-muted">(default)</span> : <ExprField value={r.valueExpr} ariaLabel={`Value of ${r.name}`} onCommit={(v) => set(i, { valueExpr: v })} disabled={props.disabled} />) },
    { id: 'help', label: 'XML Help', width: '1.6fr', render: (r) => {
      const doc = typeof r.extra?.doc === 'string' ? r.extra.doc : '';
      return <span className="sqe-muted" title={doc} style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>{doc}</span>;
    } },
  ];
  return (
    <div className="sqe-params">
      <Grid columns={columns} rows={p} rowKey={(_r, i) => String(i)} selected={sel} onSelect={setSel} onContextMenu={menu} empty={props.fixed ? 'This module takes no parameters.' : 'Right-click to insert a parameter.'} />
    </div>
  );
}
