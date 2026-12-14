// Behaviours of Message Popup, Call Executable, Additional Results and FTP Files (Task 16).
import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { field } from '../../shared/model/property';
import type { StepBehavior, StepExec } from '../contracts';
import { CALL_EXE } from '../../shared/steps/builtins/actions';
import { FtpClient } from './ftp';
import { killTree, launchSpec, type LaunchSpec } from '../win-process';
import {
  StepRuntimeError, abortReason, evalBool, evalNum, evalStr, setStepValue, stepBool, stepNum, stepProp, stepStr, store,
} from './util';

// ---- Message Popup ------------------------------------------------------------------------------

/** What the UI receives for a Message Popup (services.dialog('messagePopup', payload)). */
export interface MessagePopupPayload {
  title: string;
  message: string;
  /** Labels of buttons 1-6; '' means the button is hidden. ButtonHit is the 1-based index. */
  buttons: string[];
  showResponse: boolean;
  defaultResponse: string;
  maxResponseLength: number;
  numberLines: number;
  activeCtrl: number;
  defaultButton: number;
  cancelButton: number;
  /** Button pressed automatically after timeoutSec (0 = no timeout). */
  timerButton: number;
  timeoutSec: number;
  file?: { path: string; isUrl: boolean };
  layout: { center: boolean; top: number; left: number; modal: boolean; floating: boolean; ctrlArrangement: number; buttonLocation: number; buttonAlignment: number; resizable: boolean };
}
/** What the UI answers: the 1-based button index and the response text. A bare number is also accepted. */
export type MessagePopupReply = { button: number; response?: string } | number;

const messagePopup: StepBehavior = {
  type: 'MessagePopup',
  async run(sx) {
    const buttons = [1, 2, 3, 4, 5, 6].map((i) => evalStr(sx, stepStr(sx, `Button${i}Label`)));
    const timerButton = stepNum(sx, 'TimerButton');
    const timeoutSec = timerButton > 0 ? evalNum(sx, stepStr(sx, 'TimeToWait'), 0) : 0;
    const showResponse = stepBool(sx, 'ShowResponse');
    const defaultResponse = evalStr(sx, stepStr(sx, 'DefaultResponseExpr'));
    const payload: MessagePopupPayload = {
      title: evalStr(sx, stepStr(sx, 'TitleExpr')),
      message: evalStr(sx, stepStr(sx, 'MessageExpr')),
      buttons, showResponse, defaultResponse,
      maxResponseLength: stepNum(sx, 'MaxResponseLength'),
      numberLines: stepNum(sx, 'NumberLines', 1),
      activeCtrl: stepNum(sx, 'ActiveCtrl', 1),
      defaultButton: stepNum(sx, 'DefaultButton', 1),
      cancelButton: stepNum(sx, 'CancelButton'),
      timerButton, timeoutSec,
      layout: {
        center: stepBool(sx, 'CenterDialog', true), top: stepNum(sx, 'Position.Top'), left: stepNum(sx, 'Position.Left'),
        modal: stepBool(sx, 'Modal', true), floating: stepBool(sx, 'Floating', true),
        ctrlArrangement: stepNum(sx, 'CtrlArrangement'), buttonLocation: stepNum(sx, 'ButtonLocation'),
        buttonAlignment: stepNum(sx, 'ButtonAlignment'), resizable: stepBool(sx, 'ResizeDialog'),
      },
    };
    if (stepBool(sx, 'FileData.Enabled')) payload.file = { path: stepStr(sx, 'FileData.Path'), isUrl: stepBool(sx, 'FileData.IsUrl') };

    const races: Promise<MessagePopupReply>[] = [sx.services.dialog('messagePopup', payload) as Promise<MessagePopupReply>];
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (timerButton > 0 && timeoutSec >= 0) {
      races.push(new Promise((resolve) => { timer = setTimeout(() => resolve({ button: timerButton, response: defaultResponse }), timeoutSec * 1000); }));
    }
    let onAbort: (() => void) | undefined;
    races.push(new Promise((_r, reject) => {
      onAbort = () => reject(abortReason(sx.signal));
      if (sx.signal.aborted) onAbort(); else sx.signal.addEventListener('abort', onAbort, { once: true });
    }));
    let reply: MessagePopupReply;
    try {
      reply = await Promise.race(races);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) sx.signal.removeEventListener('abort', onAbort);
    }
    const button = typeof reply === 'number' ? reply : Number(reply?.button ?? 0);
    const response = typeof reply === 'number' ? defaultResponse : String(reply?.response ?? '');
    setStepValue(sx, 'Result.ButtonHit', button);
    setStepValue(sx, 'Result.Response', showResponse ? response : '');
    sx.setStatus('Done');
  },
};

