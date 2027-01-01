// SeqDocStore: the authoritative open sequence files, with undo, redo, agent change groups, dirty state and the run lock (Task 6).
import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { OpError, applyOpDraft } from '../ops/apply';
import type { SeqEditOp } from '../ops/seq-edit-op';
import type { SequenceFileDoc } from '../model/doc';

enablePatches();

export type { Patch };

export interface ApplyMeta { label: string; source: 'user' | 'agent'; group?: string }
export type StoreEvent =
  | { t: 'patches'; docId: string; patches: Patch[] }
  | { t: 'group-closed'; docId: string; group: string; kept: boolean; labels: string[] };

interface UndoEntry {
  seq: number;
  patches: Patch[];
  inversePatches: Patch[];
  label: string;
  source: 'user' | 'agent';
  group?: string;
}

interface OpenDoc {
  doc: SequenceFileDoc;
  path: string | null;
  undo: UndoEntry[];
  redo: UndoEntry[];
  savedSeq: number;
  locked: boolean;
  lockReason?: string;
  group: string | null;
}

const LOCKED_MESSAGE = 'Stop the run to edit this sequence file.';

export class SeqDocStore {
  private docs = new Map<string, OpenDoc>();
  private listeners = new Set<(e: StoreEvent) => void>();
  private nextDoc = 0;
  private nextSeq = 0;

  open(doc: SequenceFileDoc, path: string | null): string {
    const docId = `sf${++this.nextDoc}`;
    this.docs.set(docId, { doc, path, undo: [], redo: [], savedSeq: 0, locked: false, group: null });
    return docId;
  }

  close(docId: string): void {
    this.docs.delete(docId);
  }

  /** Ids of every open sequence file, in opening order. */
  ids(): string[] {
    return [...this.docs.keys()];
  }

  get(docId: string): SequenceFileDoc {
    return this.entry(docId).doc;
  }

  pathOf(docId: string): string | null {
    return this.entry(docId).path;
  }

  setPath(docId: string, path: string): void {
    this.entry(docId).path = path;
  }

  /** Applies the ops atomically as one undo entry. */
  apply(docId: string, ops: SeqEditOp[], meta: ApplyMeta): void {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    if (meta.source === 'user' && e.group !== null) this.closeGroup(docId, e.group, true);
    if (meta.source === 'agent' && meta.group !== undefined && e.group !== meta.group) {
      if (e.group !== null) this.closeGroup(docId, e.group, true);
      e.group = meta.group;
    }
    const [next, patches, inversePatches] = produceWithPatches(e.doc, (draft) => {
      for (const op of ops) applyOpDraft(draft, op);
    });
    if (patches.length === 0) return;
    e.doc = next;
    e.undo.push({ seq: ++this.nextSeq, patches, inversePatches, label: meta.label, source: meta.source, group: meta.group });
    e.redo = [];
    this.emit({ t: 'patches', docId, patches });
  }

  /** Replaces an open document atomically (e.g. from 2-way Diff & Merge) with full Undo/Redo support. */
  replaceDocument(docId: string, nextDoc: SequenceFileDoc, label = 'Merge from diff'): void {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    if (e.group !== null) this.closeGroup(docId, e.group, true);
    const [next, patches, inversePatches] = produceWithPatches(e.doc, () => nextDoc);
    if (patches.length === 0) return;
    e.doc = next;
    e.undo.push({ seq: ++this.nextSeq, patches, inversePatches, label, source: 'user' });
    e.redo = [];
    this.emit({ t: 'patches', docId, patches });
  }

  undo(docId: string): boolean {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    const u = e.undo.pop();
    if (!u) return false;
    e.doc = applyPatches(e.doc, u.inversePatches);
    e.redo.push(u);
    this.emit({ t: 'patches', docId, patches: u.inversePatches });
    return true;
  }

  redo(docId: string): boolean {
    const e = this.entry(docId);
    if (e.locked) throw new OpError(LOCKED_MESSAGE);
    const u = e.redo.pop();
    if (!u) return false;
    e.doc = applyPatches(e.doc, u.patches);
    e.undo.push(u);
    this.emit({ t: 'patches', docId, patches: u.patches });
    return true;
  }

  beginGroup(docId: string, group: string): void {
    const e = this.entry(docId);
    if (e.group !== null && e.group !== group) this.closeGroup(docId, e.group, true);
    e.group = group;
  }

  /**
   * Closes the open agent group. keep=true leaves its edits in place (each still undoable on its own);
   * keep=false reverts every edit in the group. Returns the group's edit labels, oldest first.
   */
  closeGroup(docId: string, group: string, keep: boolean): string[] {
    const e = this.entry(docId);
    if (e.group !== group) return [];
    e.group = null;
    let labels: string[];
    if (keep) {
      labels = e.undo.filter((u) => u.group === group).map((u) => u.label);
    } else {
      const reverted: string[] = [];
      while (e.undo.length && e.undo[e.undo.length - 1].group === group) {
        const u = e.undo.pop()!;
        e.doc = applyPatches(e.doc, u.inversePatches);
        reverted.unshift(u.label);
        this.emit({ t: 'patches', docId, patches: u.inversePatches });
      }
      e.redo = e.redo.filter((u) => u.group !== group);
      labels = reverted;
    }
    this.emit({ t: 'group-closed', docId, group, kept: keep, labels });
    return labels;
  }

  openGroup(docId: string): string | null {
    return this.entry(docId).group;
  }

  isDirty(docId: string): boolean {
    const e = this.entry(docId);
    return this.topSeq(e) !== e.savedSeq;
  }

  markSaved(docId: string): void {
    const e = this.entry(docId);
    e.savedSeq = this.topSeq(e);
  }

  /** Marks a doc unsaved with no edit to undo (a recovered copy). The next save clears it. */
  markDirty(docId: string): void {
    this.entry(docId).savedSeq = -1;
  }

  /** True while a run uses the file: edits are refused. */
  isLocked(docId: string): boolean {
    return this.entry(docId).locked;
  }

  setLocked(docId: string, locked: boolean): void {
    const e = this.entry(docId);
    e.locked = locked;
    if (!locked) delete e.lockReason;
  }

  /** Locks the file for a run (plan Task 6 `lock(reason)`). Edits, undo and redo are refused until unlock. */
  lock(docId: string, reason = 'run'): void {
    const e = this.entry(docId);
    e.locked = true;
    e.lockReason = reason;
  }

  unlock(docId: string): void {
    this.setLocked(docId, false);
  }

  lockReason(docId: string): string | undefined {
    const e = this.entry(docId);
    return e.locked ? e.lockReason : undefined;
  }

  on(cb: (e: StoreEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private topSeq(e: OpenDoc): number {
    return e.undo.length ? e.undo[e.undo.length - 1].seq : 0;
  }

  private entry(docId: string): OpenDoc {
    const e = this.docs.get(docId);
    if (!e) throw new OpError(`No open sequence file "${docId}".`);
    return e;
  }

  private emit(e: StoreEvent): void {
    for (const cb of this.listeners) cb(e);
  }
}
export { OpError };
