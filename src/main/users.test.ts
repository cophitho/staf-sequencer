import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PrivilegeError, UserManager, guard, guarded, usersOf } from './users';
import type { MainServices } from './services';

const dir = () => mkdtempSync(join(tmpdir(), 'sq-users-'));

async function withOperator() {
  const m = new UserManager(dir());
  expect((await m.login('administrator', '')).ok).toBe(true);
  await m.apply([{ t: 'addUser', loginName: 'op', fullName: 'Op', password: 'pw1', groups: ['Operator'] }]);
  return m;
}

describe('UserManager', () => {
  it('operator cannot edit', async () => {
    const m = await withOperator();
    await m.logout();
    const r = await m.login('op', 'pw1');
    expect(r.ok).toBe(true);
    expect(m.has('Operate.Execute')).toBe(true);
    expect(m.has('Develop.EditSequenceFiles')).toBe(false);
    expect(() => m.require('Develop.EditSequenceFiles')).toThrow(PrivilegeError);
    expect(() => m.require('Develop.SaveSequenceFiles')).toThrow(/op does not have the Develop.SaveSequenceFiles privilege/);
    // Editing users is refused too, and the engine refuses debugging requests.
    await expect(m.apply([{ t: 'addGroup', name: 'X' }])).rejects.toThrow(PrivilegeError);
    expect(() => m.checkEngineRequest({ t: 'pause', executionId: 'e1' })).toThrow(PrivilegeError);
    expect(() => m.checkEngineRequest({ t: 'terminate', executionId: 'e1' })).not.toThrow();
  });

  it('hashes passwords with scrypt and never stores them in clear', async () => {
    const m = await withOperator();
    const raw = readFileSync(m.path, 'utf8');
    expect(raw).not.toContain('pw1');
    expect(raw).toContain('"alg": "scrypt"');
    expect((await m.login('op', 'wrong')).ok).toBe(false);
    expect((await m.login('OP', 'pw1')).ok).toBe(true); // login names are case-insensitive
    // Persisted: a new manager on the same folder sees the user.
    const again = new UserManager(join(m.path, '..', '..'));
    expect((await again.login('op', 'pw1')).ok).toBe(true);
  });

  it('LoginLogout front-end callback can replace the login procedure', async () => {
    const m = new UserManager(dir());
    const calls: string[] = [];
    m.setFrontEndCallback('LoginLogout', async (a) => { calls.push(a.logout ? 'out' : `in:${a.loginName}`); return { ok: true, loginName: a.logout ? null : 'administrator' }; });
    await m.login('anyone', 'x');
    expect(m.currentUser()).toBe('administrator');
    await m.logout();
    expect(m.currentUser()).toBeNull();
    expect(calls).toEqual(['in:anyone', 'out']);
  });

  it('refuses edits that would lock everyone out', async () => {
    const m = new UserManager(dir());
    await m.login('administrator', '');
    await expect(m.apply([{ t: 'setGroupMembers', name: 'Administrator', members: [] }])).rejects.toThrow(/can edit users/);
    await expect(m.apply([{ t: 'deleteUser', loginName: 'administrator' }])).rejects.toThrow(/at least one user/);
  });

  it('custom privileges appear on every user and group', async () => {
    const m = await withOperator();
    await m.apply([{ t: 'addCustomPrivilege', name: 'Calibrate' }, { t: 'setGroupPrivilege', name: 'Operator', path: 'Custom.Calibrate', value: true }]);
    expect(m.can('op', 'Calibrate')).toBe(true);
    expect(m.view().users.every((u) => (u.privileges['Custom'] as Record<string, boolean>)['Calibrate'] !== undefined)).toBe(true);
  });

  it('imported Users.ini passwords cannot be verified and ask for a reset', async () => {
    const m = new UserManager(dir());
    await m.login('administrator', '');
    m.importIni(['[UserList[0]]', 'LoginName = "administrator"', 'Password = ""', '[UserList[1]]', 'LoginName = "jo"', 'Password = "X1Y2"',
      '[UserGroupList[0]]', 'LoginName = "Administrator"', '[UserGroupList[0].Members]', '%[0] = "administrator"', '[UserGroupList[0].Privileges]', 'GrantAll = True'].join('\n'), '/tmp/Users.ini');
    const r = await m.login('jo', 'anything');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/set a new password/);
    expect((await m.login('administrator', '')).ok).toBe(true);
    expect(m.view().importedFrom).toBe('/tmp/Users.ini');
  });

  it('guard() is what IPC layers call', async () => {
    const s = { dataDir: dir() } as MainServices;
    expect(() => guard(s, 'Develop.EditSequenceFiles')).toThrow(/Log in/);
    await usersOf(s).login('administrator', '');
    expect(() => guard(s, 'Develop.EditSequenceFiles')).not.toThrow();
    await usersOf(s).logout();
    const h = guarded(s, 'Develop.SaveSequenceFiles', () => ({ ok: true }));
    expect(await h()).toMatchObject({ ok: false, privilege: 'Develop.SaveSequenceFiles' });
  });
});
