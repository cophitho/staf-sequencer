// The engine as it runs inside its utility process: one Engine, the result processing plug-ins, and the
// HostIn/HostOut protocol. host-entry.ts binds it to Electron's parentPort; tests bind it to a fake port.
import { field } from '../shared/model/property';
import type { SequenceFileDoc } from '../shared/model/doc';
import { Engine, type EngineOptions } from './executor';
import { pluginRegistry } from './plugins';
import type { HostIn, HostOut } from './protocol';

export interface HostRuntimeOptions {
  post(m: HostOut): void;
  /** Engine options for tests (adapters, loadFile). */
  engine?: Partial<Omit<EngineOptions, 'emit'>>;
  /** Registers the result processing plug-ins (results lane); skipped in tests that bring their own. */
  registerPlugins?: (emitOutput: (o: unknown) => void, tempDir: string) => void | Promise<void>;
}

export class HostRuntime {
  engine?: Engine;
  private queue: HostIn[] = [];
  private ready = false;

  constructor(private opts: HostRuntimeOptions) {}

  async receive(m: HostIn): Promise<void> {
    if (m.k === 'init') { await this.init(m); return; }
    if (!this.ready) { this.queue.push(m); return; }
    await this.dispatch(m);
  }

  private async init(m: Extract<HostIn, { k: 'init' }>): Promise<void> {
    const post = this.opts.post;
    await this.opts.registerPlugins?.((o) => post({ k: 'pluginOutput', o }), m.tempDir);
    const engineOpts: EngineOptions = {
      ...this.opts.engine,
      emit: (e) => post({ k: 'event', e }),
      plugins: this.opts.engine?.plugins ?? pluginRegistry,
      ...(m.station ? { station: m.station } : {}),
      ...(m.stationId ? { stationId: m.stationId } : {}),
    };
    const engine = new Engine(engineOpts);
    this.engine = engine;
    // Station and front-end callback files are optional; a missing file just means none.
    const load = async (p?: string): Promise<SequenceFileDoc | null> => {
      if (!p) return null;
      try { return await engine.loadFile(p, null); } catch { return null; }
    };
    (engine.opts as EngineOptions).stationCallbacks ??= await load(m.stationCallbacksPath);
    (engine.opts as EngineOptions).frontEndCallbacks ??= await load(m.frontEndCallbacksPath);
    this.ready = true;
    post({ k: 'ready', pid: process.pid });
    for (const q of this.queue.splice(0)) await this.dispatch(q);
  }

  private async dispatch(m: HostIn): Promise<void> {
    const engine = this.engine!;
    switch (m.k) {
      case 'req': await engine.handle(m.req); return;
      case 'runFile': {
        try {
          const file = await engine.loadFile(m.path, null);
          // Recovery sequences run without a process model and without a logged-in user.
          const r = await engine.startExecution({ file, sequence: m.sequence, name: `${m.sequence} (crash recovery)` }).done;
          this.opts.post({ k: 'runFileDone', id: m.id, status: r.status, ...(r.error ? { error: r.error } : {}) });
        } catch (e) {
          this.opts.post({ k: 'runFileDone', id: m.id, status: 'Error', error: { code: -17000, msg: (e as Error).message } });
        }
        return;
      }
      case 'stop': {
        for (const ex of engine.executions.values()) ex.terminate();
        await Promise.race([engine.idle(), new Promise((r) => setTimeout(r, 5000))]);
        return;
      }
      default: return;
    }
  }
}

/** Reads a station option the host needs before the engine exists. */
export const stationIdOf = (station: { options: Parameters<typeof field>[0] } | undefined): string | undefined => {
  const v = station ? field(station.options, 'StationId')?.value : undefined;
  return typeof v === 'string' && v ? v : undefined;
};
