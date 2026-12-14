// The session pool: opens instrument sessions by resource or project alias, serialises traffic per
// connection, turns timeouts into one clear message, and tears everything down on abort.
import { abortError, type DiscoveredResource, type SessionPoolLike } from './deps';
import { formatResource, parseResource } from './resource';
import { SimInstrument } from './sim';
import {
  ClosedError, DEFAULT_TERMINATION, DEFAULT_TIMEOUT_MS, TimeoutError, stripTermination,
  type ResourceAddress, type SessionOpts, type Transport,
} from './transport';

export type { SessionPoolLike } from './deps';
export type { ResourceAddress, SessionOpts, Transport } from './transport';

/** The addresses the pool opens itself. Simulators are built in; Modbus devices open through mb.open. */
export type PoolAddress = Exclude<ResourceAddress, { kind: 'sim' | 'modbus-tcp' | 'modbus-rtu' }>;
export type Connector = (addr: PoolAddress, opts: SessionOpts, signal?: AbortSignal) => Promise<Transport>;

export interface SessionPoolOptions {
  /** Project instrument aliases, as the project file lists them or as a name to resource map. */
  aliases?: Record<string, string> | { alias: string; resource: string }[];
  /** Seed for the simulated instruments. */
  seed?: number;
  /** The run's signal: when it aborts, every session closes. */
  signal?: AbortSignal;
  /** Opens a real transport. Defaults to TCP socket, VXI-11, HiSLIP, serial and USBTMC. Simulated instruments never use it. */
  connect?: Connector;
  /** Lists instruments. Defaults to listResources() in discover.ts (USB, serial, mDNS and the simulators). */
  discover?: () => Promise<DiscoveredResource[]>;
}

interface Connection {
  key: string;
  transport: Transport;
  simulated: boolean;
  idn?: string;
  refs: number;
  queue: Promise<unknown>;
  dead: boolean;
  /** VXI-11 and HiSLIP hand back the reply with its termination; the pool strips it like the socket does. */
  stripReplies: boolean;
  /** The map entry this connection came from, so only that entry is removed when it closes. */
  promise?: Promise<Connection>;
}

interface Session { id: string; resource: string; conn: Connection; opts: SessionOpts; lastSent: string }

/** The real connector. `portmapperPort` exists for tests; real VXI-11 instruments use 111. */
export function defaultConnector(o: { portmapperPort?: number } = {}): Connector {
  return (addr, opts, signal) => connectReal(addr, opts, signal, o.portmapperPort);
}

async function connectReal(addr: PoolAddress, opts: SessionOpts, signal: AbortSignal | undefined, portmapperPort?: number): Promise<Transport> {
  switch (addr.kind) {
    case 'vxi11':
    case 'hislip': {
      const { openTcpipInstr } = await import('./tcpip-instr');
      return openTcpipInstr(addr, { timeoutMs: opts.timeoutMs, signal, portmapperPort });
    }
    case 'socket': {
      const { TcpSocketTransport } = await import('./tcp-socket');
      return TcpSocketTransport.connect(addr.host, addr.port, { timeoutMs: opts.timeoutMs });
    }
    case 'serial': {
      const { openSerial } = await import('./serial');
      return openSerial(addr.path, addr.baud, { timeoutMs: opts.timeoutMs });
    }
    case 'usbtmc': {
      const { openUsbtmc } = await import('./usbtmc');
      return openUsbtmc(addr, { timeoutMs: opts.timeoutMs });
    }
  }
}

export const defaultConnect: Connector = defaultConnector();

/** A transport that can be torn down at once (VXI-11 and HiSLIP). */
const abortable = (t: Transport): t is Transport & { abort(): void } => typeof (t as { abort?: unknown }).abort === 'function';

/** Transport errors that mean "no reply in time": the socket's TimeoutError, or `timeout: true` (VXI-11, HiSLIP). */
const isTimeout = (e: unknown): boolean =>
  e instanceof TimeoutError || (typeof e === 'object' && e !== null && (e as { timeout?: unknown }).timeout === true);

/** The key two sessions share a connection on: the canonical resource, host case-folded, baud ignored. */
function connectionKey(a: ResourceAddress): string {
  if (a.kind === 'socket') return formatResource({ ...a, host: a.host.toLowerCase() });
  if (a.kind === 'serial') return formatResource({ ...a, baud: 0 });
  if (a.kind === 'vxi11' || a.kind === 'hislip') return formatResource({ ...a, host: a.host.toLowerCase() });
  return formatResource(a);
}

const shown = (cmd: string) => cmd.replace(/[\r\n]+$/, '');

