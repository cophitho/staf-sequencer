// Workspaces (.tsw), projects (.tpj) and workspace options (.tso), Task 13. All three are TestStand property
// files: XML ones read here, binary ones through the Task 12 routes. The member layout (Projects, Path, Items,
// Name) is our probe's and UNVERIFIED until Task 8 saves a real workspace as XML (docs/format/probes.md).
// The raw trees are kept beside the WorkspaceDoc so a save changes only what the user changed.
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import type { WorkspaceDoc, WorkspaceItem } from '../shared/model/doc';
import { clone, type PropertyObject } from '../shared/model/property';
import { decodeText, encodeUtf8Bom, exists, writeAtomic, type SaveOptions } from './fs-util';
import { convertBinary, defaultEnv, type ConvertEnv } from './tof1/convert';
import { isTof1 } from './tof1/detect';
import { newTsPropertyFile, readTsPropertyFile, writeTsPropertyFile, type TsPropertyFile } from './xml/propfile';
import { get, make, setArrayElements, text } from './xml/props';

export interface WorkspaceFile {
  doc: WorkspaceDoc;
  /** Raw trees by absolute path: the .tsw and each .tpj that was read. */
  raw: Record<string, TsPropertyFile>;
  warnings: string[];
}

/** Reads any TestStand property file: XML directly, binary through the conversion routes. */
export async function loadTsFile(path: string, env?: ConvertEnv): Promise<{ file: TsPropertyFile; warnings: string[] }> {
  const bytes = new Uint8Array(await readFile(path));
  if (isTof1(bytes)) {
    const c = await convertBinary(path, env ?? defaultEnv());
    return { file: readTsPropertyFile(c.xml, path), warnings: c.warnings };
  }
  return { file: readTsPropertyFile(decodeText(bytes), path), warnings: [] };
}

