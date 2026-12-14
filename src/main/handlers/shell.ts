// Shell IPC handlers (Tasks 3 and 40): settings, the native menu, quit and native edit roles.
import { app, BrowserWindow } from 'electron';
import { SHELL_IPC, type EditRole, type NativeMenu, type ShellEnv } from '../../shared/ipc/shell';
import { applyNativeMenu, defaultNativeMenus } from '../menu';
import { Settings } from '../settings';
import type { MainServices } from '../services';

const ROLES: EditRole[] = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'];

export function registerShellHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const settings = Settings.inDir(s.dataDir);
  applyNativeMenu(defaultNativeMenus(), s.getWindow, SHELL_IPC.command);

  ipc.handle(SHELL_IPC.getSettings, () => settings.all());
  ipc.handle(SHELL_IPC.setSetting, (_e, key: string, value: unknown) => {
    if (typeof key !== 'string' || !key) throw new Error('A setting needs a name.');
    settings.set(key, value);
  });
  ipc.on(SHELL_IPC.setMenu, (_e, menus: NativeMenu[]) => {
    if (Array.isArray(menus)) applyNativeMenu(menus, s.getWindow, SHELL_IPC.command);
  });
  ipc.handle(SHELL_IPC.quit, () => {
    for (const w of BrowserWindow.getAllWindows()) w.close();
    app.quit();
  });
  ipc.handle(SHELL_IPC.editRole, (e, role: EditRole) => {
    if (!ROLES.includes(role)) return;
    e.sender[role]();
  });
  ipc.handle(SHELL_IPC.env, (): ShellEnv => ({ rendererMenu: process.env['SQ_RENDERER_MENU'] === '1' }));
}
