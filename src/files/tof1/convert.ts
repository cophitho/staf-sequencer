// Opening binary (TOF1) files through the conversion routes (plan A3, Task 12):
//   (a) Windows with TestStand installed: copy the file to a temp folder, run TestStand's own
//       SequenceFileConverter.exe -Format:XML on the copy, read the XML. The original is only ever read.
//   (b) The TestFlow add-on inside TestStand: its "Convert for Test Sequencer" command saves XML copies.
//   (c) A native reader: only if the legal read approves.
// When (a) is not available we stop with a structured error listing the routes, and write nothing.
// `-Unlock:` is never used: a password-protected file needs its owner.
import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, win32 } from 'node:path';
import { inspectTof1Header, isTof1, readHead } from './detect';
import { decodeText } from '../fs-util';

export interface RunResult { code: number | null; stdout: string; stderr: string }
export interface ProcessRunner {
  run(cmd: string, args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<RunResult>;
}

export interface ConvertEnv {
  platform: NodeJS.Platform;
  runner: ProcessRunner;
  env: Record<string, string | undefined>;
  exists(path: string): Promise<boolean>;
  listDir(path: string): Promise<string[]>;
  /** Where temp folders go (os.tmpdir() by default). */
  tmpRoot: string;
}

export type RouteId = 'teststand-converter' | 'testflow-addon' | 'native-reader';
export interface BinaryRoute { id: RouteId; available: boolean; label: string; detail: string; converterPath?: string }

export class BinaryNeedsConversionError extends Error {
  readonly code = 'binary-needs-conversion';
  constructor(public path: string, public routes: BinaryRoute[], message?: string) {
    super(message ?? `${basename(path)} is saved in TestStand's binary format. Convert it to XML to open it here.`);
  }
  toJSON() { return { code: this.code, path: this.path, message: this.message, routes: this.routes }; }
}

export const nodeRunner: ProcessRunner = {
  run: (cmd, args, opts) => new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: opts?.cwd, windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = opts?.timeoutMs ? setTimeout(() => child.kill(), opts.timeoutMs) : undefined;
    child.on('error', (e) => { if (timer) clearTimeout(timer); resolve({ code: null, stdout, stderr: stderr + String(e) }); });
    child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code, stdout, stderr }); });
  }),
};

export function defaultEnv(): ConvertEnv {
  return {
    platform: process.platform,
    runner: nodeRunner,
    env: process.env,
    exists: async (p) => { try { await stat(p); return true; } catch { return false; } },
    listDir: async (p) => { try { return await readdir(p); } catch { return []; } },
    tmpRoot: tmpdir(),
  };
}

const EXE = 'SequenceFileConverter.exe';
/** Registry keys searched for an install folder. Key and value names are UNVERIFIED (Task 8). */
const REG_KEYS = ['HKLM\\SOFTWARE\\National Instruments\\TestStand', 'HKLM\\SOFTWARE\\WOW6432Node\\National Instruments\\TestStand'];

/** Finds TestStand's converter on Windows: registry, the TestStand environment variable, standard folders. */
export async function findConverter(env: ConvertEnv): Promise<string | undefined> {
  if (env.platform !== 'win32') return undefined;
  const candidates: string[] = [];
  for (const key of REG_KEYS) {
    const r = await env.runner.run('reg', ['query', key, '/s']);
    if (r.code !== 0) continue;
    for (const line of r.stdout.split(/\r?\n/)) {
      const m = /^\s*(InstallDir|InstallationDirectory|Path)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i.exec(line);
      if (m) candidates.push(win32.join(m[2], 'Bin', EXE));
    }
  }
  for (const v of ['TestStand64', 'TestStand']) if (env.env[v]) candidates.push(win32.join(env.env[v]!, 'Bin', EXE));
  for (const pf of [env.env.ProgramFiles ?? 'C:\\Program Files', env.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)']) {
    const ni = win32.join(pf, 'National Instruments');
    const dirs = (await env.listDir(ni)).filter((d) => /^TestStand/i.test(d)).sort().reverse();
    for (const d of dirs) candidates.push(win32.join(ni, d, 'Bin', EXE));
  }
  for (const c of [...new Set(candidates)]) if (await env.exists(c)) return c;
  return undefined;
}

export async function routesFor(env: ConvertEnv): Promise<BinaryRoute[]> {
  const converter = await findConverter(env);
  return [
    converter
      ? { id: 'teststand-converter', available: true, converterPath: converter, label: 'Convert with TestStand on this PC', detail: `Runs ${EXE} on a temporary copy. Your file is not changed.` }
      : { id: 'teststand-converter', available: false, label: 'Convert with TestStand', detail: `On a Windows PC with TestStand, run ${EXE} -Format:XML on a copy of the file, then open the copy here.` },
    { id: 'testflow-addon', available: true, label: 'Convert in TestStand with the TestFlow add-on', detail: 'Open the file in TestStand and choose Convert for Test Sequencer in the TestFlow panel. It saves an XML copy next to the file.' },
    { id: 'native-reader', available: false, label: 'Open binary files directly', detail: 'Not available yet.' },
  ];
}

export interface Converted { xml: string; converterPath: string; warnings: string[] }

/**
 * Converts a TOF1 file through route (a), or throws BinaryNeedsConversionError naming the routes. The
 * original file is only read; the converter runs on a copy in a new temp folder, which is removed after.
 */
export async function convertBinary(path: string, env: ConvertEnv = defaultEnv()): Promise<Converted> {
  const routes = await routesFor(env);
  const route = routes.find((r) => r.id === 'teststand-converter' && r.available);
  if (!route?.converterPath) {
    let versionHint = '';
    try {
      const info = inspectTof1Header(await readHead(path, 512));
      if (info.testStandVersion) versionHint = ` (saved by TestStand ${info.testStandVersion})`;
    } catch { /* ignore unreadable header */ }
    throw new BinaryNeedsConversionError(
      path,
      routes,
      `${basename(path)} is saved in TestStand's binary format${versionHint}. Convert it to XML to open it here.`,
    );
  }
  const dir = await mkdtemp(join(env.tmpRoot, 'sq-tof1-'));
  try {
    const copy = join(dir, basename(path));
    await copyFile(path, copy);
    const r = await env.runner.run(route.converterPath, ['-Format:XML', dir], { cwd: dir, timeoutMs: 120_000 });
    const out = await readFile(copy);
    if (isTof1(out)) {
      const locked = /password|protected|locked/i.test(r.stderr + r.stdout);
      throw new BinaryNeedsConversionError(path, routes, locked
        ? `${basename(path)} is password protected. Ask its owner to unlock it in TestStand, then open it again.`
        : `TestStand's converter did not produce XML for ${basename(path)}${r.stderr.trim() ? `: ${r.stderr.trim()}` : '.'}`);
    }
    return { xml: decodeText(out), converterPath: route.converterPath, warnings: [`Converted from TestStand's binary format with ${EXE}. Saving writes XML; the binary file is not changed.`] };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
