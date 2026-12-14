// Users.ini import and export (Task 52). TestStand writes users as User objects in its INI property format:
// sections name property paths, keys are subproperties, "%" keys are metadata, "Def," sections are types.
// The files lane owns the full INI property grammar (src/files/users-ini.ts, Task 13). This is a tolerant
// local reader for the parts the User Manager needs: UserList / UserGroupList entries with LoginName,
// FullName, Password, Members and the Privileges booleans. Anything else is ignored on import, and an
// imported file is written back verbatim until someone edits users (Task 52).
import {
  DEFAULT_OPTIONS, emptyPrivileges, privilegePaths, getPrivilege, setPrivilege,
  type GroupRecord, type PasswordHash, type PrivilegeNode, type UserRecord, type UsersFileDoc,
} from './privileges';

type IniValue = string | number | boolean;
interface Node { [k: string]: Node | IniValue }

export function unquote(raw: string): string {
  const s = raw.trim();
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return s;
  return unescapeIni(s.slice(1, -1));
}

/** Escapes from NI's "String Resource File Format" table; TestStand INI files use the same set. */
export function unescapeIni(s: string): string {
  return s.replace(/\\(x[0-9a-fA-F]{2}|.)/g, (_m, c: string) => {
    if (c[0] === 'x' && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
    return ({ n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"' } as Record<string, string>)[c] ?? c;
  });
}
export function escapeIni(s: string): string {
  return s.replace(/[\\"\n\r\t]/g, (c) => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c]!)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

function parseValue(raw: string): IniValue {
  const s = raw.trim();
  if (s.startsWith('"')) return unquote(s);
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s);
  return s;
}

/** Splits "UserList[0].Privileges" into ["UserList", "0", "Privileges"]; "%[1]" into ["1"]. */
function segments(path: string): string[] {
  return path.replace(/%/g, '').split(/[.[\]]+/).map((x) => x.trim()).filter(Boolean);
}

function put(root: Node, segs: string[], value: IniValue | null): void {
  let cur = root;
  const last = value === null ? segs.length : segs.length - 1;
  for (let i = 0; i < last; i++) {
    const k = segs[i];
    if (typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Node;
  }
  if (value !== null) cur[segs[segs.length - 1]] = value;
}

/** Generic INI to tree. Type-definition sections and metadata keys are skipped. */
export function parseIniTree(text: string): Node {
  const root: Node = {};
  let section: string[] | null = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith(';') || t.startsWith('#')) continue;
    const sec = /^\[(.*)\]$/.exec(t);
    if (sec) {
      const name = sec[1].trim();
      section = /^Def\s*,/i.test(name) || /^Version$/i.test(name) ? null : segments(name);
      if (section) put(root, section, null);
      continue;
    }
    if (!section) continue;
    const eq = t.indexOf('=');
    if (eq < 0) continue;
    const key = t.slice(0, eq).trim();
    if (key.startsWith('%') && !/^%\[/.test(key)) continue; // metadata such as %FLG, %HighBound
    const keySegs = segments(key);
    if (!keySegs.length) continue;
    put(root, [...section, ...keySegs], parseValue(t.slice(eq + 1)));
  }
  return root;
}

function findNode(tree: Node, name: string): Node | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v !== 'object') continue;
    if (k.toLowerCase() === lower) return v;
    const hit = findNode(v, name);
    if (hit) return hit;
  }
  return undefined;
}
const str = (n: Node, k: string): string => {
  const hit = Object.entries(n).find(([key]) => key.toLowerCase() === k.toLowerCase());
  return hit && typeof hit[1] !== 'object' ? String(hit[1]) : '';
};
const sub = (n: Node, k: string): Node | undefined => {
  const hit = Object.entries(n).find(([key]) => key.toLowerCase() === k.toLowerCase());
  return hit && typeof hit[1] === 'object' ? hit[1] : undefined;
};

function toPrivileges(n: Node | undefined, custom: string[]): PrivilegeNode {
  let out = emptyPrivileges(custom);
  if (!n) return out;
  const walk = (node: Node, prefix: string) => {
    for (const [k, v] of Object.entries(node)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'object') walk(v, p);
      else if (typeof v === 'boolean' || v === 0 || v === 1) out = setPrivilege(out, p, v === true || v === 1);
    }
  };
  walk(n, '');
  return out;
}

function toPassword(raw: string): PasswordHash | null {
  if (!raw) return null;
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([^$]+)\$([^$]+)$/.exec(raw);
  if (m) return { alg: 'scrypt', N: +m[1], r: +m[2], p: +m[3], salt: m[4], hash: m[5] };
  return { alg: 'imported', value: raw };
}

function entries(list: Node | undefined): Node[] {
  if (!list) return [];
  return Object.entries(list)
    .filter(([, v]) => typeof v === 'object')
    .sort(([a], [b]) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? +a - +b : 0))
    .map(([k, v]) => ({ __key: k, ...(v as Node) }));
}

