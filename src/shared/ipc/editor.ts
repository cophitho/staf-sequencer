// Editor lane IPC (Tasks 43-47): station document (Station Globals and Station Options), editor
// preferences (Sequence Editor Options, Debug, Adapters, External Viewers, Tools menu, File Format),
// the workspace, Find in Files on disk, path checks, and small shell helpers.
// The typed StationOptions model lives here so the engine and other lanes read one shape.
import type { ModelOption, StationDoc, WorkspaceDoc } from '../model/doc';
import type { ModelDescriptor } from '../model/process-model';
import type { PropertyObject } from '../model/property';
import type { FindMatch, FindQuery } from '../find/find';
import type { ShiftScheduleConfig } from './station';

export const EDITOR_IPC = {
  stationGet: 'editor:station:get', stationSet: 'editor:station:set', stationEvent: 'editor:station:event',
  prefsGet: 'editor:prefs:get', prefsSet: 'editor:prefs:set',
  workspaceGet: 'editor:ws:get', workspaceSet: 'editor:ws:set', workspaceOpen: 'editor:ws:open', workspaceSaveAs: 'editor:ws:saveAs',
  pickFiles: 'editor:pick', pathStatus: 'editor:pathStatus', findInFiles: 'editor:findInFiles', reveal: 'editor:reveal',
  copyText: 'editor:copy', exportItems: 'editor:export', importItems: 'editor:import',
  modelInfo: 'editor:modelInfo', openModelFile: 'editor:openModelFile',
  stationImportCfg: 'editor:stationImportCfg', stationExportCfg: 'editor:stationExportCfg',
  listGacAssemblies: 'editor:module:gac',
  inspectDotNet: 'editor:module:inspectDotNet',
  inspectDotNetType: 'editor:module:inspectDotNetType',
  inspectDll: 'editor:module:inspectDll',
  inspectPython: 'editor:module:inspectPython',
  inspectLabView: 'editor:module:inspectLabView',
  listComServers: 'editor:module:comServers',
  inspectCom: 'editor:module:inspectCom',
  featureCallsList: 'editor:featureCalls:list',
  featureCallsSave: 'editor:featureCalls:save',
  featureCallsDelete: 'editor:featureCalls:delete',
  scaffoldPlugin: 'editor:plugin:scaffold',
  scaffoldFramework: 'editor:framework:scaffold',
} as const;

// ---- Station Options (NI Station Options dialog box, all tabs) -----------------------------------

export type TimeLimitAction = 'prompt' | 'terminate' | 'abort' | 'kill';
export interface TimeLimit { enabled: boolean; seconds: number; action: TimeLimitAction }
export interface TimeLimitSet { executing: TimeLimit; terminating: TimeLimit; aborting: TimeLimit }

export interface StationOptions {
  execution: {
    enableBreakpoints: boolean; honorBreakpointsWhileTerminating: boolean; allowBreakInCodeModules: boolean;
    enableTracing: boolean; traceSpeed: number; traceIntoSetupCleanup: boolean; traceIntoPrePostStepCallbacks: boolean;
    traceIntoPostActionCallbacks: boolean; traceIntoDisabledSequenceCalls: boolean; traceWhileTerminating: boolean;
    traceIntoSeparateExecutionCallbacks: boolean; traceIntoEntryPoints: boolean;
    interactive: {
      recordResults: boolean; runSetupCleanup: boolean; evaluatePreconditions: boolean;
      branchingMode: 'ignoreAll' | 'ignoreUnselected' | 'gotoEndOnUnselected' | 'errorOnUnselected' | 'allowAll';
      propagateFailures: boolean;
    };
    onRunTimeError: 'showDialog' | 'runCleanup' | 'ignore' | 'abort';
    gotoCleanupOnSequenceFailure: boolean;
    disableResultRecording: boolean;
  };
  timeLimits: { normal: TimeLimitSet; exiting: TimeLimitSet };
  file: {
    typeConflictResolution: 'always' | 'ifPalettesUnmodified' | 'ifPaletteHigher' | 'never';
    autoIncrementFileVersion: boolean;
    fileVersionField: 'major' | 'minor' | 'revision' | 'build';
    beforeSavingModifiedTypes: 'autoIncrement' | 'prompt' | 'none';
    typeVersionField: 'major' | 'minor' | 'revision' | 'build';
    stationGlobalsBackups: number;
  };
  preferences: {
    showHiddenProperties: boolean; promptToFindFiles: boolean; reloadDocumentsWithWorkspace: boolean; reloadLastWorkspace: boolean;
    specifyStepsInExpression: 'ask' | 'id' | 'name';
    autoVariablesContext: 'locals' | 'fileGlobals' | 'stationGlobals';
    configDirectory: string; useComputerNameForStationId: boolean; stationId: string; cpuAffinity: string; preloadDialogDelay: number;
  };
  model: {
    useStationModel: boolean; allowOtherModels: boolean; stationModel: string;
    numTestSockets: number; parallelShowUutDlg: boolean; batchTileWindows: boolean; discardResults: boolean; showUutBanner: boolean;
  };
  userManager: { file: string; checkPrivileges: boolean; requireLogin: boolean; autoLoginSystemUser: boolean; loginOnStart: boolean };
  remoteExecution: { allowRemoteCalls: boolean; allowAllUsers: boolean };
  localization: { language: string; localizedDecimalPoint: boolean };
  sourceControl: { checkOutWhenEdited: boolean; promptToAddOnInsert: boolean; useDialogForCheckout: boolean; displayOnlySelected: boolean; provider: string };
  shifts: ShiftScheduleConfig;
}

