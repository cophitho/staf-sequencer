// Types for scripts/clean-room-guard.mjs (plain ESM so it runs without a build step).
export interface GuardOptions {
  repo: string;
  niRoot: string;
  targets: string[];
  cache: boolean;
  rebuild: boolean;
  hash: boolean;
  grep: boolean;
  grepRoots: string[] | null;
}
export interface GuardMatch { file: string; sha: string; protectedPath: string }
export interface GuardResult { ok: boolean; matches: GuardMatch[]; trademark: string[]; protectedFiles: number }

export const NI_DIRS: string[];
export const REFERENCE_DIRS: string[];
export const TRADEMARK_OK: RegExp;
export const THIRD_PARTY_PATH: RegExp;
export const MIN_PROTECTED_BYTES: number;
export const LICENSE_NAME: RegExp;
export function loadAllowList(file: string | null): Promise<Set<string>>;
export function hashFile(file: string): Promise<string>;
export function walk(root: string, skipDir?: (p: string, name: string) => boolean): Promise<string[]>;
export function protectedRoots(niRoot: string): Promise<{ kind: 'dir' | 'file'; path: string }[]>;
export function buildHashSet(
  niRoot: string,
  opts?: { cachePath?: string | null; allowPath?: string | null; log?: (m: string) => void },
): Promise<{ set: Map<string, string>; fileCount: number; rootCount: number }>;
export function scanFiles(files: string[], set: Map<string, string>): Promise<GuardMatch[]>;
export function stripComments(text: string, file?: string): string;
export function grepTrademark(repo: string, roots?: string[]): Promise<string[]>;
export function parseArgs(argv: string[]): GuardOptions;
export function runGuard(opts: GuardOptions, log?: (m: string) => void): Promise<GuardResult>;
export function formatReport(r: GuardResult, repo: string): string;
