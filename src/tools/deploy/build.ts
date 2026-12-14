// One deployment build: analyze, stage the image, write and build installers. Used by the Deployment Utility
// window (through main) and sq-deploy.
import { defaultFiles } from '../common/files';
import { analyzeDeployment, type DeployAnalysis, type DeployDeps } from './analyze';
import { buildInstallers, type InstallerOutput } from './installer';
import { BuildLog, CODES, type LogEntry } from './log';
import { validateSpec, type DeploySpec } from './spec';
import { stageImage, type StageResult } from './stage';

export interface BuildResult {
  ok: boolean;
  log: LogEntry[];
  analysis?: Omit<DeployAnalysis, 'docs'>;
  stage?: StageResult;
  installers: InstallerOutput[];
  errors: number;
  warnings: number;
}

export interface BuildOptions { deps?: Partial<DeployDeps>; onLog?(e: LogEntry): void; analyzeOnly?: boolean; signal?: AbortSignal }

export async function buildDeployment(spec: DeploySpec, specFile: string | undefined, opts: BuildOptions = {}): Promise<BuildResult> {
  const log = new BuildLog(opts.onLog);
  const deps: DeployDeps = { files: opts.deps?.files ?? defaultFiles(), stationSearchDirs: opts.deps?.stationSearchDirs };
  log.add('info', CODES.start, `Starting a log for ${spec.name}.`);
  const problems = validateSpec(spec);
  if (problems.length) {
    for (const p of problems) log.add('error', CODES.failed, p);
    return { ok: false, log: log.entries, installers: [], errors: log.errors, warnings: log.warnings };
  }
  let analysis: DeployAnalysis;
  try { analysis = await analyzeDeployment(spec, specFile, deps, log); } catch (e) {
    log.add('error', CODES.failed, (e as Error).message);
    return { ok: false, log: log.entries, installers: [], errors: log.errors, warnings: log.warnings };
  }
  const { docs: _docs, ...plain } = analysis;
  if (opts.analyzeOnly || opts.signal?.aborted) return { ok: log.errors === 0, log: log.entries, analysis: plain, installers: [], errors: log.errors, warnings: log.warnings };
  if (!analysis.items.some((i) => i.include)) {
    log.add('error', CODES.failed, 'The deployment contains no files.');
    return { ok: false, log: log.entries, analysis: plain, installers: [], errors: log.errors, warnings: log.warnings };
  }
  let stage: StageResult;
  try { stage = await stageImage(spec, specFile, analysis, deps, log); } catch (e) {
    log.add('error', CODES.failed, (e as Error).message);
    return { ok: false, log: log.entries, analysis: plain, installers: [], errors: log.errors, warnings: log.warnings };
  }
  const installers = opts.signal?.aborted ? [] : await buildInstallers(spec, specFile, stage.imageDir, stage.manifest, log);
  const ok = log.errors === 0;
  log.add(ok ? 'success' : 'error', ok ? CODES.done : CODES.failed, ok ? 'Build complete' : `Build finished with ${log.errors} error${log.errors === 1 ? '' : 's'}`, undefined, true);
  return { ok, log: log.entries, analysis: plain, stage, installers, errors: log.errors, warnings: log.warnings };
}
