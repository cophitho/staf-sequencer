import { describe, expect, it } from 'vitest';
import {
  defaultUsersFile, emptyPrivileges, hasPrivilege, resolvePrivilegePath, setPrivilege, treeGrants,
  type UsersFileDoc,
} from './privileges';
import { commandPrivilege, engineRequestPrivileges } from './enforce';
import { exportUsersIni, importUsersIni } from './users-ini';

/** A file with user "u" in group "g", both with nothing granted. */
function base(): UsersFileDoc {
  const f = defaultUsersFile();
  f.users.push({ loginName: 'u', fullName: 'U', password: null, privileges: emptyPrivileges() });
  f.groups.push({ name: 'g', members: ['u'], privileges: emptyPrivileges() });
  return f;
}

describe('privileges (Privileges.txt)', () => {
  it('privilege table from docs resolves all 6 paths', () => {
    // The docs: a user may terminate when ONE of these six is True.
    const six: [who: 'user' | 'group', path: string][] = [
      ['user', 'Operate.Terminate'], ['user', 'Operate.GrantAll'], ['user', 'GrantAll'],
      ['group', 'Operate.Terminate'], ['group', 'Operate.GrantAll'], ['group', 'GrantAll'],
    ];
    expect(hasPrivilege(base(), 'u', 'Operate.Terminate')).toBe(false);
    for (const [who, path] of six) {
      const f = base();
      if (who === 'user') f.users[1].privileges = setPrivilege(f.users[1].privileges, path, true);
      else f.groups[4].privileges = setPrivilege(f.groups[4].privileges, path, true);
      expect(hasPrivilege(f, 'u', 'Operate.Terminate'), `${who}.Privileges.${path}`).toBe(true);
      expect(hasPrivilege(f, 'u', 'Terminate'), `base name via ${who}.${path}`).toBe(true);
    }
    // A GrantAll in another category does not leak.
    const f = base();
    f.users[1].privileges = setPrivilege(f.users[1].privileges, 'Debug.GrantAll', true);
    expect(hasPrivilege(f, 'u', 'Operate.Terminate')).toBe(false);
    // Group membership is what grants: remove u from g and the group's grant is gone.
    const g = base();
    g.groups[4].privileges = setPrivilege(g.groups[4].privileges, 'GrantAll', true);
    g.groups[4].members = [];
    expect(hasPrivilege(g, 'u', 'Operate.Terminate')).toBe(false);
  });

  it('privilege checking off grants all, unless Require User Login and nobody is logged in', () => {
    const f = base();
    f.options.checkPrivileges = false;
    expect(hasPrivilege(f, 'u', 'Configure.EditUsers')).toBe(true);
    expect(hasPrivilege(f, null, 'Configure.EditUsers')).toBe(true);
    f.options.requireLogin = true;
    expect(hasPrivilege(f, null, 'Configure.EditUsers')).toBe(false);
    expect(hasPrivilege(f, 'u', 'Configure.EditUsers')).toBe(true);
  });

  it('"*" means somebody is logged in; nobody logged in has nothing', () => {
    const f = base();
    expect(hasPrivilege(f, null, '*')).toBe(false);
    expect(hasPrivilege(f, 'u', '*')).toBe(true);
    expect(hasPrivilege(f, null, 'Operate.Execute')).toBe(false);
  });

  it('default groups: operator runs, cannot edit; administrator can do everything', () => {
    const f = defaultUsersFile();
    f.users.push({ loginName: 'op', fullName: '', password: null, privileges: emptyPrivileges() });
    f.groups[0].members.push('op');
    expect(hasPrivilege(f, 'op', 'Execute')).toBe(true);
    expect(hasPrivilege(f, 'op', 'Abort')).toBe(true);
    expect(hasPrivilege(f, 'op', 'Develop.EditSequenceFiles')).toBe(false);
    expect(hasPrivilege(f, 'op', 'Debug.SinglePass')).toBe(false);
    expect(hasPrivilege(f, 'administrator', 'Configure.EditUsers')).toBe(true);
  });

  it('names: full path, Privileges. prefix, base name, case, NI constant aliases, categories', () => {
    const t = emptyPrivileges(['Calibrate']);
    expect(resolvePrivilegePath(t, 'Privileges.Debug.RunSelectedTests')).toBe('Debug.RunSelectedTests');
    expect(resolvePrivilegePath(t, 'runselectedtests')).toBe('Debug.RunSelectedTests');
    expect(resolvePrivilegePath(t, 'LoopSelectedTests')).toBe('Debug.LoopSelectedSteps');
    expect(resolvePrivilegePath(t, 'Calibrate')).toBe('Custom.Calibrate');
    expect(resolvePrivilegePath(t, 'Nope')).toBeNull();
    expect(treeGrants(setPrivilege(t, 'Operate.GrantAll', true), 'Operate')).toBe(true);
    expect(treeGrants(setPrivilege(t, 'Operate.Execute', true), 'Operate')).toBe(false);
  });

  it('custom privileges resolve with Custom.GrantAll', () => {
    const f = base();
    f.customPrivileges = ['Calibrate'];
    f.groups[4].privileges = setPrivilege(f.groups[4].privileges, 'Custom.GrantAll', true);
    expect(hasPrivilege(f, 'u', 'Calibrate')).toBe(true);
    expect(hasPrivilege(f, 'u', 'Custom.Calibrate')).toBe(true);
  });
});

