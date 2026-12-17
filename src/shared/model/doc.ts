// Document shapes shared by every lane. Typed for the parts every tool touches (sequences, step groups,
// step settings, module calls); PropertyObject trees for everything type-specific, so nothing is lost.
// Names follow TestStand where files and expressions depend on them (plan D5).

import type { PropertyObject, UnknownXml } from './property';

export type StepGroupName = 'Setup' | 'Main' | 'Cleanup';
export const STEP_GROUPS: StepGroupName[] = ['Setup', 'Main', 'Cleanup'];

/** Adapter ids. Unknown adapters load and keep their data, and fail with a clear run-time error (plan A4). */
export type AdapterId =
  | 'None' | 'Sequence' | 'Python' | 'DotNet' | 'DLL' | 'CVI' | 'ActiveX' | 'LabVIEW' | 'LabVIEWNXG' | 'HTBasic'
  | 'LabFlow' | 'SCPI' | 'Executable' | (string & {});

export type ParamDirection = 'in' | 'out' | 'inout' | 'return';

export interface ModuleParam {
  name: string;
  /** Expression evaluated for inputs; lookup string written for outputs. */
  valueExpr: string;
  direction: ParamDirection;
  /** Declared type in the module ("Number", "String", "Boolean", "Container", "Int32", "double*", a .NET type...). */
  type?: string;
  useDefault?: boolean;
  extra?: Record<string, unknown>;
}

/** A code-module call. Adapter-specific fields go in `extra` and round-trip untouched. */
export interface ModuleCall {
  adapter: AdapterId;
  /** File: .py, .dll, .vi, .lfp, assembly path, sequence file path ('' = this file). */
  path?: string;
  /** Python module/function, DLL function, .NET class, VI path inside a library, sequence name. */
  entry?: string;
  className?: string;
  member?: string;
  params: ModuleParam[];
  /** Sequence call options. */
  seqCall?: {
    useCurrentFile?: boolean;
    sequenceExpr?: string;
    fileExpr?: string;
    executionMode?: 'sameThread' | 'newThread' | 'newExecution' | 'remote';
    remoteHost?: string;
    passByReference?: boolean;
  };
  loadOption?: 'preload' | 'preloadWhenOpening' | 'loadDynamically';
  unloadOption?: 'withSequenceFile' | 'afterStep' | 'afterSequence' | 'onError' | 'whenUnloadingFile';
  extra?: Record<string, unknown>;
}

export type RunMode = 'Normal' | 'Skip' | 'ForcePass' | 'ForceFail';
export type LoopType = 'None' | 'FixedIterations' | 'PassFailCount' | 'Custom';
export type PostAction =
  | { kind: 'next' }
  | { kind: 'goto'; stepId: string }
  | { kind: 'terminate' }
  | { kind: 'callback'; sequence: string }
  | { kind: 'break' }
  | { kind: 'customCondition'; condition: string; onTrue: PostAction; onFalse: PostAction };

export interface StepSettings {
  precondition: string;          // '' = always run
  runMode: RunMode;
  recordResult: boolean;
  ignoreRunTimeErrors: boolean;
  preExpression: string;
  postExpression: string;
  statusExpression: string;      // '' = step type default
  looping: {
    type: LoopType;
    iterations?: number;
    initExpr?: string; whileExpr?: string; incrementExpr?: string; statusExpr?: string;
    passCount?: number; failCount?: number; stopOn?: 'pass' | 'fail' | 'never';
    recordIterationResults?: boolean;
  };
  onPass: PostAction;
  onFail: PostAction;
  stepFailureCausesSequenceFailure: boolean;
  lock?: { name: string; lockType: 'none' | 'step' | 'useLockName' };
  batchSync?: 'none' | 'serial' | 'parallel' | 'oneThreadOnly';
  switching?: { routes: string[]; operation: 'connect' | 'disconnect' | 'connectDisconnect'; lifetime: 'step' | 'sequence' | 'execution' | 'manual' };
  requirements: string[];
  additionalResults: {
    name: string; valueExpr: string; condition?: string;
    /** Additional Results panel options (editor lane): report and limit/measurement flags, declared type. */
    includeInReport?: boolean; isMeasurement?: boolean; isLimit?: boolean; type?: string;
  }[];
  /** TestStand Step.TS.* and anything else unmodelled, kept for round-trip. */
  extra?: Record<string, unknown>;
}

export interface StepDoc {
  /** Unique id (TestStand Step.TS.Id); stable across saves. */
  id: string;
  name: string;
  /** Step type name as in files, e.g. "NumericLimitTest", "Action", "SequenceCall", "If", or a custom type. */
  type: string;
  adapter: AdapterId;
  module?: ModuleCall;
  /** Instance properties of the step type: Result, Limits, Comp, data for the type's edit tabs. A Container. */
  props: PropertyObject;
  settings: StepSettings;
  comment?: string;
  /** Block nesting depth is derived from flow-control steps; never stored. */
  unknown?: UnknownXml[];
}

