// Build log for the Deployment Utility's Build Status tab and sq-deploy. Codes are ours (NI's are 19xxx).
export type LogSeverity = 'info' | 'warning' | 'error' | 'success';

export interface LogEntry { n: number; severity: LogSeverity; code: number; message: string; details?: string[]; bold?: boolean }

export const CODES = {
  start: 100, info: 101, analysisStart: 110, dirStart: 111, dirDone: 112, excluded: 113, dependency: 114, missing: 120,
  dynamic: 121, absolute: 122, unreadable: 123, duplicate: 124, analysisDone: 130, buildStart: 140, staged: 141, rewritten: 142,
  patch: 150, patchRemoved: 151, installerStart: 160, installerRecipe: 161, installerBuilt: 162, installerSkipped: 163, installerFailed: 164,
  done: 190, failed: 199,
} as const;

export class BuildLog {
  entries: LogEntry[] = [];
  constructor(private onEntry?: (e: LogEntry) => void) {}
  add(severity: LogSeverity, code: number, message: string, details?: string[], bold = false): void {
    const e: LogEntry = { n: this.entries.length + 1, severity, code, message, ...(details?.length ? { details } : {}), ...(bold ? { bold } : {}) };
    this.entries.push(e);
    this.onEntry?.(e);
  }
  get errors(): number { return this.entries.filter((e) => e.severity === 'error').length; }
  get warnings(): number { return this.entries.filter((e) => e.severity === 'warning').length; }
}
