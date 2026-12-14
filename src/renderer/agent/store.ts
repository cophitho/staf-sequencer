// The agent pane's state, outside React so the chat survives the pane being hidden or moved in the dock.
// The add-on kept it in the DOM (ui/app.js); the events and their handling are the same.
import { create } from 'zustand';
import type { AgentChatEvent, AgentHello } from '../../shared/ipc/agent';

export type Entry =
  | { id: number; kind: 'u'; text: string }
  | { id: number; kind: 'a'; text: string }
  | { id: number; kind: 'tool'; name: string; input: Record<string, unknown> }
  | { id: number; kind: 'error'; text: string }
  | { id: number; kind: 'fine'; text: string }
  | { id: number; kind: 'confirm'; ask: string; title: string; detail: string; yes: string; no: string; settled?: string }
  | { id: number; kind: 'change'; changeId: string; edits: string[]; settled?: string; note?: string; pending?: boolean };

interface AgentState {
  hello: AgentHello | null;
  signedIn: boolean;
  meter: { label: string; cls: '' | 'warn' | 'out' };
  busy: boolean;
  status: string;
  log: Entry[];
  /** The id of the assistant entry text-deltas go into, or null to start a new one. */
  streaming: number | null;
}

let seq = 0;
export const useAgent = create<AgentState>(() => ({
  hello: null,
  signedIn: false,
  meter: { label: 'AI –', cls: '' },
  busy: false,
  status: '',
  log: [],
  streaming: null,
}));

// Omit over each member of the union, so every entry kind keeps its own fields.
type NewEntry = Entry extends infer E ? (E extends Entry ? Omit<E, 'id'> : never) : never;
const push = (e: NewEntry) => useAgent.setState((s) => ({ log: [...s.log, { ...e, id: ++seq } as Entry] }));
export const patch = (id: number, p: Partial<Entry>) => useAgent.setState((s) => ({ log: s.log.map((e) => (e.id === id ? ({ ...e, ...p } as Entry) : e)) }));

export function addUser(text: string): void {
  push({ kind: 'u', text });
  useAgent.setState({ streaming: null });
}
export function addError(text: string): void { push({ kind: 'error', text }); }
export function setBusy(busy: boolean): void { useAgent.setState({ busy, status: busy ? 'Working…' : '' }); }
export function clearLog(): void { useAgent.setState({ log: [], streaming: null }); }

export async function refreshMeter(): Promise<void> {
  try {
    const m = await window.sq.agent.meter();
    useAgent.setState({ meter: { label: m.label, cls: m.state === 'out' ? 'out' : m.state === 'warn80' || m.state === 'warn95' ? 'warn' : '' } });
  } catch {
    // the meter is information only
  }
}

/** One harness event, as the add-on pane's onChat handled it. */
export function onChat(ev: AgentChatEvent): void {
  const s = useAgent.getState();
  switch (ev.type) {
    case 'message-start':
      useAgent.setState({ streaming: null });
      return;
    case 'text-delta': {
      const cur = s.streaming !== null ? s.log.find((e) => e.id === s.streaming && e.kind === 'a') : undefined;
      if (cur && cur.kind === 'a') patch(cur.id, { text: cur.text + ev.text });
      else {
        push({ kind: 'a', text: ev.text });
        useAgent.setState({ streaming: seq });
      }
      return;
    }
    case 'assistant-text': {
      const cur = s.streaming !== null ? s.log.find((e) => e.id === s.streaming) : undefined;
      if (cur) patch(cur.id, { text: ev.text });
      else push({ kind: 'a', text: ev.text });
      useAgent.setState({ streaming: null });
      return;
    }
    case 'tool':
      useAgent.setState({ streaming: null });
      push({ kind: 'tool', name: ev.name, input: ev.input ?? {} });
      return;
    case 'confirm':
      useAgent.setState({ streaming: null });
      push({ kind: 'confirm', ask: ev.id, title: ev.title, detail: ev.detail, yes: ev.yes || 'Yes', no: ev.no || 'No' });
      return;
    case 'change':
      push({ kind: 'change', changeId: ev.changeId, edits: ev.edits });
      return;
    case 'change-closed': {
      const card = s.log.find((e) => e.kind === 'change' && e.changeId === ev.changeId && !e.settled);
      if (card) patch(card.id, { settled: 'Kept' });
      return;
    }
    case 'status':
      useAgent.setState({ status: ev.text });
      return;
    case 'error':
      push({ kind: 'error', text: ev.message });
      return;
    case 'stopped':
      push({ kind: 'fine', text: 'Stopped.' });
      return;
    case 'done':
      useAgent.setState({ streaming: null });
      setBusy(false);
      void refreshMeter();
      return;
    default:
      return;
  }
}

let started = false;
/** Subscribes to the harness's events once, for the life of the window. */
export function startAgent(): void {
  if (started || typeof window === 'undefined' || !window.sq?.agent) return;
  started = true;
  window.sq.agent.onChat(onChat);
  // e2e only (SQ_TEST_HOOKS=1): a signed-in chat with a question in flight, without a TestFlow account
  // (the layout parity check, frame 03). Harness events still arrive through onChat.
  if (window.sq.results?.testHooks) {
    (window as unknown as { __sqAgent: unknown }).__sqAgent = {
      signIn: () => useAgent.setState({ signedIn: true }),
      ask: (text: string) => { addUser(text); setBusy(true); },
      chat: (ev: AgentChatEvent) => onChat(ev),
    };
  }
  void window.sq.agent.hello().then((h) => {
    useAgent.setState({ hello: h, signedIn: !!h.auth.signedIn });
    if (h.auth.signedIn) void refreshMeter();
  });
}
