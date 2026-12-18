// Document IPC (Task 6): open, create, save, edit, undo. Files are read and written by src/files.
import { existsSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { app, dialog } from 'electron';
import { DOC_IPC, type DocEvent, type DocInfo } from '../../shared/ipc/doc';
import { newSequenceFile } from '../../shared/model/factory';
import { readSequenceFile, writeSequenceFile } from '../../files/index';
import type { MainServices } from '../services';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';

export function docInfo(s: MainServices, docId: string): DocInfo {
  const path = s.store.pathOf(docId);
  return { docId, path, name: path ? basename(path) : `SequenceFile${docId.replace(/\D/g, '')}.seq`, dirty: s.store.isDirty(docId), locked: s.store.isLocked(docId) };
}

const err = (e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

/** Opens a file into the store (also used by the agent, workspace and recovery). */
export async function openPath(s: MainServices, path: string): Promise<DocInfo> {
  const existing = s.store.ids().find((id) => s.store.pathOf(id) === path);
  if (existing) return docInfo(s, existing);
  const { doc } = await readSequenceFile(path);
  const docId = s.store.open({ ...doc, path }, path);
  const info = docInfo(s, docId);
  s.broadcast(DOC_IPC.event, { t: 'opened', info, doc: s.store.get(docId) } satisfies DocEvent);
  return info;
}

export async function saveDoc(s: MainServices, docId: string, path?: string): Promise<void> {
  const target = path ?? s.store.pathOf(docId);
  if (!target) throw new Error('Choose where to save this file.');
  await writeSequenceFile(s.store.get(docId), target);
  s.store.setPath(docId, target);
  s.store.markSaved(docId);
  s.broadcast(DOC_IPC.event, { t: 'info', info: docInfo(s, docId) } satisfies DocEvent);
}

export function registerDocHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  s.store.on((e) => {
    if (e.t === 'patches') s.broadcast(DOC_IPC.event, { t: 'patches', docId: e.docId, patches: e.patches, dirty: s.store.isDirty(e.docId) } satisfies DocEvent);
    else s.broadcast(DOC_IPC.event, e satisfies DocEvent);
  });
  ipc.handle(DOC_IPC.list, () => s.store.ids().map((id) => docInfo(s, id)));
  ipc.handle(DOC_IPC.get, (_e, docId: string) => s.store.get(docId));
  ipc.handle(DOC_IPC.create, () => {
    const docId = s.store.open(newSequenceFile(), null);
    const info = docInfo(s, docId);
    s.broadcast(DOC_IPC.event, { t: 'opened', info, doc: s.store.get(docId) } satisfies DocEvent);
    return info;
  });
  ipc.handle(DOC_IPC.open, async (_e, path: string) => {
    try { return await openPath(s, path); } catch (e) { return { error: (e as Error).message }; }
  });
  // Examples ship in resources/examples/sequences (packaged) or examples/sequences (from source).
  const examplesDir = () => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'examples', 'sequences');
  ipc.handle(DOC_IPC.examples, () => {
    const dir = examplesDir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.seq')).sort()
      .map((file) => ({ file, name: file.replace(/\.seq$/i, '').replace(/_/g, ' ') }));
  });
  ipc.handle(DOC_IPC.openExample, async (_e, file: string) => {
    const name = basename(String(file));
    const src = join(examplesDir(), name);
    if (!name.toLowerCase().endsWith('.seq') || !existsSync(src)) return { error: `No example named ${name}.` };
    try {
      const destDir = join(app.getPath('documents'), 'STAF Sequencer', 'Examples');
      mkdirSync(destDir, { recursive: true });
      const companions: Record<string, string[]> = {
        'Custom_Model_Client_Demo.seq': ['Custom_ProcessModel_Demo.seq'],
        'Result_Processing_Demo.seq': ['Custom_Result_Plugin_Demo.seq'],
      };
      for (const rel of companions[name] ?? []) {
        const cSrc = join(examplesDir(), rel);
        const cDest = join(destDir, rel);
        if (existsSync(cSrc) && !existsSync(cDest)) copyFileSync(cSrc, cDest);
      }
      const dest = join(destDir, name);
      if (!existsSync(dest)) copyFileSync(src, dest);
      return await openPath(s, dest);
    } catch (e) { return { error: (e as Error).message }; }
  });
  ipc.handle(DOC_IPC.openDialog, async () => {
    const win = s.getWindow();
    const r = await (win ? dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Sequence Files', extensions: ['seq'] }] }) : dialog.showOpenDialog({ properties: ['openFile'] }));
    if (r.canceled || !r.filePaths[0]) return null;
    try { return await openPath(s, r.filePaths[0]); } catch (e) { return { error: (e as Error).message }; }
  });
  ipc.handle(DOC_IPC.save, async (_e, docId: string) => {
    try {
      if (!s.store.pathOf(docId)) {
        const r = await dialog.showSaveDialog({ defaultPath: docInfo(s, docId).name, filters: [{ name: 'Sequence Files', extensions: ['seq'] }] });
        if (r.canceled || !r.filePath) return { ok: false };
        await saveDoc(s, docId, r.filePath);
      } else await saveDoc(s, docId);
      return { ok: true };
    } catch (e) { return err(e); }
  });
  ipc.handle(DOC_IPC.saveAs, async (_e, docId: string) => {
    try {
      const r = await dialog.showSaveDialog({ defaultPath: docInfo(s, docId).name, filters: [{ name: 'Sequence Files', extensions: ['seq'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      await saveDoc(s, docId, r.filePath);
      return { ok: true };
    } catch (e) { return err(e); }
  });
  ipc.handle(DOC_IPC.close, (_e, docId: string) => {
    s.store.close(docId);
    s.broadcast(DOC_IPC.event, { t: 'closed', docId } satisfies DocEvent);
    return { ok: true };
  });
  ipc.handle(DOC_IPC.apply, (_e, docId: string, ops: SeqEditOp[], label: string) => {
    try { s.store.apply(docId, ops, { label, source: 'user' }); return { ok: true }; } catch (e) { return err(e); }
  });
  ipc.handle(DOC_IPC.undo, (_e, docId: string) => { try { s.store.undo(docId); return { ok: true }; } catch (e) { return err(e); } });
  ipc.handle(DOC_IPC.redo, (_e, docId: string) => { try { s.store.redo(docId); return { ok: true }; } catch (e) { return err(e); } });
}
