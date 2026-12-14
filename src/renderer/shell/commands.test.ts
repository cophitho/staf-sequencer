// Menus, commands and shortcuts (Tasks 3 and 40).
import { describe, expect, it } from 'vitest';
import { COMMANDS, DEFAULT_MENUS, DEFAULT_TOOLBAR, accelMatches, effectiveMenus, formatAccel, menuCommandIds } from '../../shared/commands';

describe('menus', () => {
  it('has the ten TestStand menus in order', () => {
    expect(DEFAULT_MENUS.map((m) => m.label)).toEqual(
      ['File', 'Edit', 'View', 'Execute', 'Debug', 'Configure', 'Source Control', 'Tools', 'Window', 'Help']);
  });

  it('defines every menu and toolbar command, named <menu>.<camelCase>', () => {
    for (const id of [...menuCommandIds(), ...DEFAULT_TOOLBAR.filter((x) => x !== '|')]) {
      expect(COMMANDS[id], id).toBeDefined();
      expect(id).toMatch(/^[a-z][A-Za-z]*\.[a-z][A-Za-z0-9]*$/);
      // Every command has a reason to show while no lane has registered it.
      expect(COMMANDS[id].pending, id).toBeTruthy();
    }
  });

  it('uses each shortcut once', () => {
    const seen = new Map<string, string>();
    for (const c of Object.values(COMMANDS)) {
      if (!c.accel) continue;
      expect(seen.get(c.accel), `${c.accel}: ${seen.get(c.accel)} and ${c.id}`).toBeUndefined();
      seen.set(c.accel, c.id);
    }
  });

  it('keeps TestStand shortcuts', () => {
    expect(COMMANDS['file.save'].accel).toBe('CmdOrCtrl+S');
    expect(COMMANDS['view.stationGlobals'].accel).toBe('CmdOrCtrl+G');
    expect(COMMANDS['debug.toggleBreakpoint'].accel).toBe('F9');
    expect(COMMANDS['debug.stepOver'].accel).toBe('F10');
    expect(COMMANDS['execute.testUuts'].accel).toBe('CmdOrCtrl+F5');
  });

  it('applies customized menus over the defaults', () => {
    const m = effectiveMenus({ help: [{ kind: 'cmd', id: 'help.about' }] });
    expect(m.find((x) => x.id === 'help')!.items).toEqual([{ kind: 'cmd', id: 'help.about' }]);
    expect(m.find((x) => x.id === 'file')!.items).toEqual(DEFAULT_MENUS.find((x) => x.id === 'file')!.items);
  });
});

describe('shortcuts', () => {
  const ev = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it('matches Ctrl on Windows and Cmd on a Mac', () => {
    expect(accelMatches('CmdOrCtrl+S', ev('s', { ctrlKey: true }), 'win32')).toBe(true);
    expect(accelMatches('CmdOrCtrl+S', ev('s', { metaKey: true }), 'darwin')).toBe(true);
    expect(accelMatches('CmdOrCtrl+S', ev('s', { ctrlKey: true, shiftKey: true }), 'win32')).toBe(false);
    expect(accelMatches('F9', ev('F9'), 'linux')).toBe(true);
    expect(accelMatches('Alt+Left', ev('ArrowLeft', { altKey: true }), 'linux')).toBe(true);
  });
  it('formats for the platform', () => {
    expect(formatAccel('CmdOrCtrl+Shift+S', 'win32')).toBe('Ctrl+Shift+S');
    expect(formatAccel('CmdOrCtrl+S', 'darwin')).toMatch(/S$/);
  });
});
