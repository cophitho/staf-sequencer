// Locks a sequence file in the document store while an execution of it runs (Task 6 lock(reason)); edits,
// undo and redo are refused until the last execution of that file finishes.
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import type { SeqDocStore } from '../shared/store/doc-store';

type Store = Pick<SeqDocStore, 'ids' | 'pathOf' | 'get' | 'lock' | 'unlock'>;

export class RunLocks {
  private byRequest = new Map<string, string>();
  private byExecution = new Map<string, string>();
  private count = new Map<string, number>();

  constructor(private store: Store) {}

  /** Finds the open document a start request runs: the given id, the same document object, or the same path. */
  private docOf(req: Extract<EngineRequest, { t: 'start' }>, docId?: string): string | undefined {
    const ids = this.store.ids();
    if (docId && ids.includes(docId)) return docId;
    for (const id of ids) { try { if (this.store.get(id) === req.file) return id; } catch { /* closed */ } }
    const p = req.file.path;
    return p ? ids.find((id) => this.store.pathOf(id) === p) : undefined;
  }

  starting(req: Extract<EngineRequest, { t: 'start' }>, docId?: string): void {
    const id = this.docOf(req, docId);
    if (!id || !req.requestId) return;
    this.byRequest.set(req.requestId, id);
    this.count.set(id, (this.count.get(id) ?? 0) + 1);
    this.store.lock(id, 'run');
  }

  onEvent(e: EngineEvent): void {
    if (e.t === 'executionStarted' && e.requestId) {
      const id = this.byRequest.get(e.requestId);
      if (id) { this.byRequest.delete(e.requestId); this.byExecution.set(e.executionId, id); }
    } else if (e.t === 'executionFinished') {
      const id = this.byExecution.get(e.executionId);
      if (!id) return;
      this.byExecution.delete(e.executionId);
      const n = (this.count.get(id) ?? 1) - 1;
      if (n > 0) { this.count.set(id, n); return; }
      this.count.delete(id);
      try { this.store.unlock(id); } catch { /* closed meanwhile */ }
    } else if (e.t === 'error') {
      // A start the engine refused never produces executionStarted: release its lock.
      for (const [req, id] of this.byRequest) {
        this.byRequest.delete(req);
        const n = (this.count.get(id) ?? 1) - 1;
        if (n > 0) this.count.set(id, n); else { this.count.delete(id); try { this.store.unlock(id); } catch { /* closed */ } }
      }
    }
  }
}
