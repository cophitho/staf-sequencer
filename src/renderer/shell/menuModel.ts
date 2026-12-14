// Turns the menu definitions (with saved customizations) into what the renderer menu bar and the native
// macOS menu show: labels, shortcuts, enabled state with a reason, check marks.
import { COMMANDS, effectiveMenus, formatAccel, type MenuDef, type MenuEntry } from '../../shared/commands';
import type { NativeMenu, NativeMenuItem } from '../../shared/ipc/shell';
import type { MenuItem } from './overlays';
import { cmdStatus, invoke } from './commandState';
import { useShell } from './store';

export function currentMenus(): MenuDef[] {
  return effectiveMenus(useShell.getState().menus);
}

/** Labels that name the file in the File menu: Close <file>, Save <file>. */
function labelFor(id: string, fileName: string | undefined): string {
  const base = COMMANDS[id]?.label ?? id;
  if (!fileName) return base;
  if (id === 'file.close') return `Close ${fileName}`;
  if (id === 'file.save') return `Save ${fileName}`;
  if (id === 'file.saveAs') return `Save ${fileName} As...`;
  return base;
}

export function toMenuItems(entries: MenuEntry[], platform: string, fileName?: string): MenuItem[] {
  const out: MenuItem[] = [];
  for (const e of entries) {
    if (e.kind === 'sep') { if (out.length && out[out.length - 1] !== 'separator') out.push('separator'); continue; }
    if (e.kind === 'sub') { out.push({ label: e.label, items: toMenuItems(e.items, platform, fileName), testId: `sq-sub-${e.label}` }); continue; }
    const def = COMMANDS[e.id];
    if (!def) continue;
    const st = cmdStatus(e.id);
    out.push({
      label: labelFor(e.id, fileName),
      accel: formatAccel(def.accel, platform),
      disabled: st.enabled ? false : st.reason ?? true,
      checked: st.checked,
      icon: def.icon,
      testId: `sq-cmd-${e.id}`,
      onClick: () => invoke(e.id),
    });
  }
  while (out[out.length - 1] === 'separator') out.pop();
  return out;
}

export function toNativeMenus(menus: MenuDef[], fileName?: string): NativeMenu[] {
  const conv = (entries: MenuEntry[]): NativeMenuItem[] => entries.flatMap((e): NativeMenuItem[] => {
    if (e.kind === 'sep') return [{ label: '', enabled: true, separator: true }];
    if (e.kind === 'sub') return [{ label: e.label, enabled: true, submenu: conv(e.items) }];
    const def = COMMANDS[e.id];
    if (!def) return [];
    const st = cmdStatus(e.id);
    return [{ id: e.id, label: labelFor(e.id, fileName), accel: def.accel, enabled: st.enabled, checked: def.checkable ? !!st.checked : undefined }];
  });
  return menus.map((m) => ({ id: m.id, label: m.label, items: conv(m.items) }));
}