export class SessionPool implements SessionPoolLike {
  private aliases = new Map<string, string>();
  private sessions = new Map<string, Session>();
  private conns = new Map<string, Promise<Connection>>();
  private nextId = 1;
  private generation = 0;
  private connect: Connector;
  private discoverFn?: () => Promise<DiscoveredResource[]>;
  private seed: number;
  private signal?: AbortSignal;

  constructor(options: SessionPoolOptions = {}) {
    const list = Array.isArray(options.aliases)
      ? options.aliases
      : Object.entries(options.aliases ?? {}).map(([alias, resource]) => ({ alias, resource }));
    for (const { alias, resource } of list) this.aliases.set(alias, resource);
    this.connect = options.connect ?? defaultConnect;
    this.discoverFn = options.discover;
    this.seed = options.seed ?? 1;
    this.signal = options.signal;
    this.signal?.addEventListener('abort', () => void this.teardown(true), { once: true });
  }

  /** Resolves a project alias (exact, then case-insensitive); anything else is taken as a resource string. */
  resolve(resourceOrAlias: string): string {
    const name = resourceOrAlias.trim();
    const exact = this.aliases.get(name);
    if (exact !== undefined) return exact.trim();
    for (const [alias, resource] of this.aliases) if (alias.toLowerCase() === name.toLowerCase()) return resource.trim();
    return name;
  }

  async open(resourceOrAlias: string, opts: Partial<SessionOpts> = {}): Promise<string> {
    if (this.signal?.aborted) throw abortError(this.signal);
    const resource = this.resolve(resourceOrAlias);
    const parsed = parseResource(resource);
    if ('error' in parsed) {
      const isAlias = resource === resourceOrAlias.trim() && !/::/.test(resource);
      throw new Error(isAlias ? `"${resource}" is not a project instrument alias or a resource. ${parsed.error}` : parsed.error);
    }
    if (parsed.kind === 'modbus-tcp' || parsed.kind === 'modbus-rtu') {
      throw new Error(`${resource} is a Modbus device. Open it with Modbus Open.`);
    }
    const addr: ResourceAddress = parsed.kind === 'serial' && opts.baud ? { ...parsed, baud: opts.baud } : parsed;
    const full: SessionOpts = {
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      termination: opts.termination ?? DEFAULT_TERMINATION,
      ...(addr.kind === 'serial' ? { baud: addr.baud } : {}),
    };
    const key = connectionKey(addr);
    let pending = this.conns.get(key);
    if (!pending) {
      pending = this.makeConnection(key, addr, full);
      this.conns.set(key, pending);
      pending.catch(() => {
        if (this.conns.get(key) === pending) this.conns.delete(key);
      });
    }
    const conn = await pending;
    conn.promise ??= pending;
    if (conn.dead) throw new Error(`${resource}: the session was closed before it finished opening.`);
    conn.refs++;
    const id = `s${this.nextId++}`;
    this.sessions.set(id, { id, resource, conn, opts: full, lastSent: '' });
    return id;
  }

  private async makeConnection(key: string, addr: Exclude<ResourceAddress, { kind: 'modbus-tcp' | 'modbus-rtu' }>, opts: SessionOpts): Promise<Connection> {
    const gen = this.generation;
    let transport: Transport;
    let idn: string | undefined;
    if (addr.kind === 'sim') {
      const sim = new SimInstrument(addr.model, this.seed);
      transport = sim;
      idn = sim.idn;
    } else {
      transport = await this.connect(addr, opts, this.signal);
    }
    if (gen !== this.generation) {
      if (this.signal?.aborted && abortable(transport)) transport.abort();
      else await transport.close().catch(() => {});
      throw new Error('The instrument session was closed before it finished opening.');
    }
    return { key, transport, simulated: addr.kind === 'sim', idn, refs: 0, queue: Promise.resolve(), dead: false,
      stripReplies: addr.kind === 'vxi11' || addr.kind === 'hislip' };
  }

  info(id: string): { resource: string; simulated: boolean; idn?: string } {
    const s = this.session(id);
    return { resource: s.resource, simulated: s.conn.simulated, idn: s.conn.idn };
  }

  query(id: string, cmd: string, signal: AbortSignal): Promise<string> {
    return this.op(id, signal, async (s) => {
      await this.send(s, cmd);
      return this.receive(s);
    });
  }

  write(id: string, cmd: string, signal: AbortSignal): Promise<void> {
    return this.op(id, signal, (s) => this.send(s, cmd));
  }

  read(id: string, signal: AbortSignal): Promise<string> {
    return this.op(id, signal, (s) => this.receive(s));
  }

