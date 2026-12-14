// Users.ini import and export (Task 13). Privileges are Boolean properties in categories Operate, Debug,
// Develop, Configure and Custom, each with a GrantAll, plus Privileges.GrantAll for everything
// (NI docs: Privileges.txt). A user in a group gets the group's privileges. The file layout (UserList,
// UserGroupList or GroupList, LoginName, Members...) and the privilege names other than Operate.Terminate are UNVERIFIED
// (Task 8). Passwords are kept exactly as stored and never decoded.
import { readFile } from 'node:fs/promises';
import { clone, container, type PropertyObject } from '../shared/model/property';
import { decodeText, encodeUtf8Bom, writeAtomic, type SaveOptions } from './fs-util';
import { iniToTrees, parseIni, treeToIni } from './ini/grammar';
import { get, make, setArrayElements, setScalar, text } from './xml/props';

export const PRIVILEGE_CATEGORIES = ['Operate', 'Debug', 'Develop', 'Configure', 'Custom'] as const;

/**
 * Privilege names per category. Operate.Terminate is documented; the rest are our best list and UNVERIFIED.
 * Import keeps whatever names a file holds, listed or not.
 */
export const PRIVILEGE_NAMES: Record<(typeof PRIVILEGE_CATEGORIES)[number], string[]> = {
  Operate: ['Execute', 'Terminate', 'Abort'],
  Debug: ['ControlExecFlow', 'SinglePass', 'RunSelectedTests', 'LoopSelectedTests', 'EditStationGlobals', 'EditRuntimeVariables'],
  Develop: ['EditSequenceFiles', 'SaveSequenceFiles', 'EditWorkspace', 'UseSourceControl'],
  Configure: ['EditTypes', 'EditProcessModelFiles', 'ConfigStation', 'EditUsers', 'ConfigAdapters', 'ConfigApp', 'ConfigReport', 'ConfigDatabase', 'ConfigModel'],
  Custom: [],
};

export interface UserRecord {
  loginName: string;
  fullName: string;
  /** As stored in the file. Never decoded, never shown. */
  password?: string;
  /** Privileges container: GrantAll plus one container per category. */
  privileges: PropertyObject;
  /** Groups this user belongs to (from the groups' member lists). */
  groups: string[];
}
export interface GroupRecord { name: string; privileges: PropertyObject; members: string[] }
export interface UsersDoc {
  users: UserRecord[]; groups: GroupRecord[]; raw: PropertyObject;
  /** The file had UserList and UserGroupList as root sections, not under [Users]. Written back the same way. */
  flat?: boolean;
}

/** A privileges container with every category and GrantAll false. */
export function emptyPrivileges(): PropertyObject {
  const p = container('Privileges', [{ name: 'GrantAll', kind: 'Boolean', value: false, flags: 0 }]);
  for (const c of PRIVILEGE_CATEGORIES) {
    p.fields!.push(container(c, [{ name: 'GrantAll', kind: 'Boolean', value: false, flags: 0 },
      ...PRIVILEGE_NAMES[c].map((n) => ({ name: n, kind: 'Boolean' as const, value: false, flags: 0 }))]));
  }
  return p;
}

const strings = (a: PropertyObject | undefined) => (a?.elements ?? []).map((e) => String(e.value ?? ''));

// The users lane reads the group list as UserGroupList (src/shared/users/users-ini.ts); both names are read.
const GROUP_LISTS = ['UserGroupList', 'GroupList'];
const groupList = (raw: PropertyObject) => GROUP_LISTS.map((n) => get(raw, n)).find(Boolean);

