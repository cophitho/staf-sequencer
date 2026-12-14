// What a built-in rule sees while it checks one file, and the system-wide view after every file is loaded.
import type { SequenceFileDoc } from '../../shared/model/doc';
import type { Location, StepPlace } from '../common/walk';
import type { SearchDir } from '../common/paths';
import type { AnalyzerDeps, AnalyzerOptions, RuleDef, RuleSettingValues } from './types';

export interface Hit { text: string; where?: Location }

export interface FileCtx {
  doc: SequenceFileDoc;
  /** Absolute path, or the display name for an unsaved doc. */
  path: string;
  dir: string | null;
  settings: RuleSettingValues;
  options: AnalyzerOptions;
  deps: AnalyzerDeps;
  searchDirs: SearchDir[];
  /** Steps to analyze (skipped steps are left out unless the project says otherwise). */
  places: StepPlace[];
  hit(text: string, where?: Location): void;
  /** Loads another sequence file for cross-file checks (cached for the session). */
  load(path: string): Promise<SequenceFileDoc | undefined>;
}

export interface LoadedFile { path: string; doc: SequenceFileDoc; dir: string | null }

export interface SystemCtx {
  files: LoadedFile[];
  settings: RuleSettingValues;
  options: AnalyzerOptions;
  deps: AnalyzerDeps;
  searchDirs: SearchDir[];
  hit(file: string, text: string, where?: Location): void;
}

export interface BuiltinRule extends RuleDef {
  checkFile?(c: FileCtx): void | Promise<void>;
  checkSystem?(c: SystemCtx): void | Promise<void>;
}
