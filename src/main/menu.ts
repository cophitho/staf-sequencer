// The native macOS menu (Task 3). The renderer computes the menus (customizations and enabled state) and
// sends them here; clicks go back to the renderer as command ids. Windows and Linux draw a 39px menu bar
// in the renderer instead, so there the application menu is removed.
import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { DEFAULT_MENUS, COMMANDS, type MenuEntry } from '../shared/commands';
import type { NativeMenu, NativeMenuItem } from '../shared/ipc/shell';

/** Default native menus before the renderer reports (everything enabled; the renderer refines it). */
export function defaultNativeMenus(): NativeMenu[] {
  const conv = (list: MenuEntry[]): NativeMenuItem[] =>
    list.map((e) =>
      e.kind === 'sep'
        ? { label: '', enabled: true, separator: true }
        : e.kind === 'sub'
          ? { label: e.label, enabled: true, submenu: conv(e.items) }
          : { id: e.id, label: COMMANDS[e.id]?.label ?? e.id, accel: COMMANDS[e.id]?.accel, enabled: true },
    );
  return DEFAULT_MENUS.map((m) => ({ id: m.id, label: m.label, items: conv(m.items) }));
}

export function buildTemplate(menus: NativeMenu[], send: (id: string) => void, isMac: boolean): MenuItemConstructorOptions[] {
  const conv = (items: NativeMenuItem[]): MenuItemConstructorOptions[] =>
    items.map((it): MenuItemConstructorOptions => {
      if (it.separator) return { type: 'separator' };
      if (it.submenu) return { label: it.label, submenu: conv(it.submenu) };
      return {
        id: it.id,
        label: it.label,
        accelerator: it.accel,
        enabled: it.enabled,
        type: it.checked === undefined ? 'normal' : 'checkbox',
        checked: it.checked,
        // Text fields keep their own shortcuts: the renderer routes edit commands to native roles when needed.
        registerAccelerator: true,
        click: () => { if (it.id) send(it.id); },
      };
    });
  const top: MenuItemConstructorOptions[] = menus.map((m) => ({ id: `menu.${m.id}`, label: m.label, submenu: conv(m.items) }));
  return isMac ? [{ role: 'appMenu' }, ...top] : top;
}

export function applyNativeMenu(menus: NativeMenu[], getWindow: () => BrowserWindow | null, channel: string): void {
  const isMac = process.platform === 'darwin';
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  // SQ_RENDERER_MENU=1 draws the Windows menu bar on a Mac (tests, screenshots): keep only the app menu so
  // shortcuts reach the renderer's handler instead of native key equivalents.
  if (process.env['SQ_RENDERER_MENU'] === '1') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }]));
    return;
  }
  const send = (id: string) => getWindow()?.webContents.send(channel, id);
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildTemplate(menus, send, isMac)));
}
