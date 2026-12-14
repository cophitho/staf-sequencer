// The User Manager in main (Task 52): the users file, scrypt passwords, login and logout through the
// LoginLogout front-end callback, and the enforcement API every engine request and IPC command calls.
// No electron import here, so tests and the API server use it directly.
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import {
  defaultUsersFile, emptyPrivileges, findUser, groupsOf, hasPrivilege, resolveAll, setPrivilege, syncCustomPrivileges,
  type PasswordHash, type UsersFileDoc,
} from '../shared/users/privileges';
import { PrivilegeError, engineRequestPrivileges } from '../shared/users/enforce';
import { exportUsersIni, importUsersIni } from '../shared/users/users-ini';
import type { LoginState, UsersEdit, UsersFileView } from '../shared/ipc/users';
import type { EngineRequest } from '../engine/contracts';
import type { MainServices } from './services';

export { PrivilegeError };

const SCRYPT = { N: 16384, r: 8, p: 1 };
const scrypt = (pw: string, salt: Buffer, len: number, o: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scryptCb(pw, salt, len, o, (e, k) => (e ? rej(e) : res(k))));

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, { ...SCRYPT, maxmem: 64 * 1024 * 1024 });
  return { alg: 'scrypt', ...SCRYPT, salt: salt.toString('base64'), hash: key.toString('base64') };
}

export async function verifyPassword(stored: PasswordHash | null, password: string): Promise<boolean | 'imported'> {
  if (!stored) return password === '';
  if (stored.alg === 'imported') return 'imported';
  const expect = Buffer.from(stored.hash, 'base64');
  const got = await scrypt(password, Buffer.from(stored.salt, 'base64'), expect.length, { N: stored.N, r: stored.r, p: stored.p, maxmem: 64 * 1024 * 1024 });
  return got.length === expect.length && timingSafeEqual(got, expect);
}

/** Front-end callback: LoginLogout (NI FrontEndCallbacks). Replaceable, e.g. by a FrontEndCallbacks.seq run. */
export interface LoginLogoutArgs { logout: boolean; loginName?: string; password?: string; currentUser: string | null }
export type LoginLogoutResult = { ok: true; loginName: string | null } | { ok: false; error: string };
export type LoginLogoutCallback = (args: LoginLogoutArgs, mgr: UserManager) => Promise<LoginLogoutResult>;

export class UserManager {
  private file: UsersFileDoc;
  private current: string | null = null;
  private listeners = new Set<() => void>();
  private frontEnd = new Map<string, LoginLogoutCallback>();
  /** Set when an imported file is edited: export then writes our layout, not the original text. */
  readonly path: string;

  constructor(dataDir: string) {
    // All environments share one users file (NI "General Environment Limitations"): it lives in the
    // global data folder, never in an environment's CommonAppData.
    this.path = join(dataDir, 'Cfg', 'users.json');
    this.file = this.load();
    this.frontEnd.set('LoginLogout', defaultLoginLogout);
  }

