// The User Manager window (Task 52): users, groups, the privilege tree with GrantAll at every level, custom
// privileges, station user options, Users.ini import and export. Edits go to main, which checks EditUsers.
import { useEffect, useState } from 'react';
import type { GroupView, UsersEdit, UserView } from '../../shared/ipc/users';
import { PRIVILEGE_HELP, type PrivilegeNode } from '../../shared/users/privileges';
import { canNow, startUsersMirror, useUsers } from './store';
import './users.css';

type Sel = { kind: 'user' | 'group'; name: string } | null;

export function UserManagerWindow() {
  const file = useUsers((s) => s.file);
  useUsers((s) => s.state); // re-render on login changes
  const [sel, setSel] = useState<Sel>(null);
  const [error, setError] = useState('');
  const [customName, setCustomName] = useState('');
  useEffect(() => {
    startUsersMirror();
    if (window.sq?.users) void window.sq.users.file().then((f) => useUsers.setState({ file: f }));
  }, []);
  if (!file) return <div className="um">Loading users...</div>;
  const editable = canNow('Configure.EditUsers');
  const send = async (edits: UsersEdit[]) => {
    const r = await window.sq.users.apply(edits);
    setError(r.ok ? '' : r.error ?? '');
    return r.ok;
  };
  const user = sel?.kind === 'user' ? file.users.find((u) => u.loginName === sel.name) : undefined;
  const group = sel?.kind === 'group' ? file.groups.find((g) => g.name === sel.name) : undefined;

  const addUser = async () => {
    let n = 1;
    while (file.users.some((u) => u.loginName === `user${n}`)) n++;
    if (await send([{ t: 'addUser', loginName: `user${n}`, groups: ['Operator'] }])) setSel({ kind: 'user', name: `user${n}` });
  };
  const addGroup = async () => {
    let n = 1;
    while (file.groups.some((g) => g.name === `Group${n}`)) n++;
    if (await send([{ t: 'addGroup', name: `Group${n}`, copyFrom: group?.name }])) setSel({ kind: 'group', name: `Group${n}` });
  };
  const remove = async () => {
    if (!sel) return;
    if (await send([sel.kind === 'user' ? { t: 'deleteUser', loginName: sel.name } : { t: 'deleteGroup', name: sel.name }])) setSel(null);
  };
  const addCustom = async () => {
    // Electron has no window.prompt: the name comes from the field next to the button.
    if (customName.trim() && (await send([{ t: 'addCustomPrivilege', name: customName.trim() }]))) setCustomName('');
  };
  const io = async (kind: 'importIni' | 'exportIni') => {
    const r = await window.sq.users[kind]();
    if (!r.ok && r.error) setError(r.error);
  };

  return (
    <div className="um" data-testid="user-manager">
      <div className="um-toolbar">
        <button disabled={!editable} onClick={addUser}>Add User</button>
        <button disabled={!editable} onClick={addGroup}>{group ? 'Copy Group' : 'Add Group'}</button>
        <button disabled={!editable || !sel} onClick={remove}>Delete</button>
        <input type="text" aria-label="Custom privilege name" placeholder="Custom privilege" value={customName} disabled={!editable} onChange={(e) => setCustomName(e.target.value)} />
        <button disabled={!editable || !customName.trim()} onClick={addCustom}>Add Custom Privilege</button>
        {file.customPrivileges.map((c) => <button key={c} disabled={!editable} title={`Remove ${c}`} onClick={() => void send([{ t: 'removeCustomPrivilege', name: c }])}>Remove {c}</button>)}
        <button disabled={!editable} onClick={() => io('importIni')}>Import Users.ini</button>
        <button disabled={!editable} onClick={() => io('exportIni')}>Export Users.ini</button>
        {!editable && <span className="um-note">Read only. Editing users needs Configure.EditUsers.</span>}
      </div>
      {error && <div className="um-error" role="alert">{error}</div>}
      {file.importedFrom && <div className="um-note">Imported from {file.importedFrom}. Exports keep its format until you change something.</div>}
      <div className="um-body">
        <div className="um-list">
          <h4>Users</h4>
          {file.users.map((u) => (
            <div key={u.loginName} className={`um-item${sel?.kind === 'user' && sel.name === u.loginName ? ' sel' : ''}`} onClick={() => setSel({ kind: 'user', name: u.loginName })}>{u.loginName}</div>
          ))}
          <h4>Groups</h4>
          {file.groups.map((g) => (
            <div key={g.name} className={`um-item${sel?.kind === 'group' && sel.name === g.name ? ' sel' : ''}`} onClick={() => setSel({ kind: 'group', name: g.name })}>{g.name}</div>
          ))}
          <h4>Options</h4>
          <Options editable={editable} send={send} />
        </div>
        <div className="um-detail">
          {user && <UserDetail key={user.loginName} user={user} groups={file.groups} editable={editable} send={send} onRename={(n) => setSel({ kind: 'user', name: n })} />}
          {group && <GroupDetail key={group.name} group={group} users={file.users} editable={editable} send={send} onRename={(n) => setSel({ kind: 'group', name: n })} />}
          {!sel && <div className="um-note">Select a user or a group.</div>}
          {sel && (
            <PrivilegeTree
              tree={(user ?? group)?.privileges ?? {}}
              editable={editable}
              onToggle={(path, value) => void send([sel.kind === 'user'
                ? { t: 'setUserPrivilege', loginName: sel.name, path, value }
                : { t: 'setGroupPrivilege', name: sel.name, path, value }])}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Options({ editable, send }: { editable: boolean; send: (e: UsersEdit[]) => Promise<boolean> }) {
  const o = useUsers((s) => s.file?.options);
  if (!o) return null;
  const row = (key: keyof typeof o, label: string) => (
    <label className="um-item" key={key}>
      <input type="checkbox" disabled={!editable} checked={o[key]} onChange={(e) => void send([{ t: 'setOptions', options: { [key]: e.target.checked } }])} /> {label}
    </label>
  );
  return <>{row('checkPrivileges', 'Check user privileges')}{row('requireLogin', 'Require user login')}{row('autoLoginSystemUser', 'Log in system user')}{row('loginOnStart', 'Login on start')}</>;
}

function UserDetail({ user, groups, editable, send, onRename }: { user: UserView; groups: GroupView[]; editable: boolean; send: (e: UsersEdit[]) => Promise<boolean>; onRename: (n: string) => void }) {
  const [login, setLogin] = useState(user.loginName);
  const [full, setFull] = useState(user.fullName);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState('');
  const save = async () => {
    if (pw !== pw2) { setMsg('The passwords do not match.'); return; }
    const edit: UsersEdit = { t: 'updateUser', loginName: user.loginName, fullName: full };
    if (login !== user.loginName) edit.newLoginName = login;
    if (pw) edit.password = pw;
    if (await send([edit])) { setPw(''); setPw2(''); setMsg('Saved.'); if (login !== user.loginName) onRename(login); }
  };
  const toggleGroup = (g: string, on: boolean) => {
    const next = on ? [...user.groups, g] : user.groups.filter((x) => x !== g);
    void send([{ t: 'updateUser', loginName: user.loginName, groups: next }]);
  };
  return (
    <div>
      <label className="row">User name <input type="text" value={login} disabled={!editable} onChange={(e) => setLogin(e.target.value)} /></label>
      <label className="row">Full name <input type="text" value={full} disabled={!editable} onChange={(e) => setFull(e.target.value)} /></label>
      <label className="row">Password <input type="password" value={pw} disabled={!editable} placeholder={user.hasPassword ? 'Unchanged' : 'None'} onChange={(e) => setPw(e.target.value)} /></label>
      <label className="row">Confirm <input type="password" value={pw2} disabled={!editable} onChange={(e) => setPw2(e.target.value)} /></label>
      {user.importedPassword && <div className="um-note">This password came from an imported Users.ini and cannot be checked. Set a new one so this user can log in.</div>}
      <div className="row">Groups</div>
      {groups.map((g) => (
        <label key={g.name} className="um-item"><input type="checkbox" disabled={!editable} checked={user.groups.includes(g.name)} onChange={(e) => toggleGroup(g.name, e.target.checked)} /> {g.name}</label>
      ))}
      <button disabled={!editable} onClick={save}>Save</button> <span className="um-note">{msg}</span>
    </div>
  );
}

function GroupDetail({ group, users, editable, send, onRename }: { group: GroupView; users: UserView[]; editable: boolean; send: (e: UsersEdit[]) => Promise<boolean>; onRename: (n: string) => void }) {
  const [name, setName] = useState(group.name);
  return (
    <div>
      <label className="row">Group name <input type="text" value={name} disabled={!editable} onChange={(e) => setName(e.target.value)}
        onBlur={async () => { if (name !== group.name && (await send([{ t: 'renameGroup', name: group.name, newName: name }]))) onRename(name); }} /></label>
      <div className="row">Members</div>
      {users.map((u) => (
        <label key={u.loginName} className="um-item"><input type="checkbox" disabled={!editable} checked={group.members.includes(u.loginName)}
          onChange={(e) => void send([{ t: 'setGroupMembers', name: group.name, members: e.target.checked ? [...group.members, u.loginName] : group.members.filter((m) => m !== u.loginName) }])} /> {u.loginName}</label>
      ))}
    </div>
  );
}

/** Privileges with GrantAll first at every level, as the User data type orders them. */
export function PrivilegeTree({ tree, editable, onToggle }: { tree: PrivilegeNode; editable: boolean; onToggle: (path: string, v: boolean) => void }) {
  const rows: JSX.Element[] = [];
  const walk = (node: PrivilegeNode, prefix: string, depth: number) => {
    const keys = Object.keys(node).sort((a, b) => (a === 'GrantAll' ? -1 : b === 'GrantAll' ? 1 : 0));
    for (const k of keys) {
      const v = node[k];
      const path = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'boolean') {
        rows.push(
          <label key={path} className="node" style={{ paddingLeft: depth * 16 }}>
            <input type="checkbox" aria-label={path} disabled={!editable} checked={v} onChange={(e) => onToggle(path, e.target.checked)} />
            <span>{k}</span><span className="help">{PRIVILEGE_HELP[path] ?? PRIVILEGE_HELP[k] ?? ''}</span>
          </label>,
        );
      } else {
        rows.push(<div key={path} className="node" style={{ paddingLeft: depth * 16 }}><b>{k}</b></div>);
        walk(v, path, depth + 1);
      }
    }
  };
  walk(tree, '', 0);
  return <div className="um-tree"><div className="node"><b>Privileges</b></div>{rows}</div>;
}
