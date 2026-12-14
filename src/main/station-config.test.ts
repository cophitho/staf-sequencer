// Task 53: environments, localization, Tools menu.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Environment, envArgFromArgv, globalRoots, parseTsenv, writeTsenv } from './environments';
import { ENGLISH_PACK, StringResources, parseStringResources, resStrEnv, searchFolders, writeStringResources } from './localization';
import { ToolsMenu, exportToolsIni, importToolsIni, splitArgs } from './tools-menu';

const tmp = () => mkdtempSync(join(tmpdir(), 'sq-station-'));

describe('environments', () => {
  it('reads NI\'s example .tsenv, relative to the file', () => {
    const dir = tmp();
    const file = join(dir, 'Line1.tsenv');
    writeFileSync(file, '[TestStandPaths]\r\nCommonAppData = "EnvironmentRoot\\\\CommonAppData"\r\nLocalAppData = "EnvironmentRoot\\\\LocalAppData"\r\nPublic = "EnvironmentRoot\\\\TestStandPublic"\r\n');
    const g = globalRoots(join(dir, 'global'));
    const env = new Environment(g, file);
    expect(env.path('CommonAppData')).toBe(join(dir, 'EnvironmentRoot', 'CommonAppData'));
    expect(env.path('Config')).toBe(join(dir, 'EnvironmentRoot', 'CommonAppData', 'Cfg'));
    expect(env.path('Public')).toBe(join(dir, 'EnvironmentRoot', 'TestStandPublic'));
    expect(env.path('PublicComponents')).toBe(join(dir, 'EnvironmentRoot', 'TestStandPublic', 'Components'));
    // Not affected by the environment, and the Global* constants.
    expect(env.path('Bin')).toBe(g.Bin);
    expect(env.path('GlobalConfig')).toBe(join(g.CommonAppData, 'Cfg'));
    expect(env.usersFileDir()).toBe(g.CommonAppData);
    expect(env.environmentPath()).toBe(file);
    expect(env.statusField().text).toBe('Line1');
    expect(env.launchArgs()).toEqual(['--env', file]);
  });

  it('unset or empty keys map to the global location; no file is the global environment', () => {
    const dir = tmp();
    const file = join(dir, 'e.tsenv');
    writeFileSync(file, '[TestStandPaths]\nPublic = ""\nLocalAppData = "/abs/local"\n');
    const g = globalRoots(dir);
    const env = new Environment(g, file);
    expect(env.path('Public')).toBe(g.Public);
    expect(env.path('LocalAppData')).toBe('/abs/local');
    expect(env.path('CommonAppData')).toBe(g.CommonAppData);
    const global = new Environment(g);
    expect(global.environmentPath()).toBe('');
    expect(global.statusField().text).toBe('Global');
  });

  it('round-trips the file and reads the command-line switch', () => {
    expect(parseTsenv(writeTsenv({ Public: 'Root/Public', CommonAppData: 'C:/x y/App' }))).toEqual({ Public: 'Root/Public', CommonAppData: 'C:/x y/App' });
    expect(envArgFromArgv(['app', '--env', 'a.tsenv'])).toBe('a.tsenv');
    expect(envArgFromArgv(['app', '/env', ''])).toBe('');
    expect(envArgFromArgv(['app', '--env=b.tsenv'])).toBe('b.tsenv');
    expect(envArgFromArgv(['app'])).toBeNull();
  });
});

describe('localization', () => {
  it('parses the documented format: escapes and LineNNNN parts', () => {
    const t = parseStringResources('[ACME_CAT]\r\ntag1 = "a\\tb\\n\\x41\\\\\\""\r\ntag2 Line0002 = "second."\r\ntag2 Line0001 = "first, "\r\n');
    expect(t.get('ACME_CAT')!.get('tag1')).toBe('a\tb\nA\\"');
    expect(t.get('ACME_CAT')!.get('tag2')).toBe('first, second.');
    const long = 'x'.repeat(1200);
    const back = parseStringResources(writeStringResources(new Map([['C', new Map([['t', long]])]])));
    expect(back.get('C')!.get('t')).toBe(long);
    expect(writeStringResources(new Map([['C', new Map([['t', long]])]]))).toContain('t Line0003 =');
  });

  it('searches the six documented folders in order, then the built-in English pack', () => {
    const pub = tmp();
    const app = tmp();
    expect(searchFolders({ publicDir: pub, appDir: app }, 'German').map((p) => p.replace(pub, 'P').replace(app, 'A'))).toEqual([
      join('P', 'Components', 'Language', 'German'), join('P', 'Components', 'Language', 'English'), join('P', 'Components', 'Language'),
      join('A', 'Components', 'Language', 'German'), join('A', 'Components', 'Language', 'English'), join('A', 'Components', 'Language'),
    ]);
    const put = (base: string, sub: string, text: string) => { const d = join(base, 'Components', 'Language', sub); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'x.ini'), text); };
    put(app, 'German', '[TSQ_OI]\nLOGIN = "Anmelden (app)"\nLOGOUT = "Abmelden"\n');
    put(pub, 'German', '[TSQ_OI]\nLOGIN = "Anmelden"\n');
    put(pub, '', '[ACME]\nHELLO = "all languages"\n');
    const res = new StringResources({ publicDir: pub, appDir: app }, 'German');
    expect(res.get('TSQ_OI', 'LOGIN')).toBe('Anmelden');
    expect(res.get('TSQ_OI', 'LOGOUT')).toBe('Abmelden');
    expect(res.get('TSQ_OI', 'STOP')).toBe('Stop'); // built-in English pack
    expect(res.get('ACME', 'HELLO')).toBe('all languages');
    expect(res.get('ACME', 'MISSING', 'dflt')).toBe('dflt');
    expect(res.languages()).toEqual(['English', 'German']);
    expect(resStrEnv(res).resStr!('TSQ_OI', 'LOGIN')).toBe('Anmelden');
    expect(res.category('TSQ_OI').LOGIN).toBe('Anmelden');
  });

  it('the English pack parses and exports where translators look', () => {
    expect(parseStringResources(ENGLISH_PACK).get('TSQ_OI')!.get('LOGOUT')).toBe('Logout');
    const pub = tmp();
    const p = new StringResources({ publicDir: pub }).exportEnglishPack();
    expect(existsSync(p)).toBe(true);
  });
});

