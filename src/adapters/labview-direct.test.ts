// Direct NI LabVIEW adapter tests (no LabFlow host required).
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { resetAdapterSettings, setAdapterSettings } from './config';
import { FrameDecoder, encodeFrame } from './host-client';
import { LabviewAdapter } from './labflow';
import { callViaDirectTcpBridge, detectLabviewInstall, parseBridgeResource } from './labview-direct';
import { runModuleCall } from './framework';
import { fakeStep, numP } from './testing';

afterEach(() => resetAdapterSettings());

describe('direct LabVIEW adapter', () => {
  it('parses LVBRIDGE resources and detects local install shape safely', () => {
    expect(parseBridgeResource('LVBRIDGE::127.0.0.1::55123')).toEqual({ host: '127.0.0.1', port: 55123 });
    expect(parseBridgeResource('LVBRIDGE::lab-pc.local::9999')).toEqual({ host: 'lab-pc.local', port: 9999 });
    expect(parseBridgeResource('invalid::host')).toBeNull();
    expect(parseBridgeResource('LVBRIDGE::host::99999')).toBeNull();

    const info = detectLabviewInstall();
    expect(typeof info.found).toBe('boolean');
  });

  it('calls a VI over direct TCP LVBRIDGE::host::port without labflow-host', async () => {
    const server = createServer((socket) => {
      const dec = new FrameDecoder();
      socket.on('data', (chunk: Buffer) => {
        for (const msg of dec.push(chunk)) {
          const req = msg as { id: number; params: { vi: string; inputs: Record<string, number> } };
          if (req.params.vi === 'error.vi') {
            socket.write(encodeFrame({ id: req.id, result: { outputs: {}, error: { status: true, code: -1073, source: 'Simulated VI failure' } } }));
          } else {
            const sum = Number(req.params.inputs.a ?? 0) + Number(req.params.inputs.b ?? 0);
            socket.write(encodeFrame({ id: req.id, result: { outputs: { sum }, error: null } }));
          }
        }
      });
    });

    await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
    const port = (server.address() as AddressInfo).port;
    const resource = `LVBRIDGE::127.0.0.1::${port}`;

    try {
      const reply = await callViaDirectTcpBridge({
        resource,
        viPath: 'add.vi',
        inputs: { a: 19, b: 23 },
      });
      expect(reply.outputs.sum).toBe(42);

      // Run through the full LabviewAdapter using only the 'runtime' route (zero LabFlow).
      setAdapterSettings({ labview: { routes: ['runtime'], serverMode: 'bridge', labviewPath: '', bridgeResource: resource } });
      const lv = new LabviewAdapter();
      const sx = fakeStep({
        adapter: 'LabVIEW',
        path: 'add.vi',
        params: [
          { name: 'a', valueExpr: '10', direction: 'in' },
          { name: 'b', valueExpr: '5', direction: 'in' },
          { name: 'sum', valueExpr: 'Locals.Sum', direction: 'out' },
        ],
      }, { locals: [numP('Sum', 0)] });
      await runModuleCall(sx, () => lv);
      expect(sx.ctx.fields![0].fields![0].value).toBe(15);

      const errStep = fakeStep({ adapter: 'LabVIEW', path: 'error.vi', params: [] });
      await expect(runModuleCall(errStep, () => lv)).rejects.toThrow(/Simulated VI failure/);
    } finally {
      await new Promise<void>((res) => server.close(() => res()));
    }
  });
});