  private load(): UsersFileDoc {
    if (!existsSync(this.path)) return defaultUsersFile();
    try {
      const f = JSON.parse(readFileSync(this.path, 'utf8')) as UsersFileDoc;
      if (f.format !== 'testsequencer-users') throw new Error('not a users file');
      return syncCustomPrivileges({ ...defaultUsersFile(), ...f });
    } catch {
      // A damaged users file must not lock everyone out silently: keep it aside and start from defaults.
      renameSync(this.path, `${this.path}.damaged-${Date.now()}`);
      return defaultUsersFile();
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.file, null, 2));
    renameSync(tmp, this.path);
  }

  on(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const cb of this.listeners) cb(); }

  // ---- enforcement --------------------------------------------------------------------------------

  currentUser(): string | null { return this.current; }
  /** can(user, privilegePath): the one rule (shared/users/privileges.ts hasPrivilege). */
  can(user: string | null, privilege: string): boolean { return hasPrivilege(this.file, user, privilege); }
  /** The current user has the privilege. */
  has(privilege: string): boolean { return this.can(this.current, privilege); }
  /** Throws PrivilegeError unless `user` (default: the logged-in user) has every privilege. */
  require(privileges: string | string[], user: string | null = this.current): void {
    for (const p of Array.isArray(privileges) ? privileges : [privileges]) if (!this.can(user, p)) throw new PrivilegeError(p, user);
  }
  /** Checks an engine request before it reaches the engine. */
  checkEngineRequest(req: EngineRequest, user: string | null = this.current): void {
    this.require(engineRequestPrivileges(req), user);
  }

  state(): LoginState {
    const u = this.current ? findUser(this.file, this.current) : undefined;
    return {
      user: u ? { loginName: u.loginName, fullName: u.fullName } : null,
      privileges: resolveAll(this.file, this.current),
      options: { ...this.file.options },
      loginNames: this.file.users.map((x) => x.loginName),
    };
  }

  // ---- login -------------------------------------------------------------------------------------

  /** Registers a front-end callback (only LoginLogout is defined by NI). */
  setFrontEndCallback(name: 'LoginLogout', cb: LoginLogoutCallback): void { this.frontEnd.set(name, cb); }

  async loginLogout(args: Omit<LoginLogoutArgs, 'currentUser'>): Promise<LoginLogoutResult> {
    const cb = this.frontEnd.get('LoginLogout') ?? defaultLoginLogout;
    const r = await cb({ ...args, currentUser: this.current }, this);
    if (r.ok) { this.current = r.loginName; this.emit(); }
    return r;
  }
  login(loginName: string, password: string) { return this.loginLogout({ logout: false, loginName, password }); }
  logout() { return this.loginLogout({ logout: true }); }

  /** Checks credentials without changing who is logged in (used by the default callback and the API). */
  async authenticate(loginName: string, password: string): Promise<LoginLogoutResult> {
    const u = findUser(this.file, loginName);
    if (!u) return { ok: false, error: 'Invalid user name or password.' };
    const v = await verifyPassword(u.password, password);
    if (v === 'imported') return { ok: false, error: 'This password came from an imported Users.ini and cannot be checked. An administrator must set a new password in the User Manager.' };
    return v ? { ok: true, loginName: u.loginName } : { ok: false, error: 'Invalid user name or password.' };
  }

  /** Automatically Login Windows System User: logs in the OS account name when it is in the list. */
  autoLogin(osUser = userInfo().username): boolean {
    if (!this.file.options.autoLoginSystemUser) return false;
    const u = findUser(this.file, osUser);
    if (!u) return false;
    this.current = u.loginName;
    this.emit();
    return true;
  }

  // ---- the User Manager window ------------------------------------------------------------------

  view(): UsersFileView {
    return {
      users: this.file.users.map((u) => ({
        loginName: u.loginName, fullName: u.fullName, hasPassword: !!u.password,
        importedPassword: u.password?.alg === 'imported', privileges: u.privileges,
        groups: groupsOf(this.file, u.loginName).map((g) => g.name),
      })),
      groups: this.file.groups.map((g) => ({ name: g.name, members: [...g.members], privileges: g.privileges })),
      customPrivileges: [...this.file.customPrivileges],
      options: { ...this.file.options },
      importedFrom: this.file.importedIni?.sourcePath,
      path: this.path,
    };
  }

  /** Applies edits atomically. Needs Configure.EditUsers (unless checking is off). */
  async apply(edits: UsersEdit[], user: string | null = this.current): Promise<void> {
    this.require('Configure.EditUsers', user);
    let f: UsersFileDoc = structuredClone(this.file);
    for (const e of edits) f = await applyEdit(f, e);
    delete f.importedIni; // edited: the original text no longer describes it
    if (!f.users.length) throw new Error('Keep at least one user.');
    if (f.options.checkPrivileges && !f.users.some((u) => hasPrivilege(f, u.loginName, 'Configure.EditUsers'))) {
      throw new Error('Keep at least one user who can edit users, or nobody can change this again.');
    }
    if (this.current && !findUser(f, this.current)) this.current = null;
    this.file = syncCustomPrivileges(f);
    this.save();
    this.emit();
  }

  importIni(text: string, sourcePath: string, user: string | null = this.current): void {
    this.require('Configure.EditUsers', user);
    const f = importUsersIni(text, sourcePath);
    if (!f.users.length) throw new Error('No users found in that file.');
    f.options = { ...this.file.options };
    this.file = syncCustomPrivileges(f);
    if (this.current && !findUser(this.file, this.current)) this.current = null;
    this.save();
    this.emit();
  }

  exportIni(): string { return exportUsersIni(this.file); }

  /** Test and API helper: the raw document. */
  doc(): UsersFileDoc { return structuredClone(this.file); }
}

/** The built-in LoginLogout: log out, or check the password and log in. */
export const defaultLoginLogout: LoginLogoutCallback = async (args, mgr) => {
  if (args.logout) return { ok: true, loginName: null };
  return mgr.authenticate(args.loginName ?? '', args.password ?? '');
};

