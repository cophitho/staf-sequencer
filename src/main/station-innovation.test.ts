// Tests for v0.3.0-rc.1 innovations: SPC Analytics, Time-Travel Trace & Golden Diff,
// Portable Test Distribution + SHA-256 integrity verifier, and Live Web Station Monitor (HTTP/SSE/Control).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { get as httpGet, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UutResult } from '../engine/contracts';
import { container } from '../shared/model/property';
import { defaultStationOptions, writeStationOptions } from '../shared/ipc/editor';
import { SeqDocStore } from '../shared/store/doc-store';
import { buildTestDistribution, verifyDistributionIntegrity } from '../tools/deploy/portable-dist';
import { StationCore } from './station-core';
import { StationSpcStore } from './station-spc';
import { StationTraceStore, diffTraces } from './station-trace';
import { UserManager } from './users';
import { StationWebMonitor } from './web-monitor';

const tempDir = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

function sampleUut(sn: string, val: number, status: 'Passed' | 'Failed', durationMs = 250): UutResult {
  return {
    executionId: `ex-${sn}`,
    serialNumber: sn,
    status,
    startedAt: Date.now(),
    durationMs,
    stationId: 'ST-01',
    loginName: 'operator',
    sequenceFile: 'Board.seq',
    entryPoint: 'Test UUTs',
    results: [
      {
        stepId: 's1',
        stepName: '3.3V Rail',
        stepType: 'NumericLimitTest',
        status,
        sequencePath: ['MainSequence'],
        sequenceFile: 'Board.seq',
        group: 'Main',
        startedAt: Date.now(),
        durationMs,
        simulated: false,
        measurements: [
          { name: 'V33', value: val, low: 3.15, high: 3.45, units: 'V', status },
        ],
      },
    ],
  };
}

