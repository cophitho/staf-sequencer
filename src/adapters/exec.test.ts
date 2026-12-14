import { describe, expect, it } from 'vitest';
import type { ModuleCall } from '../shared/model/doc';
import { ExecutableAdapter, splitArguments } from './exec';
import { runModuleCall } from './framework';
import { fakeStep, numP, strP } from './testing';

const exe = new ExecutableAdapter();
const node = process.execPath;
const out = [{ name: 'ExitCode', valueExpr: 'Locals.Code', direction: 'out' as const }, { name: 'StdOut', valueExpr: 'Locals.Out', direction: 'out' as const }];

// Runs on Windows too: node.exe spawns directly, abort/timeout go through killTree (taskkill /T).
describe('Executable adapter', () => {
  it('runs a program with arguments and returns exit code and output', async () => {
    const m: ModuleCall = { adapter: 'Executable', path: node, params: out, extra: { arguments: '"-e \\"process.stdout.write(process.argv[1]); process.exit(3)\\" \\"a b\\""' } };
    const sx = fakeStep(m, { locals: [numP('Code'), strP('Out')] });
    await runModuleCall(sx, () => exe);
    const [code, text] = sx.ctx.fields![0].fields!;
    expect(code.value).toBe(3);
    expect(text.value).toBe('a b');
  });

  it('abort stops a program that does not exit; a timeout names the limit', async () => {
    const hang: ModuleCall = { adapter: 'Executable', path: node, params: out, extra: { args: ['"-e"', '"setInterval(() => {}, 1000)"'] } };
    const sx = fakeStep(hang, { locals: [numP('Code'), strP('Out')], executionId: 'exe-abort' });
    const pr = runModuleCall(sx, () => exe);
    pr.catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    sx.abort();
    await expect(pr).rejects.toThrow(/aborted/);
    const t = fakeStep({ ...hang, extra: { ...hang.extra, wait: 'timeout', timeoutMs: 300 } }, { locals: [numP('Code'), strP('Out')] });
    await expect(runModuleCall(t, () => exe)).rejects.toThrow(/did not exit within 300 ms/);
  });

  it('names a program that cannot start', async () => {
    const sx = fakeStep({ adapter: 'Executable', path: 'no-such-program-sq', params: [] });
    await expect(runModuleCall(sx, () => exe)).rejects.toThrow(/Could not start no-such-program-sq: not found/);
  });
});

describe('command line splitting', () => {
  it('splits on spaces and keeps quoted groups', () => {
    expect(splitArguments('-n 5 "two words" \'single q\' a\\"b ""')).toEqual(['-n', '5', 'two words', 'single q', 'a"b', '']);
    expect(() => splitArguments('"open')).toThrow(/unclosed quote/);
  });
});
