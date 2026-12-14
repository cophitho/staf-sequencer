// A local engine host for the Sequence Editor's Execution window: the engine lane's Engine in the main
// process, with our result processing plug-ins registered. Main uses it only while the engine lane has not
// set MainServices.engineBinding (src/main/services.ts); the shape matches station-engine's EngineBinding.
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { Engine, type EngineOptions } from '../engine/executor';
import { pluginRegistry } from '../engine/plugins';
import type { StationDoc } from '../shared/model/doc';
import { registerWithEngine } from './engine-plugins';

export class LocalEngineHost {
  readonly name = 'Test Sequencer engine';
  readonly simulated = false;
  readonly engine: Engine;
  private listeners = new Set<(e: EngineEvent) => void>();

  constructor(opts: Partial<Omit<EngineOptions, 'emit'>> & { station?: StationDoc } = {}) {
    registerWithEngine(pluginRegistry);
    this.engine = new Engine({ ...opts, plugins: pluginRegistry, emit: (e) => { for (const l of [...this.listeners]) l(e); } });
  }

  send(req: EngineRequest): Promise<void> { return this.engine.handle(req); }

  onEvent(cb: (e: EngineEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Resolves when every execution has finished (tests, quit). */
  idle(): Promise<void> { return this.engine.idle(); }
}
