// The current document, sequence and selected step, as the editor panes see them.
import { useMemo } from 'react';
import type { StepDoc, StepGroupName } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { useShallow } from 'zustand/react/shallow';
import { useDocs } from '../store/docs';
import { useStation } from '../variables/stationStore';
import type { ExprScope } from './exprContext';

const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';

/** useCurrent() with a shallow-stable result: zustand 5 loops on selectors that build a new object. */
export function useCur() {
  const { docId, doc, info, selection } = useDocs(useShallow((s) => {
    const docId = s.selection.docId;
    return { docId, doc: docId ? s.docs[docId] : undefined, info: docId ? s.infos[docId] : undefined, selection: s.selection };
  }));
  const seq = doc?.sequences.find((q) => q.name === selection.sequence) ?? doc?.sequences[0];
  return { docId, doc, seq, info, selection };
}

/** The steps the Steps grid has selected, in document order, with their groups. */
export function useSelectedSteps(): { step: StepDoc; group: StepGroupName }[] {
  const { seq, selection } = useCur();
  return useMemo(() => {
    if (!seq) return [];
    const ids = new Set(selection.stepIds);
    const out: { step: StepDoc; group: StepGroupName }[] = [];
    for (const g of STEP_GROUPS) for (const s of seq[groupKey(g)]) if (ids.has(s.id)) out.push({ step: s, group: g });
    return out;
  }, [seq, selection.stepIds]);
}

export function useExprScope(): ExprScope {
  const { doc, seq, info } = useCur();
  const sel = useSelectedSteps();
  const stationGlobals = useStation((s) => s.station.stationGlobals);
  return useMemo(() => ({ doc, seq, step: sel[0]?.step, stationGlobals, fileName: info?.name }), [doc, seq, sel, stationGlobals, info?.name]);
}

/** Every open document, for Find in Files, Smart Rename and the hierarchy. */
export function useOpenFiles() {
  const docs = useDocs((s) => s.docs);
  const infos = useDocs((s) => s.infos);
  const order = useDocs((s) => s.order);
  return useMemo(() => order.filter((id) => docs[id]).map((id) => ({ docId: id, path: infos[id]?.path ?? null, name: infos[id]?.name ?? id, doc: docs[id] })), [docs, infos, order]);
}

export function openFilesNow() {
  const s = useDocs.getState();
  return s.order.filter((id) => s.docs[id]).map((id) => ({ docId: id, path: s.infos[id]?.path ?? null, name: s.infos[id]?.name ?? id, doc: s.docs[id] }));
}
