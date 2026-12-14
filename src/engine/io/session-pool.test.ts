import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionPool, defaultConnector } from './session-pool';
import { startFakeHislip } from './hislip/fake-server';
import { startFakeVxi11 } from './vxi11/fake-server';
import type { ResourceAddress, Transport } from './transport';

interface FakeServer { port: number; received: string[]; closes: number; server: net.Server; stop(): Promise<void> }

const servers: FakeServer[] = [];

/** A fake LXI instrument. `reply` maps a received line to its answer, or null for silence. */
async function fakeLxi(reply: (line: string) => string | null): Promise<FakeServer> {
  const sockets = new Set<net.Socket>();
  const fs: FakeServer = {
    port: 0, received: [], closes: 0,
    server: net.createServer((sock) => {
      sockets.add(sock);
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('latin1');
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          fs.received.push(line);
          const r = reply(line);
          // Split the answer in two chunks to exercise buffering.
          if (r !== null) {
            const full = r + '\n';
            sock.write(full.slice(0, 3));
            setTimeout(() => sock.write(full.slice(3)), 5);
          }
        }
      });
      sock.on('close', () => {
        fs.closes++;
        sockets.delete(sock);
      });
      sock.on('error', () => {});
    }),
    stop: () => new Promise((r) => {
      for (const s of sockets) s.destroy();
      fs.server.close(() => r());
    }),
  };
  await new Promise<void>((r) => fs.server.listen(0, '127.0.0.1', () => r()));
  fs.port = (fs.server.address() as net.AddressInfo).port;
  servers.push(fs);
  return fs;
}

const res = (port: number) => `TCPIP0::127.0.0.1::${port}::SOCKET`;
const never = () => new AbortController().signal;

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