  /** Device clear (USBTMC, VXI-11, HiSLIP) or a flush of buffered input (socket, serial). */
  clear(id: string, signal: AbortSignal = new AbortController().signal): Promise<void> {
    return this.op(id, signal, async (s) => {
      try {
        await s.conn.transport.clear();
      } catch (e) {
        s.lastSent = 'device clear';
        throw this.describe(e, s);
      }
    });
  }

  /** Lists instruments on USB, serial and mDNS, plus the simulators. Native modules load only here. */
  async discover(): Promise<DiscoveredResource[]> {
    if (this.discoverFn) return this.discoverFn();
    // Test Sequencer lists only the simulators here; USB/serial/mDNS discovery belongs to the IO panel.
    const { SIM_MODELS } = await import('./resource');
    return SIM_MODELS.map((m) => ({ resource: `SIM::${m}`, via: 'sim' as const, description: `Simulated ${m}` }));
  }

  async close(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    s.conn.refs--;
    if (s.conn.refs <= 0 && !s.conn.dead) await this.dropConnection(s.conn);
  }

  /** Closes every session gracefully (VXI-11 sends destroy_link, HiSLIP ends both channels). */
  closeAll(): Promise<void> {
    return this.teardown(false);
  }

  /** Ends every connection. `hard` (run abort) tears transports down at once instead of closing them politely. */
  private async teardown(hard: boolean): Promise<void> {
    this.generation++;
    const pending = [...this.conns.values()];
    this.conns.clear();
    this.sessions.clear();
    const settled = await Promise.allSettled(pending);
    await Promise.allSettled(settled.flatMap((r) => (r.status === 'fulfilled' ? [this.dropConnection(r.value, hard)] : [])));
  }

  private session(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`Unknown instrument session "${id}". It was never opened or is already closed.`);
    return s;
  }

  private async send(s: Session, cmd: string): Promise<void> {
    const term = s.opts.termination;
    const data = term && !cmd.endsWith(term) ? cmd + term : cmd;
    s.lastSent = shown(cmd);
    try {
      await s.conn.transport.write(data);
    } catch (e) {
      throw this.describe(e, s);
    }
  }

  private async receive(s: Session): Promise<string> {
    let reply: string;
    try {
      reply = await s.conn.transport.read({ timeoutMs: s.opts.timeoutMs, termination: s.opts.termination });
    } catch (e) {
      throw this.describe(e, s);
    }
    if (s.conn.stripReplies) reply = stripTermination(reply, s.opts.termination);
    if (s.lastSent.toUpperCase() === '*IDN?') s.conn.idn = reply.trim();
    return reply;
  }

  private describe(e: unknown, s: Session): Error {
    if (isTimeout(e)) {
      return new Error(`No reply from ${s.resource} within ${s.opts.timeoutMs} ms (sent: ${s.lastSent || 'nothing'})`);
    }
    if (e instanceof ClosedError) return new Error(`${s.resource}: ${e.message}`);
    return e instanceof Error ? e : new Error(String(e));
  }

  /**
   * Runs one operation on a session's connection, one at a time per connection. An abort destroys the
   * connection (so a blocked read ends) and rejects at once; every session on that connection closes.
   */
  private op<T>(id: string, signal: AbortSignal, fn: (s: Session) => Promise<T>): Promise<T> {
    let s: Session;
    try {
      s = this.session(id);
    } catch (e) {
      return Promise.reject(e);
    }
    if (signal.aborted) return Promise.reject(abortError(signal));
    const conn = s.conn;
    const run = conn.queue.then(() => {
      if (signal.aborted) throw abortError(signal);
      if (conn.dead) throw new Error(`${s.resource}: the session was closed.`);
      return fn(s);
    });
    conn.queue = run.catch(() => {});
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        reject(abortError(signal));
        this.killConnection(conn);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      run.then(
        (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
        (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
      );
    });
  }

  private killConnection(conn: Connection): void {
    if (conn.dead) return;
    for (const [id, s] of this.sessions) if (s.conn === conn) this.sessions.delete(id);
    void this.dropConnection(conn, true);
  }

  private async dropConnection(conn: Connection, hard = false): Promise<void> {
    if (conn.dead) return;
    conn.dead = true;
    const t = conn.transport;
    let closing: Promise<void>;
    if (hard && abortable(t)) {
      try { t.abort(); } catch { /* already gone */ }
      closing = Promise.resolve();
    } else {
      closing = t.close().catch(() => {});
    }
    if (conn.promise && this.conns.get(conn.key) === conn.promise) this.conns.delete(conn.key);
    await closing;
  }
}
