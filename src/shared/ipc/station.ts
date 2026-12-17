// window.sq.station: environments, localization, Tools menu, status bar data, and the operator interface's
// engine bridge (Tasks 53-55). Shapes here are plain JSON: the gRPC API (proto/testsequencer.v1.proto) and
// the UI kit use the same ones.
import type { ResultRecord, UutResult } from '../../engine/contracts';

export const STATION_IPC = {
  status: 'station:status', env: 'station:env', envLoad: 'station:envLoad', envSave: 'station:envSave',
  envSet: 'station:envSet', envBrowse: 'station:envBrowse',
  strings: 'station:strings', languages: 'station:languages', setLanguage: 'station:setLanguage', resStr: 'station:resStr',
  toolsItems: 'station:toolsItems', toolsRuntime: 'station:toolsRuntime', toolsSet: 'station:toolsSet',
  toolsInvoke: 'station:toolsInvoke', toolsExport: 'station:toolsExport', toolsImport: 'station:toolsImport',
  toolsRestore: 'station:toolsRestore',
  openOi: 'station:openOi', files: 'station:files', openFile: 'station:openFile', closeFile: 'station:closeFile',
  fileInfo: 'station:fileInfo', start: 'station:start', control: 'station:control', answer: 'station:answer',
  executions: 'station:executions', closeExecution: 'station:closeExecution', engineInfo: 'station:engineInfo',
  metricsGet: 'station:metricsGet', metricsReset: 'station:metricsReset', metricsExportCsv: 'station:metricsExportCsv',
  tasksList: 'station:tasksList', tasksSave: 'station:tasksSave', tasksDelete: 'station:tasksDelete', taskActivate: 'station:taskActivate',
  uiProfilesList: 'station:uiProfilesList', uiProfileSave: 'station:uiProfileSave', uiProfileDelete: 'station:uiProfileDelete',
  uiProfileExportProject: 'station:uiProfileExportProject', configSummary: 'station:configSummary',
  event: 'station:event',
} as const;

export type OiKind = 'simple' | 'full' | 'production' | 'custom';

// ---- environments -------------------------------------------------------------------------------

export interface EnvView {
  /** '' = global. */
  path: string;
  name: string;
  settings: { CommonAppData?: string; LocalAppData?: string; Public?: string };
  resolved: { CommonAppData: string; LocalAppData: string; Public: string; Config: string };
}

/** The status bar fields: User, Environment, Model. */
export interface StationStatus { user: string | null; environment: { text: string; tooltip: string }; model: string; language: string }

// ---- Tools menu ---------------------------------------------------------------------------------

export type ToolItemType = 'command' | 'sequence' | 'submenu' | 'sequenceFile';
export interface ToolMenuItem {
  id: string;
  type: ToolItemType;
  /** Item Text Expression. */
  textExpr: string;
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
  items?: ToolMenuItem[];
}
export interface RuntimeToolItem { id: string; text: string; enabled: boolean; separatorBefore: boolean; type: ToolItemType; items?: RuntimeToolItem[] }

// ---- operator interface engine bridge -----------------------------------------------------------

export interface FileView {
  fileId: string;
  path: string | null;
  name: string;
  /** Model name ("Sequential") or null when the file uses no model. */
  model: string | null;
  entryPoints: string[];
  sequences: { name: string; kind: string; comment?: string }[];
}

export interface StepRow {
  stepId: string;
  name: string;
  type: string;
  group: 'Setup' | 'Main' | 'Cleanup';
  description: string;
  depth: number;
  status?: string;
}

export interface SequenceStepsView { fileId: string; sequence: string; steps: StepRow[] }

export type ExecState = 'Initializing' | 'Running' | 'Paused' | 'Completed' | 'Terminating' | 'Aborting';

export interface ExecutionProgress {
  completedSteps: number;
  totalSteps: number;
  percent: number;
  currentStepName: string;
  currentGroup: 'Setup' | 'Main' | 'Cleanup' | '';
  elapsedMs: number;
  estimatedRemainingMs?: number;
}

