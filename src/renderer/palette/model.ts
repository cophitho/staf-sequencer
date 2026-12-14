// Pure logic behind the Insertion Palette (Task 41): adapters, the Step Types tree (built from whatever the
// steps registry and the open file hold), creating steps, file drops, Step Type Combination and Templates.
import type { AdapterId, SequenceDoc, SequenceFileDoc, StepDoc, TypeDef } from '../../shared/model/doc';
import { defaultSettings, newId, newStep } from '../../shared/model/factory';
import type { PropertyObject } from '../../shared/model/property';
import type { PaletteCategory, StepTypeInfo } from '../../shared/steps/contracts';
import { getStepType, stepTypes } from '../../shared/steps/registry';
import { cloneSteps, uniqueName, uniqueSequenceName } from '../steps/model';

// ---- adapters ----

export interface AdapterChoice { id: AdapterId; label: string; note?: string }

/** The adapter selector above the Step Types tree. `note` flags adapters that cannot run everywhere. */
export const ADAPTERS: AdapterChoice[] = [
  { id: 'None', label: '<None>' },
  { id: 'LabVIEW', label: 'LabVIEW' },
  { id: 'LabVIEWNXG', label: 'LabVIEW NXG', note: 'LabVIEW NXG modules load and save but do not run.' },
  { id: 'CVI', label: 'LabWindows/CVI' },
  { id: 'DLL', label: 'C/C++ DLL' },
  { id: 'DotNet', label: '.NET' },
  { id: 'ActiveX', label: 'ActiveX/COM', note: 'ActiveX/COM runs on Windows only.' },
  { id: 'HTBasic', label: 'HTBasic', note: 'HTBasic modules load and save but do not run.' },
  { id: 'Sequence', label: 'Sequence' },
  { id: 'Python', label: 'Python' },
  { id: 'LabFlow', label: 'LabFlow' },
  { id: 'SCPI', label: 'SCPI' },
];

export function adapterLabel(id: string | undefined): string {
  return ADAPTERS.find((a) => a.id === id)?.label ?? id ?? '<None>';
}

// ---- the Step Types tree ----

export interface PaletteType {
  type: string;
  displayName: string;
  category: string;
  usesModule: boolean;
  fixedAdapter?: string;
  unsupported?: string;
  description: string;
  source: 'builtin' | 'file';
}

export type PaletteNode =
  | { kind: 'folder'; name: string; children: PaletteType[] }
  | { kind: 'type'; item: PaletteType };

/** Categories that show as single items at the top level, in the Sequence Editor's order. */
const SINGLES: string[] = [
  'Actions', 'FTP Files', 'Additional Results', 'Sequence Call', 'Statement', 'Property Loader', 'Label',
  'Message Popup', 'Call Executable',
];
/** Folders after the single items. Tests comes first, above everything. */
const FOLDERS: string[] = [
  'Flow Control', 'Synchronization', 'Database', 'Data Streams', 'Instruments', 'Switching', 'LabVIEW Utility',
  'IO Configuration', 'Custom',
];

function fromInfo(i: StepTypeInfo): PaletteType {
  return {
    type: i.type, displayName: i.displayName, category: i.category, usesModule: i.usesModule, fixedAdapter: i.fixedAdapter,
    unsupported: i.unsupported ? ((i as { unsupportedReason?: string }).unsupportedReason ?? 'This step type loads and saves but does not run in Test Sequencer.') : undefined,
    description: i.description, source: 'builtin',
  };
}

function fromTypeDef(t: TypeDef): PaletteType {
  return {
    type: t.name, displayName: t.stepType?.menuName || t.name, category: t.stepType?.menuPath?.[0] ?? 'Custom',
    usesModule: !t.stepType?.adapter || t.stepType.adapter !== 'None', fixedAdapter: t.stepType?.adapter,
    description: t.stepType?.description ?? '', source: 'file',
  };
}

