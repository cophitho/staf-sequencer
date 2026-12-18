import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinaryNeedsConversionError, convertBinary, findConverter, type ConvertEnv, type ProcessRunner } from './convert';
import { inspectTof1Header, isTof1, sniff, tof1Strings } from './detect';
import { PROBE_TS } from '../__fixtures__/probes';
import { readSequenceFile } from '../index';

/** A stand-in TOF1 file: the magic, a visible kind name, then bytes that look compressed. */
function fakeTof1(): Uint8Array {
  const head = new TextEncoder().encode('TOF1\u0000\u0000\u0000\u000cSequenceFile\u0000\u0000TestStand\u0000');
  const body = new Uint8Array(512).map((_, i) => (i * 97 + 13) & 0xff);
  const out = new Uint8Array(head.length + body.length);
  out.set(head); out.set(body, head.length);
  return out;
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'sq-tof1-test-'));
  const file = join(dir, 'Bench.seq');
  const bytes = fakeTof1();
  await writeFile(file, bytes);
  const before = { bytes, mtime: (await stat(file)).mtimeMs, listing: await readdir(dir) };
  return { dir, file, before };
}

const noConverterEnv = (tmpRoot: string, platform: NodeJS.Platform = 'darwin'): ConvertEnv => ({
  platform, env: {}, tmpRoot,
  runner: { run: async () => ({ code: 1, stdout: '', stderr: 'not found' }) },
  exists: async () => false,
  listDir: async () => [],
});

describe('binary TOF1 files', () => {
  it('detects the magic and visible header strings', () => {
    const b = fakeTof1();
    expect(isTof1(b)).toBe(true);
    expect(sniff(b)).toBe('tof1');
    expect(sniff(new TextEncoder().encode('\uFEFF<?xml'))).toBe('xml');
    expect(sniff(new TextEncoder().encode('[Def, Data]'))).toBe('ini');
    expect(tof1Strings(b)).toEqual(expect.arrayContaining(['SequenceFile', 'TestStand']));
    expect(inspectTof1Header(b)).toEqual({ isTof1: true, fileKind: 'SequenceFile' });
    const withVer = new TextEncoder().encode('TOF1      SequenceFile      TestStand 2021 SP1 (21.1.0.49154)   ');
    expect(inspectTof1Header(withVer)).toMatchObject({ isTof1: true, fileKind: 'SequenceFile', testStandVersion: '2021 SP1 (21.1.0.49154)' });
  });

  it('TOF1 without converter offers routes and leaves the file untouched', async () => {
    const { dir, file, before } = await setup();
    const tmpRoot = await mkdtemp(join(tmpdir(), 'sq-tof1-tmp-'));
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const err = await convertBinary(file, noConverterEnv(tmpRoot, platform)).catch((e) => e);
      expect(err).toBeInstanceOf(BinaryNeedsConversionError);
      expect(err.code).toBe('binary-needs-conversion');
      expect(err.routes.map((r: { id: string }) => r.id)).toEqual(['teststand-converter', 'testflow-addon', 'native-reader']);
      expect(err.routes[0].available).toBe(false);
      expect(err.routes[1].detail).toMatch(/Convert for Test Sequencer/);
      expect(JSON.parse(JSON.stringify(err))).toMatchObject({ code: 'binary-needs-conversion', routes: expect.any(Array) });
    }
    // Also through the public entry point.
    const viaIndex = await readSequenceFile(file).catch((e) => e);
    expect(viaIndex.code).toBe('binary-needs-conversion');
    expect(new Uint8Array(await readFile(file))).toEqual(before.bytes);
    expect((await stat(file)).mtimeMs).toBe(before.mtime);
    expect(await readdir(dir)).toEqual(before.listing);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('converter route writes only to temp', async () => {
    const { dir, file, before } = await setup();
    const tmpRoot = await mkdtemp(join(tmpdir(), 'sq-tof1-tmp-'));
    const exe = 'C:\\Program Files\\National Instruments\\TestStand 2026\\Bin\\SequenceFileConverter.exe';
    const calls: { cmd: string; args: string[] }[] = [];
    const runner: ProcessRunner = {
      async run(cmd, args) {
        calls.push({ cmd, args });
        if (cmd === 'reg') {
          return args[1].includes('WOW6432Node')
            ? { code: 1, stdout: '', stderr: '' }
            : { code: 0, stdout: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\National Instruments\\TestStand\\26.0\r\n    InstallDir    REG_SZ    C:\\Program Files\\National Instruments\\TestStand 2026\r\n', stderr: '' };
        }
        // The fake converter converts every file in the folder it is given, in place.
        const folder = args[args.length - 1];
        expect(args[0]).toBe('-Format:XML');
        expect(folder.startsWith(tmpRoot)).toBe(true);
        for (const n of await readdir(folder)) await writeFile(join(folder, n), PROBE_TS);
        return { code: 0, stdout: 'Converted 1 file', stderr: '' };
      },
    };
    const env: ConvertEnv = { platform: 'win32', env: {}, tmpRoot, runner, exists: async (p) => p === exe, listDir: async () => [] };
    expect(await findConverter(env)).toBe(exe);
    const out = await convertBinary(file, env);
    expect(out.converterPath).toBe(exe);
    expect(out.xml).toContain('<teststandfileheader');
    const conv = calls.find((c) => c.cmd === exe)!;
    expect(conv.args.every((a) => a === '-Format:XML' || a.startsWith(tmpRoot))).toBe(true);
    expect(conv.args.some((a) => /unlock/i.test(a))).toBe(false);
    // The original is untouched and the temp folder is gone.
    expect(new Uint8Array(await readFile(file))).toEqual(before.bytes);
    expect(await readdir(dir)).toEqual(before.listing);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('a protected file asks for its owner', async () => {
    const { file } = await setup();
    const tmpRoot = await mkdtemp(join(tmpdir(), 'sq-tof1-tmp-'));
    const exe = 'C:\\TS\\Bin\\SequenceFileConverter.exe';
    const env: ConvertEnv = {
      platform: 'win32', env: { TestStand: 'C:\\TS' }, tmpRoot, exists: async (p) => p === exe, listDir: async () => [],
      runner: { run: async (cmd) => (cmd === 'reg' ? { code: 1, stdout: '', stderr: '' } : { code: 2, stdout: '', stderr: 'The file is password protected.' }) },
    };
    const err = await convertBinary(file, env).catch((e) => e);
    expect(err.code).toBe('binary-needs-conversion');
    expect(err.message).toMatch(/password protected.*owner/);
  });
});
