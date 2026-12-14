// Environments (Task 53), following NI's "Defining an Environment", "Environment Behavior", "Choosing an
// Environment" and "Changing Environments" (NI docs: station/). A .tsenv INI file relocates the Public,
// CommonAppData (and with it Cfg) and LocalAppData folders. The users file never moves: every environment
// shares the global one. No electron import, so tests and the API server use it directly.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { escapeIni, unquote } from '../shared/users/users-ini';

export type EnvKey = 'CommonAppData' | 'LocalAppData' | 'Public';
export const ENV_KEYS: EnvKey[] = ['CommonAppData', 'LocalAppData', 'Public'];

/** Contents of a .tsenv file. A missing or empty key means "use the global location". */
export type EnvSettings = Partial<Record<EnvKey, string>>;

/** Engine.GetTestStandPath constants, under our names (TestStandPath_* in NI's docs). */
export type SqPathKind =
  | 'Bin' | 'CommonAppData' | 'Config' | 'LocalAppData' | 'Public' | 'PublicComponents' | 'Temp'
  | 'GlobalConfig' | 'GlobalPublic' | 'GlobalCommonAppData' | 'GlobalLocalAppData';

export interface GlobalRoots { CommonAppData: string; LocalAppData: string; Public: string; Bin: string; Temp: string }

/**
 * Where the global environment lives for Test Sequencer. Everything sits under the data folder so a test run
 * (SQ_USER_DATA) is isolated: Cfg under CommonAppData, as TestStand's <TestStand Application Data>\Cfg.
 */
export function globalRoots(dataDir: string, bin = dataDir, temp = join(dataDir, 'Temp')): GlobalRoots {
  return { CommonAppData: dataDir, LocalAppData: join(dataDir, 'Local'), Public: join(dataDir, 'Public'), Bin: bin, Temp: temp };
}

/** Reads the [TestStandPaths] section. Values are quoted with INI escapes; "\\" separators become ours. */
export function parseTsenv(text: string): EnvSettings {
  const out: EnvSettings = {};
  let inPaths = false;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith(';')) continue;
    const sec = /^\[(.*)\]$/.exec(t);
    if (sec) { inPaths = sec[1].trim().toLowerCase() === 'teststandpaths'; continue; }
    if (!inPaths) continue;
    const eq = t.indexOf('=');
    if (eq < 0) continue;
    const key = ENV_KEYS.find((k) => k.toLowerCase() === t.slice(0, eq).trim().toLowerCase());
    if (!key) continue;
    const v = unquote(t.slice(eq + 1)).replace(/\\/g, '/');
    if (v) out[key] = v;
  }
  return out;
}

/** Writes a .tsenv the way NI's example shows (quoted, "\\" escaped). Relative paths stay relative. */
export function writeTsenv(env: EnvSettings): string {
  const lines = ['[TestStandPaths]'];
  for (const k of ENV_KEYS) if (env[k]) lines.push(`${k} = "${escapeIni(env[k]!.replace(/\//g, '\\'))}"`);
  return lines.join('\r\n') + '\r\n';
}

/** "--env <file>", "--env=<file>" or NI's "/env <file>". An empty value selects the global environment. */
export function envArgFromArgv(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--env' || a.toLowerCase() === '/env') return argv[i + 1] ?? '';
    if (a.startsWith('--env=')) return a.slice(6);
  }
  return null;
}

export class Environment {
  /** Absolute .tsenv path, or '' for the global environment. */
  readonly file: string;
  readonly settings: EnvSettings;

  constructor(readonly global: GlobalRoots, envFile: string | null = null) {
    this.file = envFile ? resolve(envFile) : '';
    if (this.file && !existsSync(this.file)) throw new Error(`Environment file not found: ${this.file}`);
    this.settings = this.file ? parseTsenv(readFileSync(this.file, 'utf8')) : {};
  }

  /** Engine.GetEnvironmentPath: the .tsenv path, or '' in the global environment. */
  environmentPath(): string { return this.file; }

  private dir(key: EnvKey): string {
    const v = this.settings[key];
    if (!v) return this.global[key];
    return isAbsolute(v) ? v : resolve(dirname(this.file), v);
  }

  /** Engine.GetTestStandPath, with the environment applied as NI's Environment Behavior table says. */
  path(kind: SqPathKind): string {
    switch (kind) {
      case 'Bin': return this.global.Bin;
      case 'Temp': return this.global.Temp;
      case 'CommonAppData': return this.dir('CommonAppData');
      case 'Config': return join(this.dir('CommonAppData'), 'Cfg');
      case 'LocalAppData': return this.dir('LocalAppData');
      case 'Public': return this.dir('Public');
      case 'PublicComponents': return join(this.dir('Public'), 'Components');
      case 'GlobalConfig': return join(this.global.CommonAppData, 'Cfg');
      case 'GlobalPublic': return this.global.Public;
      case 'GlobalCommonAppData': return this.global.CommonAppData;
      case 'GlobalLocalAppData': return this.global.LocalAppData;
    }
  }

  /** The users file is global in every environment (NI "General Environment Limitations"). */
  usersFileDir(): string { return this.global.CommonAppData; }

  /** The built-in search directories the environment moves ("TestStand Public", "Public Components"). */
  searchDirectories(): { name: string; path: string }[] {
    return [
      { name: 'Test Sequencer Public', path: this.path('Public') },
      { name: 'Test Sequencer Public Components', path: this.path('PublicComponents') },
    ];
  }

  /** The status bar Environment field: "Global", or the environment file's name. */
  statusField(): { text: string; path: string; tooltip: string } {
    if (!this.file) return { text: 'Global', path: '', tooltip: 'Global environment' };
    return { text: basename(this.file, extname(this.file)), path: this.file, tooltip: this.file };
  }

  /** Arguments that launch another Test Sequencer process in this same environment (Tools menu, OIs). */
  launchArgs(): string[] { return this.file ? ['--env', this.file] : []; }
}

/** Validates a .tsenv before Set Engine Environment: every custom folder must be creatable or exist. */
export function describeEnvironment(envFile: string, global: GlobalRoots): { settings: EnvSettings; resolved: Record<EnvKey, string>; problems: string[] } {
  const env = new Environment(global, envFile);
  const resolved = { CommonAppData: env.path('CommonAppData'), LocalAppData: env.path('LocalAppData'), Public: env.path('Public') };
  const problems: string[] = [];
  for (const k of ENV_KEYS) {
    const p = resolved[k];
    if (env.settings[k] && existsSync(p) === false && !existsSync(dirname(p))) problems.push(`${k} folder's parent does not exist: ${dirname(p)}${sep}`);
  }
  return { settings: env.settings, resolved, problems };
}
