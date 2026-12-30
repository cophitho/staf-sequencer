// window.sq.station: environments, localization, Tools menu, status bar data, and the operator interface's
// engine bridge (Tasks 53-55). Shapes here are plain JSON: the gRPC API (proto/testsequencer.v1.proto) and
// the UI kit use the same ones.
import type { Measurement, ResultRecord, UutResult } from '../../engine/contracts';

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
  spcGet: 'station:spcGet', spcReset: 'station:spcReset', spcExportCsv: 'station:spcExportCsv',
  tracesList: 'station:tracesList', traceGet: 'station:traceGet', traceSetGolden: 'station:traceSetGolden',
  traceDiff: 'station:traceDiff', traceExport: 'station:traceExport', traceImport: 'station:traceImport',
  distBuild: 'station:distBuild', distVerify: 'station:distVerify', distLaunch: 'station:distLaunch',
  webMonitorStatus: 'station:webMonitorStatus', webMonitorStart: 'station:webMonitorStart', webMonitorStop: 'station:webMonitorStop',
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
  pluginWarnings?: { instanceId: string; message: string; timestamp: number }[];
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

export interface ShiftDefinition {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

export interface ShiftScheduleConfig {
  mode: 'calendar' | 'shifts';
  shifts: ShiftDefinition[];
}

export interface StationMetricsView {
  shiftStartedAt: number;
  shiftDate: string;
  shiftKey: string;
  shiftName: string;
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

// ---- SPC, Time-Travel Trace, Portable Test Distribution, Web Station Monitor --------------------

export interface SpcMeasurementStat {
  key: string;
  sequenceFile: string;
  stepName: string;
  measurementName: string;
  units: string;
  count: number;
  passCount: number;
  failCount: number;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  low?: number;
  high?: number;
  cp: number | null;
  cpk: number | null;
  recentValues: number[];
  driftStatus: 'ok' | 'warning' | 'critical';
  driftReason?: string;
}

export interface SpcParetoItem {
  stepName: string;
  sequenceFile: string;
  failCount: number;
  percentOfFailures: number;
}

export interface SpcSummaryView {
  totalSamples: number;
  totalMeasurements: number;
  warningCount: number;
  criticalCount: number;
  lowestCpk: number | null;
  measurements: SpcMeasurementStat[];
  pareto: SpcParetoItem[];
}

export interface TraceStepEntry {
  index: number;
  stepId: string;
  stepName: string;
  stepType: string;
  sequencePath: string[];
  group: 'Setup' | 'Main' | 'Cleanup';
  status: string;
  durationMs: number;
  measurements?: Measurement[];
  passFail?: boolean;
  error?: { code: number; msg: string };
  reportText?: string;
  simulated: boolean;
}

export interface TraceSnapshot {
  format: 'staftrace-v1';
  id: string;
  serialNumber: string;
  sequenceFile: string;
  entryPoint: string;
  status: 'Passed' | 'Failed' | 'Error' | 'Terminated';
  startedAt: number;
  durationMs: number;
  socket?: number;
  stationId: string;
  loginName: string;
  golden: boolean;
  simulated: boolean;
  steps: TraceStepEntry[];
}

export interface TraceSummary {
  id: string;
  serialNumber: string;
  sequenceFile: string;
  entryPoint: string;
  status: 'Passed' | 'Failed' | 'Error' | 'Terminated';
  startedAt: number;
  durationMs: number;
  socket?: number;
  stepCount: number;
  golden: boolean;
  simulated: boolean;
}

export interface TraceMeasurementDelta {
  name: string;
  goldenVal?: number | string | boolean;
  targetVal?: number | string | boolean;
  delta?: number;
  units?: string;
  regressed: boolean;
}

export interface TraceDiffEntry {
  key: string;
  stepName: string;
  sequencePath: string;
  kind: 'same' | 'regressed' | 'changed' | 'missing' | 'added';
  goldenStatus?: string;
  targetStatus?: string;
  statusChanged: boolean;
  measurementDeltas: TraceMeasurementDelta[];
  durationDeltaMs: number;
  slowdownRatio?: number;
}

export interface TraceDiffResult {
  goldenId: string;
  targetId: string;
  goldenSerial: string;
  targetSerial: string;
  firstDivergence: TraceDiffEntry | null;
  regressedCount: number;
  changedCount: number;
  missingCount: number;
  addedCount: number;
  entries: TraceDiffEntry[];
}

export interface TestDistributionRequest {
  name: string;
  targetDir: string;
  entrySequenceFile: string;
  entrySequence?: string;
  entryPoint?: string | null;
  modelPath?: string;
  launchMode?: 'production' | 'editor' | 'custom';
  uiProfileId?: string;
  includeStationConfig?: boolean;
  includeTasksAndProfiles?: boolean;
  generateManifest?: boolean;
}

export interface TestDistributionResult {
  targetDir: string;
  tsenvPath: string;
  manifestPath?: string;
  fileCount: number;
  warnings: string[];
  launchers: string[];
}

export interface DistributionVerifyResult {
  ok: boolean;
  checked: number;
  mismatches: string[];
  missing: string[];
}

export interface WebMonitorOptions {
  port?: number;
  allowLan?: boolean;
  allowControl?: boolean;
}

export interface WebMonitorStatus {
  running: boolean;
  host: string;
  port: number;
  urls: string[];
  allowLan: boolean;
  allowControl: boolean;
  accessToken?: string;
  clients: number;
}

/** One UI message: ordered by seq, never reordered (gRPC UIMessages stream uses the same numbers). */
export interface StationMessage {
  seq: number;
  kind: 'executionChanged' | 'executionClosed' | 'fileOpened' | 'fileClosed' | 'output' | 'loginChanged' | 'engineEvent' | 'metricsChanged' | 'tasksChanged' | 'uiProfilesChanged' | 'spcChanged';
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
  // SPC analytics, time-travel trace & golden diff, portable distribution, live web monitor
  spcGet(filter?: { sequenceFile?: string; includeSimulated?: boolean }): Promise<SpcSummaryView>;
  spcReset(): Promise<StationResult & { spc?: SpcSummaryView }>;
  spcExportCsv(filter?: { sequenceFile?: string; includeSimulated?: boolean }): Promise<StationResult & { path?: string }>;
  tracesList(): Promise<TraceSummary[]>;
  traceGet(id: string): Promise<TraceSnapshot | null>;
  traceSetGolden(id: string, golden: boolean): Promise<StationResult & { trace?: TraceSummary }>;
  traceDiff(goldenId: string, targetId: string): Promise<TraceDiffResult | { error: string }>;
  traceExport(id: string): Promise<StationResult & { path?: string }>;
  traceImport(): Promise<StationResult & { trace?: TraceSummary }>;
  distBuild(req: TestDistributionRequest): Promise<StationResult & { result?: TestDistributionResult }>;
  distVerify(distDir: string): Promise<DistributionVerifyResult>;
  distLaunch(distDir: string, mode?: 'production' | 'editor'): Promise<StationResult>;
  webMonitorStatus(): Promise<WebMonitorStatus>;
  webMonitorStart(opts?: WebMonitorOptions): Promise<StationResult & { status?: WebMonitorStatus }>;
  webMonitorStop(): Promise<StationResult & { status?: WebMonitorStatus }>;
  onEvent(cb: (m: StationMessage) => void): () => void;
}
