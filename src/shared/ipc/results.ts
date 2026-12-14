// window.sq.results: result processing settings, reports, the Database Viewer, the Offline Results
// Processing Utility, and the run-time glue the Execution window needs (Tasks 48-51). Plain JSON shapes.
import type { EngineEvent, EngineRequest, UutResult } from '../../engine/contracts';
import type { DatabaseOptions } from '../../results/db/options';
import type { OfflineStatus, OfflineUtilitySettings } from '../../results/offline';
import type { PluginOutput, ResultProcessingSettings } from '../../results/plugins';
import type { ReadReport } from '../../results/read-report';
import type { ReportOptions } from '../../results/report/options';

export const RESULTS_IPC = {
  settings: 'results:settings', setProcessing: 'results:setProcessing', factories: 'results:factories', summaries: 'results:summaries',
  saveReport: 'results:saveReport', readReport: 'results:readReport', openPath: 'results:openPath', browse: 'results:browse',
  dbTables: 'results:dbTables', dbCreate: 'results:dbCreate', dbBrowse: 'results:dbBrowse', dbSql: 'results:dbSql', dbCsv: 'results:dbCsv',
  dbTest: 'results:dbTest',
  offlineStatus: 'results:offlineStatus', offlineStart: 'results:offlineStart', offlineStop: 'results:offlineStop',
  offlineSettings: 'results:offlineSettings', offlineProcess: 'results:offlineProcess',
  setRunning: 'results:setRunning', quitAnswer: 'results:quitAnswer',
  // events main -> renderer
  output: 'results:output', quitRequest: 'results:quitRequest', offlineEvent: 'results:offlineEvent',
} as const;

export interface PluginKindView { kind: string; label: string; defaultOutputName: string; inlineOnly: boolean }

export interface ResultsSettingsView {
  processing: ResultProcessingSettings;
  offlineUtility: OfflineUtilitySettings;
  /** <Temp>\TestSequencer, used for temporary report files. */
  tempDir: string;
}

export interface Ok { ok: boolean; error?: string }

export interface TableView { columns: string[]; rows: (string | number | null)[][]; total?: number; changes?: number }

export type QuitChoice = 'terminate' | 'abort' | 'cancel';

export interface ResultsApi {
  settings(): Promise<ResultsSettingsView>;
  setProcessing(s: ResultProcessingSettings): Promise<Ok>;
  factories(): Promise<PluginKindView[]>;
  /** Options column text for each instance of a configuration, by instance id. */
  summaries(instances: { id: string; kind: string; options: unknown }[]): Promise<Record<string, string>>;
  /** Writes a report file (Save As from the Report view). Asks for a path when none is given. */
  saveReport(uuts: UutResult[], options: ReportOptions, path?: string): Promise<{ path: string } | { error: string } | null>;
  /** ReadReportFile: an HTML, XML or ATML report from disk (asks when no path). */
  readReport(path?: string): Promise<ReadReport | { error: string } | null>;
  /** Opens a report or folder in the system viewer (Report view hyperlinks to files, Open Containing Folder). */
  openPath(path: string, reveal?: boolean): Promise<Ok>;
  browse(kind: 'folder' | 'file' | 'saveFile', title?: string, extensions?: string[]): Promise<string | null>;

  dbTest(dataLink: string): Promise<Ok>;
  dbTables(dataLink: string): Promise<string[] | { error: string }>;
  dbCreate(dataLink: string, options?: Partial<DatabaseOptions>): Promise<{ created: string[] } | { error: string }>;
  dbBrowse(dataLink: string, table: string, limit: number, offset: number): Promise<TableView | { error: string }>;
  dbSql(dataLink: string, sql: string): Promise<TableView | { error: string }>;
  /** Exports a table or a query's rows to CSV (asks for a path when none). */
  dbCsv(dataLink: string, source: { table?: string; sql?: string }, path?: string): Promise<{ path: string } | { error: string } | null>;

  offlineStatus(): Promise<OfflineStatus>;
  offlineSettings(s: OfflineUtilitySettings): Promise<Ok>;
  offlineStart(): Promise<Ok>;
  offlineStop(): Promise<Ok>;
  /** Processes one .tsqr file now (or every finished file in the watch folder). */
  offlineProcess(path?: string): Promise<{ reports: string[] } | { error: string }>;

  /** The Execution window reports how many executions are running, so quit can ask first. */
  setRunning(count: number): Promise<void>;
  /** The Incomplete Executions dialog's answer. */
  quitAnswer(choice: QuitChoice): Promise<void>;
  onQuitRequest(cb: (info: { running: number }) => void): () => void;
  onOutput(cb: (o: PluginOutput & { executionId?: string }) => void): () => void;
  onOfflineEvent(cb: (e: PluginOutput | { t: 'status'; status: OfflineStatus }) => void): () => void;
  /** True when SQ_TEST_HOOKS=1 (e2e tests inject engine events through window.__sqRun). */
  testHooks: boolean;
}

// ---- window.sq.run: start and control executions of open documents (Execution window, parity frames) ----

export const RUN_IPC = { info: 'run:info', start: 'run:start', control: 'run:control', send: 'run:send', event: 'run:event' } as const;

export interface RunStart {
  /** An open document (SeqDocStore id). */
  docId: string;
  /** Sequence to run directly (Run <Sequence>); default MainSequence. Ignored when entryPoint is set. */
  sequence?: string;
  /** Process model entry point ('Test UUTs', 'Single Pass'); omit or null to run the sequence directly. */
  entryPoint?: string | null;
  /** Model file override; undefined = the file's or the station's model; null = no model. */
  model?: string | null;
  breakOnFirstStep?: boolean;
  /** Run Selected Steps / Loop On Selected Steps. */
  stepIds?: string[];
  loopCount?: number;
}

export type RunControl = 'break' | 'resume' | 'terminate' | 'abort' | 'stepInto' | 'stepOver' | 'stepOut'
  | 'breakAll' | 'resumeAll' | 'terminateAll' | 'abortAll';

export interface RunApi {
  info(): Promise<{ available: boolean; name: string; simulated: boolean }>;
  start(req: RunStart): Promise<{ executionId: string } | { error: string }>;
  control(executionId: string | null, action: RunControl, threadId?: number): Promise<Ok>;
  /** Any other engine request (breakpoints, watches, dialog replies, set next step). */
  send(req: EngineRequest): Promise<Ok>;
  /** Every engine event, as sent. */
  onEvent(cb: (e: EngineEvent) => void): () => void;
}