function httpFetch(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    const req = httpRequest(url, { method: opts.method ?? 'GET', headers: opts.headers }, (r) => {
      let body = '';
      r.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      r.on('end', () => res({ status: r.statusCode ?? 0, body }));
    });
    req.on('error', rej);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe('StationSpcStore', () => {
  it('computes mean, stdDev, Cp, Cpk, drift warnings, Failure Pareto, and safe CSV', () => {
    const dir = tempDir('sq-spc-');
    const store = new StationSpcStore(dir);
    // 5 rising samples trending toward USL (3.45V), plus 1 failure.
    store.recordUut(sampleUut('SN1', 3.25, 'Passed'));
    store.recordUut(sampleUut('SN2', 3.28, 'Passed'));
    store.recordUut(sampleUut('SN3', 3.31, 'Passed'));
    store.recordUut(sampleUut('SN4', 3.34, 'Passed'));
    store.recordUut(sampleUut('SN5', 3.43, 'Passed'));
    const view = store.recordUut(sampleUut('=BAD', 3.51, 'Failed'));

    expect(view.totalSamples).toBe(6);
    expect(view.totalMeasurements).toBe(1);
    const m = view.measurements[0];
    expect(m.stepName).toBe('3.3V Rail');
    expect(m.low).toBe(3.15);
    expect(m.high).toBe(3.45);
    expect(m.cp).not.toBeNull();
    expect(m.cpk).not.toBeNull();
    expect(m.driftStatus).toBe('critical');
    expect(view.pareto[0]).toMatchObject({ stepName: '3.3V Rail', failCount: 1, percentOfFailures: 100 });

    const csv = store.exportCsv();
    expect(csv).toContain('3.3V Rail');
    expect(csv).not.toContain('"=BAD"'); // formula-safe
  });
});

describe('StationTraceStore & diffTraces', () => {
  it('records, pins golden, exports/imports, and finds first divergence', () => {
    const dir = tempDir('sq-trace-');
    const store = new StationTraceStore(dir);
    const gSum = store.recordUut(sampleUut('GOLD-01', 3.30, 'Passed', 100));
    const tSum = store.recordUut(sampleUut('FAIL-02', 3.52, 'Failed', 220));

    const pinned = store.setGolden(gSum.id, true);
    expect(pinned?.golden).toBe(true);

    const gSnap = store.get(gSum.id)!;
    const tSnap = store.get(tSum.id)!;
    const diff = diffTraces(gSnap, tSnap);
    expect(diff.regressedCount).toBe(1);
    expect(diff.firstDivergence?.stepName).toBe('3.3V Rail');
    expect(diff.firstDivergence?.measurementDeltas[0].delta).toBeCloseTo(0.22, 3);

    const exported = store.exportTrace(gSum.id)!;
    const imported = store.importTrace(exported);
    expect(imported.serialNumber).toBe('GOLD-01');
  });
});

describe('Portable Test Distribution Builder & Integrity Verifier', () => {
  it('packages a self-contained portable station folder and detects tampering', async () => {
    const outDir = tempDir('sq-dist-');
    const entrySeq = resolve(__dirname, '../../examples/sequences/Sequential_Model_Demo.seq');
    const modelsDir = resolve(__dirname, '../../models');
    const res = await buildTestDistribution(
      {
        name: 'EOL Demo Station',
        targetDir: outDir,
        entrySequenceFile: entrySeq,
        entrySequence: 'MainSequence',
        entryPoint: 'Test UUTs',
        launchMode: 'production',
        includeStationConfig: true,
        includeTasksAndProfiles: false,
        generateManifest: true,
      },
      { modelsDir },
    );

    expect(existsSync(res.tsenvPath)).toBe(true);
    expect(existsSync(join(outDir, 'Sequences', 'Sequential_Model_Demo.seq'))).toBe(true);
    expect(existsSync(join(outDir, 'Models', 'SequentialModel.seq'))).toBe(true);
    expect(existsSync(join(outDir, 'Data', 'CommonAppData', 'Cfg', 'Station.json'))).toBe(true);
    expect(existsSync(join(outDir, 'Launch_Production_OI.bat'))).toBe(true);
    expect(existsSync(join(outDir, 'manifest.stafdist.json'))).toBe(true);

    const okCheck = verifyDistributionIntegrity(outDir);
    expect(okCheck.ok).toBe(true);
    expect(okCheck.checked).toBeGreaterThan(3);

    // Tamper with the distributed sequence file and verify SHA-256 check catches it.
    const copiedSeq = join(outDir, 'Sequences', 'Sequential_Model_Demo.seq');
    writeFileSync(copiedSeq, readFileSync(copiedSeq, 'utf8') + '<!-- tamper -->', 'utf8');
    const failCheck = verifyDistributionIntegrity(outDir);
    expect(failCheck.ok).toBe(false);
    expect(failCheck.mismatches).toContain('Sequences/Sequential_Model_Demo.seq');
  });
});

describe('StationWebMonitor', () => {
  it('serves live HTML dashboard, JSON snapshot, SSE stream, and token-gated control', async () => {
    const dir = tempDir('sq-web-');
    const baseStation = writeStationOptions(
      { stationGlobals: container('StationGlobals'), options: container('StationOptions'), searchDirectories: [], typePalettes: [], modelPath: 'SequentialModel.seq' },
      defaultStationOptions(),
    );
    const core = new StationCore({
      dataDir: dir,
      store: new SeqDocStore(),
      users: new UserManager(dir),
      station: () => baseStation,
      engine: { name: 'Mock', simulated: false, send: () => {}, onEvent: () => () => {} },
    });
    core.spc.recordUut(sampleUut('WEB-01', 3.31, 'Passed'));

    const monitor = new StationWebMonitor(core);
    const st = await monitor.start({ port: 0, allowLan: false, allowControl: true });
    try {
      expect(st.running).toBe(true);
      expect(st.accessToken).toBeTruthy();
      const base = st.urls[0];

      const html = await httpFetch(base);
      expect(html.status).toBe(200);
      expect(html.body).toContain('STAF Sequencer');

      const snap = await httpFetch(`${base}api/snapshot`);
      expect(snap.status).toBe(200);
      const parsed = JSON.parse(snap.body) as { spc: { totalSamples: number } };
      expect(parsed.spc.totalSamples).toBe(1);

      const sseFirst = await new Promise<string>((res, rej) => {
        const req = httpGet(`${base}api/events`, (r) => {
          r.once('data', (chunk: Buffer) => {
            res(chunk.toString('utf8'));
            req.destroy();
          });
        });
        req.on('error', rej);
      });
      expect(sseFirst).toContain('data:');
      expect(sseFirst).toContain('"type":"snapshot"');

      const unauth = await httpFetch(`${base}api/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ executionId: 'x', action: 'break' }),
      });
      expect(unauth.status).toBe(401);

      const badAct = await httpFetch(`${base}api/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-staf-token': st.accessToken! },
        body: JSON.stringify({ executionId: 'x', action: 'bogus' }),
      });
      expect(badAct.status).toBe(400);
    } finally {
      await monitor.stop();
    }
  });
});