export interface ExecutionView {
  executionId: string;
  name: string;
  file: string;
  fileId?: string;
  sequence: string;
  entryPoint: string | null;
  state: ExecState;
  /** Final verdict once completed. */
  result?: 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted';
  serialNumber?: string;
  socket?: number;
  startedAt: number;
  endedAt?: number;
  currentStepId?: string;
  steps: StepRow[];
  errors: { code: number; msg: string; stepId: string; location: string; dialogId?: string }[];
  /** UUTs finished in this execution, newest last. Verdict banners read these (provenance rule). */
  uuts: UutResult[];
  /** Raw result records of the execution, filled when it finishes. */
  results?: ResultRecord[];
  /** A prompt the run is waiting on: the UUT serial number, a message popup, or a run-time error. */
  waiting?: { kind: 'uutInfo' | 'messagePopup' | 'input' | 'runtimeError'; dialogId: string; payload?: unknown };
  /** True when values came from the simulated engine or a SIM:: session. */
  simulated: boolean;
  interactive?: boolean;
  taskId?: string | null;
  reportPaths?: string[];
  progress?: ExecutionProgress;
}

export interface UutMetricEntry {
  serialNumber: string;
  status: 'Passed' | 'Failed' | 'Error' | 'Terminated' | 'Aborted';
  timestamp: number;
  durationMs: number;
  socket?: number;
  taskId?: string;
  failingStep?: string;
  sequenceFile: string;
}

export interface SocketMetrics {
  socket: number;
  passCount: number;
  failCount: number;
  firstPassCount: number;
  firstPassTotal: number;
  fpyPercent: number;
}

export interface StationMetricsView {
  shiftStartedAt: number;
  shiftDate: string;
  taskId: string | null;
  passCount: number;
  failCount: number;
  errorCount: number;
  terminatedCount: number;
  totalTested: number;
  unserializedCount: number;
  firstPassCount: number;
  firstPassTotal: number;
  fpyPercent: number;
  finalYieldPercent: number;
  retestCount: number;
  avgCycleTimeMs: number;
  lastCycleTimeMs: number;
  uph: number;
  simulated: boolean;
  bySocket: SocketMetrics[];
  recentUuts: UutMetricEntry[];
}

export interface StationTask {
  id: string;
  name: string;
  productCode: string;
  description?: string;
  sequenceFile: string;
  sequence: string;
  entryPoint: string | null;
  processModelOverride?: '' | 'Sequential' | 'Parallel' | 'Batch';
  numTestSockets?: number;
  enabledSockets?: boolean[];
  barcodeRegex?: string;
  autoStartOnScan?: boolean;
  targetLotQty?: number;
  resultConfigName?: string;
  stationGlobalsOverrides?: Record<string, string | number | boolean>;
  updatedAt: number;
}

export interface StationConfigSummary {
  stationId: string;
  environment: string;
  modelPath: string;
  modelKind: string;
  numTestSockets: number;
  searchDirectories: string[];
  resultConfigName: string;
  resultPlugins: { name: string; enabled: boolean }[];
  activeTaskName: string | null;
}

export type UiWidgetKind =
  | 'header'
  | 'kpiBar'
  | 'progressBar'
  | 'taskSelector'
  | 'barcodeInput'
  | 'entryButtons'
  | 'verdictBanner'
  | 'socketGrid'
  | 'executionView'
  | 'reportView'
  | 'stationConfig'
  | 'statusBar';

export interface UiWidgetConfig {
  id: string;
  kind: UiWidgetKind;
  title?: string;
  colSpan: 4 | 6 | 8 | 12;
  visible: boolean;
  props?: Record<string, string | number | boolean>;
}

export interface UiProfile {
  id: string;
  name: string;
  description?: string;
  stationTitle: string;
  subtitle?: string;
  theme: 'station-dark' | 'station-light';
  kioskMode: boolean;
  fpyWarnThreshold: number;
  fpyFailThreshold: number;
  defaultTaskId?: string | null;
  widgets: UiWidgetConfig[];
  updatedAt: number;
}

export type ExecControl = 'break' | 'resume' | 'terminate' | 'abort' | 'stepInto' | 'stepOver' | 'stepOut' | 'restart'
  | 'breakAll' | 'resumeAll' | 'terminateAll' | 'abortAll';

export interface StartRequest { fileId: string; sequence?: string; entryPoint?: string | null }

