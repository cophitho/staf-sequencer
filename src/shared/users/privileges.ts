// Privilege tree and resolution (Task 52, plan A8 "Privileges", Review Focus 7).
// Source: NI's public docs, NI docs: Privileges.txt and pages/station/user-and-group-privileges.txt,
// engine-currentuserhasprivilege.txt, userprivileges.txt. Pure code: runs in main and in the renderer.

/** A privilege node: booleans, or nested categories. Every category carries a GrantAll boolean. */
export interface PrivilegeNode { [name: string]: boolean | PrivilegeNode }

/** The built-in categories in the order NI's User data type lists them (base-name lookup walks this order). */
export const PRIVILEGE_CATEGORIES = ['Custom', 'Operate', 'Debug', 'Develop', 'Configure'] as const;
export type PrivilegeCategory = (typeof PRIVILEGE_CATEGORIES)[number];

/** Built-in privileges per category, from "User and Group Privileges". Custom is defined per users file. */
export const BUILTIN_PRIVILEGES: Record<Exclude<PrivilegeCategory, 'Custom'>, readonly string[]> = {
  Operate: ['Execute', 'Terminate', 'Abort'],
  Debug: ['ControlExecFlow', 'SinglePass', 'RunAnySequence', 'RunSelectedTests', 'LoopSelectedSteps', 'EditStationGlobals', 'EditRuntimeVariables'],
  Develop: ['EditSequenceFiles', 'SaveSequenceFiles', 'EditWorkspace', 'UseSourceControl'],
  Configure: ['EditTemplates', 'EditTypes', 'ConfigEngine', 'ConfigAdapter', 'ConfigApp', 'ConfigReport', 'ConfigDatabase', 'ConfigModel', 'EditUsers', 'EditProcessModelFiles'],
};

/** One line per privilege for the User Manager tree, with the docs' meaning. */
export const PRIVILEGE_HELP: Record<string, string> = {
  GrantAll: 'All privileges. When true, every specific setting is ignored.',
  'Operate.Execute': 'Start an execution.',
  'Operate.Terminate': 'Terminate an execution.',
  'Operate.Abort': 'Abort an execution.',
  'Debug.ControlExecFlow': 'Set breakpoints, single-step, Set Next Step and Run Mode.',
  'Debug.SinglePass': 'Use the Single Pass entry point.',
  'Debug.RunAnySequence': 'Run a sequence without an entry point.',
  'Debug.RunSelectedTests': 'Run Selected Steps.',
  'Debug.LoopSelectedSteps': 'Loop on Selected Steps.',
  'Debug.EditStationGlobals': 'Create and change station globals.',
  'Debug.EditRuntimeVariables': 'Change variables of a running execution.',
  'Develop.EditSequenceFiles': 'Edit sequence files, sequences and steps.',
  'Develop.SaveSequenceFiles': 'Save sequence files.',
  'Develop.EditWorkspace': 'Edit workspaces and projects.',
  'Develop.UseSourceControl': 'Use source control.',
  'Configure.EditTemplates': 'Add and delete templates in the Insertion Palette.',
  'Configure.EditTypes': 'Create and change data types and step types.',
  'Configure.ConfigEngine': 'Tools menu, paths, search directories and station options (not the User Manager tab).',
  'Configure.ConfigAdapter': 'Configure adapters.',
  'Configure.ConfigApp': 'Editor options and analyzer options.',
  'Configure.ConfigReport': 'Report options.',
  'Configure.ConfigDatabase': 'Database options.',
  'Configure.ConfigModel': 'Model options.',
  'Configure.EditUsers': 'Add and change users, and the User Manager station options.',
  'Configure.EditProcessModelFiles': 'Edit process model files.',
};

/** NI's UserPrivileges constant names that differ from the property name. */
const ALIASES: Record<string, string> = { LoopSelectedTests: 'LoopSelectedSteps', CtrlExecFlow: 'ControlExecFlow' };

/** "*" asks whether anyone is logged in (Priv_UserLoggedIn). */
export const PRIV_USER_LOGGED_IN = '*';

/** A privileges tree with everything false. Custom gets the users file's custom privilege names. */
export function emptyPrivileges(custom: readonly string[] = []): PrivilegeNode {
  const node: PrivilegeNode = { GrantAll: false };
  for (const cat of PRIVILEGE_CATEGORIES) {
    const names = cat === 'Custom' ? custom : BUILTIN_PRIVILEGES[cat];
    const c: PrivilegeNode = { GrantAll: false };
    for (const n of names) c[n] = false;
    node[cat] = c;
  }
  return node;
}

/** Every leaf path in a tree, in tree order: ["GrantAll", "Custom.GrantAll", "Operate.GrantAll", "Operate.Execute", ...]. */
export function privilegePaths(tree: PrivilegeNode, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(tree)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'boolean') out.push(p);
    else out.push(...privilegePaths(v, p));
  }
  return out;
}

