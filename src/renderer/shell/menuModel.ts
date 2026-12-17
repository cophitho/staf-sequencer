// Turns the menu definitions (with saved customizations and active process model entry points) into what
// the renderer menu bar and the native macOS menu show: labels, shortcuts, enabled state, check marks.
import { COMMANDS, effectiveMenus, formatAccel, type MenuDef, type MenuEntry } from '../../shared/commands';
import type { NativeMenu, NativeMenuItem } from '../../shared/ipc/shell';
import { useDocs } from '../store/docs';
import { useStation } from '../variables/stationStore';
import type { MenuItem } from './overlays';
import { cmdStatus, invoke } from './commandState';
import { notify, useShell } from './store';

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

const STANDARD_EXEC_EPS = new Set(['Test UUTs', 'Single Pass']);
const STANDARD_CFG_EPS = new Set(['Configure Model Options', 'Configure Result Processing']);

function mruItems(kind: 'seq' | 'ws'): MenuItem[] {
  const key = kind === 'seq' ? 'mru.sequenceFiles' : 'mru.workspaceFiles';
  const list = (useShell.getState().settings[key] as string[] | undefined) ?? [];
  if (!list.length) return [{ label: '(Empty)', disabled: 'No recent files.' }];
  return list.map((p) => ({
    label: p.split(/[\\/]/).pop() ?? p,
    onClick: () => {
      if (kind === 'seq') {
        void window.sq.doc.open(p).then((r) => {
          if ('error' in r) notify(r.error);
        });
      } else {
        void import('../workspace/wsOps').then(() => window.sq.editor.workspace.open());
      }
    },
  }));
}

export function toMenuItems(entries: MenuEntry[], platform: string, fileName?: string): MenuItem[] {
  const out: MenuItem[] = [];
  const activeModel = useStation.getState().activeModel;
  const hasDoc = !!useDocs.getState().selection.docId;

  for (const e of entries) {
    if (e.kind === 'sep') { if (out.length && out[out.length - 1] !== 'separator') out.push('separator'); continue; }
    if (e.kind === 'sub') { out.push({ label: e.label, items: toMenuItems(e.items, platform, fileName), testId: `sq-sub-${e.label}` }); continue; }
    if (e.id === 'file.mruSequenceFiles') {
      out.push({ label: COMMANDS[e.id]?.label ?? 'Recent Sequence Files', items: mruItems('seq'), testId: `sq-cmd-${e.id}` });
      continue;
    }
    if (e.id === 'file.mruWorkspaceFiles') {
      out.push({ label: COMMANDS[e.id]?.label ?? 'Recent Workspace Files', items: mruItems('ws'), testId: `sq-cmd-${e.id}` });
      continue;
    }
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

    // Inject custom Execution Entry Points right after execute.singlePass.
    if (e.id === 'execute.singlePass' && activeModel) {
      const extras = activeModel.executionEntryPoints.filter((ep) => !ep.hidden && !STANDARD_EXEC_EPS.has(ep.name));
      for (const ep of extras) {
        out.push({
          label: ep.label,
          icon: 'run',
          disabled: hasDoc ? false : 'Open a sequence file first.',
          testId: `sq-ep-${ep.name}`,
          onClick: () => { void import('../run/commands').then((m) => m.startCurrent(ep.name)); },
        });
      }
    }

    // Inject custom Configuration Entry Points right after configure.resultProcessing.
    if (e.id === 'configure.resultProcessing' && activeModel) {
      const extras = activeModel.configurationEntryPoints.filter((ep) => !ep.hidden && !STANDARD_CFG_EPS.has(ep.name));
      for (const ep of extras) {
        out.push({
          label: ep.label,
          icon: 'gear',
          disabled: hasDoc ? false : 'Open a sequence file first.',
          testId: `sq-cfg-ep-${ep.name}`,
          onClick: () => { void import('../run/commands').then((m) => m.startCurrent(ep.name)); },
        });
      }
    }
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