/** Builds the tree from registered types plus step types defined in the open file. */
export function paletteTree(types: StepTypeInfo[] = stepTypes(), fileTypes: TypeDef[] = []): PaletteNode[] {
  const known = new Set(types.map((t) => t.type));
  const items = [
    ...types.map(fromInfo),
    ...fileTypes.filter((t) => t.kind === 'StepType' && !known.has(t.name)).map(fromTypeDef),
  ];
  const byCat = new Map<string, PaletteType[]>();
  for (const it of items) byCat.set(it.category, [...(byCat.get(it.category) ?? []), it]);
  const nodes: PaletteNode[] = [];
  const used = new Set<string>();
  const folder = (name: string) => {
    const children = byCat.get(name);
    used.add(name);
    if (children?.length) nodes.push({ kind: 'folder', name, children });
  };
  folder('Tests');
  for (const name of SINGLES) {
    used.add(name);
    for (const item of byCat.get(name) ?? []) nodes.push({ kind: 'type', item });
  }
  for (const name of FOLDERS) folder(name);
  for (const name of [...byCat.keys()].sort()) if (!used.has(name)) folder(name);
  return nodes;
}

// ---- creating steps ----

/** A new step of a palette type, named uniquely in the sequence, using the selected adapter if it takes one. */
export function createStep(type: string, adapter: AdapterId, taken: Iterable<string>, fileTypes: TypeDef[] = []): StepDoc {
  const info = getStepType(type);
  let step: StepDoc;
  let usesModule: boolean;
  let fixed: string | undefined;
  if (info) {
    step = info.create();
    usesModule = info.usesModule;
    fixed = info.fixedAdapter;
  } else {
    const def = fileTypes.find((t) => t.name === type && t.kind === 'StepType');
    if (!def) throw new Error(`Step type "${type}" is not available.`);
    step = newStep(def.name, def.stepType?.menuName || def.name, {
      props: structuredClone(def.root),
      settings: defaultSettings(def.stepType?.defaultSettings),
    });
    fixed = def.stepType?.adapter;
    usesModule = fixed !== 'None';
  }
  step.name = uniqueName(step.name, taken);
  const chosen = fixed ?? (usesModule ? adapter : undefined);
  if (chosen && chosen !== 'None' && usesModule) {
    step.adapter = chosen;
    step.module = { ...(step.module ?? { params: [] }), adapter: chosen, params: step.module?.params ?? [] };
  }
  return step;
}

/** Adapter for a code-module file dropped on the grid, or null when we do not call that kind of file. */
export function adapterForFile(path: string): AdapterId | null {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  if (ext === 'py') return 'Python';
  if (ext === 'dll') return 'DLL';
  if (ext === 'vi' || ext === 'vim') return 'LabVIEW';
  if (ext === 'lfp') return 'LabFlow';
  return null;
}

/** An Action step that calls the dropped file with the matching adapter. */
export function stepForFile(path: string, taken: Iterable<string>): StepDoc {
  const adapter = adapterForFile(path);
  if (!adapter) throw new Error('Drop a .py, .dll, .vi or .lfp file to create a step.');
  const file = path.split(/[\\/]/).pop() ?? path;
  const name = uniqueName(file.replace(/\.[^.]+$/, '') || 'Action', taken);
  const step = getStepType('Action')?.create(name) ?? newStep('Action', name);
  step.name = name;
  step.adapter = adapter;
  step.module = { ...(step.module ?? {}), adapter, path, params: step.module?.params ?? [] };
  return step;
}

// ---- Step Type Combination (Step_Type_Combination.txt) ----

function mergeFields(a: PropertyObject | undefined, b: PropertyObject | undefined): PropertyObject | undefined {
  if (!a) return b && structuredClone(b);
  if (!b) return structuredClone(a);
  const out = structuredClone(a);
  const names = new Set((a.fields ?? []).map((f) => f.name.toLowerCase()));
  out.fields = [...(out.fields ?? []), ...(b.fields ?? []).filter((f) => !names.has(f.name.toLowerCase())).map((f) => structuredClone(f))];
  return out;
}

/**
 * Combines two step types into a new one: every custom property and substep of both; on a name clash the
 * first type (the one the combine started from) wins. Built-in settings and the default module come from
 * the first type.
 */
