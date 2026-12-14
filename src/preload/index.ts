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

const api: SqApi = {
  app: {
    version: () => ipcRenderer.invoke('app:version') as Promise<string>,
    /** Help > Check for Updates: the main process shows the result in a dialog. */
    checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates') as Promise<unknown>,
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
};

contextBridge.exposeInMainWorld('sq', api);
