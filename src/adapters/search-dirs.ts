// Search directories (NI Search_Directories.txt, Edit Search Directories dialog box). Adapters resolve a relative
// code module path by trying each enabled directory in list order; the first hit wins. A directory can search its
// subdirectories (recursive), restrict or exclude file extensions, and skip hidden subdirectories.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { delimiter, dirname, extname, isAbsolute, join, normalize, resolve } from 'node:path';
import type { StationDoc } from '../shared/model/doc';

/** Tokens a default entry uses; resolved per lookup from SearchContext. */
export const DIR_TOKENS = {
  sequenceFile: '<Current Sequence File Directory>',
  workspace: '<Current Workspace Directory>',
  application: '<Application Directory>',
  public: '<TestStand Public>',
  install: '<TestStand>',
  installBin: '<TestStand>/Bin',
  initialCwd: '<Initial Working Directory>',
  winSystem: '<Windows System Directory>',
  windows: '<Windows Directory>',
  envPath: '<PATH Environment Variable>',
  publicComponents: '<TestStand Public>/Components',
  installComponents: '<TestStand>/Components',
} as const;

/** One row of the Edit Search Directories dialog box. Structurally a StationDoc search directory plus options. */
export interface SearchDirEntry {
  path: string;
  searchSubdirs: boolean;
  enabled: boolean;
  /** File Extension Restrictions, without dots ("dll", "exe"). Empty or absent = any extension. */
  extensions?: string[];
  /** Exclude: the extensions above are the ones NOT searched. */
  excludeExtensions?: boolean;
  /** Exclude Hidden Subdirectories (only with searchSubdirs). */
  excludeHidden?: boolean;
}

/** The default list, in NI's documented order of precedence. */
export function defaultSearchDirectories(): SearchDirEntry[] {
  const row = (path: string, enabled = true): SearchDirEntry => ({ path, searchSubdirs: false, enabled });
  return [
    row(DIR_TOKENS.sequenceFile),
    row(DIR_TOKENS.workspace),
    row(DIR_TOKENS.application, false),
    row(DIR_TOKENS.public),
    row(DIR_TOKENS.install),
    row(DIR_TOKENS.installBin),
    row(DIR_TOKENS.initialCwd, false),
    row(DIR_TOKENS.winSystem),
    row(DIR_TOKENS.windows),
    row(DIR_TOKENS.envPath, false),
    row(DIR_TOKENS.publicComponents),
    row(DIR_TOKENS.installComponents),
  ];
}

export interface SearchContext {
  sequenceFilePath?: string | null;
  workspacePath?: string | null;
  applicationDir?: string;
  /** Our equivalents of <TestStand Public> and <TestStand>. */
  publicDir?: string;
  installDir?: string;
  initialCwd?: string;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
}

/** Expands one entry into concrete base directories (the PATH entry expands to many). */
export function expandEntry(entry: SearchDirEntry, ctx: SearchContext): string[] {
  const p = entry.path.replace(/\\/g, '/');
  const platform = ctx.platform ?? process.platform;
  const env = ctx.env ?? process.env;
  const winDir = env.WINDIR ?? env.SystemRoot ?? 'C:/Windows';
  const map: [string, string | undefined | null][] = [
    [DIR_TOKENS.sequenceFile, ctx.sequenceFilePath ? dirname(ctx.sequenceFilePath) : null],
    [DIR_TOKENS.workspace, ctx.workspacePath ? dirname(ctx.workspacePath) : null],
    [DIR_TOKENS.application, ctx.applicationDir],
    [DIR_TOKENS.publicComponents, ctx.publicDir ? join(ctx.publicDir, 'Components') : null],
    [DIR_TOKENS.installComponents, ctx.installDir ? join(ctx.installDir, 'Components') : null],
    [DIR_TOKENS.installBin, ctx.installDir ? join(ctx.installDir, 'Bin') : null],
    [DIR_TOKENS.public, ctx.publicDir],
    [DIR_TOKENS.install, ctx.installDir],
    [DIR_TOKENS.initialCwd, ctx.initialCwd ?? process.cwd()],
    [DIR_TOKENS.winSystem, platform === 'win32' ? join(winDir, 'System32') : null],
    [DIR_TOKENS.windows, platform === 'win32' ? winDir : null],
  ];
  if (p === DIR_TOKENS.envPath) {
    const sep = platform === 'win32' ? ';' : delimiter;
    return (env.PATH ?? env.Path ?? '').split(sep).filter(Boolean);
  }
  for (const [token, value] of map) {
    if (p === token) return value ? [value] : [];
    if (p.startsWith(`${token}/`)) return value ? [join(value, p.slice(token.length + 1))] : [];
  }
  if (p.startsWith('<')) return [];   // an unknown token resolves to nothing rather than a literal folder
  return [p];
}