describe('Tools menu', () => {
  const items = () => [
    { id: 'a', type: 'command' as const, textExpr: '"Notepad"', command: '/usr/bin/true', arguments: '"one two" three', initialDirectory: '/tmp' },
    { id: 'b', type: 'submenu' as const, textExpr: '"More"', separatorBefore: true, items: [
      { id: 'c', type: 'sequence' as const, textExpr: '"Calibrate"', sequenceFile: '/x/cal.seq', sequence: 'Cal', enableExpr: 'False' },
      { id: 'd', type: 'sequence' as const, textExpr: '"Hidden"', sequenceFile: '/x/h.seq', sequence: 'H', hiddenExpr: 'True' },
    ] },
    { id: 'e', type: 'sequenceFile' as const, textExpr: '"Utilities"', sequenceFile: '/x/util.seq' },
  ];

  it('persists, evaluates expressions at run time and invokes items', async () => {
    const dir = tmp();
    const m = new ToolsMenu(join(dir, 'Cfg'), join(dir, 'Public'));
    m.setItems(items());
    const again = new ToolsMenu(join(dir, 'Cfg'), join(dir, 'Public'));
    expect(again.items().map((i) => i.id)).toEqual(['a', 'b', 'e']);
    const rt = await again.runtimeItems({ listSequences: () => ['Zero', 'Span'] });
    expect(rt.map((r) => r.text)).toEqual(['Notepad', 'More', 'Utilities']);
    expect(rt[1].separatorBefore).toBe(true);
    expect(rt[1].items!.map((r) => [r.text, r.enabled])).toEqual([['Calibrate', false]]);
    expect(rt[2].items!.map((r) => r.id)).toEqual(['e#Zero', 'e#Span']);
    const spawned: unknown[] = [];
    const ran: string[] = [];
    const deps = { spawnCommand: (c: string, a: string[], cwd?: string) => spawned.push([c, a, cwd]), runSequence: async (f: string, s: string) => { ran.push(`${f}:${s}`); } };
    await again.invoke('a', deps);
    expect(spawned).toEqual([['/usr/bin/true', ['one two', 'three'], '/tmp']]);
    await again.invoke('e#Span', deps);
    expect(ran).toEqual(['/x/util.seq:Span']);
    await expect(again.invoke('c', deps)).rejects.toThrow(/disabled/);
  });

  it('exports to an .ini, imports it back, and processes install/uninstall folders', () => {
    const text = exportToolsIni(items());
    const back = importToolsIni(text);
    const strip = (l: ReturnType<typeof items>[number][] | undefined): unknown => l?.map(({ id: _id, items: sub, ...rest }) => ({ ...rest, items: strip(sub as never) }));
    expect(strip(back as never)).toEqual(strip(items() as never));
    const dir = tmp();
    const m = new ToolsMenu(join(dir, 'Cfg'), join(dir, 'Public'));
    const inst = join(dir, 'Public', 'Setup', 'ToolMenusToInstall');
    const uninst = join(dir, 'Public', 'Setup', 'ToolMenusToUninstall');
    mkdirSync(inst, { recursive: true });
    mkdirSync(uninst, { recursive: true });
    writeFileSync(join(inst, 'acme.ini'), text);
    writeFileSync(join(uninst, 'old.ini'), exportToolsIni([items()[0]]));
    expect(m.processInstallFolders()).toEqual({ installed: 3, removed: 1 });
    expect(m.items().map((i) => i.textExpr)).toEqual(['"More"', '"Utilities"']);
    expect(readdirSync(inst)).toEqual([]);
    expect(readdirSync(uninst)).toEqual([]);
  });

  it('splits arguments with quotes', () => {
    expect(splitArgs('/env "C:\\My Env\\a.tsenv" -x')).toEqual(['/env', 'C:\\My Env\\a.tsenv', '-x']);
  });
});

describe('Tools menu expressions through StationCore', () => {
  it('evaluates text, enable and ResStr with the expression engine', async () => {
    const { StationCore } = await import('./station-core');
    const { UserManager } = await import('./users');
    const { SeqDocStore } = await import('../shared/store/doc-store');
    const dataDir = tmp();
    const users = new UserManager(dataDir);
    const core = new StationCore({ dataDir, store: new SeqDocStore(), users });
    core.tools.setItems([
      { id: 'a', type: 'command', textExpr: '"Run " + "Checks"', enableExpr: 'CurrentUserHasPrivilege("Configure.EditUsers")', command: 'true' },
      { id: 'b', type: 'command', textExpr: 'ResStr("TSQ_NOPE", "MISSING", "Fallback text")', command: 'true' },
    ]);
    let items = await core.tools.runtimeItems(core.toolsDeps());
    expect(items.map((i) => [i.text, i.enabled])).toEqual([['Run Checks', false], ['Fallback text', true]]);
    expect((await users.login('administrator', '')).ok).toBe(true);
    items = await core.tools.runtimeItems(core.toolsDeps());
    expect(items[0].enabled).toBe(true);
  });
});