// Paths in TestStand files are usually relative to the file and use backslashes.
const toAbs = (base: string, p: string) => {
  const n = p.replace(/\\/g, '/');
  return isAbsolute(n) || /^[A-Za-z]:\//.test(n) ? n : resolve(base, n);
};
const toRel = (base: string, abs: string, backslash: boolean) => {
  const r = relative(base, abs) || '.';
  return backslash ? r.replace(/\//g, '\\') : r;
};
const usesBackslash = (raw: TsPropertyFile) => JSON.stringify(raw.data).includes('\\\\');

// ---- items ----------------------------------------------------------------------------------------

const ITEM_ARRAYS = ['Items', 'Children', 'Files'];
const itemsArray = (c: PropertyObject | undefined) => ITEM_ARRAYS.map((n) => get(c, n)).find((a) => a?.kind === 'Array');

function readItems(arr: PropertyObject | undefined, base: string): WorkspaceItem[] {
  return (arr?.elements ?? []).flatMap((e): WorkspaceItem[] => {
    const sub = itemsArray(e);
    const path = text(get(e, 'Path'));
    if (path && !sub) return [{ kind: 'file', path: toAbs(base, path) }];
    if (sub || text(get(e, 'Name')) !== undefined || e.name) return [{ kind: 'folder', name: text(get(e, 'Name')) ?? e.name, items: readItems(sub, base) }];
    return [];
  });
}

function writeItems(arr: PropertyObject, items: WorkspaceItem[], base: string, backslash: boolean): void {
  const old = arr.elements ?? [];
  const used = new Set<PropertyObject>();
  const els = items.map((it) => {
    if (it.kind === 'file') {
      const prev = old.find((o) => !used.has(o) && !itemsArray(o) && text(get(o, 'Path')) !== undefined && toAbs(base, text(get(o, 'Path'))!) === it.path);
      if (prev) { used.add(prev); return prev; }
      const e = make('', 'Container');
      e.xml = { tag: 'File', attrs: [['name', '']] };
      e.fields!.push(make('Path', 'Path', toRel(base, it.path, backslash), 'PathValue'));
      return e;
    }
    const prev = old.find((o) => !used.has(o) && itemsArray(o) && (text(get(o, 'Name')) ?? o.name) === it.name);
    const e = prev ? clone(prev) : (() => {
      const n = make('', 'Container');
      n.xml = { tag: 'Folder', attrs: [['name', '']] };
      n.fields!.push(make('Name', 'String', it.name, 'Str'), make('Items', 'Array', undefined, 'Objs'));
      return n;
    })();
    if (prev) used.add(prev);
    const nameProp = get(e, 'Name');
    if (nameProp) nameProp.value = it.name; else e.name = it.name;
    writeItems(itemsArray(e)!, it.items, base, backslash);
    return e;
  });
  setArrayElements(arr, els);
}

// ---- workspace ------------------------------------------------------------------------------------

export async function readWorkspace(path: string, env?: ConvertEnv): Promise<WorkspaceFile> {
  const abs = resolve(path);
  const { file, warnings } = await loadTsFile(abs, env);
  const raw: Record<string, TsPropertyFile> = { [abs]: file };
  const base = dirname(abs);
  const projects: WorkspaceDoc['projects'] = [];
  for (const p of get(file.data, 'Projects')?.elements ?? []) {
    const rel = text(get(p, 'Path'));
    if (!rel) continue;
    const ppath = toAbs(base, rel);
    const name = text(get(p, 'Name')) || p.name || basename(ppath, extname(ppath));
    let items: WorkspaceItem[] = [];
    if (await exists(ppath)) {
      try {
        const pr = await loadTsFile(ppath, env);
        raw[ppath] = pr.file;
        warnings.push(...pr.warnings);
        items = readItems(itemsArray(pr.file.data), dirname(ppath));
      } catch (e) { warnings.push(`Project ${basename(ppath)} could not be read: ${(e as Error).message}`); }
    } else warnings.push(`Project ${basename(ppath)} is missing.`);
    projects.push({ path: ppath, name, items });
  }
  return { doc: { path: abs, projects }, raw, warnings };
}

/** Writes the workspace and every project in it. Files whose content did not change are left alone. */
export async function writeWorkspace(ws: WorkspaceFile, path = ws.doc.path, opts: SaveOptions = {}): Promise<string[]> {
  if (!path) throw new Error('Choose where to save the workspace.');
  const abs = resolve(path);
  const base = dirname(abs);
  const tsw = clone(ws.raw[ws.doc.path ?? ''] ?? ws.raw[abs] ?? newTsPropertyFile('Workspace', 'WorkspaceData'));
  const bs = usesBackslash(tsw);
  const arr = get(tsw.data, 'Projects') ?? (() => { const a = make('Projects', 'Array', undefined, 'Objs'); tsw.data.fields!.push(a); return a; })();
  const old = arr.elements ?? [];
  setArrayElements(arr, ws.doc.projects.map((p) => {
    const prev = old.find((o) => text(get(o, 'Path')) !== undefined && toAbs(base, text(get(o, 'Path'))!) === p.path);
    if (prev) return prev;
    const e = make('', 'Container');
    e.xml = { tag: 'Project', attrs: [['name', '']] };
    e.fields!.push(make('Path', 'Path', toRel(base, p.path, bs), 'PathValue'));
    return e;
  }));
  const written: string[] = [];
  const put = async (file: string, f: TsPropertyFile) => {
    const text = writeTsPropertyFile(f);
    if (await exists(file)) {
      const cur = decodeText(new Uint8Array(await readFile(file)));
      // Same content (line endings aside): leave the file alone.
      if (cur.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n') === text.replace(/\r\n/g, '\n')) return;
      if (isTof1(new Uint8Array(await readFile(file)))) throw new Error(`${basename(file)} is a TestStand binary file; save the workspace under a new name.`);
    }
    await writeAtomic(file, encodeUtf8Bom(text), opts);
    written.push(file);
  };
  await put(abs, tsw);
  for (const p of ws.doc.projects) {
    const prj = clone(ws.raw[p.path] ?? newTsPropertyFile('Project', 'ProjectData'));
    const pbase = dirname(p.path);
    const items = itemsArray(prj.data) ?? (() => { const a = make('Items', 'Array', undefined, 'Objs'); prj.data.fields!.push(a); return a; })();
    const before = readItems(items, pbase);
    if (JSON.stringify(before) !== JSON.stringify(p.items)) writeItems(items, p.items, pbase, usesBackslash(prj));
    await put(p.path, prj);
  }
  return written;
}

// ---- .tso -----------------------------------------------------------------------------------------

/** Workspace options (.tso): kept as a property tree, written back unchanged unless edited. */
export async function readWorkspaceOptions(path: string, env?: ConvertEnv): Promise<TsPropertyFile> {
  return (await loadTsFile(path, env)).file;
}
export async function writeWorkspaceOptions(f: TsPropertyFile, path: string, opts: SaveOptions = {}): Promise<void> {
  await writeAtomic(path, encodeUtf8Bom(writeTsPropertyFile(f)), opts);
}
