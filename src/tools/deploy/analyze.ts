// Deployment analysis (Task 60; NI "Analyzing the Test System"): opens every source file, follows sequence
// calls, code modules, substep modules, the process model and data files through the search directories, and
// lists every file to deploy with where it goes. Files chosen at run time are flagged for manual adding.
import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import type { SequenceFileDoc } from '../../shared/model/doc';
import type { ToolFiles } from '../common/files';
import { isAbsolutePath, resolveFile, type SearchDir } from '../common/paths';
import { fileRefs, locText, type FileRefKind } from '../common/walk';
import { workspaceFiles } from '../analyzer/run';
import { BuildLog, CODES } from './log';
import { specPath, type DeploySpec } from './spec';

export type ItemReason = 'source' | 'workspace' | FileRefKind | 'manual' | 'config';

export interface DeployItem {
  /** Absolute source path. */
  source: string;
  /** Destination relative to the installation folder, forward slashes. */
  dest: string;
  reason: ItemReason;
  /** Sequence files (absolute) that reference this file. */
  referencedBy: string[];
  include: boolean;
  isSequenceFile: boolean;
}

export interface DeployAnalysis {
  root: string;
  items: DeployItem[];
  /** References that could not be resolved, or are decided at run time. */
  missing: { ref: string; from: string; where: string }[];
  dynamic: { ref: string; from: string; where: string }[];
  /** Absolute references in sequence files, from -> resolved source. */
  docs: Map<string, SequenceFileDoc>;
}

export interface DeployDeps { files: ToolFiles; stationSearchDirs?: SearchDir[] }

const toSlash = (p: string) => p.split(sep).join('/');

// Glob-lite: "*.log", "build/", "**/x.bak", "temp/*". Matched against forward-slash relative paths.
export function excluded(rel: string, patterns: string[]): boolean {
  return patterns.some((pat) => {
    const p = pat.trim().replace(/\\/g, '/');
    if (!p) return false;
    if (p.endsWith('/')) return rel.startsWith(p) || rel.includes(`/${p}`);
    return globRe(p).test(rel);
  });
}

function globRe(p: string): RegExp {
  let s = '';
  for (let i = 0; i < p.length; i++) {
    if (p.startsWith('**/', i)) { s += '(?:.*/)?'; i += 2; continue; }
    const c = p[i];
    if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else s += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`(^|/)${s}$`);
}

function listFiles(dir: string, recurse: boolean, root: string, excludes: string[]): string[] {
  const out: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries.sort()) {
    if (e.startsWith('.')) continue;
    const p = resolve(dir, e);
    const rel = toSlash(relative(root, p));
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) { if (recurse && !excluded(`${rel}/`, excludes)) out.push(...listFiles(p, true, root, excludes)); continue; }
    if (!excluded(rel, excludes)) out.push(p);
  }
  return out;
}

/**
 * Incremental index of destinations already handed out, so allocating N files stays O(N).
 * On a Windows station (or building on Windows) the file system is case-insensitive, so Foo.txt and
 * foo.txt collide there too: a folded (lower-cased) index is maintained alongside, updated on each
 * add() instead of being rebuilt from the whole set for every file. On case-sensitive targets there
 * is no folded index and the exact set is consulted directly.
 */
export class DestinationAllocator {
  private readonly taken = new Set<string>();
  private readonly folded: Set<string> | null;

  constructor(spec: Pick<DeploySpec, 'targetPlatform'>) {
    this.folded = spec.targetPlatform === 'win32' || process.platform === 'win32' ? new Set<string>() : null;
  }

  has(dest: string): boolean {
    return this.folded ? this.folded.has(dest.toLowerCase()) : this.taken.has(dest);
  }

  add(dest: string): void {
    this.taken.add(dest);
    this.folded?.add(dest.toLowerCase());
  }

  /** `dest` itself if free, else dest-2, dest-3, ... (suffix before the extension). Does not add. */
  claim(dest: string): string {
    if (!this.has(dest)) return dest;
    const ext = extname(dest);
    const stem = dest.slice(0, dest.length - ext.length);
    let i = 2;
    while (this.has(`${stem}-${i}${ext}`)) i++;
    return `${stem}-${i}${ext}`;
  }
}

