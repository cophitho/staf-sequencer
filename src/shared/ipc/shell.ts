// Shell IPC (Tasks 3 and 40): settings, the native menu, commands from it, quit, and native edit roles.
import type { MenuEntry, MenuId } from '../commands';

export const SHELL_IPC = {
  getSettings: 'shell:getSettings',
  setSetting: 'shell:setSetting',
  setMenu: 'shell:setMenu',
  command: 'shell:command',
  quit: 'shell:quit',
  editRole: 'shell:editRole',
  env: 'shell:env',
} as const;

/** One native menu, as the renderer computed it (customizations applied, enabled state resolved). */
export interface NativeMenuItem {
  id?: string;
  label: string;
  accel?: string;
  enabled: boolean;
  checked?: boolean;
  separator?: boolean;
  submenu?: NativeMenuItem[];
}
export interface NativeMenu { id: MenuId; label: string; items: NativeMenuItem[] }

export type EditRole = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll';

export interface ShellEnv {
  /** Draw the 39px renderer menu bar even on macOS (screenshots, tests). Set by SQ_RENDERER_MENU=1. */
  rendererMenu: boolean;
}

export interface ShellApi {
  /** Every saved setting (layouts, toolbar, menus, locks, templates, palette choices). */
  getSettings(): Promise<Record<string, unknown>>;
  setSetting(key: string, value: unknown): Promise<void>;
  /** Rebuilds the native macOS menu. Ignored on Windows and Linux, which draw the menu bar in the renderer. */
  setMenu(menus: NativeMenu[]): void;
  /** Command ids clicked in the native menu. */
  onCommand(cb: (id: string) => void): () => void;
  quit(): Promise<void>;
  /** Runs a native edit action on the focused web contents (text fields). */
  editRole(role: EditRole): Promise<void>;
  env(): Promise<ShellEnv>;
  /** Absolute path of a file dropped from the OS (Electron webUtils). */
  pathForFile(file: File): string;
}

export type { MenuEntry, MenuId };
