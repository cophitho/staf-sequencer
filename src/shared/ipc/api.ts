// window.sq: the only bridge from the renderer to the system (Global Constraints).
// Composition is append-only: each lane declares its slice in shared/ipc/<lane>.ts and adds one line here
// and one line in preload/index.ts. Edit these two files with small Edit calls only, never a full rewrite.
import type { DocApi } from './doc';

export interface SqApi {
  app: { version(): Promise<string>; checkForUpdates(): Promise<unknown>; platform: string };
  doc: DocApi;
  // ---- lane slices (append below) ----
  files: import('./files').FilesApi;
  tools: import('./tools').ToolsApi;
  editor: import('./editor').EditorApi;
  shell: import('./shell').ShellApi;
  users: import('./users').UsersApi;
  station: import('./station').StationApi;
  agent: import('./agent').AgentApi;
  results: import('./results').ResultsApi;
  run: import('./results').RunApi;
  engine: import('./engine').EngineApi;
}

declare global {
  interface Window { sq: SqApi }
}
