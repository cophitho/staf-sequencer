// Step type definition helper (used by every family file of the steps lane), custom step type data model
// helpers (Task 23), and the NI-only step types we load, keep and flag (plan A4).
import { register } from '../catalog';
import type { PaletteCategory, StepTypeInfo } from '../contracts';
import { baseResult, defaultSettings, newStep } from '../../model/factory';
import { bool, clone, container, field, num, str, type PropertyObject } from '../../model/property';
import type { AdapterId, StepDoc, StepSettings, StepTypeDef, TypeDef } from '../../model/doc';

export interface StepTypeSpec extends Omit<StepTypeInfo, 'create' | 'usesModule' | 'editTabs'> {
  usesModule?: boolean;
  editTabs?: string[];
  /** Extra Step.Result fields beyond Error, Status, ReportText, Common. */
  result?: () => PropertyObject[];
  /** Instance properties (Step.<name>) with their defaults. */
  props?: () => PropertyObject[];
  settings?: Partial<StepSettings>;
  /** Default adapter of a new step; 'None' for types that do not call a module. */
  adapter?: AdapterId;
}

/** Builds a StepTypeInfo whose create() gives a step with the type's default instance properties. */
export function defineStepType(spec: StepTypeSpec): StepTypeInfo {
  const { result, props, settings, adapter, ...info } = spec;
  return {
    usesModule: false,
    editTabs: [],
    ...info,
    create(name?: string): StepDoc {
      const r = baseResult();
      if (result) r.fields!.push(...result());
      const step = newStep(spec.type, name ?? spec.displayName, {
        adapter: spec.fixedAdapter ?? adapter ?? 'None',
        props: container('Step', [r, ...(props ? props() : [])]),
        settings: defaultSettings(settings),
      });
      return step;
    },
  };
}

/** Shorthand constructors for instance properties that hold expressions (stored as strings, like TestStand). */
export const exprProp = (name: string, value = '') => str(name, value);
export const timeoutProps = (exprName = 'TimeoutExpr') => [bool('TimeoutEnabled', false), exprProp(exprName, '5'), bool('ErrorOnTimeout', true)];

// ---- NI-only types: load, keep, flag (plan A4) --------------------------------------------------

const NI_ONLY = 'NI-only step type: it loads and saves unchanged but does not run in Test Sequencer.';
function unsupportedType(type: string, displayName: string, category: PaletteCategory, description: string): StepTypeInfo {
  return defineStepType({ type, displayName, category, description, unsupported: true, unsupportedReason: NI_ONLY });
}

export const UNSUPPORTED_TYPES: StepTypeInfo[] = [
  unsupportedType('NI_LabVIEWCheckRemoteSystemStatus', 'Check Remote System Status', 'LabVIEW Utility', 'Checks a LabVIEW Real-Time target (NI LabVIEW utility).'),
  unsupportedType('NI_LabVIEWRunVIAsynchronously', 'Run VI Asynchronously', 'LabVIEW Utility', 'Runs a VI asynchronously in the LabVIEW runtime (NI LabVIEW utility).'),
  unsupportedType('NI_LabVIEWDeployLibrary', 'Deploy Library', 'LabVIEW Utility', 'Deploys a LabVIEW library to a target (NI LabVIEW utility).'),
  unsupportedType('NI_LabVIEWNXGRunVIAsynchronously', 'Run LV NXG VI Asynchronously', 'LabVIEW Utility', 'Runs a LabVIEW NXG VI asynchronously (NI LabVIEW NXG utility).'),
  unsupportedType('NI_IOConfigCreateSessionsAndApply', 'Create Sessions and Apply Configuration', 'IO Configuration', 'Creates NI IO sessions from an IO configuration (NI IO Configuration).'),
  unsupportedType('NI_IOConfigApplyConfiguration', 'Apply Configuration', 'IO Configuration', 'Applies an NI IO configuration (NI IO Configuration).'),
  unsupportedType('NI_IOConfigCloseSessions', 'Close Sessions', 'IO Configuration', 'Closes NI IO sessions (NI IO Configuration).'),
  unsupportedType('NI_IviCNative', 'IVI-C Native', 'Instruments', 'Calls an IVI-C driver directly. Use the instrument class steps or a code module instead.'),
];

register(...UNSUPPORTED_TYPES);

// ---- custom step type data model (Task 23) ------------------------------------------------------

/** The tabs of the Step Type Properties dialog, in NI's order. */
export const STEP_TYPE_PROPERTY_TABS = [
  'General', 'Menu', 'Substeps', 'Default Run Options', 'Default Post Actions', 'Default Expressions',
  'Default Preconditions', 'Default Looping', 'Default Switching', 'Default Synchronization', 'Disable Properties',
  'Code Templates', 'Version',
] as const;