/** Reads a leaf; undefined when the path does not exist. */
export function getPrivilege(tree: PrivilegeNode, path: string): boolean | undefined {
  let cur: boolean | PrivilegeNode = tree;
  for (const seg of path.split('.')) {
    if (typeof cur === 'boolean') return undefined;
    const next: boolean | PrivilegeNode | undefined = findKey(cur, seg);
    if (next === undefined) return undefined;
    cur = next;
  }
  return typeof cur === 'boolean' ? cur : undefined;
}

/** Returns a copy with one leaf set; creates missing categories. */
export function setPrivilege(tree: PrivilegeNode, path: string, value: boolean): PrivilegeNode {
  const segs = path.split('.');
  const copy: PrivilegeNode = structuredClone(tree);
  let cur = copy;
  for (let i = 0; i < segs.length - 1; i++) {
    const key = realKey(cur, segs[i]);
    const next = cur[key];
    if (typeof next !== 'object') cur[key] = { GrantAll: false };
    cur = cur[key] as PrivilegeNode;
  }
  cur[realKey(cur, segs[segs.length - 1])] = value;
  return copy;
}

function realKey(node: PrivilegeNode, name: string): string {
  if (name in node) return name;
  const lower = name.toLowerCase();
  return Object.keys(node).find((k) => k.toLowerCase() === lower) ?? name;
}
function findKey(node: PrivilegeNode, name: string): boolean | PrivilegeNode | undefined {
  // Privilege names, like all TestStand lookups, are case-insensitive.
  return node[realKey(node, name)];
}

/**
 * Turns a name into a full path inside Privileges. Accepts "Operate.Terminate", "Privileges.Operate.Terminate"
 * or a base name "Terminate". A base name resolves to the first match in tree order (docs: "the first base
 * privilege it finds with that name"). Returns null when no such privilege exists.
 */
export function resolvePrivilegePath(tree: PrivilegeNode, name: string): string | null {
  let n = name.trim().replace(/^Privileges\./i, '');
  if (!n) return null;
  if (n.includes('.')) {
    const segs = n.split('.');
    segs[segs.length - 1] = ALIASES[segs[segs.length - 1]] ?? segs[segs.length - 1];
    n = segs.join('.');
    return existsPath(tree, n) ? canonical(tree, n) : null;
  }
  n = ALIASES[n] ?? n;
  if (findKey(tree, n) !== undefined) return canonical(tree, n);
  const order = orderedKeys(tree);
  for (const k of order) {
    const v = tree[k];
    if (typeof v === 'object') {
      const hit = resolvePrivilegePath(v, n);
      if (hit) return `${k}.${hit}`;
    }
  }
  return null;
}

function orderedKeys(tree: PrivilegeNode): string[] {
  // Built-in categories first in NI's order, then anything else in insertion order.
  const keys = Object.keys(tree);
  const known = PRIVILEGE_CATEGORIES.filter((c) => keys.includes(c));
  return [...known, ...keys.filter((k) => !(known as readonly string[]).includes(k))];
}
function existsPath(tree: PrivilegeNode, path: string): boolean {
  let cur: boolean | PrivilegeNode | undefined = tree;
  for (const seg of path.split('.')) {
    if (cur === undefined || typeof cur === 'boolean') return false;
    cur = findKey(cur, seg);
  }
  return cur !== undefined;
}
function canonical(tree: PrivilegeNode, path: string): string {
  const out: string[] = [];
  let cur: PrivilegeNode = tree;
  for (const seg of path.split('.')) {
    const k = realKey(cur, seg);
    out.push(k);
    const next = cur[k];
    if (typeof next === 'object') cur = next;
  }
  return out.join('.');
}

/**
 * Does one principal's tree grant `path`? True when the leaf is true or when GrantAll is true in ANY
 * enclosing category, including Privileges.GrantAll. A category path (e.g. "Operate") is granted only by a
 * GrantAll at that level or above.
 */
export function treeGrants(tree: PrivilegeNode, path: string): boolean {
  const segs = path.split('.');
  let cur: PrivilegeNode = tree;
  if (findKey(cur, 'GrantAll') === true) return true;
  for (let i = 0; i < segs.length; i++) {
    const v = findKey(cur, segs[i]);
    if (v === undefined) return false;
    if (typeof v === 'boolean') return i === segs.length - 1 ? v : false;
    cur = v;
    if (findKey(cur, 'GrantAll') === true) return true;
  }
  return false;
}

// ---- users files --------------------------------------------------------------------------------

export type PasswordHash =
  | { alg: 'scrypt'; salt: string; hash: string; N: number; r: number; p: number }
  /** Encrypted value carried over from a TestStand Users.ini. We cannot verify it: the user sets a new one. */
  | { alg: 'imported'; value: string };

export interface UserRecord {
  loginName: string;
  fullName: string;
  /** null = empty password (TestStand's default administrator has none). */
  password: PasswordHash | null;
  privileges: PrivilegeNode;
}

export interface GroupRecord {
  name: string;
  /** Login names of the members. Membership lives on the group, as in TestStand's Members property. */
  members: string[];
  privileges: PrivilegeNode;
}