const limit = (action: TimeLimitAction = 'prompt'): TimeLimit => ({ enabled: false, seconds: 60, action });
const limitSet = (): TimeLimitSet => ({ executing: limit(), terminating: limit(), aborting: limit('kill') });

export function defaultStationOptions(): StationOptions {
  return {
    execution: {
      enableBreakpoints: true, honorBreakpointsWhileTerminating: false, allowBreakInCodeModules: true,
      enableTracing: true, traceSpeed: 0, traceIntoSetupCleanup: true, traceIntoPrePostStepCallbacks: false,
      traceIntoPostActionCallbacks: false, traceIntoDisabledSequenceCalls: false, traceWhileTerminating: false,
      traceIntoSeparateExecutionCallbacks: false, traceIntoEntryPoints: false,
      interactive: { recordResults: true, runSetupCleanup: false, evaluatePreconditions: false, branchingMode: 'ignoreUnselected', propagateFailures: false },
      onRunTimeError: 'showDialog', gotoCleanupOnSequenceFailure: false, disableResultRecording: false,
    },
    timeLimits: { normal: limitSet(), exiting: { executing: { enabled: true, seconds: 10, action: 'prompt' }, terminating: { enabled: true, seconds: 10, action: 'prompt' }, aborting: { enabled: true, seconds: 10, action: 'kill' } } },
    file: { typeConflictResolution: 'ifPalettesUnmodified', autoIncrementFileVersion: true, fileVersionField: 'build', beforeSavingModifiedTypes: 'prompt', typeVersionField: 'build', stationGlobalsBackups: 1 },
    preferences: {
      showHiddenProperties: false, promptToFindFiles: true, reloadDocumentsWithWorkspace: true, reloadLastWorkspace: true,
      specifyStepsInExpression: 'ask', autoVariablesContext: 'locals', configDirectory: '', useComputerNameForStationId: true,
      stationId: '', cpuAffinity: '-1', preloadDialogDelay: 1,
    },
    model: {
      useStationModel: true, allowOtherModels: true, stationModel: 'SequentialModel.seq',
      numTestSockets: 2, parallelShowUutDlg: true, batchTileWindows: true, discardResults: false, showUutBanner: true,
    },
    userManager: { file: '', checkPrivileges: true, requireLogin: false, autoLoginSystemUser: false, loginOnStart: true },
    remoteExecution: { allowRemoteCalls: false, allowAllUsers: false },
    localization: { language: 'English', localizedDecimalPoint: false },
    sourceControl: { checkOutWhenEdited: true, promptToAddOnInsert: true, useDialogForCheckout: true, displayOnlySelected: true, provider: 'Git' },
    shifts: {
      mode: 'calendar',
      shifts: [
        { id: 'shift1', name: 'Shift 1 (Day)', startTime: '06:00', endTime: '14:00' },
        { id: 'shift2', name: 'Shift 2 (Swing)', startTime: '14:00', endTime: '22:00' },
        { id: 'shift3', name: 'Shift 3 (Night)', startTime: '22:00', endTime: '06:00' },
      ],
    },
  };
}

type Plain = string | number | boolean | Plain[] | { [k: string]: Plain };

/** Plain JSON-like object to a PropertyObject container (keys become property names, order kept). */
export function plainToProps(name: string, v: Plain): PropertyObject {
  if (typeof v === 'string') return { name, kind: 'String', value: v, flags: 0 };
  if (typeof v === 'number') return { name, kind: 'Number', value: v, flags: 0 };
  if (typeof v === 'boolean') return { name, kind: 'Boolean', value: v, flags: 0 };
  if (Array.isArray(v)) {
    const elements = v.map((e, i) => plainToProps(`[${i}]`, e));
    return { name, kind: 'Array', flags: 0, elementType: { kind: elements[0]?.kind ?? 'String' }, lowerBounds: [0], upperBounds: [v.length - 1], elements };
  }
  return { name, kind: 'Container', flags: 0, fields: Object.entries(v).map(([k, x]) => plainToProps(k, x)) };
}

