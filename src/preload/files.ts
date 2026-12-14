import { FILES_IPC, type FilesApi } from '../shared/ipc/files';
import { invoke, listen } from './util';

export const filesApi: FilesApi = {
  workspaceOpen: (path) => invoke(FILES_IPC.workspaceOpen, path),
  workspaceGet: () => invoke(FILES_IPC.workspaceGet),
  workspaceSave: (workspace, path) => invoke(FILES_IPC.workspaceSave, workspace, path),
  convert: (req) => invoke(FILES_IPC.convert, req),
  onConvertProgress: (cb) => listen(FILES_IPC.convertProgress, cb),
  stationImport: (cfgDir) => invoke(FILES_IPC.stationImport, cfgDir),
  stationExport: (cfgDir) => invoke(FILES_IPC.stationExport, cfgDir),
  tfseqImport: (docId, path) => invoke(FILES_IPC.tfseqImport, docId, path),
  tfseqExport: (docId, sequence, path) => invoke(FILES_IPC.tfseqExport, docId, sequence, path),
  binaryRoutes: () => invoke(FILES_IPC.binaryRoutes),
  translators: () => invoke(FILES_IPC.translators),
};