/** One UI message: ordered by seq, never reordered (gRPC UIMessages stream uses the same numbers). */
export interface StationMessage {
  seq: number;
  kind: 'executionChanged' | 'executionClosed' | 'fileOpened' | 'fileClosed' | 'output' | 'loginChanged' | 'engineEvent' | 'metricsChanged' | 'tasksChanged' | 'uiProfilesChanged';
  executionId?: string;
  execution?: ExecutionView;
  file?: FileView;
  fileId?: string;
  text?: string;
  metrics?: StationMetricsView;
  tasks?: StationTask[];
  activeTaskId?: string | null;
  uiProfiles?: UiProfile[];
  /** The engine event that caused this message, as sent (EngineEvent JSON). */
  event?: unknown;
}

export interface StationResult { ok: boolean; error?: string }

export interface StationApi {
  status(): Promise<StationStatus>;
  env(): Promise<EnvView>;
  /** Loads a .tsenv for viewing (does not switch). */
  envLoad(path: string): Promise<EnvView | { error: string }>;
  envSave(path: string, settings: EnvView['settings']): Promise<StationResult>;
  /** Set Engine Environment: relaunches in that environment ('' = global). */
  envSet(path: string): Promise<StationResult>;
  envBrowse(kind: 'file' | 'saveFile' | 'folder'): Promise<string | null>;
  /** One category of the current language's strings, merged in search order. */
  strings(category: string): Promise<Record<string, string>>;
  languages(): Promise<{ current: string; available: string[] }>;
  setLanguage(language: string): Promise<StationResult>;
  resStr(category: string, tag: string, defaultString?: string): Promise<string>;
  toolsItems(): Promise<ToolMenuItem[]>;
  toolsRuntime(): Promise<RuntimeToolItem[]>;
  toolsSet(items: ToolMenuItem[]): Promise<StationResult>;
  toolsInvoke(id: string): Promise<StationResult>;
  toolsExport(ids?: string[], path?: string): Promise<StationResult>;
  toolsImport(path?: string): Promise<StationResult>;
  toolsRestore(): Promise<StationResult>;
  openOperatorInterface(kind: OiKind, profileId?: string): Promise<StationResult>;
  // engine bridge
  engineInfo(): Promise<{ name: string; simulated: boolean }>;
  files(): Promise<FileView[]>;
  openFile(path?: string): Promise<FileView | { error: string } | null>;
  closeFile(fileId: string): Promise<StationResult>;
  fileInfo(fileId: string, sequence?: string): Promise<SequenceStepsView | { error: string }>;
  start(req: StartRequest): Promise<{ executionId: string } | { error: string }>;
  control(executionId: string | null, action: ExecControl): Promise<StationResult>;
  /** Answers a prompt: serial number (null = stop testing), popup button, or run-time error choice. */
  answer(dialogId: string, value: unknown): Promise<StationResult>;
  executions(): Promise<ExecutionView[]>;
  closeExecution(executionId: string | 'completed'): Promise<StationResult>;
  // production metrics, tasks, custom UI builder
  metricsGet(taskId?: string | null): Promise<StationMetricsView>;
  metricsReset(taskId?: string | null): Promise<StationResult & { metrics?: StationMetricsView }>;
  metricsExportCsv(taskId?: string | null): Promise<StationResult & { path?: string }>;
  tasksList(): Promise<{ tasks: StationTask[]; activeTaskId: string | null }>;
  tasksSave(task: Omit<StationTask, 'updatedAt'> & { updatedAt?: number }): Promise<StationResult & { tasks?: StationTask[]; activeTaskId?: string | null }>;
  tasksDelete(id: string): Promise<StationResult & { tasks?: StationTask[]; activeTaskId?: string | null }>;
  taskActivate(id: string | null): Promise<StationResult & { activeTaskId?: string | null; file?: FileView }>;
  uiProfilesList(): Promise<UiProfile[]>;
  uiProfileSave(profile: Omit<UiProfile, 'updatedAt'> & { updatedAt?: number }): Promise<StationResult & { profiles?: UiProfile[] }>;
  uiProfileDelete(id: string): Promise<StationResult & { profiles?: UiProfile[] }>;
  uiProfileExportProject(id: string): Promise<StationResult & { path?: string }>;
  configSummary(): Promise<StationConfigSummary>;
  onEvent(cb: (m: StationMessage) => void): () => void;
}
