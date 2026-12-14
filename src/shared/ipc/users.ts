// window.sq.users: login, logout, privileges, and the User Manager window (Task 52).
import type { PrivilegeNode, UserManagerOptions } from '../users/privileges';

export const USERS_IPC = {
  state: 'users:state', login: 'users:login', logout: 'users:logout', has: 'users:has',
  file: 'users:file', apply: 'users:apply', importIni: 'users:importIni', exportIni: 'users:exportIni',
  event: 'users:event',
} as const;

/** What the renderer may see of a user: never a password hash. */
export interface UserView { loginName: string; fullName: string; hasPassword: boolean; importedPassword: boolean; privileges: PrivilegeNode; groups: string[] }
export interface GroupView { name: string; members: string[]; privileges: PrivilegeNode }
export interface UsersFileView { users: UserView[]; groups: GroupView[]; customPrivileges: string[]; options: UserManagerOptions; importedFrom?: string; path: string }

/** Login state plus every privilege resolved for the current user, so UIs can enable commands synchronously. */
export interface LoginState {
  user: { loginName: string; fullName: string } | null;
  privileges: Record<string, boolean>;
  options: UserManagerOptions;
  loginNames: string[];
}

export type UsersEdit =
  | { t: 'addUser'; loginName: string; fullName?: string; password?: string; groups?: string[] }
  | { t: 'updateUser'; loginName: string; newLoginName?: string; fullName?: string; password?: string; groups?: string[] }
  | { t: 'deleteUser'; loginName: string }
  | { t: 'setUserPrivilege'; loginName: string; path: string; value: boolean }
  | { t: 'addGroup'; name: string; copyFrom?: string }
  | { t: 'renameGroup'; name: string; newName: string }
  | { t: 'deleteGroup'; name: string }
  | { t: 'setGroupMembers'; name: string; members: string[] }
  | { t: 'setGroupPrivilege'; name: string; path: string; value: boolean }
  | { t: 'addCustomPrivilege'; name: string }
  | { t: 'removeCustomPrivilege'; name: string }
  | { t: 'setOptions'; options: Partial<UserManagerOptions> };

export interface UsersResult { ok: boolean; error?: string }

export type UsersEvent = { t: 'state'; state: LoginState } | { t: 'file'; file: UsersFileView };

export interface UsersApi {
  state(): Promise<LoginState>;
  /** Runs the LoginLogout front-end callback with these credentials. */
  login(loginName: string, password: string): Promise<UsersResult>;
  logout(): Promise<UsersResult>;
  has(privilege: string): Promise<boolean>;
  file(): Promise<UsersFileView>;
  apply(edits: UsersEdit[]): Promise<UsersResult>;
  /** No path opens a picker. */
  importIni(path?: string): Promise<UsersResult>;
  exportIni(path?: string): Promise<UsersResult>;
  onEvent(cb: (e: UsersEvent) => void): () => void;
}
