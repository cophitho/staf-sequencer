// Main-process IPC handler module for the built-in Live MCP Server and per-change review store.
import { app } from 'electron';
import { Engine } from '../../engine/executor';
import { MCP_IPC, type McpStartOptions } from '../../shared/ipc/mcp';
import { McpReviewStore } from '../mcp-review';
import { StafMcpServer } from '../mcp-server';
import type { MainServices } from '../services';
import { agentHost } from './agent';

let reviewStore: McpReviewStore | null = null;
let mcpServer: StafMcpServer | null = null;

export function getMcpReviewStore(): McpReviewStore | null { return reviewStore; }
export function getMcpServer(): StafMcpServer | null { return mcpServer; }

export function registerMcpHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const review = new McpReviewStore(s.store);
  reviewStore = review;

  const server = new StafMcpServer({
    store: s.store,
    review,
    getActiveView: () => {
      const ids = s.store.ids();
      const view = agentHost()?.backend;
      const ctx = view ? { docId: ids[0] ?? null } : { docId: ids[0] ?? null };
      return ctx;
    },
    runSequence: async (docId, sequence) => {
      const doc = s.store.get(docId);
      const records: { stepName: string; status: string; simulated: boolean; reportText?: string }[] = [];
      const engine = new Engine({
        station: s.station(),
        emit: (e) => {
          if (e.t === 'stepFinished') {
            records.push({
              stepName: e.result.stepName,
              status: e.result.status,
              simulated: e.result.simulated,
              reportText: e.result.reportText,
            });
          }
        },
      });
      const ex = await engine.start({ t: 'start', file: doc, sequence, modelPath: null });
      const res = await ex.done;
      return {
        status: res.status,
        simulated: records.some((r) => r.simulated),
        stepCount: records.length,
        results: records,
      };
    },
    onStatusChange: (status) => s.broadcast(MCP_IPC.statusEvent, status),
  });
  mcpServer = server;

  review.onChange((items) => s.broadcast(MCP_IPC.pendingEvent, items));
  app.on('before-quit', () => { void server.stop(); });

  ipc.handle(MCP_IPC.status, () => server.getStatus());
  ipc.handle(MCP_IPC.start, async (_e, opts?: McpStartOptions) => {
    try {
      const status = await server.start(opts);
      return { ok: true, status };
    } catch (e) {
      return { ok: false, status: server.getStatus(), error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipc.handle(MCP_IPC.stop, () => server.stop());
  ipc.handle(MCP_IPC.listPending, (_e, docId?: string) => review.list(docId));
  ipc.handle(MCP_IPC.acceptChange, (_e, id: string) => ({
    ok: review.accept(String(id)),
    pending: review.list(),
  }));
  ipc.handle(MCP_IPC.rejectChange, (_e, id: string) => {
    const r = review.reject(String(id));
    return { ...r, pending: review.list() };
  });
  ipc.handle(MCP_IPC.acceptAll, (_e, docId: string) => ({
    ok: true,
    count: review.acceptAll(String(docId)),
    pending: review.list(),
  }));
  ipc.handle(MCP_IPC.rejectAll, (_e, docId: string) => ({
    ok: true,
    count: review.rejectAll(String(docId)),
    pending: review.list(),
  }));
}