// ---- Call Executable ----------------------------------------------------------------------------

/** Splits an argument string the way a Windows command line or a shell would: spaces, "double quotes". */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = ''; let q = false; let has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '"') { cur += '"'; i++; has = true; continue; }
    if (c === '"') { q = !q; has = true; continue; }
    if (!q && /\s/.test(c)) { if (has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += c; has = true;
  }
  if (has) out.push(cur);
  return out;
}

/** True when the exit code meets an Exit Code Status/Error Action condition. */
export function exitCodeMatches(action: number, code: number): boolean {
  switch (action) {
    case CALL_EXE.exitAction.LessThanZero: return code < 0;
    case CALL_EXE.exitAction.GreaterThanZero: return code > 0;
    case CALL_EXE.exitAction.EqualZero: return code === 0;
    case CALL_EXE.exitAction.NotEqualZero: return code !== 0;
    default: return false;
  }
}

const RUNNABLE = /\.(exe|com|bat|cmd|sh|app)$/i;
function isDirectlyRunnable(file: string): boolean {
  if (!path.isAbsolute(file) && !file.includes('/') && !file.includes('\\')) return true; // found on PATH by spawn
  if (RUNNABLE.test(file)) return true;
  if (process.platform === 'win32') return false;
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
}
/** How the OS opens a non-executable file with its associated application. */
function opener(file: string, args: string[]): LaunchSpec {
  if (process.platform === 'win32') return { cmd: 'cmd.exe', args: ['/d', '/c', 'start', '""', '/wait', file, ...args] };
  if (process.platform === 'darwin') return { cmd: 'open', args: ['-W', file, ...(args.length ? ['--args', ...args] : [])] };
  return { cmd: 'xdg-open', args: [file] };
}

