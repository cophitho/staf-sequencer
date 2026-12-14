import { DOC_IPC, type DocApi } from '../shared/ipc/doc';
import { invoke, listen } from './util';

export const docApi: DocApi = {
  list: () => invoke(DOC_IPC.list),
  get: (docId) => invoke(DOC_IPC.get, docId),
  create: () => invoke(DOC_IPC.create),
  open: (path) => invoke(DOC_IPC.open, path),
  openDialog: () => invoke(DOC_IPC.openDialog),
  examples: () => invoke(DOC_IPC.examples),
  openExample: (file) => invoke(DOC_IPC.openExample, String(file)),
  save: (docId) => invoke(DOC_IPC.save, docId),
  saveAs: (docId) => invoke(DOC_IPC.saveAs, docId),
  close: (docId, force) => invoke(DOC_IPC.close, docId, force),
  apply: (docId, ops, label) => invoke(DOC_IPC.apply, docId, ops, label),
  undo: (docId) => invoke(DOC_IPC.undo, docId),
  redo: (docId) => invoke(DOC_IPC.redo, docId),
  onEvent: (cb) => listen(DOC_IPC.event, cb),
};
