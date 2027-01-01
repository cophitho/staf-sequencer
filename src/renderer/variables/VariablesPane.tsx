// Variables pane (Task 44): Locals, Parameters, FileGlobals and StationGlobals of the current sequence in
// one tree, with a filter, Insert <any type>, rename (Smart Rename), delete, flags, numeric format, array
// bounds and value editing. In run mode it shows the execution's live values from the run lane's provider.
import { useMemo, useState } from 'react';
import type { PropertyObject, Scalar } from '../../shared/model/property';
import { clone, resolve } from '../../shared/model/property';
import { hasFlag, PropFlags } from '../../shared/model/flags';
import { standardTypes } from '../../shared/model/types';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { DialogFrame, openDialog, promptDialog } from '../dialogs/host';
import { openSmartRename } from '../dialogs/SmartRename';
import { openArrayBounds, openChooseType, openEditFlags, openNumericFormat } from '../dialogs/VariableDialogs';
import { Empty, Field, openContextMenu, PaneTitle, Select, type MenuItem } from '../dialogs/ui';
import { applyOps, reportError, useEditStatus } from '../settings/edit';
import { useCur } from '../settings/scope';
import { PropertyTree } from './PropertyTree';
import { useVariablesRuntime } from './runtime';
import { saveStation, useStation } from './stationStore';
import type { TreeRoot, TreeRow } from './tree';
import { exportablePlain, importedItems } from './itemsFile';
import { applyToStationGlobals, insertOps, numericFormatOf, replaceOp, targetFor, withBounds, withComment, withFlags, withNumericFormat, type NewVarSpec, type RootKey } from './varOps';

const HINT: Record<RootKey, string> = {
  Locals: '<Right click to insert Local>', Parameters: '<Right click to insert Parameter>',
  FileGlobals: '<Right click to insert File Global>', StationGlobals: '<Right click to insert Station Global>',
};

function AddDictEntryDialog(props: { dictName: string; onClose(entry?: PropertyObject): void }) {
  const [key, setKey] = useState('');
  const [kind, setKind] = useState<'String' | 'Number' | 'Boolean'>('String');
  const [val, setVal] = useState('');
  const trimmedKey = key.trim();
  const build = (): PropertyObject | undefined => {
    if (!trimmedKey) return undefined;
    if (kind === 'Number') {
      const n = Number(val.trim() || '0');
      return { name: trimmedKey, kind: 'Number', value: Number.isNaN(n) ? 0 : n, flags: 0 };
    }
    if (kind === 'Boolean') {
      return { name: trimmedKey, kind: 'Boolean', value: /^(true|1|yes)$/i.test(val.trim()), flags: 0 };
    }
    return { name: trimmedKey, kind: 'String', value: val, flags: 0 };
  };
  return (
    <DialogFrame
      title={`Add Dictionary Entry`}
      subtitle={props.dictName}
      okLabel="Add"
      okDisabled={!trimmedKey}
      onOk={() => props.onClose(build())}
      onCancel={() => props.onClose(undefined)}
    >
      <div className="sqe-form">
        <Field label="Key / Code">
          <input className="sqe-input" autoFocus placeholder="e.g. P0100, 0x22, VIN" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Field label="Type">
          <Select<'String' | 'Number' | 'Boolean'>
            value={kind}
            options={[{ value: 'String', label: 'String' }, { value: 'Number', label: 'Number' }, { value: 'Boolean', label: 'Boolean' }]}
            onChange={setKind}
            ariaLabel="Entry type"
          />
        </Field>
        <Field label="Value">
          <input
            className="sqe-input"
            placeholder={kind === 'Boolean' ? 'True or False' : kind === 'Number' ? '0' : 'Entry value'}
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
        </Field>
      </div>
    </DialogFrame>
  );
}

