// Executable adapter (Task 38): the Call Executable step's module. Starts a program with arguments, optionally
// waits for it, and returns its exit code and output. Arguments go to the program as an argument list, never
// through a shell.
//
// ModuleCall fields this adapter reads:
//   path                  the executable (search directories, then PATH)
//   extra.arguments       expression giving the argument string ("\"-n \" + Str(Locals.N)"); split like a command line
//   extra.args            argument list (expressions), instead of extra.arguments
//   extra.workingDirectory  expression; default: the sequence file's folder
//   extra.wait            'exit' (default) | 'none' | 'timeout' ; extra.timeoutMs with 'timeout' (on timeout: kill, error)
//   extra.stdin           expression whose text is written to the program's standard input
//   params                outputs by name: ExitCode, StdOut, StdErr (direction out or return)
import { spawn } from 'node:child_process';
import { dirname, isAbsolute } from 'node:path';
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { moduleContext, type HostedAdapter } from './framework';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { killTree, launchSpec } from '../engine/win-process';

/** Splits a command line into arguments: quotes group, backslash escapes a quote. */
export function splitArguments(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && (text[i + 1] === '"' || text[i + 1] === "'")) { cur += text[++i]; has = true; continue; }
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (/\s/.test(c)) {
      if (has) { out.push(cur); cur = ''; has = false; }
      continue;
    }
    cur += c;
    has = true;
  }
  if (quote) throw new AdapterError('The arguments have an unclosed quote.');
  if (has) out.push(cur);
  return out;
}

const running = new Map<string, Set<ReturnType<typeof spawn>>>();

export class ExecutableAdapter implements HostedAdapter {
  id = 'Executable';
  displayName = 'Call Executable';

  unsupportedReason(): string | null {
    return null;
  }

  async call(module: ModuleCall, _inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    if (!module.path) throw new AdapterError('This step names no executable.');
    const x = module.extra ?? {};
    const text = (expr: unknown): string => {
      if (typeof expr !== 'string' || !expr.trim()) return '';
      const v = sx.evaluate(expr);
      return typeof v === 'string' ? v : String(v ?? '');
    };
    const args = Array.isArray(x.args) ? (x.args as string[]).map(text) : splitArguments(text(x.arguments));
    const hit = resolveModulePath(module.path, stationSearchDirectories(sx.services.station),
      { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath });
    // Not in the search directories: a bare name runs from PATH.
    const command = hit?.path ?? module.path;
    if (!hit && (isAbsolute(module.path) || /[\\/]/.test(module.path))) throw new AdapterError(`Executable not found: ${module.path}.`, -17003);
    const cwd = text(x.workingDirectory) || (ctx.sequenceFilePath ? dirname(ctx.sequenceFilePath) : undefined);
    const wait = (x.wait as string | undefined) ?? 'exit';
    const timeoutMs = typeof x.timeoutMs === 'number' ? x.timeoutMs : undefined;

    const t0 = performance.now();
    let launch;
    try { launch = launchSpec(command, args); } catch (e) { throw new AdapterError((e as Error).message, -17003); }
    const child = spawn(launch.cmd, launch.args, { cwd, shell: false, windowsHide: true, windowsVerbatimArguments: launch.windowsVerbatimArguments, stdio: [x.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    const set = running.get(ctx.executionId) ?? new Set();
    running.set(ctx.executionId, set);
    set.add(child);
    if (x.stdin) child.stdin?.end(text(x.stdin));
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d; });

    const started = new Promise<void>((res, rej) => {
      child.once('spawn', () => res());
      child.once('error', (e) => rej(new AdapterError(`Could not start ${module.path}: ${(e as NodeJS.ErrnoException).code === 'ENOENT' ? 'not found' : e.message}.`, -17003)));
    });
    const finished = new Promise<number>((res) => child.once('close', (code, signal) => res(code ?? (signal ? -1 : 0))));
    try {
      await started;
      if (wait === 'none') {
        child.unref();
        return { outputs: this.outputs(module, { ExitCode: 0, StdOut: '', StdErr: '' }), moduleTimeMs: performance.now() - t0 };
      }
      const code = await new Promise<number>((res, rej) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onAbort = (): void => { killTree(child); rej(new AdapterError('The step was aborted; the program was stopped.', -17500)); };
        if (wait === 'timeout' && timeoutMs !== undefined) {
          timer = setTimeout(() => { killTree(child); rej(new AdapterError(`${module.path} did not exit within ${timeoutMs} ms and was stopped.`, -17502)); }, timeoutMs);
        }
        sx.signal?.addEventListener('abort', onAbort, { once: true });
        if (sx.signal?.aborted) onAbort();
        finished.then((c) => { clearTimeout(timer); sx.signal?.removeEventListener('abort', onAbort); res(c); });
      });
      return { outputs: this.outputs(module, { ExitCode: code, StdOut: stdout, StdErr: stderr }), moduleTimeMs: performance.now() - t0 };
    } finally {
      if (wait !== 'none') set.delete(child);
    }
  }

  private outputs(module: ModuleCall, values: Record<string, ExprValue>): Record<string, ExprValue> {
    const out: Record<string, ExprValue> = {};
    for (const p of module.params) {
      if (p.direction === 'in') continue;
      const key = Object.keys(values).find((k) => k.toLowerCase() === p.name.toLowerCase());
      if (key) out[p.name] = values[key];
    }
    return out;
  }

  abort(executionId: string): void {
    for (const c of running.get(executionId) ?? []) killTree(c);
    running.delete(executionId);
  }
}

export const executableAdapter = new ExecutableAdapter();