describe('SessionPool over TCP', () => {
  it('queries a fake LXI instrument over TCP', async () => {
    const noDelay = vi.spyOn(net.Socket.prototype, 'setNoDelay');
    const srv = await fakeLxi((l) => (l === '*IDN?' ? 'ACME,X1,123,1.0' : null));
    const pool = new SessionPool();
    const id = await pool.open(res(srv.port));
    expect(noDelay).toHaveBeenCalledWith(true);
    expect(await pool.query(id, '*IDN?', never())).toBe('ACME,X1,123,1.0');
    expect(srv.received).toEqual(['*IDN?']);
    expect(pool.info(id)).toEqual({ resource: res(srv.port), simulated: false, idn: 'ACME,X1,123,1.0' });
    await pool.write(id, 'CONF:VOLT:DC\n', never());
    await vi.waitFor(() => expect(srv.received).toEqual(['*IDN?', 'CONF:VOLT:DC']));
    await pool.closeAll();
  });

  it('times out with the exact message', async () => {
    const srv = await fakeLxi(() => null);
    const pool = new SessionPool();
    const id = await pool.open(res(srv.port), { timeoutMs: 150 });
    await expect(pool.query(id, '*IDN?', never())).rejects.toThrow(
      `No reply from TCPIP0::127.0.0.1::${srv.port}::SOCKET within 150 ms (sent: *IDN?)`);
    await pool.closeAll();
  });

  it('abort during a blocked read settles in under 100 ms', async () => {
    const srv = await fakeLxi(() => null);
    const pool = new SessionPool();
    const id = await pool.open(res(srv.port), { timeoutMs: 10_000 });
    const ac = new AbortController();
    const p = pool.query(id, 'MEAS:VOLT:DC?', ac.signal);
    const settled = p.then(() => 'resolved', (e: Error) => e.name);
    await new Promise((r) => setTimeout(r, 50));
    const t0 = performance.now();
    ac.abort();
    expect(await settled).toBe('AbortError');
    expect(performance.now() - t0).toBeLessThan(100);
    // The socket was destroyed and the session is gone.
    await vi.waitFor(() => expect(srv.closes).toBe(1));
    expect(() => pool.info(id)).toThrow(/Unknown instrument session/);
  });

  it('an already aborted signal rejects without sending', async () => {
    const srv = await fakeLxi((l) => l);
    const pool = new SessionPool();
    const id = await pool.open(res(srv.port));
    const ac = new AbortController();
    ac.abort();
    await expect(pool.write(id, '*RST', ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(srv.received).toEqual([]);
    await pool.closeAll();
  });

  it('reports a refused connection', async () => {
    const srv = await fakeLxi(() => null);
    const port = srv.port;
    await srv.stop();
    servers.splice(0);
    const pool = new SessionPool();
    await expect(pool.open(res(port), { timeoutMs: 500 })).rejects.toThrow(`Could not connect to 127.0.0.1:${port}`);
  });

  it('serialises a query from two callers on one session', async () => {
    const srv = await fakeLxi((l) => `echo ${l}`);
    const pool = new SessionPool();
    const id = await pool.open(res(srv.port));
    const [a, b] = await Promise.all([pool.query(id, 'A?', never()), pool.query(id, 'B?', never())]);
    expect([a, b]).toEqual(['echo A?', 'echo B?']);
    await pool.closeAll();
  });
});

class FakeTransport implements Transport {
  closed = false;
  written: string[] = [];
  async write(data: string) { this.written.push(data); }
  async read() { return 'ok'; }
  async clear() {}
  async close() { this.closed = true; }
}

describe('SessionPool sessions', () => {
  it('closeAll closes every transport', async () => {
    const made: { addr: ResourceAddress; t: FakeTransport }[] = [];
    const pool = new SessionPool({
      connect: async (addr) => {
        const t = new FakeTransport();
        made.push({ addr, t });
        return t;
      },
    });
    const ids = await Promise.all([
      pool.open('TCPIP0::10.0.0.1::5025::SOCKET'),
      pool.open('USB0::0x0957::0x1755::MY1::INSTR'),
      pool.open('ASRL/dev/cu.usbserial-1::INSTR', { baud: 115200 }),
      pool.open('SIM::PSU'),
    ]);
    expect(new Set(ids).size).toBe(4);
    expect(made.map((m) => m.addr.kind).sort()).toEqual(['serial', 'socket', 'usbtmc']);
    expect(made.find((m) => m.addr.kind === 'serial')!.addr).toEqual({ kind: 'serial', path: '/dev/cu.usbserial-1', baud: 115200 });
    await pool.closeAll();
    expect(made.every((m) => m.t.closed)).toBe(true);
    for (const id of ids) expect(() => pool.info(id)).toThrow(/Unknown instrument session/);
  });

  it('two sessions on one resource share one connection', async () => {
    let connects = 0;
    const t = new FakeTransport();
    const pool = new SessionPool({ connect: async () => { connects++; return t; } });
    const a = await pool.open('TCPIP0::10.0.0.1::5025::SOCKET');
    const b = await pool.open('tcpip0::10.0.0.1::5025::socket');
    expect(a).not.toBe(b);
    expect(connects).toBe(1);
    await pool.close(a);
    expect(t.closed).toBe(false);
    await pool.close(b);
    expect(t.closed).toBe(true);
  });

  it('appends the termination to writes that lack it', async () => {
    const t = new FakeTransport();
    const pool = new SessionPool({ connect: async () => t });
    const id = await pool.open('TCPIP0::10.0.0.1::5025::SOCKET', { termination: '\r\n' });
    await pool.write(id, 'VOLT 1', never());
    await pool.write(id, 'VOLT 2\r\n', never());
    expect(t.written).toEqual(['VOLT 1\r\n', 'VOLT 2\r\n']);
    await pool.closeAll();
  });

  it('aliases resolve through the project instruments', async () => {
    const pool = new SessionPool({ aliases: [{ alias: 'bench-dmm', resource: 'SIM::DMM' }] });
    const id = await pool.open('bench-dmm');
    expect(pool.info(id)).toEqual({ resource: 'SIM::DMM', simulated: true, idn: 'TestSequencer,SIM-DMM,0,1.0' });
    expect(Number(await pool.query(id, 'MEAS:VOLT:DC?', never()))).toBeCloseTo(3.3, 1);
    const pool2 = new SessionPool({ aliases: { psu: 'SIM::PSU' } });
    expect(pool2.info(await pool2.open('psu')).resource).toBe('SIM::PSU');
    await pool.closeAll();
    await pool2.closeAll();
  });

  it('refuses an unknown alias or a bad resource with the parser message', async () => {
    const pool = new SessionPool();
    await expect(pool.open('TCPIP0::10.0.0.1::bad name::INSTR')).rejects.toThrow("Bad device name 'bad name'");
    await expect(pool.open('nope')).rejects.toThrow(/nope/);
  });

  it('sim sessions are deterministic for the pool seed', async () => {
    const read = async (seed: number) => {
      const pool = new SessionPool({ seed });
      const id = await pool.open('SIM::DMM');
      const out = [await pool.query(id, 'MEAS:VOLT:DC?', never()), await pool.query(id, 'MEAS:VOLT:DC?', never())];
      await pool.closeAll();
      return out;
    };
    expect(await read(5)).toEqual(await read(5));
    expect(await read(5)).not.toEqual(await read(6));
  });

  it('closes every session when the run signal aborts', async () => {
    const t = new FakeTransport();
    const run = new AbortController();
    const pool = new SessionPool({ connect: async () => t, signal: run.signal });
    const id = await pool.open('TCPIP0::10.0.0.1::5025::SOCKET');
    run.abort();
    await vi.waitFor(() => expect(t.closed).toBe(true));
    expect(() => pool.info(id)).toThrow(/Unknown instrument session/);
    await expect(pool.open('SIM::DMM')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a connection that finishes after closeAll is closed, not leaked', async () => {
    const t = new FakeTransport();
    let finish!: () => void;
    const pool = new SessionPool({ connect: () => new Promise((r) => { finish = () => r(t); }) });
    const p = pool.open('TCPIP0::10.0.0.1::5025::SOCKET');
    await Promise.resolve();
    const closing = pool.closeAll();
    finish();
    await expect(p).rejects.toThrow(/closed/);
    await closing;
    expect(t.closed).toBe(true);
  });
});

class AbortableFake extends FakeTransport {
  aborted = 0;
  abort() { this.aborted++; }
}

describe('SessionPool over VXI-11 and HiSLIP', () => {
  it('opens TCPIP INSTR resources and strips the termination from replies', async () => {
    const vxi = await startFakeVxi11();
    const hs = await startFakeHislip();
    try {
      const pool = new SessionPool({ connect: defaultConnector({ portmapperPort: vxi.portmapper.port }) });
      const a = await pool.open('TCPIP0::127.0.0.1::INSTR', { timeoutMs: 500 });
      const b = await pool.open(`TCPIP0::127.0.0.1::hislip0,${hs.port}::INSTR`, { timeoutMs: 500 });
      expect(await pool.query(a, '*IDN?', never())).toBe('LabFlow,FAKE-VXI,0,1.0');
      expect(await pool.query(b, '*IDN?', never())).toBe('LabFlow,FAKE-HISLIP,0,1.0');
      expect(pool.info(a)).toEqual({ resource: 'TCPIP0::127.0.0.1::INSTR', simulated: false, idn: 'LabFlow,FAKE-VXI,0,1.0' });
      await pool.closeAll();
      expect(vxi.log.some((m) => m.proc === 'destroy_link')).toBe(true);
    } finally {
      await vxi.close();
      await hs.close();
    }
  });

  it('a VXI-11 I/O timeout becomes the pool sentence', async () => {
    const vxi = await startFakeVxi11({ noReply: 'timeout' });
    try {
      const pool = new SessionPool({ connect: defaultConnector({ portmapperPort: vxi.portmapper.port }) });
      const id = await pool.open('TCPIP0::127.0.0.1::INSTR', { timeoutMs: 200 });
      await expect(pool.query(id, 'MEAS:VOLT:DC?', never())).rejects.toThrow(
        'No reply from TCPIP0::127.0.0.1::INSTR within 200 ms (sent: MEAS:VOLT:DC?)');
      await pool.closeAll();
    } finally {
      await vxi.close();
    }
  });

  it('any transport error with timeout: true becomes the pool sentence', async () => {
    const t = new FakeTransport();
    t.read = async () => { throw Object.assign(new Error('I/O timeout'), { timeout: true }); };
    const pool = new SessionPool({ connect: async () => t });
    const id = await pool.open('TCPIP0::10.0.0.1::hislip0::INSTR', { timeoutMs: 300 });
    await expect(pool.query(id, '*IDN?', never())).rejects.toThrow(
      'No reply from TCPIP0::10.0.0.1::hislip0::INSTR within 300 ms (sent: *IDN?)');
    await pool.closeAll();
  });

  it('run abort calls abort() on a transport that has one, not close()', async () => {
    const t = new AbortableFake();
    const run = new AbortController();
    const pool = new SessionPool({ connect: async () => t, signal: run.signal });
    await pool.open('TCPIP0::10.0.0.1::INSTR');
    run.abort();
    await vi.waitFor(() => expect(t.aborted).toBe(1));
    expect(t.closed).toBe(false);
  });

  it('an aborted operation aborts the transport; a normal closeAll closes it', async () => {
    const t1 = new AbortableFake();
    t1.read = () => new Promise<string>(() => {});
    const pool = new SessionPool({ connect: async () => t1 });
    const id = await pool.open('TCPIP0::10.0.0.1::INSTR');
    const ac = new AbortController();
    const p = pool.query(id, 'MEAS?', ac.signal);
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(t1.aborted).toBe(1);

    const t2 = new AbortableFake();
    const pool2 = new SessionPool({ connect: async () => t2 });
    await pool2.open('TCPIP0::10.0.0.2::INSTR');
    await pool2.closeAll();
    expect(t2.closed).toBe(true);
    expect(t2.aborted).toBe(0);
  });

  it('two spellings of one TCPIP INSTR resource share a connection', async () => {
    let connects = 0;
    const pool = new SessionPool({ connect: async () => { connects++; return new FakeTransport(); } });
    await pool.open('TCPIP0::Scope.local::INSTR');
    await pool.open('tcpip0::scope.local::inst0::instr');
    expect(connects).toBe(1);
    await pool.closeAll();
  });

  it('refuses a Modbus resource and points at Modbus Open', async () => {
    const pool = new SessionPool();
    await expect(pool.open('MODBUS-TCP::10.0.0.9::1')).rejects.toThrow('MODBUS-TCP::10.0.0.9::1 is a Modbus device. Open it with Modbus Open.');
  });
});

describe('SessionPool discover and clear', () => {
  it('discover lists through the injected source', async () => {
    const pool = new SessionPool({ discover: async () => [{ resource: 'SIM::DMM', via: 'sim', description: 'Simulated' }] });
    expect(await pool.discover()).toEqual([{ resource: 'SIM::DMM', via: 'sim', description: 'Simulated' }]);
  });

  it('clear works without a signal and reaches the transport', async () => {
    const t = new FakeTransport();
    let cleared = 0;
    t.clear = async () => { cleared++; };
    const pool = new SessionPool({ connect: async () => t });
    const id = await pool.open('USB0::0x0957::0x1755::MY1::INSTR');
    await pool.clear(id);
    expect(cleared).toBe(1);
    await pool.closeAll();
  });
});
