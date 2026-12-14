// Insertion Palette pane (Task 41, Insertion_Palette_Pane.txt): adapter selector, Step Types tree,
// Templates list and IO Configurations. Double-click inserts above the current step, Enter below; drag
// onto the Steps grid inserts where it lands.
import { useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { AdapterId } from '../../shared/model/doc';
import { stepTypeDef } from '../../shared/steps/builtins/core';
import { stepTypes } from '../../shared/steps/registry';
import { Icon, adapterIcon, stepTypeIcon } from '../shell/icons';
import { promptText, showContextMenu, showModal, Dialog } from '../shell/overlays';
import { notify, saveSetting, setting, useShell } from '../shell/store';
import { useCurrent } from '../store/docs';
import { applyOps, current, insertSteps, insertionPoint, addSequenceCopy } from '../steps/actions';
import { orderedSelection, stepNames } from '../steps/model';
import { MIME, getDrag, hasDrag, setDrag } from './dnd';
import {
  ADAPTERS, TEMPLATE_FOLDERS, combineStepTypes, combinedTypeName, createStep, instantiateSequence, instantiateSteps,
  paletteTree, templateFromSequence, templateFromSteps, templateFromVariable, typeDefFor, type PaletteType, type Template,
} from './model';
import { addTemplate, loadTemplates, removeTemplate, renameTemplate, useTemplates } from './templates';
import './palette.css';

type Tab = 'steps' | 'templates' | 'io';

// Stable defaults: a fresh array in a selector re-renders forever under zustand 5.
const OPEN_DEFAULT = ['Tests'];
const TEMPLATES_OPEN_DEFAULT = ['step', 'variable', 'sequence'];

export function selectedAdapter(): AdapterId {
  return (setting<AdapterId>('palette.adapter') ?? 'LabVIEW') as AdapterId;
}

/** Inserts a new step of `type` at the current step (above or below). */
export async function insertStepType(type: string, where: 'above' | 'below'): Promise<void> {
  const { seq, doc } = current();
  const at = insertionPoint(where);
  if (!seq || !at) { notify('Open a sequence file first.'); return; }
  try {
    await insertSteps([createStep(type, selectedAdapter(), stepNames(seq), doc?.types ?? [])], at.group, at.index);
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}

export function InsertionPalette() {
  const [tab, setTab] = useState<Tab>('steps');
  return (
    <div className="sq-palette" data-testid="sq-insertion-palette">
      <div className="sq-palette-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'steps'} className={tab === 'steps' ? 'is-active' : ''} onClick={() => setTab('steps')}>Step Types</button>
        <button type="button" role="tab" aria-selected={tab === 'templates'} className={tab === 'templates' ? 'is-active' : ''} data-testid="sq-palette-tab-templates" onClick={() => setTab('templates')}>Templates</button>
        <button type="button" role="tab" aria-selected={tab === 'io'} className={tab === 'io' ? 'is-active' : ''} title="IO Configurations" onClick={() => setTab('io')}>IO</button>
      </div>
      {tab === 'steps' ? <StepTypesTab /> : tab === 'templates' ? <TemplatesTab /> : <IoTab />}
    </div>
  );
}

// ---- Step Types ----

function StepTypesTab() {
  const { doc } = useCurrent();
  const adapter = useShell((s) => (s.settings['palette.adapter'] as AdapterId | undefined) ?? 'LabVIEW');
  const open = useShell((s) => (s.settings['palette.open'] as string[] | undefined) ?? OPEN_DEFAULT);
  const [sel, setSel] = useState<string | null>(null);
  // stepTypes() is read on every render so newly registered types appear.
  const tree = useMemo(() => paletteTree(stepTypes(), doc?.types ?? []), [doc?.types, stepTypes().length]);
  const note = ADAPTERS.find((a) => a.id === adapter)?.note;

  const toggle = (name: string) => saveSetting('palette.open', open.includes(name) ? open.filter((n) => n !== name) : [...open, name]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && sel) { e.preventDefault(); void insertStepType(sel, 'below'); }
  };
  const item = (t: PaletteType, depth: number) => (
    <div key={t.type} role="treeitem" aria-selected={sel === t.type} tabIndex={-1} draggable
      className={`sq-ptree-row${sel === t.type ? ' is-selected' : ''}${t.unsupported ? ' is-unsupported' : ''}`}
      style={{ paddingLeft: 6 + depth * 16 }}
      data-testid={`sq-palette-type-${t.type}`}
      title={t.unsupported ?? t.description}
      onClick={() => setSel(t.type)}
      onDoubleClick={() => void insertStepType(t.type, 'above')}
      onDragStart={(e) => setDrag(e.dataTransfer, MIME.stepType, { type: t.type })}
      onContextMenu={(e) => { setSel(t.type); showContextMenu(e, typeMenu(t, doc?.types ?? [])); }}>
      <Icon name={stepTypeIcon(t.type, t.category)} size={16} />
      <span className="sq-ptree-label" data-parity={sel === t.type ? 'paletteSelected' : undefined}>{t.displayName}</span>
      {t.unsupported ? <span className="sq-flag" title={t.unsupported}>NI only</span> : null}
    </div>
  );

  return (
    <>
      <div className="sq-palette-adapter">
        <Icon name={adapterIcon(adapter)} size={16} />
        <select className="sq-input" value={adapter} data-testid="sq-palette-adapter" aria-label="Adapter"
          onChange={(e) => saveSetting('palette.adapter', e.target.value)}>
          {ADAPTERS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </div>
      {note ? <div className="sq-palette-note">{note}</div> : null}
      <div className="sq-ptree" role="tree" tabIndex={0} onKeyDown={onKey} data-testid="sq-palette-tree">
        {tree.map((n) => n.kind === 'type' ? item(n.item, 0) : (
          <div key={`f:${n.name}`} role="group">
            <div className="sq-ptree-row is-folder" onClick={() => toggle(n.name)} data-testid={`sq-palette-folder-${n.name}`}>
              <Icon name={open.includes(n.name) ? 'chevronDown' : 'chevronRight'} size={12} />
              <Icon name="folder" size={16} />
              <span className="sq-ptree-label">{n.name}</span>
            </div>
            {open.includes(n.name) ? n.children.map((t) => item(t, 1)) : null}
          </div>
        ))}
      </div>
    </>
  );
}

function typeMenu(t: PaletteType, fileTypes: import('../../shared/model/doc').TypeDef[]) {
  return [
    { label: 'Insert Step', onClick: () => void insertStepType(t.type, 'above') },
    { label: 'Insert Step Below', onClick: () => void insertStepType(t.type, 'below') },
    'separator' as const,
    { label: 'Combine with Step Type...', onClick: () => void combineDialog(t, fileTypes), disabled: current().doc ? false : 'Open a sequence file first.' },
  ];
}

/** Step Type Combination: pick a second type; the new type goes into the current file's types. */
async function combineDialog(first: PaletteType, fileTypes: import('../../shared/model/doc').TypeDef[]): Promise<void> {
  const choices = stepTypes().filter((t) => t.type !== first.type && !t.flow);
  const second = await showModal<string>((close) => <CombineBody first={first} choices={choices.map((c) => ({ type: c.type, name: c.displayName }))} close={close} />);
  if (!second) return;
  const { docId, doc } = current();
  if (!docId || !doc) return;
  const a = typeDefFor(first.type, fileTypes, stepTypeDef);
  const b = typeDefFor(second, fileTypes, stepTypeDef);
  if (!a || !b) { notify('Those step types cannot be combined.'); return; }
  const name = combinedTypeName(first.type, second, doc);
  if (await applyOps(docId, [{ op: 'addType', type: combineStepTypes(a, b, name) }], 'Combine Step Types'))
    notify(`Created step type ${name} in this file.`);
}

function CombineBody(p: { first: PaletteType; choices: { type: string; name: string }[]; close(v?: string): void }) {
  const [v, setV] = useState(p.choices[0]?.type ?? '');
  return (
    <Dialog title="Combine with Step Type" onCancel={() => p.close()} testId="sq-combine"
      buttons={<><button type="button" className="sq-btn is-primary" disabled={!v} onClick={() => p.close(v)}>OK</button>
        <button type="button" className="sq-btn" onClick={() => p.close()}>Cancel</button></>}>
      <p>Combine {p.first.displayName} with:</p>
      <select className="sq-input" value={v} onChange={(e) => setV(e.target.value)} size={10} style={{ width: '100%', height: 'auto' }}>
        {p.choices.map((c) => <option key={c.type} value={c.type}>{c.name}</option>)}
      </select>
      <p className="sq-muted">The new type has the properties and substeps of both. {p.first.displayName} wins where names clash.</p>
    </Dialog>
  );
}

// ---- Templates ----

function TemplatesTab() {
  loadTemplates();
  const list = useTemplates((s) => s.list);
  const [over, setOver] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const open = useShell((s) => (s.settings['palette.templatesOpen'] as string[] | undefined) ?? TEMPLATES_OPEN_DEFAULT);
  const toggle = (k: string) => saveSetting('palette.templatesOpen', open.includes(k) ? open.filter((n) => n !== k) : [...open, k]);

  const accepts = (e: DragEvent) => hasDrag(e.dataTransfer, MIME.steps) || hasDrag(e.dataTransfer, MIME.sequence) || hasDrag(e.dataTransfer, MIME.property);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    try {
      const steps = getDrag<{ docId: string; ids: string[] }>(e.dataTransfer, MIME.steps);
      const seqd = getDrag<{ docId: string; name: string }>(e.dataTransfer, MIME.sequence);
      const prop = getDrag<import('../../shared/model/property').PropertyObject>(e.dataTransfer, MIME.property);
      const { doc, seq } = current();
      if (steps && seq) addTemplate(templateFromSteps(orderedSelection(seq, steps.ids).steps));
      else if (seqd && doc) {
        const s = doc.sequences.find((q) => q.name === seqd.name);
        if (s) addTemplate(templateFromSequence(s));
      } else if (prop) addTemplate(templateFromVariable(prop));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`sq-ptree${over ? ' is-drop' : ''}`} role="tree" data-testid="sq-templates"
      onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={onDrop}>
      {TEMPLATE_FOLDERS.map((f) => (
        <div key={f.kind} role="group">
          <div className="sq-ptree-row is-folder" onClick={() => toggle(f.kind)}>
            <Icon name={open.includes(f.kind) ? 'chevronDown' : 'chevronRight'} size={12} />
            <Icon name="folder" size={16} />
            <span className="sq-ptree-label">{f.label}</span>
          </div>
          {open.includes(f.kind) ? list.filter((t) => t.kind === f.kind).map((t) => (
            <div key={t.id} role="treeitem" aria-selected={sel === t.id} draggable style={{ paddingLeft: 22 }}
              className={`sq-ptree-row${sel === t.id ? ' is-selected' : ''}`} data-testid={`sq-template-${t.name}`}
              onClick={() => setSel(t.id)}
              onDoubleClick={() => void insertTemplate(t)}
              onDragStart={(e) => setDrag(e.dataTransfer, MIME.template, { id: t.id, kind: t.kind })}
              onContextMenu={(e) => showContextMenu(e, [
                { label: 'Insert', onClick: () => void insertTemplate(t), disabled: t.kind === 'variable' ? 'Drag variable templates to the Variables pane.' : false },
                { label: 'Rename...', onClick: async () => { const n = await promptText('Rename Template', 'Name', t.name); if (n) renameTemplate(t.id, n); } },
                { label: 'Delete', onClick: () => removeTemplate(t.id) },
              ])}>
              <Icon name="template" size={16} />
              <span className="sq-ptree-label">{t.name}</span>
            </div>
          )) : null}
        </div>
      ))}
      <div className="sq-ptree-row is-hint">&lt;Drag Template Here&gt;</div>
    </div>
  );
}

/** Inserts a step or sequence template into the current file. */
export async function insertTemplate(t: Template, at?: { group: import('../../shared/model/doc').StepGroupName; index: number }): Promise<void> {
  const { doc, seq } = current();
  if (!doc || !seq) { notify('Open a sequence file first.'); return; }
  try {
    if (t.kind === 'step') {
      const where = at ?? insertionPoint('below');
      if (where) await insertSteps(instantiateSteps(t, stepNames(seq)), where.group, where.index, 'Insert Template');
    } else if (t.kind === 'sequence') await addSequenceCopy(instantiateSequence(t, doc));
    else notify('Drag variable templates to the Variables pane.');
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}

// ---- IO Configurations ----

function IoTab() {
  return (
    <div className="sq-palette-empty" data-testid="sq-palette-io">
      <Icon name="stepIoConfig" size={24} />
      <p>IO Configurations are not supported.</p>
      <p className="sq-muted">They depend on NI hardware configuration software. Files that use them load and save unchanged.</p>
    </div>
  );
}
