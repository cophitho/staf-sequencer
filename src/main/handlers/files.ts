// Files lane IPC (Tasks 12-14): workspaces, File Converter, station files, .tfseq. The open workspace's raw
// trees stay here in main so a save rewrites only what changed.
import { readFile, writeFile } from 'node:fs/promises';
import { dialog } from 'electron';
import { FILES_IPC, type ConvertRequest, type FilesError } from '../../shared/ipc/files';
import type { WorkspaceDoc } from '../../shared/model/doc';
import { convertFolder } from '../../files/converter';
import { decodeText } from '../../files/fs-util';
import { readStation, writeStation } from '../../files/station-ini';
import { parseTfseq, sequenceToTfseq, tfseqToSequence } from '../../files/tfseq';
import { routesFor, defaultEnv } from '../../files/tof1/convert';
import { translators } from '../../files/translators';
import { readWorkspace, writeWorkspace, type WorkspaceFile } from '../../files/workspace';
import type { MainServices } from '../services';

const fail = (e: unknown): FilesError => {
  const x = e as Error & { code?: string; routes?: FilesError['routes'] };
  const r: FilesError = { ok: false, error: x instanceof Error ? x.message : String(e) };
  if (x?.code) r.code = x.code;
  if (x?.routes) r.routes = x.routes;
  return r;
};

async function pick(s: MainServices, kind: 'open' | 'save' | 'folder', filters: Electron.FileFilter[] = [], defaultPath?: string): Promise<string[] | null> {
  const win = s.getWindow();
  if (kind === 'save') {
    const r = win ? await dialog.showSaveDialog(win, { filters, defaultPath }) : await dialog.showSaveDialog({ filters, defaultPath });
    return r.canceled || !r.filePath ? null : [r.filePath];
  }
  const props: Electron.OpenDialogOptions['properties'] = kind === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile'];
  const r = win ? await dialog.showOpenDialog(win, { properties: props, filters }) : await dialog.showOpenDialog({ properties: props, filters });
  return r.canceled || !r.filePaths.length ? null : r.filePaths;
}

const WS_FILTER = [{ name: 'Workspace Files', extensions: ['tsw'] }];
const TFSEQ_FILTER = [{ name: 'TestFlow Sequences', extensions: ['tfseq'] }];

export function registerFilesHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  let workspace: WorkspaceFile | null = null;

  ipc.handle(FILES_IPC.workspaceOpen, async (_e, path?: string) => {
    try {
      const p = path ?? (await pick(s, 'open', WS_FILTER))?.[0];
      if (!p) return null;
      workspace = await readWorkspace(p);
      return { ok: true, workspace: workspace.doc, warnings: workspace.warnings };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.workspaceGet, () => workspace?.doc ?? null);

  ipc.handle(FILES_IPC.workspaceSave, async (_e, doc?: WorkspaceDoc, path?: string) => {
    try {
      if (!workspace) workspace = { doc: doc ?? { path: null, projects: [] }, raw: {}, warnings: [] };
      if (doc) workspace.doc = doc;
      const target = path ?? workspace.doc.path ?? (await pick(s, 'save', WS_FILTER))?.[0];
      if (!target) return { ok: false, error: 'Choose where to save the workspace.' };
      const paths = await writeWorkspace(workspace, target);
      workspace = await readWorkspace(target);
      return { ok: true, paths };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.convert, async (e, req: ConvertRequest) => {
    try {
      const roots = req.paths?.length ? req.paths : await pick(s, 'folder');
      if (!roots) return null;
      const all = { ok: true as const, results: [] as Awaited<ReturnType<typeof convertFolder>>['results'], converted: 0, skipped: 0, failed: 0 };
      for (const root of roots) {
        const r = await convertFolder(root, { ...req, onProgress: (row) => e.sender.send(FILES_IPC.convertProgress, row) });
        all.results.push(...r.results);
        all.converted += r.converted; all.skipped += r.skipped; all.failed += r.failed;
      }
      return all;
    } catch (err) { return fail(err); }
  });

  ipc.handle(FILES_IPC.stationImport, async (_e, cfgDir?: string) => {
    try {
      const dir = cfgDir ?? (await pick(s, 'folder'))?.[0];
      if (!dir) return null;
      const r = await readStation(dir);
      if (!r.found.length) return { ok: false, error: 'No station files were found in that folder.' };
      // Only the parts the folder had replace the current station.
      const cur = s.station();
      const has = (n: string) => r.found.some((f) => f.endsWith(n));
      s.setStation({
        ...cur,
        stationGlobals: has('StationGlobals.ini') ? r.station.stationGlobals : cur.stationGlobals,
        options: has('TestExec.ini') ? r.station.options : cur.options,
        modelPath: has('TestExec.ini') && r.station.modelPath ? r.station.modelPath : cur.modelPath,
        typePalettes: has('TestExec.ini') && r.station.typePalettes.length ? r.station.typePalettes : cur.typePalettes,
        searchDirectories: has('SearchDirectories.cfg') ? r.station.searchDirectories : cur.searchDirectories,
      });
      return { ok: true, found: r.found, warnings: r.warnings };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.stationExport, async (_e, cfgDir?: string) => {
    try {
      const dir = cfgDir ?? (await pick(s, 'folder'))?.[0];
      if (!dir) return null;
      return { ok: true, paths: await writeStation(dir, s.station(), { backup: true }) };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.tfseqImport, async (_e, docId: string, path?: string) => {
    try {
      const p = path ?? (await pick(s, 'open', TFSEQ_FILTER))?.[0];
      if (!p) return null;
      const seq = tfseqToSequence(parseTfseq(decodeText(new Uint8Array(await readFile(p)))));
      const names = new Set(s.store.get(docId).sequences.map((q) => q.name));
      let name = seq.name, k = 2;
      while (names.has(name)) name = `${seq.name} ${k++}`;
      s.store.apply(docId, [{ op: 'addSequence', sequence: { ...seq, name } }], { label: `Import ${name}`, source: 'user' });
      return { ok: true, sequence: name };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.tfseqExport, async (_e, docId: string, sequence: string, path?: string) => {
    try {
      const seq = s.store.get(docId).sequences.find((q) => q.name === sequence);
      if (!seq) return { ok: false, error: `There is no sequence named ${sequence}.` };
      const slug = sequence.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sequence';
      const p = path ?? (await pick(s, 'save', TFSEQ_FILTER, `${slug}.tfseq`))?.[0];
      if (!p) return null;
      await writeFile(p, sequenceToTfseq(seq), 'utf8');
      return { ok: true, paths: [p] };
    } catch (e) { return fail(e); }
  });

  ipc.handle(FILES_IPC.binaryRoutes, async () => (await routesFor(defaultEnv())).map(({ id, available, label, detail }) => ({ id, available, label, detail })));

  ipc.handle(FILES_IPC.translators, () => translators().map(({ id, name, extensions }) => ({ id, name, extensions })));
}
