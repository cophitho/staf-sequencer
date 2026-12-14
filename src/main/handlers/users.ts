// Users IPC (Task 52): login/logout, privilege queries, User Manager edits, Users.ini import and export.
import { readFile, writeFile } from 'node:fs/promises';
import { dialog } from 'electron';
import { USERS_IPC, type UsersEdit, type UsersEvent, type UsersResult } from '../../shared/ipc/users';
import type { MainServices } from '../services';
import { usersOf } from '../users';

const fail = (e: unknown): UsersResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export function registerUsersHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const m = usersOf(s);
  m.on(() => {
    s.broadcast(USERS_IPC.event, { t: 'state', state: m.state() } satisfies UsersEvent);
    s.broadcast(USERS_IPC.event, { t: 'file', file: m.view() } satisfies UsersEvent);
  });
  // Automatically Login Windows System User (Station Options > User Manager).
  m.autoLogin();

  ipc.handle(USERS_IPC.state, () => m.state());
  ipc.handle(USERS_IPC.has, (_e, p: string) => m.has(p));
  ipc.handle(USERS_IPC.file, () => m.view());
  ipc.handle(USERS_IPC.login, async (_e, loginName: string, password: string): Promise<UsersResult> => {
    const r = await m.login(loginName, password);
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  });
  ipc.handle(USERS_IPC.logout, async (): Promise<UsersResult> => {
    const r = await m.logout();
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  });
  ipc.handle(USERS_IPC.apply, async (_e, edits: UsersEdit[]): Promise<UsersResult> => {
    try { await m.apply(edits); return { ok: true }; } catch (e) { return fail(e); }
  });
  ipc.handle(USERS_IPC.importIni, async (_e, path?: string): Promise<UsersResult> => {
    try {
      m.require('Configure.EditUsers');
      let p = path;
      if (!p) {
        const r = await dialog.showOpenDialog({ title: 'Import Users', properties: ['openFile'], filters: [{ name: 'Users files', extensions: ['ini'] }] });
        if (r.canceled || !r.filePaths[0]) return { ok: false };
        p = r.filePaths[0];
      }
      m.importIni(await readFile(p, 'utf8'), p);
      return { ok: true };
    } catch (e) { return fail(e); }
  });
  ipc.handle(USERS_IPC.exportIni, async (_e, path?: string): Promise<UsersResult> => {
    try {
      m.require('Configure.EditUsers');
      let p = path;
      if (!p) {
        const r = await dialog.showSaveDialog({ title: 'Export Users', defaultPath: 'Users.ini', filters: [{ name: 'Users files', extensions: ['ini'] }] });
        if (r.canceled || !r.filePath) return { ok: false };
        p = r.filePath;
      }
      await writeFile(p, m.exportIni());
      return { ok: true };
    } catch (e) { return fail(e); }
  });
}
