// Resolves a command's state for menus and the toolbar: enabled, or disabled with a reason, plus a check mark.
import { COMMANDS } from '../../shared/commands';
import { commandChecked, commandState, runCommand } from '../panels/registry';
import { notify } from './store';

export interface CmdStatus { enabled: boolean; reason?: string; checked?: boolean }

export function cmdStatus(id: string): CmdStatus {
  let st: boolean | string;
  try { st = commandState(id); } catch (e) { st = e instanceof Error ? e.message : 'Unavailable.'; }
  const checked = COMMANDS[id]?.checkable ? !!safe(() => commandChecked(id)) : undefined;
  if (st === true) return { enabled: true, checked };
  if (typeof st === 'string' && st) return { enabled: false, reason: st, checked };
  return { enabled: false, reason: COMMANDS[id]?.pending ?? 'Not available in this build.', checked };
}

function safe<T>(f: () => T): T | undefined {
  try { return f(); } catch { return undefined; }
}

/** Runs a command if it is enabled; otherwise shows why not. */
export function invoke(id: string): void {
  const s = cmdStatus(id);
  if (!s.enabled) { if (s.reason) notify(s.reason); return; }
  try { runCommand(id); } catch (e) { notify(e instanceof Error ? e.message : String(e)); }
}
