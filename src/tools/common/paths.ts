// Path helpers for sequence files. TestStand stores Windows-style paths; on macOS and Linux backslashes are
// separators too, so "Modules\\dmm.py" resolves next to the sequence file on every platform.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute as posixAbs, join, normalize, relative, resolve as resolvePath } from 'node:path';

export function toNative(p: string): string {
  return process.platform === 'win32' ? p : p.replace(/\\/g, '/');
}

/** Absolute on any platform: "/x", "C:\\x", "C:/x" or a UNC path "\\\\server\\share". */
export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]/.test(p) || /^\/\//.test(p) || posixAbs(p.replace(/\\/g, '/'));
}

/** Characters no file system accepts in a path (the colon is allowed only after a drive letter). */
export function pathFormatProblem(p: string): string | undefined {
  if (/[\u0000-\u001f]/.test(p)) return 'contains a control character';
  if (/[<>"|?*]/.test(p)) return 'contains one of < > " | ? *';
  const rest = p.replace(/^[A-Za-z]:/, '');
  if (rest.includes(':')) return 'has a colon outside the drive letter';
  return undefined;
}

export interface SearchDir { path: string; searchSubdirs?: boolean; enabled?: boolean }

function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

function findIn(dir: string, rel: string, depth: number): string | undefined {
  const direct = join(dir, rel);
  if (isFile(direct)) return direct;
  if (depth <= 0) return undefined;
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return undefined; }
  for (const e of entries) {
    const sub = join(dir, e);
    try { if (!statSync(sub).isDirectory()) continue; } catch { continue; }
    const hit = findIn(sub, rel, depth - 1);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Resolves a file reference the way the engine searches (Search_Directories.txt, simplified): absolute paths
 * as given; relative paths against the calling file's folder first, then each enabled search directory.
 */
export function resolveFile(ref: string, fileDir: string | null, searchDirs: SearchDir[] = []): string | undefined {
  if (!ref.trim()) return undefined;
  const p = toNative(ref.trim());
  if (isAbsolutePath(ref)) return isFile(p) ? normalize(p) : undefined;
  if (fileDir) {
    const hit = join(fileDir, p);
    if (isFile(hit)) return normalize(hit);
  }
  for (const d of searchDirs) {
    if (d.enabled === false) continue;
    const hit = findIn(toNative(d.path), p, d.searchSubdirs ? 4 : 0);
    if (hit) return normalize(hit);
  }
  return undefined;
}

export function fileExists(p: string): boolean { return existsSync(p); }
export function dirOf(p: string | null): string | null { return p ? dirname(p) : null; }
export function rel(from: string, to: string): string { return relative(from, to).split('\\').join('/'); }
export function abs(p: string): string { return resolvePath(p); }