export function usersFromIni(textIn: string, warnings: string[] = []): UsersDoc {
  const trees = iniToTrees(parseIni(textIn), warnings);
  // Two layouts: everything under [Users...], or UserList and UserGroupList as their own roots.
  let raw = trees.get('Users');
  let flat = false;
  if (!raw) {
    flat = true;
    raw = container('Users', ['UserList', ...GROUP_LISTS].flatMap((n) => { const t = trees.get(n); return t ? [{ ...t, name: n }] : []; }));
  }
  const groups: GroupRecord[] = (groupList(raw)?.elements ?? []).map((g) => ({
    name: text(get(g, 'Name')) ?? text(get(g, 'LoginName')) ?? g.name,
    privileges: get(g, 'Privileges') ?? emptyPrivileges(),
    members: strings(get(g, 'Members')),
  }));
  const users: UserRecord[] = (get(raw, 'UserList')?.elements ?? []).map((u) => {
    const login = text(get(u, 'LoginName')) ?? u.name;
    const r: UserRecord = {
      loginName: login,
      fullName: text(get(u, 'FullName')) ?? '',
      privileges: get(u, 'Privileges') ?? emptyPrivileges(),
      groups: groups.filter((g) => g.members.some((m) => m.toLowerCase() === login.toLowerCase())).map((g) => g.name),
    };
    const pw = text(get(u, 'Password'));
    if (pw !== undefined) r.password = pw;
    return r;
  });
  return { users, groups, raw, ...(flat ? { flat } : {}) };
}

export async function importUsers(path: string): Promise<UsersDoc & { warnings: string[] }> {
  const warnings: string[] = [];
  const doc = usersFromIni(decodeText(new Uint8Array(await readFile(path))), warnings);
  return { ...doc, warnings };
}

/** The Users tree to write: the one read, with users and groups replaced from the typed records. */
export function usersToTree(doc: UsersDoc): PropertyObject {
  const raw = clone(doc.raw);
  raw.name = 'Users';
  const list = (name: string) => get(raw, name) ?? (() => { const a = make(name, 'Array'); (raw.fields ??= []).push(a); return a; })();
  const oldUsers = get(raw, 'UserList')?.elements ?? [];
  setArrayElements(list('UserList'), doc.users.map((u) => {
    const prev = oldUsers.find((o) => (text(get(o, 'LoginName')) ?? o.name) === u.loginName);
    const e = prev ? clone(prev) : make('', 'Container', undefined, undefined, 'User');
    if (!prev) e.typeName = 'User';
    setScalar(e, 'LoginName', 'String', u.loginName);
    setScalar(e, 'FullName', 'String', u.fullName);
    if (u.password !== undefined) setScalar(e, 'Password', 'String', u.password);
    replace(e, { ...clone(u.privileges), name: 'Privileges' });
    return e;
  }));
  const groupsName = groupList(raw)?.name ?? 'UserGroupList';
  const oldGroups = get(raw, groupsName)?.elements ?? [];
  setArrayElements(list(groupsName), doc.groups.map((g) => {
    const prev = oldGroups.find((o) => (text(get(o, 'Name')) ?? text(get(o, 'LoginName')) ?? o.name) === g.name);
    const e = prev ? clone(prev) : make('', 'Container', undefined, undefined, 'User');
    if (!prev) e.typeName = 'User';
    setScalar(e, prev && get(prev, 'LoginName') && !get(prev, 'Name') ? 'LoginName' : 'Name', 'String', g.name);
    replace(e, { ...clone(g.privileges), name: 'Privileges' });
    const m = make('Members', 'Array');
    m.elementType = { kind: 'String' };
    setArrayElements(m, g.members.map((x) => ({ name: '', kind: 'String', value: x, flags: 0 })));
    replace(e, m);
    return e;
  }));
  return raw;
}

function replace(c: PropertyObject, p: PropertyObject) {
  const fields = (c.fields ??= []);
  const i = fields.findIndex((f) => f.name === p.name);
  if (i >= 0) fields[i] = p; else fields.push(p);
}

export function usersToIni(doc: UsersDoc): string {
  const tree = usersToTree(doc);
  if (!doc.flat) return treeToIni(tree);
  return (tree.fields ?? []).map((f) => treeToIni(f)).join('\r\n');
}

export async function exportUsers(doc: UsersDoc, path: string, opts: SaveOptions = {}): Promise<void> {
  await writeAtomic(path, encodeUtf8Bom(usersToIni(doc)), opts);
}
