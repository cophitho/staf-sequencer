// Core step types (Task 15): Action, Sequence Call, Statement, Label, plus the helpers every family uses to
// describe a step type as data (a TypeDef of kind StepType with class and instance properties).
import { bool, container, num, str, type PropertyObject } from '../../model/property';
import { defaultSettings, newStep } from '../../model/factory';
import type { ModuleCall, StepDoc, StepSettings, TypeDef } from '../../model/doc';
import { register } from '../catalog';
import type { StepTypeInfo } from '../contracts';

/**
 * Class properties live only on the step type (Step type definition), never on instances. Instances get
 * the instance template plus defaults; reading a class property goes through the TypeDef.
 */
const classPropsByType = new Map<string, PropertyObject>();

/** Records class properties for a step type (used by stepTypeDef). */
export function setClassProps(type: string, props: PropertyObject): void {
  classPropsByType.set(type, props);
}

/** The built-in step type as a TypeDef, the same shape custom step types load as from files. */
export function stepTypeDef(info: StepTypeInfo): TypeDef {
  const sample = info.create();
  return {
    name: info.type,
    version: '1.0.0.0',
    kind: 'StepType',
    root: sample.props,
    stepType: {
      defaultSettings: sample.settings,
      menuName: info.displayName,
      description: info.description,
      adapter: info.fixedAdapter,
      substeps: [],
      codeTemplates: [],
      classProps: classPropsByType.get(info.type) ?? container('ClassProps'),
    },
    protection: 'none',
    sourceFile: '<built-in>',
  };
}

/** Builds a step with type-specific instance props on top of the common Result container. */
export function makeStep(
  type: string,
  name: string,
  extraProps: PropertyObject[] = [],
  settings: Partial<StepSettings> = {},
  over: Partial<StepDoc> = {},
): StepDoc {
  const s = newStep(type, name, { settings: defaultSettings(settings), ...over });
  s.props.fields!.push(...extraProps);
  return s;
}

const seqModule = (): ModuleCall => ({
  adapter: 'Sequence',
  path: '',
  entry: '',
  params: [],
  seqCall: { useCurrentFile: true, executionMode: 'sameThread' },
});

export const CORE_TYPES: StepTypeInfo[] = [
  {
    type: 'Action',
    displayName: 'Action',
    category: 'Actions',
    usesModule: true,
    editTabs: ['Module'],
    description: 'Calls a code module and records no pass or fail result.',
    create: (name = 'Action') => makeStep('Action', name),
  },
  {
    type: 'SequenceCall',
    displayName: 'Sequence Call',
    category: 'Sequence Call',
    usesModule: true,
    fixedAdapter: 'Sequence',
    editTabs: ['Module'],
    description: 'Calls another sequence, in this file or another one, on this thread, a new thread, a new execution or a remote station.',
    create: (name = 'Sequence Call') => makeStep('SequenceCall', name, [], {}, { adapter: 'Sequence', module: seqModule() }),
  },
  {
    type: 'Statement',
    displayName: 'Statement',
    category: 'Statement',
    usesModule: false,
    editTabs: ['Expression'],
    // TestStand keeps the Statement expression in the step's Post-Expression.
    description: 'Evaluates an expression.',
    create: (name = 'Statement') => makeStep('Statement', name, [], { recordResult: false }),
  },
  {
    type: 'Label',
    displayName: 'Label',
    category: 'Label',
    usesModule: false,
    editTabs: [],
    description: 'Marks a place in the sequence, for Goto steps and for reading.',
    create: (name = 'Label') => makeStep('Label', name, [], { recordResult: false }),
  },
];

// Class properties of the core types (on the type only). The Sequence Call type advertises its adapter.
setClassProps('SequenceCall', container('ClassProps', [str('Adapter', 'Sequence'), bool('AllowNewThread', true)]));
setClassProps('Action', container('ClassProps', [num('IconIndex', 0)]));

register(...CORE_TYPES);
