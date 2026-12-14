// Task 55: the engine API over gRPC. A StationCore with the Simulated engine stands in for the engine host.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it } from 'vitest';
import { TestSequencerClient, type UIMessage } from '../../sdk/ts/src/index';
import { runOperatorInterface } from '../../examples/operator-interfaces/node-console/oi';
import { newSequence, newSequenceFile, newStep } from '../shared/model/factory';
import { SeqDocStore } from '../shared/store/doc-store';
import { ApiServer, type ApiConfig } from './api-server';
import { ApiRemoteRunner } from './api-remote-runner';
import { StationCore } from './station-core';
import { SimulatedEngine } from './station-engine';
import { UserManager } from './users';

const tmp = () => mkdtempSync(join(tmpdir(), 'sq-api-'));

async function station(config: ApiConfig = { port: 0 }, configDir?: string) {
  const dataDir = tmp();
  const users = new UserManager(dataDir);
  expect((await users.login('administrator', '')).ok).toBe(true);
  await users.apply([{ t: 'addUser', loginName: 'op', fullName: 'Line Operator', password: 'pw1', groups: ['Operator'] }]);
  await users.logout();
  const store = new SeqDocStore();
  const seqPath = join(dataDir, 'Power.seq');
  writeFileSync(seqPath, 'placeholder: the doc below is what the station opens');
  const openDoc = async (path: string) => store.open(newSequenceFile({
    path,
    sequences: [newSequence('MainSequence', {
      setup: [newStep('Action', 'Power On')],
      main: [newStep('NumericLimitTest', 'Measure 3V3'), newStep('PassFailTest', 'Self Test')],
      cleanup: [newStep('Action', 'Power Off')],
    })],
  }), path);
  const core = new StationCore({ dataDir, store, users, openDoc, engine: new SimulatedEngine(2) });
  const server = new ApiServer(core, users, { config, configDir });
  const ports = await server.start();
  return { core, users, server, ports, seqPath };
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

describe('engine API (gRPC testsequencer.v1)', () => {
  it('example OI runs a sequence through the API only', async () => {
    const s = await station();
    cleanups.push(() => s.server.stop());
    const client = new TestSequencerClient(`127.0.0.1:${s.ports.local}`);
    cleanups.push(() => client.close());
    const lines: string[] = [];
    const r = await runOperatorInterface(client, { loginName: 'op', password: 'pw1', file: s.seqPath, serials: ['SN-001', 'SN-FAIL-002', 'SN-003'], log: (l) => lines.push(l) });

    // Three UUTs, the middle one failing; verdicts read back through Reports.GetResults.
    expect(r.verdicts).toEqual([
      { serialNumber: 'SN-001', status: 'Passed' },
      { serialNumber: 'SN-FAIL-002', status: 'Failed' },
      { serialNumber: 'SN-003', status: 'Passed' },
    ]);
    expect(lines).toContain('Logged in as op.');
    expect(lines).toContain('No more serial numbers. Stopping.');
    // The session user is the operator: debugging is refused, and the station's own login is untouched.
    expect(await client.hasPrivilege('Operate.Execute')).toBe(true);
    expect(await client.hasPrivilege('Debug.ControlExecFlow')).toBe(false);
    await expect(client.break(r.executionId)).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    expect(s.users.currentUser()).toBeNull();
    // The text report is built from the result records and says the values are simulated.
    const report = await client.getReport(r.executionId);
    expect(report.content).toContain('UUT SN-FAIL-002: Failed');
    expect(report.content).toContain('Values are simulated.');
    const info = await client.getInfo();
    expect(info).toMatchObject({ apiVersion: 'testsequencer.v1', simulated: true });
  });

  it('refuses to run without a login', async () => {
    const s = await station();
    cleanups.push(() => s.server.stop());
    const client = new TestSequencerClient(`127.0.0.1:${s.ports.local}`);
    cleanups.push(() => client.close());
    const f = await client.openFile(s.seqPath);
    await expect(client.start({ fileId: f.fileId, entryPoint: 'Test UUTs' })).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    await expect(client.login('op', 'nope')).rejects.toThrow();
  });

  it('UIMessages stream orders events', async () => {
    const s = await station();
    cleanups.push(() => s.server.stop());
    const client = new TestSequencerClient(`127.0.0.1:${s.ports.local}`);
    cleanups.push(() => client.close());
    const live: UIMessage[] = [];
    const stopLive = client.subscribe((m) => live.push(m));
    cleanups.push(stopLive);
    await new Promise((r) => setTimeout(r, 50));
    await runOperatorInterface(client, { loginName: 'op', password: 'pw1', file: s.seqPath, serials: ['A1', 'A2'], log: () => {} });
    await new Promise((r) => setTimeout(r, 50));

    // Sequence numbers are strictly increasing and gap-free.
    const seqs = live.map((m) => m.seq);
    expect(seqs.length).toBeGreaterThan(10);
    seqs.forEach((n, i) => { if (i) expect(n).toBe(seqs[i - 1] + 1); });
    // Engine events arrive in execution order.
    const types = live.map((m) => m.eventType).filter((t) => ['executionStarted', 'uutStarted', 'uutDone', 'executionFinished'].includes(t));
    const firstOf = (t: string) => types.indexOf(t);
    expect(firstOf('executionStarted')).toBe(0);
    expect(firstOf('uutStarted')).toBeLessThan(firstOf('uutDone'));
    expect(types.at(-1)).toBe('executionFinished');
    expect(types.filter((t) => t === 'uutDone')).toHaveLength(2);
    // A late subscriber with since_seq gets the same messages, replayed in the same order.
    const replay: UIMessage[] = [];
    const stopReplay = client.subscribe((m) => replay.push(m), { since: seqs[0] - 1 });
    cleanups.push(stopReplay);
    await new Promise((r) => setTimeout(r, 100));
    expect(replay.map((m) => m.seq).slice(0, seqs.length)).toEqual(seqs);
  });

  it('RemoteRunner runs a sequence call on another station through the API', async () => {
    const s = await station();
    cleanups.push(() => s.server.stop());
    // Running a sequence directly needs Debug.RunAnySequence on the remote station, so an operator is refused.
    const asOp = await new ApiRemoteRunner({ login: { loginName: 'op', password: 'pw1' }, localPort: s.ports.local })
      .call({ host: 'localhost', filePath: s.seqPath, sequence: 'MainSequence', parameters: {} as never }, new AbortController().signal);
    expect(asOp.error?.msg).toMatch(/Debug.RunAnySequence/);
    const runner = new ApiRemoteRunner({ login: { loginName: 'administrator', password: '' }, localPort: s.ports.local });
    const r = await runner.call({ host: 'localhost', filePath: s.seqPath, sequence: 'MainSequence', parameters: {} as never }, new AbortController().signal);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('Passed');
    expect(r.results.map((x) => x.stepName)).toEqual(['Power On', 'Measure 3V3', 'Self Test', 'Power Off']);
    expect(r.results.every((x) => x.simulated)).toBe(true);
    const bad = await new ApiRemoteRunner({ login: { loginName: 'op', password: 'wrong' }, localPort: s.ports.local })
      .call({ host: 'localhost', filePath: s.seqPath, sequence: 'MainSequence', parameters: {} as never }, new AbortController().signal);
    expect(bad.status).toBe('Error');
    expect(bad.error?.msg).toMatch(/Remote login failed/);
  });

  it('the .NET example OI runs through the same API (when built)', async () => {
    const dll = join(__dirname, '../../examples/operator-interfaces/dotnet-console/bin/Debug/net10.0/DotnetConsoleOI.dll');
    if (!existsSync(dll)) return; // dotnet build examples/operator-interfaces/dotnet-console first
    const s = await station();
    cleanups.push(() => s.server.stop());
    const out = await new Promise<{ code: number; stdout: string }>((res) => {
      execFile('dotnet', [dll, s.seqPath, 'N-1', 'N-FAIL-2'], { env: { ...process.env, SQ_API: `http://127.0.0.1:${s.ports.local}`, SQ_USER: 'op', SQ_PASSWORD: 'pw1' }, timeout: 30_000 },
        (e, stdout) => res({ code: e ? Number((e as { code?: number }).code ?? 1) : 0, stdout }));
    });
    expect(out.stdout).toContain('UUT N-1: Passed');
    expect(out.stdout).toContain('UUT N-FAIL-2: Failed');
    expect(out.stdout).toContain('Execution Failed. 2 UUT(s).');
    expect(out.code).toBe(1);
  }, 40_000);

  it('remote listener requires a client certificate (mutual TLS)', async () => {
    try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { return; }
    const d = tmp();
    const ssl = (...a: string[]) => execFileSync('openssl', a, { cwd: d, stdio: 'ignore' });
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '2', '-subj', '/CN=Test Sequencer CA');
    writeFileSync(join(d, 'san.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
    for (const n of ['server', 'client']) {
      ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${n}.key`, '-out', `${n}.csr`, '-subj', `/CN=${n === 'server' ? 'localhost' : 'operator-station'}`);
      ssl('x509', '-req', '-in', `${n}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${n}.crt`, '-days', '2', '-extfile', 'san.cnf');
    }
    const s = await station({ enabled: false, remote: { enabled: true, host: '127.0.0.1', port: 0, caCert: 'ca.crt', serverCert: 'server.crt', serverKey: 'server.key' } }, d);
    cleanups.push(() => s.server.stop());
    expect(s.ports.local).toBeUndefined();
    const read = (f: string) => readFileSync(join(d, f));
    const good = new TestSequencerClient(`localhost:${s.ports.remote}`, { credentials: grpc.credentials.createSsl(read('ca.crt'), read('client.key'), read('client.crt')) });
    cleanups.push(() => good.close());
    expect((await good.getInfo()).product).toBe('Test Sequencer');
    const noCert = new TestSequencerClient(`localhost:${s.ports.remote}`, { credentials: grpc.credentials.createSsl(read('ca.crt')) });
    cleanups.push(() => noCert.close());
    await expect(noCert.getInfo()).rejects.toBeTruthy();
  }, 30_000);
});
