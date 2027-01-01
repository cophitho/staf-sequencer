// The typed bridge (Task 1). Each lane adds its slice: one import and one key below (append-only).
import { contextBridge, ipcRenderer } from 'electron';
import type { SqApi } from '../shared/ipc/api';
import { docApi } from './doc';
import { filesApi } from './files';
import { toolsApi } from './tools';
import { editorApi } from './editor';
import { shellApi } from './shell';
import { usersApi } from './users';
import { stationApi } from './station';
import { agentApi } from './agent';
import { resultsApi, runApi } from './results';
import { engineApi } from './engine';
import { mcpApi } from './mcp';

const api: SqApi = {
  app: {
    version: () => ipcRenderer.invoke('app:version') as Promise<string>,
    /** Help > Check for Updates: returns update result; pass false when Update Center UI displays status. */
    checkForUpdates: (showDialog = true) => ipcRenderer.invoke('app:checkForUpdates', showDialog) as Promise<unknown>,
    updateStatus: () => ipcRenderer.invoke('app:updateStatus') as Promise<import('../shared/ipc/api').UpdateStatus>,
    downloadUpdate: () => ipcRenderer.invoke('app:downloadUpdate') as Promise<{ ok: boolean; error?: string }>,
    installUpdate: () => ipcRenderer.invoke('app:installUpdate') as Promise<{ ok: boolean; error?: string }>,
    openReleasesPage: () => ipcRenderer.invoke('app:openReleasesPage') as Promise<void>,
    onUpdateStatus: (cb: (s: import('../shared/ipc/api').UpdateStatus) => void) => {
      const handler = (_e: unknown, s: import('../shared/ipc/api').UpdateStatus) => cb(s);
      ipcRenderer.on('app:updateStatus', handler);
      return () => ipcRenderer.removeListener('app:updateStatus', handler);
    },
    platform: process.platform,
  },
  doc: docApi,
  // ---- lane slices (append below) ----
  files: filesApi,
  tools: toolsApi,
  editor: editorApi,
  shell: shellApi,
  users: usersApi,
  station: stationApi,
  agent: agentApi,
  results: resultsApi,
  run: runApi,
  engine: engineApi,
  mcp: mcpApi,
};

contextBridge.exposeInMainWorld('sq', api);
