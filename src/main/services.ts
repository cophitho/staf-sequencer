// Main-process services every handler module receives. Lanes may add optional fields (append-only).
import type { BrowserWindow } from 'electron';
import type { SeqDocStore } from '../shared/store/doc-store';
import type { StationDoc } from '../shared/model/doc';

export interface MainServices {
  store: SeqDocStore;
  getWindow(): BrowserWindow | null;
  /** Sends an event to every renderer. */
  broadcast(channel: string, payload: unknown): void;
  /** Folder for settings, station config, logs (app.getPath('userData') or a test dir). */
  dataDir: string;
  station(): StationDoc;
  setStation(s: StationDoc): void;
  // ---- lane services (append below) ----
  /** Users lane (Task 52): created on first use by usersOf(s) in src/main/users.ts. Call guard(s, priv) to enforce. */
  users?: import('./users').UserManager;
  /** Station lane (Tasks 54-55): the engine lane sets this to its host; OIs and the gRPC API use the SimulatedEngine until then. */
  engineBinding?: import('./station-engine').EngineBinding;
}

export type HandlerModule = (ipc: Electron.IpcMain, s: MainServices) => void;
