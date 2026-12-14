// sq-analyze: the Sequence Analyzer for CI (Task 56).
//   sq-analyze [options] <file.seq | folder | workspace.tsw | project.tsqa> ...
// Exit codes: 0 no findings at the fail level, 1 findings at the fail level, 2 usage or I/O problems.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { analyze, counts, newProject, readProject, toJUnit, toJsonReport, toText, toXmlReport, type AnalyzerDeps, type AnalyzerProject } from '../tools/analyzer/index';
import { isMain, parseArgs, processIo, type Io } from '../tools/common/cli-io';
import { defaultExpr } from '../tools/common/expr';
import { getStepType } from '../shared/steps/registry';

export const USAGE = `Usage: sq-analyze [options] <file.seq | folder | workspace.tsw | project.tsqa> ...
  --project <file.tsqa>        Rules, settings and files to analyze
  --rules <a.tsqarules,...>    Extra custom rules files
  --format text|json|junit|xml Report format (default text)
  --out <file>                 Write the report to a file; a summary still goes to stdout
  --fail-on error|warning|never  Exit 1 when a message of this severity or worse exists (default error)
  --skipped --subsequences --models   Analyze skipped steps, called files, process model files
  --platform win32|darwin|linux       Platform the files must run on
`;

export async function runAnalyze(args: string[], io: Io = processIo, deps: AnalyzerDeps = {}): Promise<number> {
  const { flags, positional } = parseArgs(args, ['skipped', 'subsequences', 'models', 'help', 'h']);
  if (flags.help || flags.h) { io.out(USAGE); return 0; }
  const format = String(flags.format ?? 'text');
  if (!['text', 'json', 'junit', 'xml'].includes(format)) { io.err(`Unknown format "${format}".\n${USAGE}`); return 2; }
  const failOn = String(flags['fail-on'] ?? 'error');
  if (!['error', 'warning', 'never'].includes(failOn)) { io.err(`Unknown --fail-on "${failOn}".\n`); return 2; }

  let project: AnalyzerProject = newProject('Command line');
  let projectPath: string | undefined;
  const inputs: string[] = [];
  for (const p of positional) {
    if (extname(p).toLowerCase() === '.tsqa') { projectPath = resolve(p); }
    else inputs.push(resolve(p));
  }
  if (typeof flags.project === 'string') projectPath = resolve(flags.project);
  if (projectPath) {
    try { project = await readProject(projectPath); } catch (e) { io.err(`Cannot read ${projectPath}: ${(e as Error).message}\n`); return 2; }
  }
  if (!inputs.length && !project.files.length) { io.err(`Nothing to analyze.\n${USAGE}`); return 2; }
  if (typeof flags.rules === 'string') project = { ...project, customRuleFiles: [...project.customRuleFiles, ...flags.rules.split(',').map((f) => resolve(f.trim()))] };
  project = {
    ...project,
    options: {
      ...project.options,
      analyzeSkippedSteps: project.options.analyzeSkippedSteps || flags.skipped === true,
      analyzeSubsequences: project.options.analyzeSubsequences || flags.subsequences === true,
      analyzeModelFiles: project.options.analyzeModelFiles || flags.models === true,
      targetPlatform: (typeof flags.platform === 'string' ? flags.platform : project.options.targetPlatform) as AnalyzerProject['options']['targetPlatform'],
    },
  };

  const result = await analyze(inputs, project, { stepType: getStepType, ...deps, expr: deps.expr ?? (await defaultExpr()) }, { projectPath });
  const report = format === 'json' ? toJsonReport(result) : format === 'junit' ? toJUnit(result) : format === 'xml' ? toXmlReport(result, project.name) : toText(result);
  const c = counts(result.messages);
  if (typeof flags.out === 'string') {
    const out = resolve(flags.out);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, report, 'utf8');
    io.out(`${c.error} error(s), ${c.warning} warning(s), ${c.info} info. Report: ${out}\n`);
  } else io.out(report);
  if (!result.files.some((f) => f.ok)) return 2;
  if (failOn === 'error') return c.error > 0 ? 1 : 0;
  if (failOn === 'warning') return c.error + c.warning > 0 ? 1 : 0;
  return 0;
}

if (isMain(import.meta.url, 'sq-analyze')) {
  void runAnalyze(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`${(e as Error).stack ?? e}\n`); process.exit(2); });
}
