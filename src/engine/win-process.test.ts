import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBatchFile, launchSpec, quoteCmdArg } from './win-process';

describe('Windows process launching (simulated on any platform)', () => {
  it('recognises batch files case-insensitively', () => {
    expect(isBatchFile('C:\\Station\\run.bat')).toBe(true);
    expect(isBatchFile('deploy.CMD')).toBe(true);
    expect(isBatchFile('C:\\Station\\run.exe')).toBe(false);
    expect(isBatchFile('run.sh')).toBe(false);
  });

  it('quotes cmd.exe arguments only when needed', () => {
    expect(quoteCmdArg('-n')).toBe('-n');
    expect(quoteCmdArg('C:\\Station\\limits.csv')).toBe('C:\\Station\\limits.csv');
    expect(quoteCmdArg('')).toBe('""');
    expect(quoteCmdArg('two words')).toBe('"two words"');
    expect(quoteCmdArg('a&b')).toBe('"a&b"');
    expect(quoteCmdArg('a|b<c>d^e(f)')).toBe('"a|b<c>d^e(f)"');
    expect(quoteCmdArg('x=1;y,z')).toBe('"x=1;y,z"'); // batch parameter delimiters stay one argument
    // No backslash doubling: cmd.exe does not treat \ as an escape, %~1 must read the path literally.
    expect(quoteCmdArg('C:\\Program Files\\')).toBe('"C:\\Program Files\\"');
  });

  it('rejects arguments cmd.exe cannot transport literally, before spawning', () => {
    // The injection from review: \" is not an escape to cmd.exe, so this used to close the quoted
    // argument and let & run a second command.
    expect(() => quoteCmdArg('a" & echo injected & rem "')).toThrow(/batch file/);
    expect(() => quoteCmdArg('say "hi"')).toThrow(/double quote/);
    expect(() => quoteCmdArg('%PATH%')).toThrow(/environment variable/);
    expect(() => quoteCmdArg('100%')).toThrow(/batch file/);
    expect(() => quoteCmdArg('line1\r\nline2')).toThrow(/batch file/);
    expect(() => launchSpec('C:\\Station\\run.bat', ['a" & echo injected & rem "'], 'win32')).toThrow(/batch file/);
    expect(() => launchSpec('C:\\100%\\run.bat', [], 'win32')).toThrow(/batch file path/);
    // The same values are fine for a real executable or off Windows: no cmd.exe parses them.
    expect(launchSpec('C:\\Station\\run.exe', ['%PATH%', 'say "hi"'], 'win32').args).toEqual(['%PATH%', 'say "hi"']);
    expect(launchSpec('/station/run.bat', ['%PATH%'], 'linux').args).toEqual(['%PATH%']);
  });

  it('routes batch files through cmd.exe on Windows only', () => {
    expect(launchSpec('C:\\My Station\\run test.bat', ['--fast', 'a b'], 'win32')).toEqual({
      cmd: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\My Station\\run test.bat" --fast "a b""'],
      windowsVerbatimArguments: true,
    });
    // Executables and other platforms spawn directly, unchanged.
    expect(launchSpec('C:\\Station\\run.exe', ['a b'], 'win32')).toEqual({ cmd: 'C:\\Station\\run.exe', args: ['a b'] });
    expect(launchSpec('/station/run.bat', [], 'linux')).toEqual({ cmd: '/station/run.bat', args: [] });
    expect(launchSpec('node', ['-e', '1'], 'darwin')).toEqual({ cmd: 'node', args: ['-e', '1'] });
  });
});

// Native verification, run by the windows-latest CI job: a real .bat must receive the literal
// arguments (%~1..), and a rejected injection attempt must never reach cmd.exe at all.
describe.runIf(process.platform === 'win32')('Windows batch launching (native)', () => {
  it('round-trips literal arguments through cmd.exe and refuses injection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-bat-'));
    const bat = join(dir, 'echo args.bat');
    // %~n expands before cmd.exe parses the line, so the batch must quote the expansions
    // itself or an argument containing & would run as a second command inside the batch.
    writeFileSync(bat, '@echo off\r\necho ["%~1"]["%~2"]["%~3"]\r\n');
    const launch = launchSpec(bat, ['two words', 'a&b|c', 'x=1;y']);
    const r = spawnSync(launch.cmd, launch.args, { encoding: 'utf8', windowsVerbatimArguments: launch.windowsVerbatimArguments });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('["two words"]["a&b|c"]["x=1;y"]');
    expect(() => launchSpec(bat, ['a" & echo injected & rem "'])).toThrow(/batch file/);
  });
});
