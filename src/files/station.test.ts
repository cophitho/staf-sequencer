import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEARCH_DIRS_CFG, STATION_GLOBALS_INI, TEST_EXEC_INI, USERS_INI } from './__fixtures__/station';
import { readStation, stationGlobalsFromIni, stationGlobalsToIni, writeStation } from './station-ini';
import { exportUsers, importUsers, usersFromIni, usersToIni } from './users-ini';
import { resolve as lookup } from '../shared/model/property';
import { stripMeta } from './xml/props';

async function cfgDir() {
  const dir = await mkdtemp(join(tmpdir(), 'sq-cfg-'));
  await writeFile(join(dir, 'StationGlobals.ini'), STATION_GLOBALS_INI);
  await writeFile(join(dir, 'TestExec.ini'), TEST_EXEC_INI);
  await writeFile(join(dir, 'SearchDirectories.cfg'), SEARCH_DIRS_CFG);
  return dir;
}

describe('station files', () => {
  it('station globals load into StationGlobals', async () => {
    const { station, warnings, found } = await readStation(await cfgDir());
    expect(warnings).toEqual([]);
    expect(found).toHaveLength(3);
    const g = station.stationGlobals;
    expect(g.name).toBe('StationGlobals');
    expect(lookup(g, 'TS.LastUserName')?.value).toBe('administrator');
    expect(lookup(g, 'StationName')?.value).toBe('Bench "A"');
    expect(lookup(g, 'StationName')?.flags).toBe(8);
    expect(lookup(g, 'Calibration.Gain')?.value).toBe(1.0025);
    expect(lookup(g, 'Calibration')?.comment).toBe('Updated each morning');
    expect(lookup(g, 'Calibration.Points')?.elements?.map((e) => e.value)).toEqual([0, 2.5, 5]);
    expect(lookup(g, 'Calibration.Points')?.elementType?.kind).toBe('Number');
    expect(lookup(g, 'Enabled')?.value).toBe(true);
    expect(lookup(g, 'Counter')).toMatchObject({ numRep: 'Int64', value: 9007199254740993n });
    expect(lookup(g, 'ScriptPath')).toMatchObject({ kind: 'Path', value: 'C:\\Tests\\run.py' });
    expect(station.modelPath).toBe('SequentialModel.seq');
    expect(station.typePalettes).toEqual(['NI_Types.ini', 'MyTypes.ini']);
    expect(station.searchDirectories).toEqual([
      { path: '<Current Sequence File Dir>', searchSubdirs: false, enabled: true },
      { path: 'C:\\Tests\\Modules', searchSubdirs: true, enabled: true, extensions: ['.py', '.dll'] },
      { path: '<PATH>', searchSubdirs: false, enabled: false },
    ]);
    // Written back and read again: the same station.
    const out = await mkdtemp(join(tmpdir(), 'sq-cfg-out-'));
    await writeStation(out, station);
    const again = await readStation(out);
    expect(stripMeta(again.station)).toEqual(stripMeta(station));
    expect(stripMeta(stationGlobalsFromIni(stationGlobalsToIni(g)))).toEqual(stripMeta(g));
  });

  it('Users.ini import keeps groups and privileges', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sq-users-'));
    await mkdir(dir, { recursive: true });
    const path = join(dir, 'Users.ini');
    await writeFile(path, USERS_INI);
    const doc = await importUsers(path);
    expect(doc.warnings).toEqual([]);
    expect(doc.users.map((u) => [u.loginName, u.fullName, u.groups])).toEqual([
      ['administrator', 'Station Admin', []],
      ['operator1', 'Line Operator', ['Operators']],
    ]);
    expect(doc.users[0].password).toBe('8A2F0C');
    expect(lookup(doc.users[0].privileges, 'GrantAll')?.value).toBe(true);
    expect(lookup(doc.users[1].privileges, 'Operate.Execute')?.value).toBe(true);
    expect(lookup(doc.users[1].privileges, 'Operate.Terminate')?.value).toBe(false);
    expect(lookup(doc.users[1].privileges, 'Custom.ApproveRework')?.value).toBe(true);
    expect(doc.groups.map((g) => [g.name, g.members])).toEqual([['Operators', ['operator1']], ['Developers', []]]);
    expect(lookup(doc.groups[0].privileges, 'Operate.GrantAll')?.value).toBe(true);
    expect(lookup(doc.groups[1].privileges, 'Develop.GrantAll')?.value).toBe(true);

    // Export then import: the same users, groups and privileges.
    const out = join(dir, 'Users-out.ini');
    await exportUsers(doc, out);
    const back = await importUsers(out);
    const view = (d: typeof doc) => stripMeta({ users: d.users, groups: d.groups });
    expect(view(back)).toEqual(view(doc));
    // An edit: a new user in a group.
    doc.users.push({ loginName: 'dev1', fullName: 'Dev', privileges: doc.groups[1].privileges, groups: ['Developers'] });
    doc.groups[1].members.push('dev1');
    const edited = usersFromIni(usersToIni(doc));
    expect(edited.users.find((u) => u.loginName === 'dev1')?.groups).toEqual(['Developers']);
  });
});

describe('Users.ini, users lane layout', () => {
  it('reads root-indexed sections and %[i] members', () => {
    const ini = [
      '[Def, UserList]', 'junk = 1',
      '[UserList[0]]', 'LoginName = "jane"', 'FullName = "Jane \\"J\\" Doe"', 'Password = "ENCRYPTED"',
      '[UserList[0].Privileges]', 'GrantAll = False',
      '[UserList[0].Privileges.Custom]', 'GrantAll = False', 'Calibrate = True',
      '[UserGroupList[0]]', 'LoginName = "Operator"',
      '[UserGroupList[0].Members]', '%[0] = "jane"',
      '[UserGroupList[0].Privileges.Operate]', 'GrantAll = True',
    ].join('\r\n');
    const doc = usersFromIni(ini);
    expect(doc.flat).toBe(true);
    expect(doc.users.map((u) => [u.loginName, u.fullName, u.password, u.groups])).toEqual([['jane', 'Jane "J" Doe', 'ENCRYPTED', ['Operator']]]);
    expect(lookup(doc.users[0].privileges, 'Custom.Calibrate')?.value).toBe(true);
    expect(doc.groups.map((g) => [g.name, g.members])).toEqual([['Operator', ['jane']]]);
    expect(lookup(doc.groups[0].privileges, 'Operate.GrantAll')?.value).toBe(true);
    const text = usersToIni(doc);
    expect(text).not.toMatch(/\[Users/);
    const back = usersFromIni(text);
    expect(stripMeta({ u: back.users, g: back.groups })).toEqual(stripMeta({ u: doc.users, g: doc.groups }));
  });
});
