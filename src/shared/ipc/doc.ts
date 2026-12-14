// Documents over IPC (Task 6): open sequence files live in SeqDocStore in main; renderers mirror them.
import type { Patch } from 'immer';
import type { SequenceFileDoc } from '../model/doc';
import type { SeqEditOp } from '../ops/seq-edit-op';

export const DOC_IPC = {
  list: 'doc:list', get: 'doc:get', create: 'doc:create', open: 'doc:open', openDialog: 'doc:openDialog', examples: 'doc:examples', openExample: 'doc:openExample',
  save: 'doc:save', saveAs: 'doc:saveAs', close: 'doc:close', apply: 'doc:apply', undo: 'doc:undo',
  redo: 'doc:redo', closeGroup: 'doc:closeGroup', event: 'doc:event',
} as const;

export interface DocInfo { docId: string; path: string | null; name: string; dirty: boolean; locked: boolean }

export type DocEvent =
  | { t: 'opened'; info: DocInfo; doc: SequenceFileDoc }
  | { t: 'patches'; docId: string; patches: Patch[]; dirty: boolean }
  | { t: 'info'; info: DocInfo }
  | { t: 'closed'; docId: string }
  | { t: 'group-closed'; docId: string; group: string; kept: boolean; labels: string[] };

export interface DocResult { ok: boolean; error?: string }

export interface DocApi {
  list(): Promise<DocInfo[]>;
  get(docId: string): Promise<SequenceFileDoc>;
  create(): Promise<DocInfo>;
  open(path: string): Promise<DocInfo | { error: string }>;
  openDialog(): Promise<DocInfo | { error: string } | null>;
  /** The example sequence files that ship with the app (examples/sequences). */
  examples(): Promise<{ name: string; file: string }[]>;
  /** Copies an example to Documents/Test Sequencer/Examples (once) and opens the copy, so it can be saved. */
  openExample(file: string): Promise<DocInfo | { error: string }>;
  save(docId: string): Promise<DocResult>;
  saveAs(docId: string): Promise<DocResult>;
  close(docId: string, force?: boolean): Promise<DocResult>;
  apply(docId: string, ops: SeqEditOp[], label: string): Promise<DocResult>;
  undo(docId: string): Promise<DocResult>;
  redo(docId: string): Promise<DocResult>;
  onEvent(cb: (e: DocEvent) => void): () => void;
}
