// Messages between main (src/main/engine-host.ts) and the engine utility process (src/engine/host-entry.ts).
// EngineRequest and EngineEvent travel unchanged; the rest is host housekeeping.
import type { StationDoc } from '../shared/model/doc';
import type { EngineEvent, EngineRequest } from './contracts';

export type HostIn =
  | { k: 'init'; dataDir: string; tempDir: string; station?: StationDoc; stationCallbacksPath?: string; frontEndCallbacksPath?: string; stationId?: string }
  | { k: 'req'; req: EngineRequest }
  /** Loads a file from disk and runs one sequence without a model (crash recovery). */
  | { k: 'runFile'; id: string; path: string; sequence: string }
  | { k: 'stop' };

export type HostOut =
  | { k: 'ready'; pid: number }
  | { k: 'event'; e: EngineEvent }
  /** Result processing plug-in output (report written, log line) for the results lane's UI. */
  | { k: 'pluginOutput'; o: unknown }
  | { k: 'runFileDone'; id: string; status: string; error?: { code: number; msg: string } }
  | { k: 'fatal'; message: string; stack?: string };