const callExecutable: StepBehavior = {
  type: 'CallExecutable',
  async run(sx) {
    if (stepBool(sx, 'RemoteSettings.Enabled')) {
      throw new StepRuntimeError('Calling an executable on a remote computer needs the TestStand remote server; it is not supported here.');
    }
    const exprOr = (lookup: string, isExprLookup: string) => (stepBool(sx, isExprLookup) ? evalStr(sx, stepStr(sx, lookup)) : stepStr(sx, lookup));
    let exe = stepBool(sx, 'SpecifyExeByExpr') ? evalStr(sx, stepStr(sx, 'ExecutableExpr')) : stepStr(sx, 'Executable');
    if (!exe) throw new StepRuntimeError('No executable is specified.');
    const seqDir = sx.services.currentFile?.path ? path.dirname(sx.services.currentFile.path) : process.cwd();
    if (!path.isAbsolute(exe) && (exe.includes('/') || exe.includes('\\'))) {
      const found = sx.env.findFile?.(exe);
      exe = found ?? path.resolve(seqDir, exe);
    }
    setStepValue(sx, 'ExecutableCalled', exe);
    const args = splitArgs(evalStr(sx, stepStr(sx, 'Arguments')));

    let cwd: string;
    switch (stepNum(sx, 'WorkingDir.Source')) {
      case CALL_EXE.workingDir.Executable: cwd = path.isAbsolute(exe) ? path.dirname(exe) : process.cwd(); break;
      case CALL_EXE.workingDir.SequenceFile: cwd = seqDir; break;
      case CALL_EXE.workingDir.Specific: cwd = exprOr('WorkingDir.Expr', 'WorkingDir.IsExpr'); break;
      default: cwd = process.cwd();
    }
    const waitMode = stepNum(sx, 'WaitCondition', CALL_EXE.wait.WaitForExit);
    const waits = waitMode !== CALL_EXE.wait.NoWait;

    let input: string | undefined;
    if (waits) {
      switch (stepNum(sx, 'StdInput.Type')) {
        case CALL_EXE.stdin.String: input = stepStr(sx, 'StdInput.Source'); break;
        case CALL_EXE.stdin.Expression: input = evalStr(sx, stepStr(sx, 'StdInput.Source')); break;
        case CALL_EXE.stdin.LocalFile: input = readFileSync(path.resolve(cwd, exprOr('StdInput.Source', 'StdInput.IsExpr')), 'utf8'); break;
        case CALL_EXE.stdin.RemoteFile: throw new StepRuntimeError('Standard input from a remote file needs a remote call; not supported here.');
      }
    }

    let launch: LaunchSpec;
    try { launch = isDirectlyRunnable(exe) ? launchSpec(exe, args) : opener(exe, args); }
    catch (e) { throw new StepRuntimeError(`Cannot start ${exe}: ${(e as Error).message}`); }
    let child: ChildProcess;
    try {
      child = spawn(launch.cmd, launch.args, {
        cwd, windowsVerbatimArguments: launch.windowsVerbatimArguments,
        windowsHide: stepNum(sx, 'InitialWindowState') === 0 ? false : undefined,
        stdio: waits ? ['pipe', 'pipe', 'pipe'] : 'ignore', detached: !waits,
      });
    } catch (e) {
      throw new StepRuntimeError(`Cannot start ${exe}: ${(e as Error).message}`);
    }
    const started = new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', (e) => reject(new StepRuntimeError(`Cannot start ${exe}: ${e.message}`)));
    });
    await started;
    if (stepBool(sx, 'StoreProcessHandle') && child.pid !== undefined) store(sx, stepStr(sx, 'ProcessHandleExpr'), child.pid);

    if (!waits) {
      child.unref();
      sx.setStatus('Done');
      return;
    }

    if (input !== undefined) child.stdin!.end(input); else child.stdin!.end();
    let out = ''; let err = '';
    child.stdout!.setEncoding('utf8').on('data', (d: string) => { out += d; });
    child.stderr!.setEncoding('utf8').on('data', (d: string) => { err += d; });
    const terminate = stepBool(sx, 'TerminateOnAbort', true);
    const limitMs = waitMode === CALL_EXE.wait.WaitForTime ? evalNum(sx, stepStr(sx, 'TimeToWait'), 0) * 1000 : undefined;

    const exitCode = await new Promise<number | 'timeout'>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => {
        if (terminate) killTree(child);
        reject(abortReason(sx.signal));
      };
      sx.signal.addEventListener('abort', onAbort, { once: true });
      if (limitMs !== undefined) timer = setTimeout(() => resolve('timeout'), limitMs);
      child.once('close', (code, sig) => {
        if (timer) clearTimeout(timer);
        sx.signal.removeEventListener('abort', onAbort);
        resolve(code ?? (sig ? -1 : 0));
      });
    });
    if (exitCode === 'timeout') {
      if (terminate) killTree(child);
      throw new StepRuntimeError(`${path.basename(exe)} did not exit within ${limitMs! / 1000} s.`, -17502);
    }

    setStepValue(sx, 'Result.ExitCode', exitCode);
    const sink = (dest: number, exprLookup: string, isExprLookup: string, textLookup: string, text: string) => {
      if (dest === CALL_EXE.stdout.Store) {
        const loc = stepStr(sx, exprLookup) || `Step.${textLookup}`;
        store(sx, loc, text);
      } else if (dest === CALL_EXE.stdout.LocalFile) {
        writeFileSync(path.resolve(cwd, exprOr(exprLookup, isExprLookup)), text);
      } else if (dest === CALL_EXE.stdout.RemoteFile) {
        throw new StepRuntimeError('Saving output to a remote file needs a remote call; not supported here.');
      }
    };
    sink(stepNum(sx, 'StdOutput.Dest'), 'StdOutput.Expr', 'StdOutput.IsExpr', 'StdOutput.Text', out);
    sink(stepNum(sx, 'StdError.Dest'), 'StdError.Expr', 'StdError.IsExpr', 'StdError.Text', err);

    const setCode = stepBool(sx, 'SetErrorCodeToExitCode');
    if (setCode) setStepValue(sx, 'Result.Error.Code', exitCode);
    const errAction = stepNum(sx, 'ExitCodeErrorAction');
    if (exitCodeMatches(errAction, exitCode)) {
      throw new StepRuntimeError(`${path.basename(exe)} returned exit code ${exitCode}.`, setCode ? exitCode : -17501);
    }
    const stderrAction = stepNum(sx, 'Action');
    if (err.trim() && stderrAction === CALL_EXE.stderrAction.Error) {
      throw new StepRuntimeError(`${path.basename(exe)} wrote to standard error: ${err.trim().slice(0, 200)}`, setCode ? exitCode : -17501);
    }
    const statusAction = stepNum(sx, 'ExitCodeStatusAction');
    let failed = exitCodeMatches(statusAction, exitCode);
    if (err.trim() && stderrAction === CALL_EXE.stderrAction.Fail) failed = true;
    if (failed) sx.setStatus('Failed');
    else sx.setStatus(statusAction === CALL_EXE.exitAction.None && stderrAction !== CALL_EXE.stderrAction.Fail ? 'Done' : 'Passed');
  },
};