export interface UserManagerOptions {
  /** Station Options > User Manager > Check User Privileges. Off grants everything. */
  checkPrivileges: boolean;
  /** With checking off, privileged operations still need someone logged in. */
  requireLogin: boolean;
  /** Log in the OS user without a password when the login name matches. */
  autoLoginSystemUser: boolean;
  /** Ask for a login when the application starts. */
  loginOnStart: boolean;
}

export interface UsersFileDoc {
  format: 'testsequencer-users';
  version: 1;
  users: UserRecord[];
  groups: GroupRecord[];
  /** Names added to NI_UserCustomPrivileges (Privileges.Custom.*). */
  customPrivileges: string[];
  options: UserManagerOptions;
  /** An imported Users.ini is re-exported verbatim until someone edits users (Task 52). */
  importedIni?: { text: string; sourcePath: string };
}

export const DEFAULT_OPTIONS: UserManagerOptions = { checkPrivileges: true, requireLogin: false, autoLoginSystemUser: false, loginOnStart: true };

function grantCategories(cats: string[], extra: string[] = [], custom: string[] = []): PrivilegeNode {
  let t = emptyPrivileges(custom);
  for (const c of cats) t = setPrivilege(t, `${c}.GrantAll`, true);
  for (const p of extra) t = setPrivilege(t, p, true);
  return t;
}

/**
 * The four default groups and the administrator user. Operator matches the docs (execute, terminate,
 * abort; no debugging, no editing). Technician and Developer contents are our inference: Technician adds
 * Debug, Developer adds Develop plus templates and types. Administrator has Privileges.GrantAll.
 */
export function defaultUsersFile(): UsersFileDoc {
  const admin = setPrivilege(emptyPrivileges(), 'GrantAll', true);
  return {
    format: 'testsequencer-users',
    version: 1,
    users: [{ loginName: 'administrator', fullName: 'administrator', password: null, privileges: emptyPrivileges() }],
    groups: [
      { name: 'Operator', members: [], privileges: grantCategories(['Operate']) },
      { name: 'Technician', members: [], privileges: grantCategories(['Operate', 'Debug']) },
      { name: 'Developer', members: [], privileges: grantCategories(['Operate', 'Debug', 'Develop'], ['Configure.EditTemplates', 'Configure.EditTypes']) },
      { name: 'Administrator', members: ['administrator'], privileges: admin },
    ],
    customPrivileges: [],
    options: { ...DEFAULT_OPTIONS },
  };
}

export function findUser(file: UsersFileDoc, loginName: string): UserRecord | undefined {
  const lower = loginName.toLowerCase();
  return file.users.find((u) => u.loginName.toLowerCase() === lower);
}

export function groupsOf(file: UsersFileDoc, loginName: string): GroupRecord[] {
  const lower = loginName.toLowerCase();
  return file.groups.filter((g) => g.members.some((m) => m.toLowerCase() === lower));
}

/**
 * The one enforcement rule (Engine.CurrentUserHasPrivilege): a user has a privilege when their own tree or
 * any group they belong to grants it; checking off grants everything, unless Require User Login is on and
 * nobody is logged in. "*" asks whether anyone is logged in.
 */
export function hasPrivilege(file: UsersFileDoc, loginName: string | null, name: string): boolean {
  const user = loginName ? findUser(file, loginName) : undefined;
  if (name.trim() === PRIV_USER_LOGGED_IN) return !!user;
  if (!file.options.checkPrivileges) return file.options.requireLogin ? !!user : true;
  if (!user) return false;
  // Resolve the name against the file's full privilege template (built-ins plus NI_UserCustomPrivileges),
  // so a principal whose tree predates a custom privilege still gets it through a GrantAll.
  const path = resolvePrivilegePath(emptyPrivileges(file.customPrivileges), name)
    ?? resolvePrivilegePath(user.privileges, name);
  if (!path) return false;
  const principals = [user.privileges, ...groupsOf(file, user.loginName).map((g) => g.privileges)];
  return principals.some((tree) => treeGrants(tree, path));
}

/** Every privilege path a template tree has, resolved for one user. The renderer caches this to enable commands. */
export function resolveAll(file: UsersFileDoc, loginName: string | null): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const p of privilegePaths(emptyPrivileges(file.customPrivileges))) out[p] = hasPrivilege(file, loginName, p);
  out[PRIV_USER_LOGGED_IN] = hasPrivilege(file, loginName, PRIV_USER_LOGGED_IN);
  return out;
}

/** Adds missing custom privilege leaves to every user and group (NI_UserCustomPrivileges changed). */
export function syncCustomPrivileges(file: UsersFileDoc): UsersFileDoc {
  const fix = (t: PrivilegeNode): PrivilegeNode => {
    let out = t;
    for (const c of file.customPrivileges) if (getPrivilege(out, `Custom.${c}`) === undefined) out = setPrivilege(out, `Custom.${c}`, false);
    return out;
  };
  return { ...file, users: file.users.map((u) => ({ ...u, privileges: fix(u.privileges) })), groups: file.groups.map((g) => ({ ...g, privileges: fix(g.privileges) })) };
}