/** Reads a Users.ini. Keeps the original text so an untouched import exports byte for byte. */
export function importUsersIni(text: string, sourcePath: string): UsersFileDoc {
  const tree = parseIniTree(text);
  const customNode = findNode(tree, 'Custom');
  const custom = customNode ? Object.keys(customNode).filter((k) => k !== 'GrantAll' && typeof customNode[k] !== 'object') : [];
  const users: UserRecord[] = entries(findNode(tree, 'UserList')).map((u) => ({
    loginName: str(u, 'LoginName') || String(u.__key),
    fullName: str(u, 'FullName'),
    password: toPassword(str(u, 'Password')),
    privileges: toPrivileges(sub(u, 'Privileges'), custom),
  }));
  const groups: GroupRecord[] = entries(findNode(tree, 'UserGroupList')).map((g) => {
    const members = sub(g, 'Members');
    return {
      name: str(g, 'LoginName') || str(g, 'Name') || String(g.__key),
      members: members ? Object.values(members).filter((v) => typeof v === 'string') as string[] : [],
      privileges: toPrivileges(sub(g, 'Privileges'), custom),
    };
  });
  return {
    format: 'testsequencer-users', version: 1, users, groups, customPrivileges: custom,
    options: { ...DEFAULT_OPTIONS }, importedIni: { text, sourcePath },
  };
}

function privilegeLines(prefix: string, tree: PrivilegeNode): string[] {
  const out: string[] = [];
  const sections = new Map<string, string[]>();
  for (const p of privilegePaths(tree)) {
    const dot = p.lastIndexOf('.');
    const sec = dot < 0 ? `${prefix}.Privileges` : `${prefix}.Privileges.${p.slice(0, dot)}`;
    const key = dot < 0 ? p : p.slice(dot + 1);
    if (!sections.has(sec)) sections.set(sec, []);
    sections.get(sec)!.push(`${key} = ${getPrivilege(tree, p) ? 'True' : 'False'}`);
  }
  for (const [sec, lines] of sections) out.push(`[${sec}]`, ...lines);
  return out;
}

function passwordText(p: PasswordHash | null): string {
  if (!p) return '';
  if (p.alg === 'imported') return p.value;
  return `scrypt$${p.N}$${p.r}$${p.p}$${p.salt}$${p.hash}`;
}

/**
 * Writes a Users.ini. An import nobody edited goes back unchanged. Otherwise we write the same section
 * layout we read; passwords stay hashed (scrypt), never in clear text.
 */
export function exportUsersIni(file: UsersFileDoc): string {
  if (file.importedIni) return file.importedIni.text;
  const lines = ['; Users file written by Test Sequencer. Passwords are scrypt hashes.', '[Version]', 'TestSequencerUsers = "1"'];
  file.users.forEach((u, i) => {
    lines.push(`[UserList[${i}]]`, `LoginName = "${escapeIni(u.loginName)}"`, `FullName = "${escapeIni(u.fullName)}"`, `Password = "${escapeIni(passwordText(u.password))}"`);
    lines.push(...privilegeLines(`UserList[${i}]`, u.privileges));
  });
  file.groups.forEach((g, i) => {
    lines.push(`[UserGroupList[${i}]]`, `LoginName = "${escapeIni(g.name)}"`);
    if (g.members.length) {
      lines.push(`[UserGroupList[${i}].Members]`);
      g.members.forEach((m, j) => lines.push(`%[${j}] = "${escapeIni(m)}"`));
    }
    lines.push(...privilegeLines(`UserGroupList[${i}]`, g.privileges));
  });
  return lines.join('\r\n') + '\r\n';
}
