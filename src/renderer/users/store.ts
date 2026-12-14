// Renderer mirror of the login state and users file (Task 52). Commands read canNow() synchronously.
import { create } from 'zustand';
import type { LoginState, UsersFileView } from '../../shared/ipc/users';
import { commandPrivilege } from '../../shared/users/enforce';

interface UsersStore { state: LoginState | null; file: UsersFileView | null }

export const useUsers = create<UsersStore>(() => ({ state: null, file: null }));

let started = false;
/** Starts mirroring once; safe to call from every entry point. Tolerates a preload without users. */
export function startUsersMirror(): void {
  if (started || typeof window === 'undefined' || !window.sq?.users) return;
  started = true;
  window.sq.users.onEvent((e) => {
    if (e.t === 'state') useUsers.setState({ state: e.state });
    else useUsers.setState({ file: e.file });
  });
  void window.sq.users.state().then((state) => useUsers.setState({ state }));
}

/** The current user has the privilege (from the last state main sent). Unknown state means no. */
export function canNow(privilege: string): boolean {
  const s = useUsers.getState().state;
  if (!s) return false;
  if (privilege in s.privileges) return s.privileges[privilege];
  // Base names ("Execute") and custom names: find the first path ending in that name.
  const hit = Object.keys(s.privileges).find((p) => p.toLowerCase().endsWith(`.${privilege.toLowerCase()}`));
  return hit ? s.privileges[hit] : false;
}

/** For registerCommand's enabled(): true, or the reason a command is disabled. */
export function commandAllowed(commandId: string): true | string {
  const p = commandPrivilege(commandId);
  if (!p || canNow(p)) return true;
  const u = useUsers.getState().state?.user;
  return u ? `${u.loginName} does not have the ${p} privilege.` : `Log in. This needs the ${p} privilege.`;
}
