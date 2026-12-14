// Windows process launching and stopping (issue #1 follow-up).
//
// Two Windows facts Node does not paper over:
//  1. Since the CVE-2024-27980 fix, spawn() refuses .bat/.cmd files unless they go through a shell
//     (EINVAL). TestStand stations are full of batch files, so Call Executable must route them through
//     cmd.exe explicitly, with quoting cmd.exe understands.
//  2. child.kill() on Windows terminates only the direct child. A batch file's cmd.exe dies but the
//     program it started keeps running, and a host's grandchildren survive Abort. taskkill /T /F
//     takes the whole tree.
import { spawn, type ChildProcess } from 'node:child_process';

export function isBatchFile(command: string): boolean {
  return /\.(bat|cmd)$/i.test(command);
}

/**
 * Characters that cannot be transported literally through a cmd.exe /c command line:
 *  - `"` closes the quoted region (cmd.exe does NOT treat `\"` as an escaped quote, unlike the C
 *    runtime), so `a" & echo injected & rem "` would break out and run a second command.
 *  - `%` starts environment-variable expansion even inside quotes, with no reliable escape in /c.
 *  - CR/LF terminate the command line.
 * There is no quoting that makes these safe, so they are rejected before spawning instead of escaped.
 */
const UNSAFE_CMD_CHARS = /["%\r\n\0]/;

/** Throws a clear error if `value` (batch path or argument) cannot reach a batch file literally. */
export function assertCmdSafe(value: string, what = 'argument'): void {
  const bad = value.match(UNSAFE_CMD_CHARS);
  if (bad) {
    const shown = bad[0] === '\r' ? 'CR' : bad[0] === '\n' ? 'LF' : bad[0] === '\0' ? 'NUL' : bad[0];
    throw new Error(
      `Cannot pass ${what} ${JSON.stringify(value)} to a batch file: it contains ${JSON.stringify(shown)}, ` +
      'which cmd.exe cannot transport literally (a double quote would end the quoted argument and could ' +
      'inject another command, and % would expand as an environment variable). ' +
      'Remove that character, or call an .exe instead of a .bat/.cmd file.',
    );
  }
}

/**
 * Quotes one argument for a cmd.exe command line. Plain tokens pass through untouched; anything with
 * whitespace or cmd.exe/batch metacharacters (& | < > ^ ( ) and the batch parameter delimiters , ; =)
 * is wrapped in double quotes, inside which cmd.exe leaves them literal. Arguments containing
 * characters with no safe transport (see UNSAFE_CMD_CHARS) throw instead of being quoted.
 */
export function quoteCmdArg(arg: string): string {
  assertCmdSafe(arg);
  if (arg !== '' && !/[\s&|<>^(),;=]/.test(arg)) return arg;
  // No backslash escaping: cmd.exe does not treat \ as an escape, and a batch file reads %~1
  // literally, so doubling a trailing backslash would corrupt a path like C:\Program Files\.
  return `"${arg}"`;
}

export interface LaunchSpec {
  cmd: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

/**
 * How to spawn `command` with `args` on `platform`. Only Windows batch files change shape:
 * cmd.exe /d /s /c ""file.bat" "arg"" with verbatim arguments, so Node does not re-quote the line
 * cmd.exe is about to parse. Everything else spawns directly, exactly as before.
 */
export function launchSpec(command: string, args: string[], platform: NodeJS.Platform = process.platform): LaunchSpec {
  if (platform !== 'win32' || !isBatchFile(command)) return { cmd: command, args };
  assertCmdSafe(command, 'batch file path');
  const line = [command, ...args].map(quoteCmdArg).join(' ');
  return {
    cmd: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

/** Stops a child and, on Windows, everything it started. Safe to call on an exited child. */
export function killTree(child: ChildProcess, platform: NodeJS.Platform = process.platform): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (platform === 'win32' && child.pid !== undefined) {
    try {
      const tk = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      tk.on('error', () => { try { child.kill('SIGKILL'); } catch { /* already gone */ } });
      tk.unref();
      return;
    } catch { /* fall through to the direct kill */ }
  }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}