/** The Insert submenu: every basic type, Number representations, arrays, and named types. */
export function insertMenu(onPick: (spec: NewVarSpec) => void, namedTypes: string[]): MenuItem[] {
  const basics: [string, NewVarSpec][] = [
    ['Number', { kind: 'Number' }], ['Number (64-bit Integer)', { kind: 'Number', numRep: 'Int64' }], ['Number (64-bit Unsigned Integer)', { kind: 'Number', numRep: 'UInt64' }],
    ['String', { kind: 'String' }], ['Boolean', { kind: 'Boolean' }], ['Object Reference', { kind: 'Reference' }], ['Container', { kind: 'Container' }], ['Dictionary', { kind: 'Dictionary' }],
  ];
  const array = (spec: NewVarSpec): NewVarSpec => ({ ...spec, array: { lower: [0], upper: [-1] } });
  const named = (wrap: (s: NewVarSpec) => NewVarSpec): MenuItem[] => namedTypes.length
    ? namedTypes.slice(0, 30).map((t) => ({ label: t, onClick: () => onPick(wrap({ kind: 'Named', typeName: t })) }))
    : [{ label: 'No named types', onClick: () => undefined, disabled: 'This file and the station have no named types.' }];
  return [
    ...basics.map(([label, spec]) => ({ label, onClick: () => onPick(spec) })),
    { separator: true },
    { label: 'Array of', submenu: [...basics.map(([label, spec]) => ({ label, onClick: () => onPick(array(spec)) })), { separator: true }, { label: 'Type', submenu: named(array) }] },
    { label: 'Type', submenu: named((s) => s) },
    ...(namedTypes.length > 30 ? [{ label: 'Other Type...', onClick: async () => { const t = await openChooseType('Insert Type', namedTypes); if (t) onPick({ kind: 'Named', typeName: t }); } }] : []),
  ];
}

