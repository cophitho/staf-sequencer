// Renderer mirror of SeqDocStore (Task 6): snapshots on open, immer patches after every edit.
// UI lanes read documents only from here and edit only through window.sq.doc.apply.
import { applyPatches, enablePatches } from 'immer';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { DocEvent, DocInfo } from '../../shared/ipc/doc';
import type { SequenceFileDoc, StepGroupName } from '../../shared/model/doc';

enablePatches();

export interface Selection { docId: string | null; sequence: string | null; group: StepGroupName; stepIds: string[] }

interface DocsState {
  infos: Record<string, DocInfo>;
  docs: Record<string, SequenceFileDoc>;
  order: string[];
  selection: Selection;
  select(sel: Partial<Selection>): void;
}

export const useDocs = create<DocsState>((set) => ({
  infos: {},
  docs: {},
  order: [],
  selection: { docId: null, sequence: null, group: 'Main', stepIds: [] },
  select: (sel) => set((s) => ({ selection: { ...s.selection, ...sel } })),
}));

function onEvent(e: DocEvent): void {
  useDocs.setState((s) => {
    switch (e.t) {
      case 'opened':
        return {
          infos: { ...s.infos, [e.info.docId]: e.info },
          docs: { ...s.docs, [e.info.docId]: e.doc },
          order: s.order.includes(e.info.docId) ? s.order : [...s.order, e.info.docId],
          selection: { docId: e.info.docId, sequence: e.doc.sequences[0]?.name ?? null, group: 'Main', stepIds: [] },
        };
      case 'patches': {
        const doc = s.docs[e.docId];
        if (!doc) return {};
        const info = s.infos[e.docId];
        return {
          docs: { ...s.docs, [e.docId]: applyPatches(doc, e.patches) },
          infos: info ? { ...s.infos, [e.docId]: { ...info, dirty: e.dirty } } : s.infos,
        };
      }
      case 'info':
        return { infos: { ...s.infos, [e.info.docId]: e.info } };
      case 'closed': {
        const { [e.docId]: _d, ...docs } = s.docs;
        const { [e.docId]: _i, ...infos } = s.infos;
        const order = s.order.filter((id) => id !== e.docId);
        const selection = s.selection.docId === e.docId ? { ...s.selection, docId: order[0] ?? null, stepIds: [] } : s.selection;
        return { docs, infos, order, selection };
      }
      default:
        return {};
    }
  });
}

let started = false;
export function startDocMirror(): void {
  if (started || typeof window === 'undefined' || !window.sq) return;
  started = true;
  window.sq.doc.onEvent(onEvent);
  void window.sq.doc.list().then(async (infos) => {
    for (const info of infos) onEvent({ t: 'opened', info, doc: await window.sq.doc.get(info.docId) });
  });
}

/** Current document and sequence, for panels. */
export function useCurrent() {
  // useShallow: the selector builds a new object each call; without it zustand 5 loops (React error 185, maximum update depth).
  return useDocs(useShallow((s) => {
    const docId = s.selection.docId;
    const doc = docId ? s.docs[docId] : undefined;
    const seq = doc?.sequences.find((q) => q.name === s.selection.sequence) ?? doc?.sequences[0];
    return { docId, doc, seq, selection: s.selection, info: docId ? s.infos[docId] : undefined };
  }));
}
