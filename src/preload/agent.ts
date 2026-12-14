// The TestFlow Agent slice of window.sq (the add-on's window.ni, same calls and channels).
import { ipcRenderer } from 'electron';
import { AGENT_IPC, type AgentApi } from '../shared/ipc/agent';
import { invoke, listen } from './util';

export const agentApi: AgentApi = {
  hello: () => invoke(AGENT_IPC.hello),
  signIn: (email, password) => invoke(AGENT_IPC.signIn, String(email), String(password)),
  signOut: () => invoke(AGENT_IPC.signOut),
  signUp: () => invoke(AGENT_IPC.signUp),
  meter: () => invoke(AGENT_IPC.meter),
  send: (text) => invoke(AGENT_IPC.send, String(text)),
  stop: () => invoke(AGENT_IPC.stop),
  newChat: () => invoke(AGENT_IPC.newChat),
  confirm: (id, yes) => invoke(AGENT_IPC.confirm, String(id), !!yes),
  keepChange: () => invoke(AGENT_IPC.keep),
  undoChange: () => invoke(AGENT_IPC.undo),
  onChat: (cb) => listen(AGENT_IPC.chatEvent, cb),
  setView: (v) => ipcRenderer.send(AGENT_IPC.view, v),
  readSpec: (path) => invoke(AGENT_IPC.specRead, String(path)),
  propose: (rows) => invoke(AGENT_IPC.specPropose, rows),
  applyProposal: (tests) => invoke(AGENT_IPC.specApply, tests),
};
