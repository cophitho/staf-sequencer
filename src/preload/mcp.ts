// Preload bridge slice for window.sq.mcp (Live MCP Server + pending +/- change review).
import { ipcRenderer } from 'electron';
import { MCP_IPC, type McpApi, type McpServerStatus, type McpStartOptions, type PendingChange } from '../shared/ipc/mcp';

export const mcpApi: McpApi = {
  status: () => ipcRenderer.invoke(MCP_IPC.status) as Promise<McpServerStatus>,
  start: (opts?: McpStartOptions) => ipcRenderer.invoke(MCP_IPC.start, opts) as Promise<{ ok: boolean; status: McpServerStatus; error?: string }>,
  stop: () => ipcRenderer.invoke(MCP_IPC.stop) as Promise<McpServerStatus>,
  listPending: (docId?: string) => ipcRenderer.invoke(MCP_IPC.listPending, docId) as Promise<PendingChange[]>,
  acceptChange: (id: string) => ipcRenderer.invoke(MCP_IPC.acceptChange, id) as Promise<{ ok: boolean; pending: PendingChange[] }>,
  rejectChange: (id: string) => ipcRenderer.invoke(MCP_IPC.rejectChange, id) as Promise<{ ok: boolean; error?: string; pending: PendingChange[] }>,
  acceptAll: (docId: string) => ipcRenderer.invoke(MCP_IPC.acceptAll, docId) as Promise<{ ok: boolean; count: number; pending: PendingChange[] }>,
  rejectAll: (docId: string) => ipcRenderer.invoke(MCP_IPC.rejectAll, docId) as Promise<{ ok: boolean; count: number; pending: PendingChange[] }>,
  onStatus: (cb: (s: McpServerStatus) => void) => {
    const h = (_e: unknown, s: McpServerStatus) => cb(s);
    ipcRenderer.on(MCP_IPC.statusEvent, h);
    return () => ipcRenderer.removeListener(MCP_IPC.statusEvent, h);
  },
  onPending: (cb: (items: PendingChange[]) => void) => {
    const h = (_e: unknown, items: PendingChange[]) => cb(items);
    ipcRenderer.on(MCP_IPC.pendingEvent, h);
    return () => ipcRenderer.removeListener(MCP_IPC.pendingEvent, h);
  },
};
