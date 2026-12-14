// The editor lanes' one write path: window.sq.doc.apply. Errors land in a small store the panes show,
// so a refused edit (run lock, name clash) is never silent.
import { create } from 'zustand';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';

interface EditStatus { error: string | null; at: number }
export const useEditStatus = create<EditStatus>(() => ({ error: null, at: 0 }));

export function reportError(message: string): void {
  useEditStatus.setState({ error: message, at: Date.now() });
}

export function clearError(): void {
  useEditStatus.setState({ error: null });
}

/** Applies ops as one undo entry. Resolves true on success. */
export async function applyOps(docId: string | null | undefined, ops: SeqEditOp[], label: string): Promise<boolean> {
  if (!docId || ops.length === 0) return false;
  if (typeof window === 'undefined' || !window.sq) { reportError('The editor is not connected.'); return false; }
  const r = await window.sq.doc.apply(docId, ops, label);
  if (!r.ok) { reportError(r.error ?? 'The edit could not be applied.'); return false; }
  clearError();
  return true;
}
