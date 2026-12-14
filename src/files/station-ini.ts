// Station files (Task 13): StationGlobals.ini, the station options INI, search directories and type palette
// list, read into a StationDoc and written back. TestStand keeps these in <TestStand Public>\Cfg. File and
// member names below are UNVERIFIED (Task 8) except StationGlobals and the search directory semantics
// (NI docs: Search_Directories.txt). INI and XML forms are read; binary ones go through Task 12.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StationDoc } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { decodeText, encodeUtf8Bom, exists, writeAtomic, type SaveOptions } from './fs-util';
import { iniToTrees, parseIni, treeToIni } from './ini/grammar';
import { convertBinary, defaultEnv, type ConvertEnv } from './tof1/convert';
import { isTof1, sniff } from './tof1/detect';
import { readTsPropertyFile } from './xml/propfile';
import { bool, get, make, setArrayElements, setScalar, text } from './xml/props';

export const STATION_FILES = {
  globals: 'StationGlobals.ini',
  options: 'TestExec.ini',
  searchDirs: 'SearchDirectories.cfg',
} as const;

export interface StationReadResult { station: StationDoc; warnings: string[]; found: string[] }

/** Reads one property file in any form and returns its root tree named `root`. */
export async function readPropertyTree(path: string, root: string, env?: ConvertEnv): Promise<{ tree: PropertyObject; warnings: string[] }> {
  const bytes = new Uint8Array(await readFile(path));
  const warnings: string[] = [];
  let text: string;
  if (isTof1(bytes)) {
    const c = await convertBinary(path, env ?? defaultEnv());
    warnings.push(...c.warnings);
    text = c.xml;
  } else text = decodeText(bytes);
  if (sniff(new TextEncoder().encode(text.slice(0, 64))) === 'xml') {
    const f = readTsPropertyFile(text, path);
    return { tree: { ...f.data, name: root }, warnings };
  }
  const trees = iniToTrees(parseIni(text), warnings);
  const tree = trees.get(root) ?? [...trees.values()][0] ?? container(root);
  return { tree: { ...tree, name: root }, warnings };
}

/** StationGlobals.ini text -> the StationGlobals container. */
export function stationGlobalsFromIni(text: string, warnings: string[] = []): PropertyObject {
  const trees = iniToTrees(parseIni(text), warnings);
  const t = trees.get('StationGlobals') ?? container('StationGlobals');
  return { ...t, name: 'StationGlobals' };
}

export function stationGlobalsToIni(globals: PropertyObject): string {
  return treeToIni({ ...globals, name: 'StationGlobals' });
}

function searchDirsFrom(tree: PropertyObject): StationDoc['searchDirectories'] {
  return (get(tree, 'Directories')?.elements ?? []).map((e) => {
    const ext = text(get(e, 'Extensions'));
    const d: StationDoc['searchDirectories'][number] = {
      path: text(get(e, 'Path')) ?? '',
      searchSubdirs: bool(get(e, 'SearchSubdirectories')) ?? false,
      enabled: bool(get(e, 'Enabled')) ?? true,
    };
    if (ext) d.extensions = ext.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    return d;
  });
}

function searchDirsTree(dirs: StationDoc['searchDirectories']): PropertyObject {
  const arr = make('Directories', 'Array');
  setArrayElements(arr, dirs.map((d) => {
    const e = make('', 'Container');
    setScalar(e, 'Path', 'String', d.path);
    setScalar(e, 'SearchSubdirectories', 'Boolean', d.searchSubdirs);
    setScalar(e, 'Enabled', 'Boolean', d.enabled);
    if (d.extensions?.length) setScalar(e, 'Extensions', 'String', d.extensions.join(';'));
    return e;
  }));
  return container('SearchDirectories', [arr]);
}

/** Reads a TestStand Cfg folder into a StationDoc. Missing files leave defaults. */
export async function readStation(cfgDir: string, env?: ConvertEnv): Promise<StationReadResult> {
  const warnings: string[] = [];
  const found: string[] = [];
  const station: StationDoc = { stationGlobals: container('StationGlobals'), options: container('StationOptions'), searchDirectories: [], typePalettes: [], modelPath: '' };
  const tryRead = async (file: string, root: string) => {
    const p = join(cfgDir, file);
    if (!(await exists(p))) return undefined;
    try {
      const r = await readPropertyTree(p, root, env);
      warnings.push(...r.warnings);
      found.push(p);
      return r.tree;
    } catch (e) {
      warnings.push(`${file}: ${(e as Error).message}`);
      return undefined;
    }
  };
  const g = await tryRead(STATION_FILES.globals, 'StationGlobals');
  if (g) station.stationGlobals = g;
  const o = await tryRead(STATION_FILES.options, 'StationOptions');
  if (o) {
    station.options = o;
    station.modelPath = text(get(o, 'StationModel')) ?? '';
    station.typePalettes = (get(o, 'TypePalettes')?.elements ?? []).map((e) => String(e.value ?? ''));
  }
  const s = await tryRead(STATION_FILES.searchDirs, 'SearchDirectories');
  if (s) station.searchDirectories = searchDirsFrom(s);
  return { station, warnings, found };
}

/** Writes the station's files as INI into a Cfg folder. */
export async function writeStation(cfgDir: string, station: StationDoc, opts: SaveOptions = {}): Promise<string[]> {
  const options: PropertyObject = structuredClone({ ...station.options, name: 'StationOptions' });
  setScalar(options, 'StationModel', 'String', station.modelPath);
  const pal = get(options, 'TypePalettes') ?? (() => { const a = make('TypePalettes', 'Array'); a.elementType = { kind: 'String' }; options.fields!.push(a); return a; })();
  pal.elementType = { kind: 'String' };
  setArrayElements(pal, station.typePalettes.map((t) => ({ name: '', kind: 'String', value: t, flags: 0 })));
  const files: [string, string][] = [
    [STATION_FILES.globals, stationGlobalsToIni(station.stationGlobals)],
    [STATION_FILES.options, treeToIni(options)],
    [STATION_FILES.searchDirs, treeToIni(searchDirsTree(station.searchDirectories))],
  ];
  const out: string[] = [];
  for (const [name, body] of files) {
    const p = join(cfgDir, name);
    await writeAtomic(p, encodeUtf8Bom(body), opts);
    out.push(p);
  }
  return out;
}
