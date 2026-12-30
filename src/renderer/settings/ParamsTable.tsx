// The Module tab parameters table: PARAMETER NAME | TYPE | IN/OUT | LOG | DEFAULT | VALUE, with its
// context menu (insert, delete, move, Advanced Logging, Edit Attributes).
import { useState } from 'react';
import type { ModuleParam, ParamDirection } from '../../shared/model/doc';
import { openAttributesDialog } from '../dialogs/Attributes';
import { Check, CommitInput, Grid, openContextMenu, Select, type Column } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { insertParam, moveParam, removeParam, updateParam } from './stepOps';

const DIRECTIONS: { value: ParamDirection; label: string }[] = [
  { value: 'in', label: 'in' }, { value: 'out', label: 'out' }, { value: 'inout', label: 'in/out' }, { value: 'return', label: 'return' },
];
const TYPES = ['Number', 'String', 'Boolean', 'Container', 'Reference', 'Path', 'Enum', 'Array of Number', 'Array of String', 'Array of Boolean', 'Int32', 'UInt32', 'Int64', 'Double', 'Object'];

/** Asks the shell to show a Properties panel of Step Settings (Advanced Logging). */
export function showSettingsPanel(panel: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sq:step-settings-panel', { detail: { panel } }));
}

export function ParamsTable(props: { params: ModuleParam[]; onChange(params: ModuleParam[]): void; fixed?: boolean; disabled?: boolean; showLog?: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const p = props.params;
  const set = (i: number, patch: Partial<ModuleParam>) => props.onChange(updateParam(p, i, patch));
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
  return (
    <div className="sqe-params">
      <Grid columns={columns} rows={p} rowKey={(_r, i) => String(i)} selected={sel} onSelect={setSel} onContextMenu={menu} empty={props.fixed ? 'This module takes no parameters.' : 'Right-click to insert a parameter.'} />
    </div>
  );
}
