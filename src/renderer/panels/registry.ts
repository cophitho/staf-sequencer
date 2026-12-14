// Panel registry: every pane and window registers here; the docking shell (Task 3) places them.
// Lanes register from their own folder's index.ts and add one import line to panels/index.ts.
import type { ComponentType } from 'react';

export type DockArea = 'left' | 'center' | 'right' | 'bottom' | 'window';
export type EditorMode = 'edit' | 'run' | 'both';

export interface PanelDef {
  id: string;
  title: string;
  area: DockArea;
  mode: EditorMode;
  component: ComponentType;
  /** Lower first within an area. */
  order?: number;
  /** Shown at startup. */
  initiallyOpen?: boolean;
  /** Icon name from src/renderer/shell/icon-data.ts, for side tabs and the icon strip. */
  icon?: string;
  /** View menu command that shows this pane, e.g. 'view.variables' (src/shared/commands.ts). The shell
   *  registers it unless the lane registers that command itself. */
  command?: string;
  /** Docks along the whole window edge of its area, outside the other panes (the agent pane runs the full
   *  height of the right edge). */
  outer?: boolean;
  /** Panes of one area with different `group` values start in separate groups side by side (run mode's
   *  Call Stack/Threads beside Watch View/Output). */
  group?: string;
  /** Shown at startup in these modes only (overrides initiallyOpen): the Windows pane opens in run mode. */
  openIn?: ('edit' | 'run')[];
  /** The pane a group shows first when it is built (the first registered pane otherwise). */
  defaultActive?: boolean;
}

const panels = new Map<string, PanelDef>();
export function registerPanel(def: PanelDef): void { panels.set(def.id, def); }
export function getPanels(): PanelDef[] { return [...panels.values()].sort((a, b) => (a.order ?? 50) - (b.order ?? 50)); }
export function getPanel(id: string): PanelDef | undefined { return panels.get(id); }

/** Commands from menus, toolbar and shortcuts. Lanes register handlers by id. */
export type CommandHandler = () => void | Promise<void>;
const commands = new Map<string, { handler: CommandHandler; enabled?: () => boolean | string; checked?: () => boolean }>();
/** `checked` draws a check mark beside toggle commands (Lock UI, Break on First Step...). */
export function registerCommand(id: string, handler: CommandHandler, enabled?: () => boolean | string, checked?: () => boolean): void {
  commands.set(id, { handler, enabled, checked });
}
export function hasCommand(id: string): boolean { return commands.has(id); }
export function commandChecked(id: string): boolean | undefined { return commands.get(id)?.checked?.(); }
export function runCommand(id: string): void { void commands.get(id)?.handler(); }
/** true = enabled; a string = disabled with that tooltip reason; false = not wired. */
export function commandState(id: string): boolean | string {
  const c = commands.get(id);
  if (!c) return false;
  return c.enabled ? c.enabled() : true;
}
