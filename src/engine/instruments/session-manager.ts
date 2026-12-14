// Instrument session manager (Task 22): named instrument sessions shared by every execution on a station,
// opened once, reference counted, and locked so that one step at a time talks to an instrument (the NI
// Session Manager's sharing and locking, NI docs: steps/um/session-manager.txt, session-locking.txt).
// Logical names resolve through the station options (InstrumentSessions or LogicalNames containers:
// name -> resource string); a name that already is a resource ("TCPIP0::...", "SIM::DMM") opens directly.
import type { PropertyObject } from '../../shared/model/property';
import { field } from '../../shared/model/property';
import { SessionPool } from '../io/session-pool';
import type { SessionPoolLike } from '../io/deps';

export interface InstrumentHandle {
  name: string;
  resource: string;
  /** Session id in the pool. */
  id: string;
  simulated: boolean;
  idn?: string;
}

interface Entry {
  handle: Promise<InstrumentHandle>;
  owners: Map<string, number>;
  lock: Promise<void>;
}

/** Resource strings by logical name, read from the station options. */
export function logicalNames(options: PropertyObject | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const key of ['InstrumentSessions', 'LogicalNames']) {
    const c = options && field(options, key);
    for (const f of c?.fields ?? []) {
      if (f.kind === 'Container') {
        const r = field(f, 'Resource') ?? field(f, 'ResourceName');
        if (r?.value) out.set(f.name.toLowerCase(), String(r.value));
      } else if (f.value) out.set(f.name.toLowerCase(), String(f.value));
    }
  }
  return out;
}

export class SessionManager {
  private entries = new Map<string, Entry>();

  constructor(readonly pool: SessionPoolLike, private names: () => Map<string, string> = () => new Map()) {}

  /** The resource a logical name stands for. */
  resolve(name: string): string {
    const n = name.trim();
    if (!n) throw new Error('No instrument logical name or resource is given.');
    const r = this.names().get(n.toLowerCase());
    if (r) return r;
    if (/::/.test(n)) return n;
    throw new Error(`"${n}" is not a configured instrument logical name. Add it to the station's instrument sessions, or give a resource string such as TCPIP0::192.168.0.5::INSTR or SIM::DMM.`);
  }

  /** Opens (or shares) the session for a name on behalf of an owner (an execution id). */
  async get(name: string, owner: string): Promise<InstrumentHandle> {
    const key = name.trim().toLowerCase();
    let e = this.entries.get(key);
    if (!e) {
      const resource = this.resolve(name);
      const handle = (async () => {
        const id = await this.pool.open(resource);
        const info = this.pool.info(id);
        return { name: name.trim(), resource, id, simulated: info.simulated, idn: info.idn };
      })();
      e = { handle, owners: new Map(), lock: Promise.resolve() };
      this.entries.set(key, e);
      handle.catch(() => this.entries.delete(key));
    }
    e.owners.set(owner, (e.owners.get(owner) ?? 0) + 1);
    return e.handle;
  }

  /**
   * Runs `fn` with exclusive use of the named session (session locking): other threads and executions
   * wait their turn. The lock is released even when `fn` fails.
   */
  async withLock<T>(name: string, owner: string, signal: AbortSignal, fn: (h: InstrumentHandle) => Promise<T>): Promise<T> {
    const h = await this.get(name, owner);
    const e = this.entries.get(name.trim().toLowerCase())!;
    const prev = e.lock;
    let done!: () => void;
    e.lock = new Promise<void>((r) => { done = r; });
    try {
      await Promise.race([prev, new Promise<never>((_, rej) => {
        if (signal.aborted) rej(signal.reason ?? new Error('aborted'));
        signal.addEventListener('abort', () => rej(signal.reason ?? new Error('aborted')), { once: true });
      })]);
      return await fn(h);
    } finally {
      done();
    }
  }

  /** Releases every reference an owner holds; a session with no owners left closes. */
  async releaseOwner(owner: string): Promise<void> {
    for (const [key, e] of [...this.entries]) {
      if (!e.owners.delete(owner) || e.owners.size) continue;
      this.entries.delete(key);
      const h = await e.handle.catch(() => undefined);
      if (h) await this.pool.close(h.id).catch(() => undefined);
    }
  }

  /** Names of the open sessions (for the Session Manager view and tests). */
  openNames(): string[] { return [...this.entries.keys()]; }

  async closeAll(): Promise<void> {
    this.entries.clear();
    await this.pool.closeAll();
  }
}

/** One manager per station document, so every execution on the station shares instrument sessions. */
const managers = new WeakMap<object, SessionManager>();
export function sessionManagerFor(station: { options: PropertyObject }, make?: () => SessionManager): SessionManager {
  let m = managers.get(station);
  if (!m) {
    m = make ? make() : new SessionManager(new SessionPool(), () => logicalNames(station.options));
    managers.set(station, m);
  }
  return m;
}
