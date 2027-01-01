// Zustand store mirroring window.sq.mcp live server status and pending +/-/~ edits.
import { create } from 'zustand';
import type { McpServerStatus, PendingChange } from '../../shared/ipc/mcp';

interface McpStoreState {
  status: McpServerStatus | null;
  pending: PendingChange[];
  accept(id: string): Promise<void>;
  reject(id: string): Promise<void>;
  acceptAll(docId: string): Promise<void>;
  rejectAll(docId: string): Promise<void>;
}

export const useMcpStore = create<McpStoreState>((set) => ({
  status: null,
  pending: [],
  accept: async (id) => {
    const api = window.sq?.mcp;
    if (!api) return;
    const res = await api.acceptChange(id);
    set({ pending: res.pending });
  },
  reject: async (id) => {
    const api = window.sq?.mcp;
    if (!api) return;
    const res = await api.rejectChange(id);
    set({ pending: res.pending });
  },
  acceptAll: async (docId) => {
    const api = window.sq?.mcp;
    if (!api) return;
    const res = await api.acceptAll(docId);
    set({ pending: res.pending });
  },
  rejectAll: async (docId) => {
    const api = window.sq?.mcp;
    if (!api) return;
    const res = await api.rejectAll(docId);
    set({ pending: res.pending });
  },
}));

let hydrated = false;
export function initMcpStore(): void {
  if (hydrated || typeof window === 'undefined' || !window.sq?.mcp) return;
  hydrated = true;
  const api = window.sq.mcp;
  void api.status().then((status) => useMcpStore.setState({ status })).catch(() => undefined);
  void api.listPending().then((pending) => useMcpStore.setState({ pending })).catch(() => undefined);
  api.onStatus((status) => useMcpStore.setState({ status }));
  api.onPending((pending) => useMcpStore.setState({ pending }));
}

initMcpStore();
