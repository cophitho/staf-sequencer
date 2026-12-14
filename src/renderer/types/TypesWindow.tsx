// Types window (Task 44): the named types of each open file, the station's type palettes and the built-in
// types, with the selected type's default value as a tree. New, rename, delete, Type Properties
// (versioning, enumerators, protection) and Configure Type Palettes. Protected types stay protected.
import { useMemo, useState } from 'react';
import type { TypeDef } from '../../shared/model/doc';
import { isTypeHidden, standardTypes, viewType } from '../../shared/model/types';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { confirmDialog, promptDialog } from '../dialogs/host';
import { Button, cx, Empty, openContextMenu, PaneTitle, type MenuItem } from '../dialogs/ui';
import { applyOps, reportError, useEditStatus } from '../settings/edit';
import { useOpenFiles } from '../settings/scope';
import { PropertyTree } from '../variables/PropertyTree';
import { saveStation, useStation } from '../variables/stationStore';
import { isValidName } from '../variables/varOps';
import { newTypeDef, renameTypeOps, type NewTypeKind } from './typeOps';
import { openConfigurePalettes, openTypeProperties } from './TypeProperties';

interface Group { id: string; label: string; docId: string | null; types: TypeDef[]; editable: boolean }

const NEW_KINDS: [NewTypeKind, string][] = [
  ['Container', 'Container'], ['Number', 'Number'], ['Int64', 'Number (64-bit Integer)'], ['UInt64', 'Number (64-bit Unsigned Integer)'],
  ['String', 'String'], ['Boolean', 'Boolean'], ['Reference', 'Object Reference'], ['Enum', 'Enumeration'],
  ['ArrayOfNumber', 'Array of Numbers'], ['ArrayOfString', 'Array of Strings'],
];

