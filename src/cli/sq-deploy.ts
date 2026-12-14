// sq-deploy: builds a deployment from a .tsqd spec, for CI (Task 60; NI's BuildTSD.exe equivalent).
//   sq-deploy <spec.tsqd> [overrides]           exit 0 built, 1 build errors, 2 usage or spec problems
//   sq-deploy --new <spec.tsqd> --source <folder|workspace.tsw> [overrides]   writes a new spec, then stops
import { extname, resolve } from 'node:path';
import { isMain, parseArgs, processIo, type Io } from '../tools/common/cli-io';
import type { ToolFiles } from '../tools/common/files';
import { buildDeployment, defaultInstallers, newSpec, readSpec, writeSpec, type DeploySpec, type InstallerKind } from '../tools/deploy/index';

export const USAGE = `Usage: sq-deploy <spec.tsqd> [options]
       sq-deploy --new <spec.tsqd> --source <folder | workspace.tsw> [options]
Options override the spec for this build:
  --mode full|patch          --patch-base <deployment.json of the full deployment>
  --source <path>            --subdirs true|false
  --image <folder>           --installers nsis,pkg,deb,rpm|none|default   --installer-dir <folder>
  --no-build                 Write installer recipes without running the installer tools
  --name <text> --version <1.2.3> --manufacturer <text> --identifier <com.example.x> --install-dir <path>
  --runtime <folder>         Test Sequencer runtime to bundle; --no-runtime to leave it out
  --entry <file.seq>         Sequence the launcher runs, relative to the installation folder
  --platform win32|darwin|linux   --analyze (analysis only)   --json (machine-readable result)
`;

const KINDS: InstallerKind[] = ['nsis', 'pkg', 'deb', 'rpm'];

export function applyOverrides(spec: DeploySpec, f: Record<string, string | true>): DeploySpec {
  const s: DeploySpec = structuredClone(spec);
  const str = (k: string) => (typeof f[k] === 'string' ? (f[k] as string) : undefined);
  if (str('mode') === 'full' || str('mode') === 'patch') s.mode = str('mode') as DeploySpec['mode'];
  if (str('patch-base')) { s.patchBase = resolve(str('patch-base')!); s.mode = 'patch'; }
  if (str('source')) {
    const p = resolve(str('source')!);
    s.source = { ...s.source, path: p, kind: extname(p).toLowerCase() === '.tsw' ? 'workspace' : 'directory' };
  }
  if (str('subdirs')) s.source.includeSubdirs = str('subdirs') !== 'false';
  if (str('image')) s.imageDir = resolve(str('image')!);
  if (str('installer-dir')) s.installerDir = resolve(str('installer-dir')!);
  const inst = str('installers');
  if (inst) s.installers = inst === 'none' ? [] : inst === 'default' ? defaultInstallers() : inst.split(',').map((x) => x.trim()).filter((x): x is InstallerKind => KINDS.includes(x as InstallerKind));
  if (f['no-build']) s.buildInstallers = false;
  if (str('name')) { s.name = str('name')!; s.installer.productName = str('name')!; }
  if (str('version')) s.installer.version = str('version')!;
  if (str('manufacturer')) s.installer.manufacturer = str('manufacturer')!;
  if (str('identifier')) s.installer.identifier = str('identifier')!;
  if (str('install-dir')) s.installer.installDir = str('install-dir')!;
  if (str('runtime')) { s.installer.runtimePath = resolve(str('runtime')!); s.installer.includeRuntime = true; }
  if (f['no-runtime']) s.installer.includeRuntime = false;
  if (str('entry')) s.installer.entryFile = str('entry')!;
  const pl = str('platform');
  if (pl === 'win32' || pl === 'darwin' || pl === 'linux') s.targetPlatform = pl;
  return s;
}

export async function runDeploy(args: string[], io: Io = processIo, files?: ToolFiles): Promise<number> {
  const { flags, positional } = parseArgs(args, ['no-build', 'no-runtime', 'analyze', 'json', 'help', 'h', 'new']);
  if (flags.help || flags.h || !positional.length) { (positional.length ? io.out : io.err)(USAGE); return flags.help || flags.h ? 0 : 2; }
  const specFile = resolve(positional[0]);
  if (flags.new) {
    const spec = applyOverrides(newSpec(typeof flags.name === 'string' ? flags.name : 'New Deployment'), flags);
    if (!spec.source.path) { io.err('Give --source <folder | workspace.tsw> for the new spec.\n'); return 2; }
    await writeSpec(spec, specFile);
    io.out(`Wrote ${specFile}.\n`);
    return 0;
  }
  let spec: DeploySpec;
  try { spec = applyOverrides(await readSpec(specFile), flags); } catch (e) { io.err(`Cannot read ${specFile}: ${(e as Error).message}\n`); return 2; }
  const r = await buildDeployment(spec, specFile, {
    deps: files ? { files } : undefined,
    analyzeOnly: flags.analyze === true,
    onLog: flags.json ? undefined : (e) => (e.severity === 'error' ? io.err : io.out)(`${String(e.n).padStart(3)} ${e.severity.padEnd(7)} ${e.code} ${e.message}${e.details ? `\n${e.details.map((d) => `      ${d}`).join('\n')}` : ''}\n`),
  });
  if (flags.json) io.out(`${JSON.stringify({ ok: r.ok, errors: r.errors, warnings: r.warnings, image: r.stage?.imageDir, manifest: r.stage?.manifest, installers: r.installers, items: r.analysis?.items, log: r.log }, null, 2)}\n`);
  return r.ok ? 0 : 1;
}

if (isMain(import.meta.url, 'sq-deploy')) {
  void runDeploy(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`${(e as Error).stack ?? e}\n`); process.exit(2); });
}