/** Where a source file goes: its place under the source root, else external/<name>, then the path map. */
export function destinationFor(source: string, root: string, spec: DeploySpec, taken: DestinationAllocator): string {
  const override = spec.files.find((f) => resolve(specPath(undefined, f.source)) === source || f.source === source);
  if (override?.destination) return override.destination.replace(/\\/g, '/');
  const rel = toSlash(relative(root, source));
  let dest = rel.startsWith('..') || isAbsolutePath(rel) ? `external/${basename(source)}` : rel;
  for (const m of spec.pathMap) {
    const from = m.from.replace(/\\/g, '/').replace(/\/$/, '');
    if (dest === from || dest.startsWith(`${from}/`)) { dest = `${m.to.replace(/\\/g, '/').replace(/\/$/, '')}${dest.slice(from.length)}`.replace(/^\//, ''); break; }
  }
  // Two different externals with the same name must not collide.
  return taken.claim(dest);
}

export async function analyzeDeployment(spec: DeploySpec, specFile: string | undefined, deps: DeployDeps, log: BuildLog): Promise<DeployAnalysis> {
  log.add('info', CODES.analysisStart, 'Starting Analysis', undefined, true);
  const sourcePath = resolve(specPath(specFile, spec.source.path));
  const searchDirs: SearchDir[] = [...spec.searchDirectories.map((d) => ({ ...d, path: specPath(specFile, d.path) })), ...(deps.stationSearchDirs ?? [])];
  const excludes = spec.excludes;
  const isWorkspace = spec.source.kind === 'workspace';
  const root = isWorkspace ? dirname(sourcePath) : sourcePath;
  const items = new Map<string, DeployItem>();
  const taken = new DestinationAllocator(spec);
  const add = (source: string, reason: ItemReason, from?: string): DeployItem => {
    const abs = resolve(source);
    let it = items.get(abs);
    if (!it) {
      const dest = destinationFor(abs, root, spec, taken);
      taken.add(dest);
      const override = spec.files.find((f) => resolve(specPath(specFile, f.source)) === abs);
      it = { source: abs, dest, reason, referencedBy: [], include: override?.include ?? true, isSequenceFile: extname(abs).toLowerCase() === '.seq' };
      items.set(abs, it);
    }
    if (from && !it.referencedBy.includes(from)) it.referencedBy.push(from);
    return it;
  };

  // 1. The system source.
  if (isWorkspace) {
    if (!deps.files.readWorkspace) throw new Error('Reading workspace files is not available yet. Deploy a folder instead.');
    log.add('info', CODES.dirStart, `Processing workspace ${sourcePath}`);
    const ws = await deps.files.readWorkspace(sourcePath);
    add(sourcePath, 'workspace');
    for (const pj of ws.projects) if (pj.path) add(resolve(root, pj.path.replace(/\\/g, '/')), 'workspace');
    for (const f of workspaceFiles(ws, root)) {
      try { statSync(f); add(f, 'source'); } catch { log.add('error', CODES.missing, `Workspace file not found: ${f}`); }
    }
  } else {
    log.add('info', CODES.dirStart, `Processing directory ${sourcePath}`);
    const all = listFiles(sourcePath, spec.source.includeSubdirs, sourcePath, excludes);
    for (const f of all) add(f, 'source');
    log.add('info', CODES.dirDone, `Directory processing complete ${sourcePath}`);
  }
  for (const f of spec.extraFiles) {
    const abs = resolve(specPath(specFile, f));
    try { statSync(abs); add(abs, 'manual'); } catch { log.add('error', CODES.missing, `Added file not found: ${abs}`); }
  }
  if (spec.stationConfigDir) {
    const cfg = resolve(specPath(specFile, spec.stationConfigDir));
    for (const f of listFiles(cfg, true, cfg, [])) {
      const it = add(f, 'config');
      it.dest = `config/${toSlash(relative(cfg, f))}`;
    }
  }

  // 2. Dependencies of every sequence file, followed transitively.
  const docs = new Map<string, SequenceFileDoc>();
  const missing: DeployAnalysis['missing'] = [];
  const dynamic: DeployAnalysis['dynamic'] = [];
  const queue = [...items.values()].filter((i) => i.isSequenceFile).map((i) => i.source);
  for (let k = 0; k < queue.length; k++) {
    const seqPath = queue[k];
    if (docs.has(seqPath)) continue;
    let doc: SequenceFileDoc;
    try { doc = await deps.files.readSequenceFile(seqPath); } catch (e) {
      log.add('error', CODES.unreadable, `Cannot open ${seqPath}: ${(e as Error).message}`);
      continue;
    }
    docs.set(seqPath, doc);
    const dir = dirname(seqPath);
    for (const r of fileRefs(doc)) {
      if (r.kind === 'sourceFile') continue; // build inputs, not deployed
      const where = locText(r.where);
      if (r.dynamic) {
        dynamic.push({ ref: r.path, from: seqPath, where });
        log.add('warning', CODES.dynamic, `${basename(seqPath)} loads a file at run time (${r.path}). Add it to the deployment by hand.`, [where]);
        continue;
      }
      const hit = resolveFile(r.path, dir, searchDirs);
      if (!hit) {
        if (r.required) {
          missing.push({ ref: r.path, from: seqPath, where });
          log.add('error', CODES.missing, `${basename(seqPath)} uses ${r.path}, which was not found.`, [where]);
        } else log.add('warning', CODES.missing, `${basename(seqPath)} names ${r.path}, which was not found.`, [where]);
        continue;
      }
      if (isAbsolutePath(r.path)) log.add('info', CODES.absolute, `${basename(seqPath)} uses the absolute path ${r.path}; the deployed copy uses a relative path.`, [where]);
      const it = add(hit, r.kind, seqPath);
      if (it.isSequenceFile && !queue.includes(it.source)) queue.push(it.source);
    }
  }
  const excludedItems = [...items.values()].filter((i) => !i.include);
  if (excludedItems.length) log.add('info', CODES.excluded, 'The following files were excluded:', excludedItems.map((i) => i.source));
  const deps2 = [...items.values()].filter((i) => i.reason !== 'source' && i.reason !== 'workspace' && i.reason !== 'manual' && i.reason !== 'config');
  if (deps2.length) log.add('info', CODES.dependency, `Found ${deps2.length} dependenc${deps2.length === 1 ? 'y' : 'ies'}.`, deps2.map((d) => `${d.dest}  (${d.reason})`));
  log.add(missing.length ? 'warning' : 'success', CODES.analysisDone, 'Finished Analysis', undefined, true);
  return { root, items: [...items.values()], missing, dynamic, docs };
}