// ---- Additional Results -------------------------------------------------------------------------

/**
 * Evaluates a step's Additional Results (StepSettings.additionalResults) for its result record. The executor
 * calls this for every step (A8); the Additional Results step type exists to log them outside a test step.
 */
export function evaluateAdditionalResults(sx: StepExec): { name: string; value: unknown }[] {
  const out: { name: string; value: unknown }[] = [];
  for (const a of sx.step.settings.additionalResults ?? []) {
    if (a.condition && !evalBool(sx, a.condition, true)) continue;
    const name = /^\s*"/.test(a.name) ? evalStr(sx, a.name) : a.name;
    const v = a.valueExpr ? sx.evaluate(a.valueExpr) : null;
    out.push({ name, value: v && typeof v === 'object' && !Array.isArray(v) && 'kind' in v ? JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x))) : v });
  }
  return out;
}

const additionalResults: StepBehavior = {
  type: 'NI_AdditionalResults',
  run(sx) { sx.setStatus('Done'); },
};

// ---- FTP Files ----------------------------------------------------------------------------------

const ftpFiles: StepBehavior = {
  type: 'NI_FTPFiles',
  async run(sx) {
    const hostRaw = stepStr(sx, 'RemoteHost');
    const host = stepBool(sx, 'RemoteHostByExpr') ? evalStr(sx, hostRaw) : hostRaw;
    if (!host) throw new StepRuntimeError('No remote host is specified.');
    const files = stepProp(sx, 'FilesToFTP')?.elements ?? [];
    const client = await FtpClient.connect(host, stepStr(sx, 'FTPUsername'), stepStr(sx, 'FTPPassword'), { signal: sx.signal });
    try {
      for (const f of files) {
        const g = (n: string) => field(f, n)?.value;
        const direction = Number(g('Direction') ?? 0);
        const overwrite = Boolean(g('Overwrite') ?? true);
        const local = String(g('LocalPath') ?? '');
        const remote = String(g('RemotePath') ?? '');
        if (direction === 0) {
          // Download to Remote System: local file goes to the remote directory (or file path).
          const target = remoteTarget(remote, path.basename(local));
          if (!overwrite && (await client.size(target)) !== undefined) throw new StepRuntimeError(`${target} already exists on ${host}.`);
          await client.put(target, readFileSync(local));
        } else {
          // Upload from Remote System: remote file comes to the local directory (or file path).
          const target = existsSync(local) && statSync(local).isDirectory() ? path.join(local, path.posix.basename(remote)) : local;
          if (!overwrite && existsSync(target)) throw new StepRuntimeError(`${target} already exists.`);
          writeFileSync(target, await client.get(remote));
        }
      }
    } finally {
      await client.quit();
    }
    sx.setStatus('Done');
  },
};

function remoteTarget(remote: string, base: string): string {
  if (!remote) return base;
  if (remote.endsWith('/')) return remote + base;
  const last = remote.split('/').pop() ?? '';
  return last.includes('.') ? remote : `${remote}/${base}`;
}

export const actionBehaviors: StepBehavior[] = [messagePopup, callExecutable, additionalResults, ftpFiles];
