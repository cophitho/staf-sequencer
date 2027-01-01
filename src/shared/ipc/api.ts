// window.sq: the only bridge from the renderer to the system (Global Constraints).
// Composition is append-only: each lane declares its slice in shared/ipc/<lane>.ts and adds one line here
// and one line in preload/index.ts. Edit these two files with small Edit calls only, never a full rewrite.
import type { DocApi } from './doc';

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'current' | 'unsupported' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl: string;
  publishedAt?: string;
  progressPercent?: number;
  canSelfUpdate: boolean;
  isPackaged: boolean;
  error?: string;
}

export interface SqApi {
  app: {
    version(): Promise<string>;
    checkForUpdates(showDialog?: boolean): Promise<unknown>;
    updateStatus(): Promise<UpdateStatus>;
    downloadUpdate(): Promise<{ ok: boolean; error?: string }>;
    installUpdate(): Promise<{ ok: boolean; error?: string }>;
    openReleasesPage(): Promise<void>;
    onUpdateStatus(cb: (s: UpdateStatus) => void): () => void;
    platform: string;
  };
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
  mcp: import('./mcp').McpApi;
}

declare global {
  interface Window { sq: SqApi }
}
