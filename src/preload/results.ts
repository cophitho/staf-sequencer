// window.sq.results and window.sq.run (Tasks 48-51). See src/shared/ipc/results.ts.
import { RESULTS_IPC as C, RUN_IPC, type ResultsApi, type RunApi } from '../shared/ipc/results';
import { invoke, listen } from './util';

export const resultsApi: ResultsApi = {
  settings: () => invoke(C.settings),
  setProcessing: (s) => invoke(C.setProcessing, s),
  factories: () => invoke(C.factories),
  summaries: (instances) => invoke(C.summaries, instances),
  saveReport: (uuts, options, path) => invoke(C.saveReport, uuts, options, path),
  readReport: (path) => invoke(C.readReport, path),
  openPath: (path, reveal) => invoke(C.openPath, path, reveal),
  browse: (kind, title, extensions) => invoke(C.browse, kind, title, extensions),
  dbTest: (link) => invoke(C.dbTest, link),
  dbTables: (link) => invoke(C.dbTables, link),
  dbCreate: (link, options) => invoke(C.dbCreate, link, options),
  dbBrowse: (link, table, limit, offset) => invoke(C.dbBrowse, link, table, limit, offset),
  dbSql: (link, sql) => invoke(C.dbSql, link, sql),
  dbCsv: (link, source, path) => invoke(C.dbCsv, link, source, path),
  offlineStatus: () => invoke(C.offlineStatus),
  offlineSettings: (s) => invoke(C.offlineSettings, s),
  offlineStart: () => invoke(C.offlineStart),
  offlineStop: () => invoke(C.offlineStop),
  offlineProcess: (path) => invoke(C.offlineProcess, path),
  setRunning: (count) => invoke(C.setRunning, count),
  quitAnswer: (choice) => invoke(C.quitAnswer, choice),
  onQuitRequest: (cb) => listen(C.quitRequest, cb),
  onOutput: (cb) => listen(C.output, cb),
  onOfflineEvent: (cb) => listen(C.offlineEvent, cb),
  // Read once at preload time; the renderer cannot see process.env (sandbox).
  testHooks: process.env['SQ_TEST_HOOKS'] === '1',
};

export const runApi: RunApi = {
  info: () => invoke(RUN_IPC.info),
  start: (req) => invoke(RUN_IPC.start, req),
  control: (id, action, threadId) => invoke(RUN_IPC.control, id, action, threadId),
  send: (req) => invoke(RUN_IPC.send, req),
  onEvent: (cb) => listen(RUN_IPC.event, cb),
};
