// The deployment specification (.tsqd, JSON): what to deploy, where it goes on the test station, and which
// outputs to build. Our own format (plan A3: NI's .tsd is not read). Paths inside are relative to the spec file.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import type { SearchDir } from '../common/paths';

export type InstallerKind = 'nsis' | 'pkg' | 'deb' | 'rpm';
export type TargetPlatform = 'win32' | 'darwin' | 'linux';

export interface FileOverride {
  /** Source path (relative to the spec file, or absolute). */
  source: string;
  include?: boolean;
  /** Destination relative to the installation folder, forward slashes. */
  destination?: string;
}

export interface DeploySpec {
  format: 'tsqd';
  version: 1;
  name: string;
  mode: 'full' | 'patch';
  /** Patch deployments: the manifest (deployment.json) of the full deployment they update. */
  patchBase?: string;
  source: { kind: 'workspace' | 'directory'; path: string; includeSubdirs: boolean };
  /** The deployable image (staging folder). */
  imageDir: string;
  installers: InstallerKind[];
  installerDir: string;
  /** Run the platform's installer tool when it is installed. */
  buildInstallers: boolean;
  installer: {
    productName: string;
    version: string;
    manufacturer: string;
    /** Reverse-DNS id for pkg and package names, e.g. com.example.powerstation. */
    identifier: string;
    /** Where files install on the target. Empty = the platform default for the product. */
    installDir: string;
    includeRuntime: boolean;
    /** Folder of the Test Sequencer runtime to bundle (operator interfaces and engine). */
    runtimePath?: string;
    /** Sequence file the launcher runs headless, relative to the installation folder. */
    entryFile?: string;
    license?: string;
    readme?: string;
  };
  files: FileOverride[];
  /** Files added by hand (dynamically loaded files the analysis cannot find). */
  extraFiles: string[];
  /** Simple patterns: "*.log", "temp/", "**\/*.bak". */
  excludes: string[];
  /** Destination remapping: any destination starting with `from` is moved under `to`. */
  pathMap: { from: string; to: string }[];
  searchDirectories: SearchDir[];
  /** Station configuration folder to deploy (Cfg), off by default. */
  stationConfigDir?: string;
  targetPlatform?: TargetPlatform;
}

export function newSpec(name = 'New Deployment'): DeploySpec {
  return {
    format: 'tsqd', version: 1, name, mode: 'full',
    source: { kind: 'directory', path: '', includeSubdirs: true },
    imageDir: 'build/image', installers: [], installerDir: 'build/installer', buildInstallers: true,
    installer: { productName: name, version: '1.0.0', manufacturer: '', identifier: 'com.example.teststation', installDir: '', includeRuntime: true },
    files: [], extraFiles: [], excludes: ['*.tsqd', 'build/', '.git/', '*.bak', '*.tmp'], pathMap: [], searchDirectories: [],
  };
}

export function parseSpec(text: string): DeploySpec {
  const raw = JSON.parse(text) as Partial<DeploySpec>;
  if (raw.format !== 'tsqd') throw new Error('This is not a Test Sequencer deployment specification (.tsqd).');
  const base = newSpec(raw.name);
  return { ...base, ...raw, format: 'tsqd', version: 1, source: { ...base.source, ...(raw.source ?? {}) }, installer: { ...base.installer, ...(raw.installer ?? {}) } };
}

export async function readSpec(path: string): Promise<DeploySpec> { return parseSpec(await readFile(path, 'utf8')); }

export async function writeSpec(spec: DeploySpec, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

/** Resolves a spec path against the spec's folder. */
export function specPath(specFile: string | undefined, p: string): string {
  if (!p) return p;
  if (isAbsolute(p)) return p;
  return resolve(specFile ? dirname(specFile) : process.cwd(), p);
}

/** Checks a spec for problems the build would hit; returns messages, empty when fine. */
export function validateSpec(spec: DeploySpec): string[] {
  const out: string[] = [];
  if (!spec.source.path) out.push('Choose a workspace or folder to deploy.');
  if (!spec.imageDir) out.push('Choose an image folder.');
  if (spec.installers.length && !spec.installerDir) out.push('Choose an installer folder.');
  if (spec.mode === 'patch' && !spec.patchBase) out.push('A patch deployment needs the manifest of the full deployment it updates.');
  if (!/^\d+(\.\d+){0,3}$/.test(spec.installer.version)) out.push(`Version "${spec.installer.version}" must look like 1.2.3.`);
  if (spec.installers.length && !/^[A-Za-z0-9][\w.-]*$/.test(spec.installer.identifier)) out.push('The identifier must be letters, digits, dots and dashes, e.g. com.example.station.');
  return out;
}