export function combineStepTypes(first: TypeDef, second: TypeDef, name: string): TypeDef {
  const s1 = first.stepType ?? { substeps: [], codeTemplates: [] };
  const s2 = second.stepType ?? { substeps: [], codeTemplates: [] };
  const subNames = new Set(s1.substeps.map((s) => `${s.kind}:${s.name}`));
  return {
    name,
    version: '1.0.0.0',
    kind: 'StepType',
    root: mergeFields(first.root, second.root)!,
    stepType: {
      ...structuredClone(s1),
      menuName: name,
      description: `Combines ${first.stepType?.menuName || first.name} with ${second.stepType?.menuName || second.name}.`,
      substeps: [...structuredClone(s1.substeps), ...structuredClone(s2.substeps.filter((s) => !subNames.has(`${s.kind}:${s.name}`)))],
      classProps: mergeFields(s1.classProps, s2.classProps),
      codeTemplates: structuredClone(s1.codeTemplates),
    },
    protection: 'none',
    sourceFile: '',
    modifiedSinceLastVersion: true,
  };
}

/** A built-in or file step type as a TypeDef, so it can be combined. */
export function typeDefFor(type: string, fileTypes: TypeDef[], builtinDef: (info: StepTypeInfo) => TypeDef): TypeDef | undefined {
  const file = fileTypes.find((t) => t.name === type && t.kind === 'StepType');
  if (file) return file;
  const info = getStepType(type);
  return info ? builtinDef(info) : undefined;
}

/** Valid type name for a combined type: letters, digits, underscores; unique in the file. */
export function combinedTypeName(a: string, b: string, doc: SequenceFileDoc | undefined): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '');
  const base = `${clean(a)}_${clean(b)}`;
  const taken = new Set([...(doc?.types ?? []).map((t) => t.name), ...stepTypes().map((t) => t.type)]);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

// ---- Templates (Insertion Palette, Templates list) ----

export type TemplateKind = 'step' | 'variable' | 'sequence';
export interface Template {
  id: string;
  name: string;
  kind: TemplateKind;
  steps?: StepDoc[];
  variable?: PropertyObject;
  sequence?: SequenceDoc;
}

export const TEMPLATE_FOLDERS: { kind: TemplateKind; label: string }[] = [
  { kind: 'step', label: 'Steps' }, { kind: 'variable', label: 'Variables' }, { kind: 'sequence', label: 'Sequences' },
];

export function templateFromSteps(steps: StepDoc[], name?: string): Template {
  if (!steps.length) throw new Error('Select steps to save as a template.');
  return { id: newId(), kind: 'step', name: name ?? (steps.length === 1 ? steps[0].name : `${steps[0].name} (+${steps.length - 1})`), steps: structuredClone(steps) };
}
export function templateFromSequence(seq: SequenceDoc): Template {
  return { id: newId(), kind: 'sequence', name: seq.name, sequence: structuredClone(seq) };
}
export function templateFromVariable(prop: PropertyObject): Template {
  return { id: newId(), kind: 'variable', name: prop.name, variable: structuredClone(prop) };
}

/** Fresh copies of a step template's steps (new ids). */
export function instantiateSteps(t: Template, taken: Iterable<string> = []): StepDoc[] {
  if (t.kind !== 'step' || !t.steps) throw new Error('That template holds no steps.');
  const copies = cloneSteps(t.steps);
  const names = [...taken];
  for (const c of copies) { c.name = uniqueName(c.name, names); names.push(c.name); }
  return copies;
}

/** A copy of a sequence template with a unique name and new step ids. */
export function instantiateSequence(t: Template, doc: SequenceFileDoc): SequenceDoc {
  if (t.kind !== 'sequence' || !t.sequence) throw new Error('That template holds no sequence.');
  const s = structuredClone(t.sequence);
  s.name = uniqueSequenceName(doc, s.name);
  s.setup = cloneSteps(s.setup);
  s.main = cloneSteps(s.main);
  s.cleanup = cloneSteps(s.cleanup);
  return s;
}

export function instantiateVariable(t: Template): PropertyObject {
  if (t.kind !== 'variable' || !t.variable) throw new Error('That template holds no variable.');
  return structuredClone(t.variable);
}

export function categoryOf(type: string): PaletteCategory | string | undefined {
  return getStepType(type)?.category;
}
