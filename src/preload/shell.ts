import { ipcRenderer, webUtils } from 'electron';
import { SHELL_IPC, type ShellApi } from '../shared/ipc/shell';
import { invoke, listen } from './util';

export const shellApi: ShellApi = {
  getSettings: () => invoke(SHELL_IPC.getSettings),
  setSetting: (key, value) => invoke(SHELL_IPC.setSetting, key, value),
  setMenu: (menus) => ipcRenderer.send(SHELL_IPC.setMenu, menus),
  onCommand: (cb) => listen(SHELL_IPC.command, cb),
  quit: () => invoke(SHELL_IPC.quit),
  editRole: (role) => invoke(SHELL_IPC.editRole, role),
  env: () => invoke(SHELL_IPC.env),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
};
