import { EDITOR_IPC, type EditorApi } from '../shared/ipc/editor';
import { invoke, listen } from './util';

export const editorApi: EditorApi = {
  station: {
    get: () => invoke(EDITOR_IPC.stationGet),
    set: (doc) => invoke(EDITOR_IPC.stationSet, doc),
    onChange: (cb) => listen(EDITOR_IPC.stationEvent, cb),
    importCfg: () => invoke(EDITOR_IPC.stationImportCfg),
    exportCfg: () => invoke(EDITOR_IPC.stationExportCfg),
  },
  prefs: {
    get: () => invoke(EDITOR_IPC.prefsGet),
    set: (patch) => invoke(EDITOR_IPC.prefsSet, patch),
  },
  workspace: {
    get: () => invoke(EDITOR_IPC.workspaceGet),
    set: (doc, dirty) => invoke(EDITOR_IPC.workspaceSet, doc, dirty),
    open: () => invoke(EDITOR_IPC.workspaceOpen),
    saveAs: () => invoke(EDITOR_IPC.workspaceSaveAs),
  },
  pickFiles: (opts) => invoke(EDITOR_IPC.pickFiles, opts),
  pathStatus: (paths, baseDir) => invoke(EDITOR_IPC.pathStatus, paths, baseDir),
  findInFiles: (req) => invoke(EDITOR_IPC.findInFiles, req),
  reveal: (path) => invoke(EDITOR_IPC.reveal, path),
  copyText: (text) => invoke(EDITOR_IPC.copyText, text),
  exportItems: (data, defaultName) => invoke(EDITOR_IPC.exportItems, data, defaultName),
  importItems: () => invoke(EDITOR_IPC.importItems),
  modelInfo: (option, clientPath) => invoke(EDITOR_IPC.modelInfo, option, clientPath),
  openModelFile: (path) => invoke(EDITOR_IPC.openModelFile, path),
  listGacAssemblies: (refresh) => invoke(EDITOR_IPC.listGacAssemblies, refresh),
  inspectDotNet: (req) => invoke(EDITOR_IPC.inspectDotNet, req),
  inspectDotNetType: (req) => invoke(EDITOR_IPC.inspectDotNetType, req),
  inspectDll: (req) => invoke(EDITOR_IPC.inspectDll, req),
  inspectPython: (req) => invoke(EDITOR_IPC.inspectPython, req),
  inspectLabView: (req) => invoke(EDITOR_IPC.inspectLabView, req),
  listComServers: (refresh) => invoke(EDITOR_IPC.listComServers, refresh),
  inspectCom: (req) => invoke(EDITOR_IPC.inspectCom, req),
  featureCalls: {
    list: () => invoke(EDITOR_IPC.featureCallsList),
    save: (def) => invoke(EDITOR_IPC.featureCallsSave, def),
    delete: (id) => invoke(EDITOR_IPC.featureCallsDelete, id),
  },
  scaffoldPlugin: (req) => invoke(EDITOR_IPC.scaffoldPlugin, req),
  scaffoldFramework: (req) => invoke(EDITOR_IPC.scaffoldFramework, req),
};
