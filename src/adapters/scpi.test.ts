import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleCall } from '../shared/model/doc';
import { runModuleCall } from './framework';
import { convertReply, interpolate, ScpiAdapter, type ScpiCommand } from './scpi';
import { fakeStep, numP, strP, type FakeStep } from './testing';
import type { PropertyObject } from '../shared/model/property';

const APP = resolve(__dirname, '..', '..');
const LABFLOW = process.env.SQ_LABFLOW_ROOT ?? resolve(APP, '..', '..', 'OpenLabview', 'app');
const haveLabflow = existsSync(join(LABFLOW, 'src', 'engine', 'server.ts'));
const scpi = new ScpiAdapter();

const step = (resource: string, commands: ScpiCommand[], locals: PropertyObject[], extra: Record<string, unknown> = {}): FakeStep => fakeStep({
  adapter: 'SCPI', path: resource,
  params: commands.filter((c) => c.out).map((c) => ({ name: c.out!, valueExpr: `Locals.${c.out}`, direction: 'out' as const })),
  extra: { commands, ...extra },
} satisfies ModuleCall, { locals });
const local = (sx: FakeStep, n: string): PropertyObject => sx.ctx.fields![0].fields!.find((f) => f.name === n)!;

describe('SCPI adapter', () => {
  it('runs ordered writes and queries on a named simulated session shared across steps', async () => {
    const sessions = new Map<string, unknown>();
    const a = step('SIM::PSU', [{ op: 'write', command: 'VOLT {Locals.Set}' }, { op: 'write', command: 'OUTP ON' }], [numP('Set', 5)], { session: 'psu' });
    a.services.sessions = sessions;
    await runModuleCall(a, () => scpi);
    expect(a.simulated).toBe(true);
    const b = step('SIM::PSU', [{ op: 'query', command: 'MEAS:VOLT?', out: 'V' }, { op: 'query', command: '*IDN?', out: 'Idn' }, { op: 'query', command: 'OUTP?', out: 'On', as: 'string' }],
      [numP('V'), strP('Idn'), strP('On')], { session: 'psu' });
    b.services.sessions = sessions;
    await runModuleCall(b, () => scpi);
    expect(local(b, 'V').value).toBe(5);
    expect(local(b, 'Idn').value).toBe('TestSequencer,SIM-PSU,0,1.0');
    expect(local(b, 'On').value).toBe('1');
  });

  it('replies convert by the target type; braces evaluate', () => {
    expect(convertReply('+3.300000E+00\n', 'auto', 'Number')).toBe(3.3);
    expect(convertReply('1,2.5,-3', 'numbers')).toEqual([1, 2.5, -3]);
    expect(convertReply('"text"', 'auto', 'String')).toBe('text');
    expect(() => convertReply('ERR', 'number')).toThrow(/not a number/);
    expect(interpolate('VOLT {Locals.V};CURR {Locals.I} {{x}}', (e) => (e === 'Locals.V' ? 1.5 : 0.1))).toBe('VOLT 1.5;CURR 0.1 {x}');
  });

  it('names a missing resource and an empty command list', async () => {
    await expect(runModuleCall(fakeStep({ adapter: 'SCPI', params: [], extra: { commands: [{ op: 'write', command: '*RST' }] } }), () => scpi)).rejects.toThrow(/names no instrument resource/);
    await expect(runModuleCall(fakeStep({ adapter: 'SCPI', path: 'SIM::DMM', params: [] }), () => scpi)).rejects.toThrow(/has no commands/);
  });
});

describe.runIf(haveLabflow)('SCPI adapter on a real transport (LabFlow session pool in the host)', () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    execFileSync(process.execPath, [join(APP, 'scripts', 'build-hosts.mjs'), '--only', 'labflow', '--if-missing'], { stdio: 'inherit', env: { ...process.env, SQ_LABFLOW_ROOT: LABFLOW } });
    // A raw-socket instrument: answers *IDN? and MEAS? and remembers the last VOLT.
    server = createServer((sock) => {
      let volts = 0;
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('latin1');
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line === '*IDN?') sock.write('Bench,Socket-PSU,42,2.0\n');
          else if (line.startsWith('VOLT ')) volts = Number(line.slice(5));
          else if (line === 'MEAS?') sock.write(`${volts * 2}\n`);
        }
      });
    });
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
    port = (server.address() as { port: number }).port;
  }, 120_000);
  afterAll(() => { scpi.disposeAll(); server?.close(); });

  it('writes and queries over TCPIP SOCKET', async () => {
    const sx = step(`TCPIP0::127.0.0.1::${port}::SOCKET`, [{ op: 'query', command: '*IDN?', out: 'Idn' }, { op: 'write', command: 'VOLT 2.5' }, { op: 'query', command: 'MEAS?', out: 'V' }],
      [strP('Idn'), numP('V')], { close: true });
    await runModuleCall(sx, () => scpi);
    expect(local(sx, 'Idn').value).toBe('Bench,Socket-PSU,42,2.0');
    expect(local(sx, 'V').value).toBe(5);
    expect(sx.simulated).toBe(false);
  }, 60_000);
});