export function TypesWindow() {
  const files = useOpenFiles();
  const station = useStation((s) => s.station);
  const error = useEditStatus((s) => s.error);
  const [sel, setSel] = useState<{ group: string; name: string } | null>(null);
  const [showBuiltIn, setShowBuiltIn] = useState(true);

  const groups: Group[] = useMemo(() => {
    const g: Group[] = files.map((f) => ({ id: f.docId, label: `Types in ${f.name}`, docId: f.docId, types: f.doc.types, editable: true }));
    g.push({ id: 'palettes', label: 'Type Palettes', docId: null, types: [], editable: false });
    if (showBuiltIn) g.push({ id: 'builtIn', label: 'Built-in Types', docId: null, types: standardTypes(), editable: false });
    return g;
  }, [files, showBuiltIn]);

  const group = groups.find((g) => g.id === sel?.group);
  const def = group?.types.find((t) => t.name === sel?.name);
  const apply = (docId: string, ops: SeqEditOp[], label: string) => applyOps(docId, ops, label);

  const newType = async (g: Group, kind: NewTypeKind) => {
    if (!g.docId) return;
    const f = files.find((x) => x.docId === g.docId)!;
    const t = newTypeDef(kind, [...f.doc.types.map((x) => x.name), ...standardTypes().map((x) => x.name)], f.path ?? '');
    if (await apply(g.docId, [{ op: 'addType', type: t }], 'New type')) setSel({ group: g.id, name: t.name });
  };

  const typeMenu = (e: React.MouseEvent, g: Group, t: TypeDef | null) => {
    const items: MenuItem[] = [];
    if (g.editable) items.push({ label: 'Insert Type', submenu: NEW_KINDS.map(([k, label]) => ({ label, onClick: () => void newType(g, k) })) });
    if (t) {
      const ro = g.editable ? false : 'Built-in and palette types are edited in their own files.';
      items.push(
        { label: 'Type Properties...', onClick: () => void properties(g, t) },
        { label: 'Rename...', disabled: ro, onClick: async () => {
          const taken = [...(g.types.map((x) => x.name)), ...standardTypes().map((x) => x.name)];
          const n = await promptDialog('Rename Type', 'New name', t.name, (v) => (!isValidName(v) ? 'Use letters, digits and underscores.' : taken.some((x) => x.toLowerCase() === v.toLowerCase() && x !== t.name) ? 'That name is taken.' : null));
          if (n && n !== t.name && g.docId) {
            try { if (await apply(g.docId, renameTypeOps(t, n, taken), 'Rename type')) setSel({ group: g.id, name: n }); } catch (err) { reportError((err as Error).message); }
          }
        } },
        { label: 'Delete', disabled: ro, onClick: async () => {
          if (g.docId && (await confirmDialog('Delete Type', `Delete the type ${t.name}? Variables of this type keep their values but lose the type link.`, 'Delete'))) void apply(g.docId, [{ op: 'deleteType', name: t.name }], 'Delete type');
        } },
        { label: 'Copy Name', onClick: () => void window.sq?.editor?.copyText(t.name) },
      );
    }
    items.push({ separator: true }, { label: 'Configure Type Palettes...', onClick: () => void palettes() }, { label: 'Show Built-in Types', checked: showBuiltIn, onClick: () => setShowBuiltIn(!showBuiltIn) });
    openContextMenu(e, items);
  };

  const properties = async (g: Group, t: TypeDef) => {
    const r = await openTypeProperties(t, !g.editable);
    if (!r || !g.docId) return;
    void apply(g.docId, [{ op: 'updateType', type: r.def, password: r.password }], 'Type properties');
  };

  const palettes = async () => {
    const list = await openConfigurePalettes(station);
    if (list) { const err = await saveStation({ ...station, typePalettes: list }); if (err) reportError(err); }
  };

  return (
    <div className="sqe-pane" data-testid="types">
      <PaneTitle actions={<Button small onClick={() => void palettes()}>Type Palettes...</Button>}>Types</PaneTitle>
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}
      <div className="sqe-split">
        <div className="sqe-tree" role="tree" aria-label="Types">
          {groups.map((g) => (
            <div key={g.id} role="group">
              <div className="sqe-tree-row is-group" onContextMenu={(e) => typeMenu(e, g, null)}><span className="sqe-tree-label">{g.label}</span><span className="sqe-badge">{g.id === 'palettes' ? station.typePalettes.length : g.types.length}</span></div>
              {g.id === 'palettes'
                ? station.typePalettes.map((p) => <div key={p} className="sqe-tree-row"><span className="sqe-tree-label sqe-indent">{p}</span><span className="sqe-badge">not loaded</span></div>)
                : g.types.map((t) => (
                  <div key={t.name} role="treeitem" aria-selected={sel?.group === g.id && sel.name === t.name}
                    className={cx('sqe-tree-row', sel?.group === g.id && sel.name === t.name && 'is-selected')}
                    onClick={() => setSel({ group: g.id, name: t.name })}
                    onDoubleClick={() => void properties(g, t)}
                    onContextMenu={(e) => { setSel({ group: g.id, name: t.name }); typeMenu(e, g, t); }}>
                    <span className="sqe-tree-label sqe-indent">{t.name}</span>
                    {t.protection && t.protection !== 'none' ? <span className="sqe-badge is-warn">locked</span> : null}
                    {t.modifiedSinceLastVersion ? <span className="sqe-badge">modified</span> : null}
                    <span className="sqe-badge">{t.version}</span>
                  </div>
                ))}
            </div>
          ))}
        </div>
        <div>
          {def ? (
            isTypeHidden(def)
              ? <Empty>{def.name} is locked for viewing. Instances of it still run.</Empty>
              : <PropertyTree key={`${sel?.group}|${def.name}`} roots={[{ key: 'type', label: def.name, prop: viewType(def).root, lookup: def.name }]} initiallyExpanded={['type']} showType ariaLabel={`Type ${def.name}`} />
          ) : <Empty>Select a type to see its default value. Right-click a file to insert a type.</Empty>}
        </div>
      </div>
    </div>
  );
}
