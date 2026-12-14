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

/** Quotes one argument for a cmd.exe command line. Plain tokens pass through untouched. */
export function quoteCmdArg(arg: string): string {
  if (arg !== '' && !/[\s"&|<>^%]/.test(arg)) return arg;
  // Inside double quotes cmd.exe leaves &, |, <, > and ^ alone. Embedded quotes are backslash-escaped
  // for the receiving program's C runtime, and trailing backslashes are doubled so they cannot escape
  // the closing quote. %VAR% still expands inside quotes under cmd.exe; there is no reliable escape
  // for it in a /c command line, so arguments containing % are quoted but may expand (documented limit).
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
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
