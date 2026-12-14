import { USERS_IPC, type UsersApi } from '../shared/ipc/users';
import { invoke, listen } from './util';

export const usersApi: UsersApi = {
  state: () => invoke(USERS_IPC.state),
  login: (loginName, password) => invoke(USERS_IPC.login, loginName, password),
  logout: () => invoke(USERS_IPC.logout),
  has: (privilege) => invoke(USERS_IPC.has, privilege),
  file: () => invoke(USERS_IPC.file),
  apply: (edits) => invoke(USERS_IPC.apply, edits),
  importIni: (path) => invoke(USERS_IPC.importIni, path),
  exportIni: (path) => invoke(USERS_IPC.exportIni, path),
  onEvent: (cb) => listen(USERS_IPC.event, cb),
};
