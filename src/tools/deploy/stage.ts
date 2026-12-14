// Builds the deployable image (Task 60): copies every included file to its destination, rewrites file
// references in staged sequence files to relative paths that work on the station (NI "Processing TestStand
// Sequence Files for Deployment"), and writes a manifest with hashes that patch deployments compare against.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, posix, resolve } from 'node:path';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import { resolveFile, type SearchDir } from '../common/paths';
import { FILE_ADAPTERS, groupSteps, walkProps } from '../common/walk';
import type { DeployAnalysis, DeployDeps, DeployItem } from './analyze';
import { BuildLog, CODES } from './log';
import { specPath, type DeploySpec, type TargetPlatform } from './spec';

export const MANIFEST = 'deployment.json';

export interface ManifestFile { path: string; sha256: string; size: number }
export interface Manifest {
  format: 'tsqd-manifest';
  name: string;
  version: string;
  mode: 'full' | 'patch';
  created: string;
  targetPlatform: TargetPlatform;
  files: ManifestFile[];
  /** Patch only: files of the full deployment this patch leaves untouched, and ones it no longer has. */
  unchanged?: string[];
  removed?: string[];
  base?: { name: string; version: string };
}

export interface StageResult { imageDir: string; manifest: Manifest; staged: DeployItem[]; rewritten: number }

async function sha256(p: string): Promise<{ sha256: string; size: number }> {
  const buf = await readFile(p);
  return { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length };
}

/** Rewrites every static file reference in a sequence file with `fn`; returns how many changed. */
export function rewriteRefs(doc: SequenceFileDoc, fn: (ref: string) => string | undefined): number {
  let n = 0;
  const swap = (v: string | undefined): string | undefined => {
    if (!v?.trim()) return v;
    const next = fn(v);
    if (next !== undefined && next !== v) { n++; return next; }
    return v;
  };
  for (const seq of doc.sequences) {
    for (const g of STEP_GROUPS) {
      for (const s of groupSteps(seq, g)) {
        const m = s.module;
        const isSeq = s.adapter === 'Sequence' || m?.adapter === 'Sequence';
        if (m?.path && m.loadOption !== 'loadDynamically' && !m.seqCall?.fileExpr && (isSeq ? !m.seqCall?.useCurrentFile : FILE_ADAPTERS.has(m.adapter))) m.path = swap(m.path);
        walkProps(s.props, '', (p: PropertyObject) => { if (p.kind === 'Path' && typeof p.value === 'string') p.value = swap(p.value) ?? p.value; });
      }
    }
  }
  for (const t of doc.types) for (const sub of t.stepType?.substeps ?? []) if (sub.module.path && FILE_ADAPTERS.has(sub.module.adapter)) sub.module.path = swap(sub.module.path);
  if (doc.modelOption.kind === 'file' && doc.modelOption.path) doc.modelOption.path = swap(doc.modelOption.path);
  return n;
}