/** Whether a directory's extension restriction lets this file through. */
export function extensionAllowed(entry: SearchDirEntry, file: string): boolean {
  const list = (entry.extensions ?? []).map((e) => e.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
  if (list.length === 0) return true;
  const ext = extname(file).replace(/^\./, '').toLowerCase();
  const hit = list.includes(ext);
  return entry.excludeExtensions ? !hit : hit;
}

/** Parses the dialog's restriction text: "DLL, EXE" or "~DLL, EXE" (a leading tilde means Exclude). */
export function parseExtensionRestriction(text: string): Pick<SearchDirEntry, 'extensions' | 'excludeExtensions'> {
  const t = text.trim();
  const exclude = t.startsWith('~');
  const extensions = t.replace(/^~/, '').split(/[,;\s]+/).map((s) => s.replace(/^\*?\./, '')).filter(Boolean);
  return { extensions, excludeExtensions: exclude };
}

export interface FsLike {
  exists(p: string): boolean;
  isDir(p: string): boolean;
  list(dir: string): string[];
  isHidden?(dir: string, name: string): boolean;
}

export const nodeFs: FsLike = {
  exists: (p) => existsSync(p),
  isDir: (p) => { try { return statSync(p).isDirectory(); } catch { return false; } },
  list: (d) => { try { return readdirSync(d).sort(); } catch { return []; } },
  isHidden: (_d, name) => name.startsWith('.'),
};

function* subdirs(base: string, fs: FsLike, excludeHidden: boolean, depth = 0): Generator<string> {
  if (depth > 32) return;
  for (const name of fs.list(base)) {
    const p = join(base, name);
    if (!fs.isDir(p)) continue;
    if (excludeHidden && fs.isHidden?.(base, name)) continue;
    yield p;
    yield* subdirs(p, fs, excludeHidden, depth + 1);
  }
}

export interface ResolveResult {
  path: string;
  /** Index of the search directory that matched; -1 for an absolute path. */
  entryIndex: number;
}

/**
 * Resolves a code module path. Absolute paths are used as they are. A relative path is appended to each
 * enabled search directory in order (and to all of its subdirectories when recursive); the first file found wins.
 * `extraDirs` come after the list (the Python adapter adds the venv's and interpreter's own search paths).
 */
export function resolveModulePath(
  relPath: string, entries: SearchDirEntry[], ctx: SearchContext = {},
  opts: { fs?: FsLike; extraDirs?: string[]; allowDirs?: boolean } = {},
): ResolveResult | null {
  const fs = opts.fs ?? nodeFs;
  const rel = relPath.replace(/\\/g, '/');
  const found = (p: string): boolean => fs.exists(p) && (opts.allowDirs || !fs.isDir(p));
  if (isAbsolute(rel) || /^[A-Za-z]:\//.test(rel)) {
    const p = normalize(rel);
    return found(p) ? { path: p, entryIndex: -1 } : null;
  }
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.enabled || !extensionAllowed(e, rel)) continue;
    for (const base of expandEntry(e, ctx)) {
      const direct = resolve(base, rel);
      if (found(direct)) return { path: direct, entryIndex: i };
      if (!e.searchSubdirs) continue;
      for (const sub of subdirs(base, fs, !!e.excludeHidden)) {
        const p = resolve(sub, rel);
        if (found(p)) return { path: p, entryIndex: i };
      }
    }
  }
  for (const d of opts.extraDirs ?? []) {
    const p = resolve(d, rel);
    if (found(p)) return { path: p, entryIndex: entries.length };
  }
  return null;
}

/** The list a station uses: its own rows when it has any, else the defaults. */
export function stationSearchDirectories(station?: Pick<StationDoc, 'searchDirectories'>): SearchDirEntry[] {
  const rows = station?.searchDirectories as SearchDirEntry[] | undefined;
  return rows && rows.length ? rows : defaultSearchDirectories();
}

/** Moves a row (dialog Move Up / Move Down). Returns a new list. */
export function moveEntry(entries: SearchDirEntry[], index: number, delta: -1 | 1): SearchDirEntry[] {
  const j = index + delta;
  if (index < 0 || index >= entries.length || j < 0 || j >= entries.length) return entries;
  const out = entries.slice();
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}