/** Reads `p` over `defaults`: missing or mistyped values keep the default, so old station files still load. */
export function propsToPlain<T>(p: PropertyObject | undefined, defaults: T): T {
  if (!p) return defaults;
  if (Array.isArray(defaults)) return (p.kind === 'Array' ? (p.elements ?? []).map((e) => propsToPlain(e, (defaults as unknown[])[0] ?? '')) : defaults) as T;
  if (defaults !== null && typeof defaults === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, d] of Object.entries(defaults as Record<string, unknown>)) out[k] = propsToPlain(p.fields?.find((f) => f.name === k), d);
    return out as T;
  }
  const v = p.value;
  if (typeof defaults === 'number') return (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : defaults) as T;
  if (typeof v === typeof defaults) return v as T;
  return defaults;
}

/** The typed station options of a station document. Other lanes call this instead of walking props. */
export function readStationOptions(doc: Pick<StationDoc, 'options'> & Partial<Pick<StationDoc, 'modelPath'>>): StationOptions {
  const opts = propsToPlain(doc.options, defaultStationOptions());
  const hasExplicitStationModel = !!doc.options?.fields
    ?.find((f) => f.name === 'model')
    ?.fields?.some((f) => f.name === 'stationModel' && typeof f.value === 'string' && f.value.length > 0);
  if (!hasExplicitStationModel && doc.modelPath) {
    opts.model.stationModel = doc.modelPath;
  }
  return opts;
}

export function writeStationOptions(doc: StationDoc, options: StationOptions): StationDoc {
  const nextOpts = plainToProps('StationOptions', options as unknown as Plain);
  const known = new Set((nextOpts.fields ?? []).map((f) => f.name));
  const extra = (doc.options?.fields ?? [])
    .filter((f) => !known.has(f.name))
    .map((f) => structuredClone(f));
  if (extra.length) nextOpts.fields = [...(nextOpts.fields ?? []), ...extra];
  const syncedModel = options.model?.stationModel?.trim() || doc.modelPath;
  return { ...doc, options: nextOpts, modelPath: syncedModel };
}

// ---- Editor preferences --------------------------------------------------------------------------

export interface ToolsMenuItem {
  id: string;
  text: string;
  type: 'command' | 'sequence' | 'submenu' | 'sequenceFile';
  textExpr?: string;
  separatorBefore?: boolean;
  hiddenExpr?: string;
  enableExpr?: string;
  command?: string;
  arguments?: string;
  useArgumentsExpr?: boolean;
  initialDirectory?: string;
  editsSelectedFile?: boolean;
  sequenceFile?: string;
  sequence?: string;
  children?: ToolsMenuItem[];
}

export interface ExternalViewer { format: string; viewer: string; arguments: string; autoLaunch: boolean }

export interface EditorPrefs {
  sequenceEditor: {
    closeCompletedExecutions: boolean; disableViewUserManager: boolean; allowEditReadOnly: boolean; showListTooltips: boolean;
    uniqueStepNames: boolean; mruSequenceFiles: number; mruWorkspaces: number;
    saveBeforeRunning: 'prompt' | 'always' | 'never'; backupOnResave: 'prompt' | 'always' | 'never';
    displayDocumentsInTabs: boolean; lockToolbarsMenus: boolean; lockPanes: boolean;
    savedConfigurations: string[]; autoLoadConfiguration: string;
  };
  debug: { stackChecking: boolean; bufferChecking: boolean; reportObjectLeaks: boolean; sendOutputToDebugger: boolean; reportKnownProblems: boolean };
  /** Per-adapter settings from the Adapter Configuration dialog (adapter id -> field -> value). */
  adapters: Record<string, Record<string, string | number | boolean>>;
  externalViewers: { viewers: ExternalViewer[]; autoLaunchDefault: boolean };
  toolsMenu: ToolsMenuItem[];
  fileFormat: { newFileFormat: string; files: { path: string; format: string }[] };
  findHistory: string[];
}