export type SequenceKind = 'Normal' | 'Callback' | 'ExecutionEntryPoint' | 'ConfigurationEntryPoint';

export interface EntryPointOptions {
  nameExpr?: string;
  enabledExpr?: string;
  hiddenExpr?: string;
  ignoreClientFile?: boolean;
  hideEntryPoint?: boolean;
  showForAllWindows?: boolean;
  description?: string;
}

export interface SequenceDoc {
  name: string;
  kind: SequenceKind;
  comment?: string;
  /** Parameters and Locals are Containers. Locals.ResultList is created at run time. */
  parameters: PropertyObject;
  locals: PropertyObject;
  setup: StepDoc[];
  main: StepDoc[];
  cleanup: StepDoc[];
  /** Sequence properties: RecordResults, DisableResults, OptimizeNonReentrantCalls, EntryPoint options... */
  props: PropertyObject;
  unknown?: UnknownXml[];
}

export interface StepTypeSubstep {
  kind: 'PreStep' | 'PostStep' | 'Edit' | 'Custom';
  name: string;
  module: ModuleCall;
}

export interface StepTypeDef {
  /** Default instance settings and props for new steps. */
  defaultSettings?: Partial<StepSettings>;
  menuName?: string;
  menuPath?: string[];
  description?: string;
  iconName?: string;
  /** Module adapter forced for this type, or undefined for "any". */
  adapter?: AdapterId;
  designAdapter?: AdapterId;
  substeps: StepTypeSubstep[];
  /** `module` (steps lane): the module call a new step created from this template gets, per adapter when `adapter` is set. */
  codeTemplates: { name: string; description?: string; files: string[]; module?: ModuleCall; adapter?: AdapterId }[];
  /** Class properties (exist only on the type). A Container. */
  classProps?: PropertyObject;
  /** Properties shown disabled in Step Settings. */
  disabledProps?: string[];
}

export interface TypeDef {
  name: string;
  version: string;
  kind: 'DataType' | 'StepType';
  /** For DataType: the type's default value. For StepType: the instance property template (Step.*). */
  root: PropertyObject;
  stepType?: StepTypeDef;
  /** Enum values for enum data types. */
  enumValues?: { name: string; value: number }[];
  /** Enum options: strict refuses values that are not defined; flags allows OR-combinations of values. */
  enumOptions?: { strict?: boolean; flags?: boolean };
  protection?: 'none' | 'view' | 'edit';
  /**
   * Our salted hash of the protection password (types.ts setTypeProtection). A protected type read from a
   * TestStand file has no hash we understand, so it stays protected: never bypassed.
   */
  passwordHash?: string;
  /** Earliest engine version allowed to use this type (Type Properties > Version). */
  earliestVersion?: string;
  /** File the type definition came from (sequence file, palette, built-in). */
  sourceFile: string;
  modifiedSinceLastVersion?: boolean;
  unknown?: UnknownXml[];
}

export interface ModelOption { kind: 'station' | 'file' | 'none'; path?: string }

export interface SequenceFileDoc {
  /** Absolute path, or null for an unsaved file. */
  path: string | null;
  format: 'xml' | 'ini' | 'binary-converted' | 'new';
  /** TestStand file version string as read, e.g. "26.0.0.x"; written back on save. */
  fileVersion?: string;
  fileGlobals: PropertyObject;
  sequences: SequenceDoc[];
  types: TypeDef[];
  modelOption: ModelOption;
  /** File-level properties: comment, adapters used, load options, unique ids, version, etc. */
  props: PropertyObject;
  /** Password protection seen on load; never bypassed. */
  protection?: 'none' | 'lockedForEdit' | 'lockedForView';
  unknown?: UnknownXml[];
}

/** The station document: StationGlobals plus station options (Cfg). Saved to the station config folder. */
export interface StationDoc {
  stationGlobals: PropertyObject;
  options: PropertyObject;
  searchDirectories: { path: string; searchSubdirs: boolean; enabled: boolean; extensions?: string[] }[];
  typePalettes: string[];
  modelPath: string;
}

export interface WorkspaceDoc {
  path: string | null;
  projects: { path: string; name: string; items: WorkspaceItem[] }[];
  unknown?: UnknownXml[];
}
export type WorkspaceItem = { kind: 'file'; path: string } | { kind: 'folder'; name: string; items: WorkspaceItem[] };

export const STEP_STATUSES = ['Passed', 'Failed', 'Done', 'Error', 'Skipped', 'Terminated', 'Running', 'Looping'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];