async function applyEdit(f: UsersFileDoc, e: UsersEdit): Promise<UsersFileDoc> {
  const user = (n: string) => { const u = findUser(f, n); if (!u) throw new Error(`No user named ${n}.`); return u; };
  const group = (n: string) => { const g = f.groups.find((x) => x.name.toLowerCase() === n.toLowerCase()); if (!g) throw new Error(`No group named ${n}.`); return g; };
  const setGroups = (login: string, groups: string[]) => {
    for (const g of f.groups) {
      const want = groups.some((x) => x.toLowerCase() === g.name.toLowerCase());
      g.members = g.members.filter((m) => m.toLowerCase() !== login.toLowerCase());
      if (want) g.members.push(login);
    }
  };
  switch (e.t) {
    case 'addUser': {
      if (!e.loginName.trim()) throw new Error('Enter a login name.');
      if (findUser(f, e.loginName)) throw new Error(`A user named ${e.loginName} already exists.`);
      f.users.push({ loginName: e.loginName.trim(), fullName: e.fullName ?? '', password: e.password ? await hashPassword(e.password) : null, privileges: emptyPrivileges(f.customPrivileges) });
      if (e.groups) setGroups(e.loginName.trim(), e.groups);
      return f;
    }
    case 'updateUser': {
      const u = user(e.loginName);
      if (e.fullName !== undefined) u.fullName = e.fullName;
      if (e.password !== undefined) u.password = e.password ? await hashPassword(e.password) : null;
      if (e.groups) setGroups(u.loginName, e.groups);
      if (e.newLoginName && e.newLoginName !== u.loginName) {
        if (findUser(f, e.newLoginName)) throw new Error(`A user named ${e.newLoginName} already exists.`);
        for (const g of f.groups) g.members = g.members.map((m) => (m.toLowerCase() === u.loginName.toLowerCase() ? e.newLoginName! : m));
        u.loginName = e.newLoginName;
      }
      return f;
    }
    case 'deleteUser': {
      const u = user(e.loginName);
      f.users = f.users.filter((x) => x !== u);
      for (const g of f.groups) g.members = g.members.filter((m) => m.toLowerCase() !== u.loginName.toLowerCase());
      return f;
    }
    case 'setUserPrivilege': { const u = user(e.loginName); u.privileges = setPrivilege(u.privileges, e.path, e.value); return f; }
    case 'addGroup': {
      if (!e.name.trim()) throw new Error('Enter a group name.');
      if (f.groups.some((g) => g.name.toLowerCase() === e.name.toLowerCase())) throw new Error(`A group named ${e.name} already exists.`);
      const src = e.copyFrom ? group(e.copyFrom) : undefined;
      f.groups.push({ name: e.name.trim(), members: [], privileges: src ? structuredClone(src.privileges) : emptyPrivileges(f.customPrivileges) });
      return f;
    }
    case 'renameGroup': {
      if (f.groups.some((g) => g.name.toLowerCase() === e.newName.toLowerCase())) throw new Error(`A group named ${e.newName} already exists.`);
      group(e.name).name = e.newName; return f;
    }
    case 'deleteGroup': { const g = group(e.name); f.groups = f.groups.filter((x) => x !== g); return f; }
    case 'setGroupMembers': {
      const g = group(e.name);
      for (const m of e.members) user(m);
      g.members = [...new Set(e.members)];
      return f;
    }
    case 'setGroupPrivilege': { const g = group(e.name); g.privileges = setPrivilege(g.privileges, e.path, e.value); return f; }
    case 'addCustomPrivilege': {
      const n = e.name.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) throw new Error('A privilege name uses letters, digits and underscores, and does not start with a digit.');
      if (n === 'GrantAll' || f.customPrivileges.includes(n)) throw new Error(`${n} already exists.`);
      f.customPrivileges.push(n);
      return f;
    }
    case 'removeCustomPrivilege': {
      f.customPrivileges = f.customPrivileges.filter((c) => c !== e.name);
      const strip = (t: Record<string, unknown>) => { const c = t['Custom'] as Record<string, unknown> | undefined; if (c) delete c[e.name]; };
      for (const u of f.users) strip(u.privileges);
      for (const g of f.groups) strip(g.privileges);
      return f;
    }
    case 'setOptions': { f.options = { ...f.options, ...e.options }; return f; }
  }
}

// ---- the guard other lanes' IPC layers call ---------------------------------------------------------

const managers = new WeakMap<object, UserManager>();

/** The station's UserManager, created on first use from services.dataDir. */
export function usersOf(s: MainServices): UserManager {
  if (s.users) return s.users;
  let m = managers.get(s);
  if (!m) { m = new UserManager(s.dataDir); managers.set(s, m); s.users = m; }
  return m;
}

/**
 * The enforcement guard. Call it first in any IPC handler that edits, saves, configures or runs:
 *   guard(s, 'Develop.EditSequenceFiles');
 * Throws PrivilegeError, whose message is shown to the user as is.
 */
export function guard(s: MainServices, privileges: string | string[]): void {
  usersOf(s).require(privileges);
}

/** Checks an engine request for the logged-in user (the engine lane calls this before sending). */
export function guardEngineRequest(s: MainServices, req: EngineRequest): void {
  usersOf(s).checkEngineRequest(req);
}

/** Wraps an ipcMain.handle callback: privilege failures come back as { ok: false, error }. */
export function guarded<A extends unknown[], R>(s: MainServices, privileges: string | string[], fn: (...args: A) => R) {
  return async (...args: A): Promise<Awaited<R> | { ok: false; error: string; privilege: string }> => {
    try { guard(s, privileges); } catch (e) {
      if (e instanceof PrivilegeError) return { ok: false, error: e.message, privilege: e.privilege };
      throw e;
    }
    return await fn(...args);
  };
}