export function defaultEditorPrefs(): EditorPrefs {
  return {
    sequenceEditor: {
      closeCompletedExecutions: false, disableViewUserManager: false, allowEditReadOnly: false, showListTooltips: true,
      uniqueStepNames: true, mruSequenceFiles: 8, mruWorkspaces: 4, saveBeforeRunning: 'prompt', backupOnResave: 'prompt',
      displayDocumentsInTabs: true, lockToolbarsMenus: false, lockPanes: false, savedConfigurations: [], autoLoadConfiguration: '',
    },
    debug: { stackChecking: false, bufferChecking: false, reportObjectLeaks: false, sendOutputToDebugger: false, reportKnownProblems: true },
    adapters: {},
    externalViewers: { viewers: [], autoLaunchDefault: false },
    toolsMenu: [],
    fileFormat: { newFileFormat: 'XML 2026', files: [] },
    findHistory: [],
  };
}

// ---- Workspace and Find in Files -----------------------------------------------------------------

export interface WorkspaceState { doc: WorkspaceDoc | null; dirty: boolean }

export interface FindInFilesRequest {
  query: FindQuery;
  /** Folder to search (all .seq files), or explicit files. Open files are searched by the renderer. */
  dir?: string;
  recursive?: boolean;
  files?: string[];
  /** Paths already open in the editor; main skips them. */
  skip?: string[];
}

export interface FindInFilesResult { matches: Omit<FindMatch, 'site'>[]; errors: { file: string; message: string }[]; searched: number }

export interface PathStatus { path: string; resolved: string | null }

export interface PickOptions { title?: string; directory?: boolean; multi?: boolean; extensions?: string[]; save?: boolean; defaultPath?: string }

export interface EditorResult { ok: boolean; error?: string }

export interface GacAssemblyEntry {
  name: string;
  version: string;
  fullName: string;
  path: string;
  scope: 'GAC_MSIL' | 'GAC_32' | 'GAC_64' | 'Runtime';
  bitness: string;
}

export interface DotNetEnumValue {
  name: string;
  value: number;
}

export interface DotNetParamInfo {
  name: string;
  type: string;
  direction: 'in' | 'out' | 'inout';
  hasDefault?: boolean;
  defaultValue?: string | null;
  doc?: string;
  isEnum?: boolean;
  enumValues?: DotNetEnumValue[];
}

export interface DotNetMemberInfo {
  kind: 'constructor' | 'method' | 'property' | 'field';
  name: string;
  isStatic: boolean;
  params?: DotNetParamInfo[];
  returnType?: string;
  returnIsEnum?: boolean;
  type?: string;
  isEnum?: boolean;
  enumValues?: DotNetEnumValue[];
  canRead?: boolean;
  canWrite?: boolean;
  doc?: string;
  returnDoc?: string;
}

export interface DotNetTypeInfo {
  name: string;
  isEnum: boolean;
  isFlags?: boolean;
  enumValues?: DotNetEnumValue[];
  isValueType: boolean;
  doc?: string;
  members: DotNetMemberInfo[];
}

export interface DotNetInspectResult {
  ok: boolean;
  assembly?: string;
  assemblyFullName?: string;
  resolvedPath?: string | null;
  bitness?: string;
  targetFramework?: string;
  types: DotNetTypeInfo[];
  error?: string;
}

export interface DllParamInfo {
  name: string;
  type: string;
  direction: 'in' | 'out' | 'inout' | 'return';
  isStringBuffer?: boolean;
  doc?: string;
}

export interface DllFunctionInfo {
  name: string;
  convention: 'cdecl' | 'stdcall' | 'fastcall' | 'thiscall';
  returnType: string;
  params: DllParamInfo[];
  fromHeader: boolean;
  doc?: string;
}

export interface DllInspectResult {
  ok: boolean;
  resolvedPath?: string | null;
  bitness?: string;
  isManaged?: boolean;
  headerPath?: string | null;
  functions: DllFunctionInfo[];
  error?: string;
}

export interface PythonParamInfo {
  name: string;
  type?: string;
  defaultValue?: string;
  hasDefault?: boolean;
  kind?: 'positional' | 'vararg' | 'kwarg';
}

export interface PythonMemberInfo {
  kind: 'function' | 'constructor' | 'method' | 'staticmethod' | 'classmethod' | 'property' | 'attribute';
  name: string;
  params: PythonParamInfo[];
  returnType?: string;
  doc?: string;
  canWrite?: boolean;
}

export interface PythonClassInfo {
  name: string;
  doc?: string;
  members: PythonMemberInfo[];
}

export interface PythonInspectResult {
  ok: boolean;
  resolvedPath?: string | null;
  moduleDoc?: string;
  functions: PythonMemberInfo[];
  classes: PythonClassInfo[];
  error?: string;
}

export interface LabViewTerminalInfo {
  name: string;
  type: string;
  direction: 'in' | 'out';
  required?: 'required' | 'recommended' | 'optional';
  doc?: string;
}

