// Switching (Task 22): named routes over switch sessions, the ExprEnv.switching provider behind the
// expression functions and the step Switching property, and route lifetimes.
//
// Routes are defined in the station options, SwitchRoutes container: each field is a route name whose
// value is "<switch logical name>:<channel list>" (e.g. "Matrix1:101,102"), or a container with Device,
// Channels and optional From / To (for FindRoute). A route string that is not a defined name but has the
// "<device>:<channels>" form is used directly.
//
// The ExprEnv.switching API is synchronous while instrument I/O is not: calls update the route state at
// once (so FindRoute and repeated connects behave) and queue the I/O in order; settle() waits for the
// queue and raises the first I/O error. The executor awaits settle() after action 8 (connect routes).
import type { SwitchOptions } from '../../shared/expr/contracts';
import type { PropertyObject } from '../../shared/model/property';
import { field } from '../../shared/model/property';
import { Switch } from './classes';
import type { SessionManager } from './session-manager';

export interface RouteDef { name: string; device: string; channels: string; from?: string; to?: string }

export function routeDefs(options: PropertyObject | undefined): Map<string, RouteDef> {
  const out = new Map<string, RouteDef>();
  const c = options && field(options, 'SwitchRoutes');
  for (const f of c?.fields ?? []) {
    let def: RouteDef | undefined;
    if (f.kind === 'Container') {
      const s = (n: string) => String(field(f, n)?.value ?? '');
      def = { name: f.name, device: s('Device'), channels: s('Channels'), from: s('From') || undefined, to: s('To') || undefined };
    } else def = parseRouteText(f.name, String(f.value ?? ''));
    if (def) out.set(f.name.toLowerCase(), def);
  }
  return out;
}

function parseRouteText(name: string, text: string): RouteDef | undefined {
  const m = /^\s*([^:]+?)\s*:\s*(.+)$/.exec(text);
  return m ? { name, device: m[1], channels: m[2] } : undefined;
}

export class SwitchingProvider {
  private connected = new Map<string, RouteDef>();
  private queue: Promise<void> = Promise.resolve();
  private error: Error | undefined;

  constructor(
    private readonly manager: SessionManager,
    private readonly routes: () => Map<string, RouteDef>,
    private readonly owner = 'switching',
    private readonly signal: AbortSignal = new AbortController().signal,
  ) {}

  private def(route: string, opts?: SwitchOptions): RouteDef {
    const d = this.routes().get(route.trim().toLowerCase()) ?? parseRouteText(route, route);
    if (!d) throw new Error(`"${route}" is not a defined switch route. Define it in the station's SwitchRoutes, or write "<switch>:<channels>".`);
    return opts?.device ? { ...d, device: opts.device } : d;
  }

  private io(device: string, fn: (sw: Switch) => Promise<void>): void {
    this.queue = this.queue.then(() => this.manager.withLock(device, this.owner, this.signal, (h) => fn(new Switch({
      write: (c) => this.manager.pool.write(h.id, c, this.signal),
      query: (c) => this.manager.pool.query(h.id, c, this.signal),
    })))).catch((e: Error) => { this.error ??= e; });
  }

  /** Connects a route (by name or "<device>:<channels>"). Connecting a connected route does nothing. */
  connect(route: string, _op?: string, opts?: SwitchOptions): void {
    const d = this.def(route, opts);
    const key = d.name.toLowerCase();
    if (this.connected.has(key)) return;
    this.connected.set(key, d);
    this.io(d.device, (sw) => sw.connect(d.channels));
    if (opts?.waitForDebounce !== false) this.io(d.device, (sw) => sw.waitForDebounce());
  }

  disconnect(route: string, opts?: SwitchOptions): void {
    const d = this.def(route, opts);
    if (!this.connected.delete(d.name.toLowerCase())) return;
    this.io(d.device, (sw) => sw.disconnect(d.channels));
  }

  disconnectAll(opts?: SwitchOptions): void {
    const devices = new Set([...this.connected.values()].map((d) => d.device));
    if (opts?.device) { devices.clear(); devices.add(opts.device); }
    for (const [k, d] of [...this.connected]) if (devices.has(d.device)) this.connected.delete(k);
    for (const dev of devices) this.io(dev, (sw) => sw.disconnectAll());
  }

  /** The name of a defined route between two endpoints, or "" when there is none. */
  findRoute(from: string, to: string): string {
    const f = from.trim().toLowerCase(), t = to.trim().toLowerCase();
    for (const d of this.routes().values()) {
      const a = d.from?.toLowerCase(), b = d.to?.toLowerCase();
      if ((a === f && b === t) || (a === t && b === f)) return d.name;
    }
    return '';
  }

  isConnected(route: string): boolean { return this.connected.has(this.def(route).name.toLowerCase()); }
  connectedRoutes(): string[] { return [...this.connected.values()].map((d) => d.name); }

  /** Waits for queued switch I/O; raises (once) the first error any of it hit. */
  async settle(): Promise<void> {
    await this.queue;
    const e = this.error;
    this.error = undefined;
    if (e) throw e;
  }
}