/** Empties the image folder, refusing a folder that holds something other than a previous image. */
async function prepareImage(dir: string): Promise<void> {
  let entries: string[] = [];
  try { entries = await readdir(dir); } catch { await mkdir(dir, { recursive: true }); return; }
  if (entries.length && !entries.includes(MANIFEST)) throw new Error(`The image folder ${dir} is not empty and holds no earlier deployment. Choose an empty folder.`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}

export async function readManifest(p: string): Promise<Manifest> {
  const path = (await stat(p)).isDirectory() ? resolve(p, MANIFEST) : p;
  const m = JSON.parse(await readFile(path, 'utf8')) as Manifest;
  if (m.format !== 'tsqd-manifest') throw new Error(`${path} is not a deployment manifest.`);
  return m;
}

export async function stageImage(spec: DeploySpec, specFile: string | undefined, a: DeployAnalysis, deps: DeployDeps, log: BuildLog): Promise<StageResult> {
  log.add('info', CODES.buildStart, 'Starting Deployment Build', undefined, true);
  const imageDir = resolve(specPath(specFile, spec.imageDir));
  const platform: TargetPlatform = spec.targetPlatform ?? (process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux');
  await prepareImage(imageDir);
  const included = a.items.filter((i) => i.include);
  const byDest = new Map<string, DeployItem>();
  for (const it of included) {
    if (byDest.has(it.dest)) { log.add('error', CODES.duplicate, `Two files would install to ${it.dest}: ${byDest.get(it.dest)!.source} and ${it.source}.`); continue; }
    byDest.set(it.dest, it);
  }
  const bySource = new Map(included.map((i) => [i.source, i]));
  const searchDirs: SearchDir[] = [...spec.searchDirectories.map((d) => ({ ...d, path: specPath(specFile, d.path) })), ...(deps.stationSearchDirs ?? [])];
  let rewritten = 0;
  for (const it of byDest.values()) {
    const out = resolve(imageDir, ...it.dest.split('/'));
    await mkdir(dirname(out), { recursive: true });
    const doc = it.isSequenceFile ? a.docs.get(it.source) : undefined;
    if (doc) {
      const copy = structuredClone(doc);
      const fromDir = posix.dirname(it.dest);
      const n = rewriteRefs(copy, (ref) => {
        const hit = resolveFile(ref, dirname(it.source), searchDirs);
        const target = hit ? bySource.get(resolve(hit)) : undefined;
        if (!target) return undefined;
        const rel = posix.relative(fromDir, target.dest) || basename(target.dest);
        return platform === 'win32' ? rel.split('/').join('\\') : rel;
      });
      if (n) { rewritten += n; log.add('info', CODES.rewritten, `Updated ${n} path${n === 1 ? '' : 's'} in ${it.dest}.`); }
      await deps.files.writeSequenceFile({ ...copy, path: out }, out);
    } else {
      await copyFile(it.source, out);
    }
  }
  log.add('info', CODES.staged, `Staged ${byDest.size} file${byDest.size === 1 ? '' : 's'} in ${imageDir}.`);

  const files: ManifestFile[] = [];
  for (const dest of [...byDest.keys()].sort()) files.push({ path: dest, ...(await sha256(resolve(imageDir, ...dest.split('/')))) });
  let manifest: Manifest = { format: 'tsqd-manifest', name: spec.name, version: spec.installer.version, mode: 'full', created: new Date().toISOString(), targetPlatform: platform, files };

  if (spec.mode === 'patch') {
    const base = await readManifest(specPath(specFile, spec.patchBase ?? ''));
    const old = new Map(base.files.map((f) => [f.path, f.sha256]));
    const changed = files.filter((f) => old.get(f.path) !== f.sha256);
    const unchanged = files.filter((f) => old.get(f.path) === f.sha256).map((f) => f.path);
    for (const p of unchanged) await rm(resolve(imageDir, ...p.split('/')), { force: true });
    await pruneEmptyDirs(imageDir);
    const removed = base.files.map((f) => f.path).filter((p) => !files.some((f) => f.path === p));
    log.add('info', CODES.patch, `Patch deployment: ${changed.length} new or changed file${changed.length === 1 ? '' : 's'}, ${unchanged.length} unchanged.`, changed.map((f) => f.path));
    if (removed.length) log.add('warning', CODES.patchRemoved, 'A patch cannot delete files the full deployment installed. These stay on the station:', removed);
    manifest = { ...manifest, mode: 'patch', files: changed, unchanged, removed, base: { name: base.name, version: base.version } };
  }
  await writeFile(resolve(imageDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { imageDir, manifest, staged: [...byDest.values()], rewritten };
}

async function pruneEmptyDirs(dir: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true });
  let empty = true;
  for (const e of entries) {
    if (e.isDirectory()) { if (await pruneEmptyDirs(resolve(dir, e.name))) await rm(resolve(dir, e.name), { recursive: true }); else empty = false; }
    else empty = false;
  }
  return empty;
}