export interface LabViewProjectItem {
  name: string;
  kind: 'VI' | 'LVClass';
  path: string;
}

export interface LabViewInspectResult {
  ok: boolean;
  resolvedPath?: string | null;
  kind?: 'vi' | 'lvproj' | 'dll';
  labviewInstalled?: string;
  projectItems?: LabViewProjectItem[];
  terminals?: LabViewTerminalInfo[];
  dllInfo?: DllInspectResult;
  error?: string;
}

export interface ComServerEntry {
  progId: string;
  description: string;
  clsid?: string;
}

export interface ComMemberInfo {
  kind: 'method' | 'property';
  name: string;
  access?: 'get' | 'set';
  returnType?: string;
  doc?: string;
  params: { name: string; type: string; direction: 'in' | 'out' | 'inout' | 'return' }[];
}

export interface ComTypeInfo {
  name: string;
  doc?: string;
  members: ComMemberInfo[];
}

export interface ComInspectResult {
  ok: boolean;
  server?: string;
  types: ComTypeInfo[];
  error?: string;
}

export interface EditorApi {
  station: {
    get(): Promise<StationDoc>;
    set(doc: StationDoc): Promise<EditorResult>;
    onChange(cb: (doc: StationDoc) => void): () => void;
    importCfg(): Promise<{ ok: boolean; found?: string[]; warnings?: string[]; error?: string } | null>;
    exportCfg(): Promise<{ ok: boolean; files?: string[]; error?: string } | null>;
  };
  prefs: { get(): Promise<EditorPrefs>; set(patch: Partial<EditorPrefs>): Promise<EditorPrefs> };
  workspace: {
    get(): Promise<WorkspaceState>;
    set(doc: WorkspaceDoc | null, dirty?: boolean): Promise<EditorResult>;
    open(): Promise<WorkspaceState | null>;
    saveAs(): Promise<EditorResult>;
  };
  pickFiles(opts: PickOptions): Promise<string[]>;
  /** Resolves each path against the base folder and the station search directories. */
  pathStatus(paths: string[], baseDir?: string | null): Promise<PathStatus[]>;
  findInFiles(req: FindInFilesRequest): Promise<FindInFilesResult>;
  reveal(path: string): Promise<void>;
  copyText(text: string): Promise<void>;
  /** Writes JSON to a file the user picks (Tools menu export, Export Items to File). */
  exportItems(data: unknown, defaultName: string): Promise<EditorResult>;
  importItems(): Promise<unknown | null>;
  modelInfo(option?: ModelOption, clientPath?: string | null): Promise<ModelDescriptor>;
  openModelFile(path?: string): Promise<{ docId?: string; error?: string }>;
  listGacAssemblies(refresh?: boolean): Promise<GacAssemblyEntry[]>;
  inspectDotNet(req: { path?: string; assemblyName?: string; baseDir?: string | null; className?: string }): Promise<DotNetInspectResult>;
  inspectDotNetType(req: { path?: string; assemblyName?: string; baseDir?: string | null; typeName: string }): Promise<{ ok: boolean; type?: DotNetTypeInfo; error?: string }>;
  inspectDll(req: { path: string; header?: string; sourceFile?: string; baseDir?: string | null }): Promise<DllInspectResult>;
  inspectPython(req: { path: string; baseDir?: string | null }): Promise<PythonInspectResult>;
  inspectLabView(req: { path?: string; projectPath?: string; baseDir?: string | null }): Promise<LabViewInspectResult>;
  listComServers(refresh?: boolean): Promise<ComServerEntry[]>;
  inspectCom(req: { path?: string; progId?: string; clsid?: string; baseDir?: string | null }): Promise<ComInspectResult>;
  featureCalls: {
    list(): Promise<import('../steps/feature-calls').FeatureCallDef[]>;
    save(def: import('../steps/feature-calls').FeatureCallDef): Promise<{ ok: boolean; calls?: import('../steps/feature-calls').FeatureCallDef[]; error?: string }>;
    delete(id: string): Promise<{ ok: boolean; calls?: import('../steps/feature-calls').FeatureCallDef[]; error?: string }>;
  };
  scaffoldPlugin(req: import('../../tools/plugins/scaffold').PluginScaffoldRequest): Promise<{ ok: boolean; result?: import('../../tools/plugins/scaffold').PluginScaffoldResult; error?: string }>;
  scaffoldFramework(req: import('../../tools/framework/scaffold').FrameworkScaffoldRequest): Promise<{ ok: boolean; result?: import('../../tools/framework/scaffold').FrameworkScaffoldResult; error?: string }>;
}