export function VariablesPane(props: { only?: RootKey; title?: string } = {}) {
  const { docId, doc, seq, info } = useCur();
  const station = useStation((s) => s.station);
  const runtime = useVariablesRuntime((s) => s.runtime);
  const error = useEditStatus((s) => s.error);
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const types = useMemo(() => [...(doc?.types ?? []), ...standardTypes()].filter((t) => t.kind === 'DataType'), [doc?.types]);
  const typeNames = useMemo(() => [...new Set(types.map((t) => t.name))].sort((a, b) => a.localeCompare(b)), [types]);
  const locked = !!info?.locked;

  const roots: TreeRoot[] = useMemo(() => {
    if (props.only === 'StationGlobals') return [{ key: 'StationGlobals', label: 'StationGlobals', prop: station.stationGlobals, lookup: 'StationGlobals', insertHint: HINT.StationGlobals }];
    if (runtime) return runtime.roots.map((r) => ({ key: r.key, label: r.key, prop: r.prop, lookup: r.key }));
    const out: TreeRoot[] = [];
    if (seq) {
      out.push({ key: 'Locals', label: 'Locals', prop: seq.locals, lookup: 'Locals', insertHint: HINT.Locals });
      out.push({ key: 'Parameters', label: 'Parameters', prop: seq.parameters, lookup: 'Parameters', insertHint: HINT.Parameters });
    }
    if (doc) out.push({ key: 'FileGlobals', label: 'FileGlobals', prop: doc.fileGlobals, lookup: 'FileGlobals', insertHint: HINT.FileGlobals });
    out.push({ key: 'StationGlobals', label: 'StationGlobals', prop: station.stationGlobals, lookup: 'StationGlobals', insertHint: HINT.StationGlobals });
    return out;
  }, [runtime, seq, doc, station.stationGlobals, props.only]);

  /** Applies property ops to a root: file roots through doc.apply, StationGlobals through the station doc. */
  const run = async (root: RootKey, ops: (target: NonNullable<ReturnType<typeof targetFor>>) => SeqEditOp[], label: string): Promise<boolean> => {
    if (root === 'StationGlobals') {
      try {
        const next = applyToStationGlobals(station, ops({ tree: 'fileGlobals' }));
        const err = await saveStation(next);
        if (err) reportError(err);
        return !err;
      } catch (e) { reportError((e as Error).message); return false; }
    }
    const target = targetFor(root, seq?.name);
    if (!target || !docId) return false;
    try { return await applyOps(docId, ops(target), label); } catch (e) { reportError((e as Error).message); return false; }
  };

  const rootProp = (k: RootKey): PropertyObject | undefined => roots.find((r) => r.key === k)?.prop;

  const insert = (row: TreeRow, spec: NewVarSpec) => {
    const k = row.rootKey as RootKey;
    const root = rootProp(k);
    if (!root) return;
    void run(k, (target) => insertOps(root, target, row.path, spec, doc?.types ?? []).ops, 'Insert variable');
  };

  const setValue = (row: TreeRow, value: Scalar) => {
    if (runtime && props.only !== 'StationGlobals') { void runtime.setValue(row.lookup, value).catch((e: Error) => reportError(e.message)); return; }
    void run(row.rootKey as RootKey, (target) => [{ op: 'setValue', target, path: row.path, value }], `Edit ${row.lookup}`);
  };

  const live = runtime && props.only !== 'StationGlobals' ? runtime : null;
  const menu = (e: React.MouseEvent, row: TreeRow) => {
    if (live) {
      openContextMenu(e, [{ label: 'Copy Lookup', onClick: () => void window.sq?.editor?.copyText(row.lookup) }]);
      return;
    }
    const k = row.rootKey as RootKey;
    const p = row.prop;
    const isRoot = row.path === '';
    const ro = locked && k !== 'StationGlobals' ? 'Stop the run to edit this file.' : false;
    const notDeletable = p && hasFlag(p.flags, PropFlags.NotDeletable) ? 'This property is marked Not Deletable.' : false;
    const replace = (next: PropertyObject, label: string) => void run(k, (target) => [replaceOp(target, row.path, next)], label);
    const items: MenuItem[] = [
      { label: 'Insert', submenu: insertMenu((spec) => insert(row, spec), typeNames) },
    ];
    if (p && p.kind === 'Container' && p.typeName === 'Dictionary' && !row.hint) {
      items.push({
        label: 'Add Entry (Key / Value)...',
        disabled: ro,
        onClick: async () => {
          const entry = await openDialog<PropertyObject>((api) => (
            <AddDictEntryDialog dictName={row.lookup} onClose={(e) => api.close(e)} />
          ));
          if (!entry) return;
          const exists = (p.fields ?? []).some((f) => f.name.toLowerCase() === entry.name.toLowerCase());
          const next = clone(p);
          const fields = (next.fields ??= []);
          if (exists) {
            const idx = fields.findIndex((f) => f.name.toLowerCase() === entry.name.toLowerCase());
            if (idx >= 0) fields[idx] = entry;
          } else {
            fields.push(entry);
          }
          replace(next, `Add entry ${entry.name}`);
        },
      });
    }
    if (p && !isRoot && !row.hint) {
      items.push(
        { separator: true },
        { label: 'Rename...', disabled: ro, onClick: () => void openSmartRename({ kind: 'variable', docId: docId ?? '', root: k, seq: seq?.name ?? null, path: row.path }) },
        { label: 'Delete', disabled: ro || notDeletable, onClick: () => void run(k, (target) => [{ op: 'deleteProperty', target, path: row.path }], `Delete ${row.lookup}`) },
        { separator: true },
        { label: 'Edit Flags...', disabled: ro, onClick: async () => { const f = await openEditFlags(p); if (f !== undefined) replace(withFlags(p, f), 'Edit flags'); } },
        ...(p.kind === 'Number' || (p.kind === 'Array' && p.elementType?.kind === 'Number')
          ? [{ label: 'Numeric Format...', disabled: ro, onClick: async () => { const f = await openNumericFormat(p.name, numericFormatOf(p), typeof p.value === 'number' || typeof p.value === 'bigint' ? p.value : 1234.5678); if (f !== undefined) replace(withNumericFormat(p, f), 'Numeric format'); } } as MenuItem]
          : []),
        ...(p.kind === 'Array'
          ? [{ label: 'Bounds...', disabled: ro, onClick: async () => { const b = await openArrayBounds(`Array Bounds: ${p.name}`, { lower: [...(p.lowerBounds ?? [0])], upper: [...(p.upperBounds ?? [-1])] }); if (b) replace(withBounds(p, b.lower, b.upper, doc?.types ?? []), 'Array bounds'); } } as MenuItem]
          : []),
        { label: 'Comment...', disabled: ro, onClick: async () => { const c = await promptDialog(`Comment: ${p.name}`, 'Comment', p.comment ?? ''); if (c !== undefined) replace(withComment(p, c), 'Edit comment'); } },
        { label: 'Copy', onClick: () => void window.sq?.editor?.copyText(JSON.stringify(clone(p), (_k, v) => (typeof v === 'bigint' ? `${v}` : v))) },
        { label: 'Copy Lookup', onClick: () => void window.sq?.editor?.copyText(row.lookup) },
        { label: 'Export Item to File...', onClick: () => void window.sq?.editor?.exportItems(exportablePlain([p]), `${p.name}.json`) },
      );
    }
    if (p && (p.kind === 'Container' || isRoot) && !row.hint) {
      items.push({ label: 'Import Items from File...', disabled: ro, onClick: async () => {
        const data = await window.sq?.editor?.importItems();
        if (data == null) return;
        const got = importedItems(data, (p.fields ?? []).map((f) => f.name));
        if ('error' in got) { reportError(got.error); return; }
        void run(k, (target) => got.items.map((prop) => ({ op: 'insertProperty', target, parentPath: row.path, prop }) as SeqEditOp), `Import ${got.items.length} item(s)`);
      } });
    }
    items.push({ separator: true }, { label: 'Show Hidden Properties', checked: showHidden, onClick: () => setShowHidden(!showHidden) });
    openContextMenu(e, items);
  };

  if (!doc && !runtime && props.only !== 'StationGlobals') return <div className="sqe-pane" data-testid="variables"><PaneTitle>Variables</PaneTitle><Empty>Open a sequence file to see its variables.</Empty></div>;
  const editable = live ? live.paused : (r: TreeRow) => r.rootKey === 'StationGlobals' || !locked;
  return (
    <div className="sqe-pane" data-testid={props.only === 'StationGlobals' ? 'station-globals' : 'variables'}>
      <PaneTitle>{props.title ?? (live ? `Variables: ${live.label}` : 'Variables')}</PaneTitle>
      <div className="sqe-pane-toolbar">
        <input className="sqe-input" placeholder="Filter by name or value" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter variables" />
      </div>
      {live && !live.paused ? <div className="sqe-banner" role="status">Pause the execution to edit values.</div> : null}
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}
      <div className="sqe-pane-body sqe-tree-body">
        <PropertyTree
          roots={roots}
          filter={filter}
          showType
          editable={editable}
          initiallyExpanded={props.only ? [props.only] : ['Locals', 'Parameters']}
          isHidden={showHidden ? undefined : (q) => hasFlag(q.flags, PropFlags.Hidden)}
          selectedKey={sel}
          onSelect={(r) => setSel(r.key)}
          onSetValue={(r, v) => setValue(r, v ?? null)}
          onContextMenu={menu}
          numericFormat={(q) => numericFormatOf(q) || undefined}
          onError={reportError}
          ariaLabel="Variables"
        />
      </div>
    </div>
  );
}

/** Lookup helper for other lanes (watch, tooltips): reads a variable by lookup from the current roots. */
export function readVariable(roots: TreeRoot[], lookup: string): PropertyObject | undefined {
  const [head, ...rest] = lookup.split('.');
  const r = roots.find((x) => x.key.toLowerCase() === head.toLowerCase());
  return r ? (rest.length ? resolve(r.prop, rest.join('.')) : r.prop) : undefined;
}

/** Station Globals window: the station's globals, saved to the station configuration on every edit. */
export function StationGlobalsWindow() {
  return <VariablesPane only="StationGlobals" title="Station Globals" />;
}
