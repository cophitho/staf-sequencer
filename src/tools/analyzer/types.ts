// Sequence Analyzer contracts (Task 56). Mirrors NI's analyzer concepts (tsa-rules-description, Analysis
// Results pane, analyzer projects, custom rules and analysis modules) in our own shapes.
import type { SequenceDoc, SequenceFileDoc, StationDoc, StepDoc, StepGroupName, TypeDef } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import type { ExprDiagnostic } from '../../shared/expr/contracts';
import type { StepTypeInfo } from '../../shared/steps/contracts';
import type { Location } from '../common/walk';
import type { ToolFiles } from '../common/files';

export type Severity = 'error' | 'warning' | 'info';
export type RuleCategory = 'General' | 'Statistics' | 'Analysis Errors' | 'Performance' | 'Best Practices' | (string & {});

export type RuleSettingType = 'boolean' | 'number' | 'string' | 'enum';
export interface RuleSettingDef {
  name: string;
  type: RuleSettingType;
  default: boolean | number | string;
  label?: string;
  description?: string;
  /** For enum settings. */
  options?: string[];
}
export type RuleSettingValues = Record<string, boolean | number | string>;

export interface RuleDef {
  id: string;
  name: string;
  category: RuleCategory;
  severity: Severity;
  description: string;
  settings?: RuleSettingDef[];
  /** Analysis Errors rules cannot be disabled (NI). */
  locked?: boolean;
  defaultEnabled?: boolean;
  /** Custom rules: where the rule came from and its configuration module. */
  source?: 'builtin' | string;
  configModule?: { path: string; entry?: string };
}

export interface Message {
  ruleId: string;
  severity: Severity;
  text: string;
  /** Sequence file path, or the doc's display name when unsaved. */
  file: string;
  location?: Location;
  /** Stable key for "ignore this message" (rule + file + location + text). */
  key: string;
}

export interface RuleConfig {
  enabled: boolean;
  severity?: Severity;
  settings?: RuleSettingValues;
  /** Custom data written by a rule configuration module. */
  data?: unknown;
}

export interface AnalyzerOptions {
  analyzeSkippedSteps: boolean;
  analyzeSubsequences: boolean;
  analyzeModelFiles: boolean;
  autoSave: boolean;
  analyzeBeforeExecuting?: boolean;
  /** Platform the files will run on; decides "Feature is not supported". Defaults to this machine. */
  targetPlatform?: 'win32' | 'darwin' | 'linux';
}

/** A .tsqa analyzer project. JSON on disk. */
export interface AnalyzerProject {
  format: 'tsqa';
  version: 1;
  name: string;
  files: { path: string; recurse?: boolean }[];
  options: AnalyzerOptions;
  rules: Record<string, RuleConfig>;
  /** Message keys the project ignores ("Messages the Analyzer Project Ignores"). */
  ignored: string[];
  /** .tsqarules files with custom rules and analysis modules, besides the station's CustomRules.tsqarules. */
  customRuleFiles: string[];
}

export type ObjectKind = 'file' | 'sequence' | 'step' | 'variable' | 'type';
export type Transition = 'beforeSystem' | 'afterSystem' | 'beforeFile' | 'afterFile' | 'beforeSequence' | 'afterSequence';

/** A JS analysis module spec in a .tsqarules file. */
export interface AnalysisModuleSpec {
  path: string;
  /** Export name; default export when omitted. */
  entry?: string;
  objects: ObjectKind[];
  transitions?: Transition[];
}

/** A .tsqarules file: custom rules plus the analysis modules that implement them. */
export interface CustomRulesFile {
  format: 'tsqarules';
  version: 1;
  rules: RuleDef[];
  modules: AnalysisModuleSpec[];
}

/** What a custom analysis module receives (NI's AnalysisContext, in JS). */
export interface AnalysisContext {
  analysisId: string;
  transition: Transition | null;
  objectKind: ObjectKind | null;
  file: SequenceFileDoc;
  filePath: string;
  object: SequenceFileDoc | SequenceDoc | StepDoc | PropertyObject | TypeDef | null;
  sequence?: SequenceDoc;
  group?: StepGroupName;
  /** For variables: "Locals.Count", "FileGlobals.Port", "Parameters.Serial". */
  variablePath?: string;
  getRuleConfiguration(ruleId: string): RuleConfig & { settings: RuleSettingValues };
  /** Per-rule scratch data for the whole analysis session. */
  getRuleAnalysisData(ruleId: string): Record<string, unknown>;
  reportMessage(ruleId: string, text: string, location?: Location): void;
  stopAnalysis(): void;
}

export type AnalysisModuleFn = (ctx: AnalysisContext) => void | boolean | string | Promise<void | boolean | string>;

export interface FormField { name: string; label: string; type: RuleSettingType | 'list'; value: unknown; options?: string[] }

/** A rule configuration module: describes its form and turns the user's answers into rule data. */
export interface RuleConfigModule {
  form(config: RuleConfig): FormField[];
  apply(config: RuleConfig, values: Record<string, unknown>): unknown;
}

export interface AnalyzerDeps {
  files?: ToolFiles;
  expr?: { check(source: string, ctx?: PropertyObject): ExprDiagnostic[] };
  stepType?(type: string): StepTypeInfo | undefined;
  station?: StationDoc;
  /** Docs already open in the editor, by absolute path; analyzed instead of the copy on disk. */
  openDocs?: Map<string, SequenceFileDoc>;
  watchExpressions?: string[];
  /** Folder holding CustomRules.tsqarules (station Cfg). */
  configDir?: string;
  signal?: AbortSignal;
  onProgress?(p: { file: string; done: number; total: number }): void;
}

export interface FileReport { path: string; ok: boolean; error?: string; steps?: number; sequences?: number }

export interface AnalysisResult {
  id: string;
  startedAt: string;
  finishedAt: string;
  stopped: boolean;
  files: FileReport[];
  messages: Message[];
  /** Messages the project ignores that this run produced again. */
  ignored: Message[];
  rules: { id: string; name: string; enabled: boolean; severity: Severity; settings?: RuleSettingValues }[];
}