describe('enforcement tables', () => {
  it('maps engine requests to privileges', () => {
    const file = { path: null } as never;
    expect(engineRequestPrivileges({ t: 'start', file, sequence: 'MainSequence', entryPoint: 'Test UUTs' })).toEqual(['Operate.Execute']);
    expect(engineRequestPrivileges({ t: 'start', file, sequence: 'MainSequence', entryPoint: 'Single Pass' })).toContain('Debug.SinglePass');
    expect(engineRequestPrivileges({ t: 'start', file, sequence: 'MainSequence' })).toContain('Debug.RunAnySequence');
    expect(engineRequestPrivileges({ t: 'abort', executionId: 'e' })).toEqual(['Operate.Abort']);
    expect(engineRequestPrivileges({ t: 'stepOver', executionId: 'e' })).toEqual(['Debug.ControlExecFlow']);
    expect(engineRequestPrivileges({ t: 'evaluate', executionId: 'e', expr: 'Locals.x == 1', requestId: 'r' })).toEqual([]);
    expect(engineRequestPrivileges({ t: 'evaluate', executionId: 'e', expr: 'Locals.x = 1', requestId: 'r' })).toEqual(['Debug.EditRuntimeVariables']);
  });
  it('maps commands, exact before prefix', () => {
    expect(commandPrivilege('edit.paste')).toBe('Develop.EditSequenceFiles');
    expect(commandPrivilege('file.save')).toBe('Develop.SaveSequenceFiles');
    expect(commandPrivilege('view.zoomIn')).toBeNull();
  });
});

describe('Users.ini', () => {
  it('imports UserList and UserGroupList with privileges, members and custom privileges', () => {
    const ini = [
      '[Def, UserList]', 'junk = 1',
      '[UserList[0]]', 'LoginName = "jane"', 'FullName = "Jane \\"J\\" Doe"', 'Password = "ENCRYPTED"',
      '[UserList[0].Privileges]', 'GrantAll = False',
      '[UserList[0].Privileges.Custom]', 'GrantAll = False', 'Calibrate = True',
      '[UserGroupList[0]]', 'LoginName = "Operator"',
      '[UserGroupList[0].Members]', '%[0] = "jane"',
      '[UserGroupList[0].Privileges.Operate]', '%FLG: 0', 'GrantAll = True',
    ].join('\r\n');
    const f = importUsersIni(ini, '/x/Users.ini');
    expect(f.users[0]).toMatchObject({ loginName: 'jane', fullName: 'Jane "J" Doe', password: { alg: 'imported', value: 'ENCRYPTED' } });
    expect(f.groups[0]).toMatchObject({ name: 'Operator', members: ['jane'] });
    expect(f.customPrivileges).toEqual(['Calibrate']);
    expect(hasPrivilege(f, 'jane', 'Terminate')).toBe(true);
    expect(hasPrivilege(f, 'jane', 'Calibrate')).toBe(true);
    // Untouched import exports verbatim.
    expect(exportUsersIni(f)).toBe(ini);
  });

  it('our export re-imports to the same users and privileges', () => {
    const f = base();
    f.users[1].privileges = setPrivilege(f.users[1].privileges, 'Debug.SinglePass', true);
    f.users[1].password = { alg: 'scrypt', N: 16384, r: 8, p: 1, salt: 'c2FsdA==', hash: 'aGFzaA==' };
    const back = importUsersIni(exportUsersIni(f), 'x');
    expect(back.users.map((u) => u.loginName)).toEqual(['administrator', 'u']);
    expect(back.users[1].password).toEqual(f.users[1].password);
    expect(back.groups.map((g) => [g.name, g.members])).toEqual(f.groups.map((g) => [g.name, g.members]));
    expect(hasPrivilege(back, 'u', 'SinglePass')).toBe(true);
    expect(hasPrivilege(back, 'administrator', 'EditUsers')).toBe(true);
  });
});
