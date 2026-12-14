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
    expect(quoteCmdArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteCmdArg('C:\\Program Files\\')).toBe('"C:\\Program Files\\\\"');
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