/** A flat, editable view of a step type's properties for the Step Type Properties dialog. */
export interface StepTypePropertiesModel {
  general: { name: string; description: string; designAdapter?: AdapterId; adapter?: AdapterId; iconName?: string };
  menu: { menuName: string; menuPath: string[] };
  substeps: StepTypeDef['substeps'];
  defaults: Partial<StepSettings>;
  disabledProps: string[];
  codeTemplates: StepTypeDef['codeTemplates'];
  version: { version: string; earliestVersion?: string; modifiedSinceLastVersion: boolean };
}

export function stepTypeProperties(t: TypeDef): StepTypePropertiesModel {
  const st = t.stepType ?? { substeps: [], codeTemplates: [] };
  return {
    general: { name: t.name, description: st.description ?? '', designAdapter: st.designAdapter, adapter: st.adapter, iconName: st.iconName },
    menu: { menuName: st.menuName ?? t.name, menuPath: [...(st.menuPath ?? [])] },
    substeps: clone(st.substeps),
    defaults: clone(st.defaultSettings ?? {}),
    disabledProps: [...(st.disabledProps ?? [])],
    codeTemplates: clone(st.codeTemplates),
    version: { version: t.version, earliestVersion: (t as { earliestVersion?: string }).earliestVersion, modifiedSinceLastVersion: !!t.modifiedSinceLastVersion },
  };
}

/** Applies an edited model to a type definition, marking it modified (Type_Versioning: bump on save). */
export function applyStepTypeProperties(t: TypeDef, m: StepTypePropertiesModel): TypeDef {
  const next = clone(t);
  next.name = m.general.name;
  next.stepType = {
    ...(next.stepType ?? { substeps: [], codeTemplates: [] }),
    description: m.general.description,
    designAdapter: m.general.designAdapter,
    adapter: m.general.adapter,
    iconName: m.general.iconName,
    menuName: m.menu.menuName,
    menuPath: [...m.menu.menuPath],
    substeps: clone(m.substeps),
    defaultSettings: clone(m.defaults),
    disabledProps: [...m.disabledProps],
    codeTemplates: clone(m.codeTemplates),
  };
  next.modifiedSinceLastVersion = true;
  return next;
}

/** A new, empty custom step type with the common Result container. */
export function newCustomStepType(name: string, sourceFile = ''): TypeDef {
  return {
    name, version: '1.0.0.0', kind: 'StepType', sourceFile,
    root: container('Step', [baseResult()], name),
    stepType: { substeps: [], codeTemplates: [], classProps: container('ClassProps'), menuName: name },
  };
}

/**
 * A new step instance of a custom step type: the instance template (root) deep-copied, class properties
 * left on the type, default settings applied. Class props live in stepType.classProps and never reach steps.
 */
export function instantiateStepType(t: TypeDef, name?: string): StepDoc {
  if (t.kind !== 'StepType') throw new Error(`${t.name} is a data type, not a step type.`);
  const st = t.stepType;
  const props = clone(t.root);
  props.name = 'Step';
  if (!field(props, 'Result')) (props.fields ??= []).unshift(baseResult());
  const step = newStep(t.name, name ?? st?.menuName ?? t.name, {
    adapter: st?.adapter ?? st?.designAdapter ?? 'None',
    props,
    settings: defaultSettings(clone(st?.defaultSettings ?? {})),
  });
  return step;
}

/** Version strings compare numerically per dotted part ("1.10.0.0" > "1.9.0.0"). */
export function compareTypeVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => Number(x) || 0);
  const pb = b.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/**
 * How a step type in a file relates to the loaded one (Type_Versioning.txt). 'conflict' means same version
 * but different content, or a modified type: the user must choose; nothing is upgraded silently.
 */
export function stepTypeCompatibility(inFile: TypeDef, loaded: TypeDef): 'same' | 'fileNewer' | 'loadedNewer' | 'conflict' {
  const c = compareTypeVersions(inFile.version, loaded.version);
  if (c > 0) return 'fileNewer';
  if (c < 0) return 'loadedNewer';
  if (inFile.modifiedSinceLastVersion || loaded.modifiedSinceLastVersion) return 'conflict';
  return JSON.stringify(stripSource(inFile)) === JSON.stringify(stripSource(loaded)) ? 'same' : 'conflict';
}
function stripSource(t: TypeDef): unknown {
  const { sourceFile: _s, ...rest } = t;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

/** Instance values that a newer step type adds get the type's defaults; existing values are kept. */
export function upgradeStepInstance(step: StepDoc, t: TypeDef): StepDoc {
  const next = clone(step);
  mergeMissing(next.props, t.root);
  return next;
}
function mergeMissing(target: PropertyObject, template: PropertyObject): void {
  for (const f of template.fields ?? []) {
    const have = field(target, f.name);
    if (!have) (target.fields ??= []).push(clone(f));
    else if (have.kind === 'Container' && f.kind === 'Container') mergeMissing(have, f);
  }
}

export { bool, num, str };
