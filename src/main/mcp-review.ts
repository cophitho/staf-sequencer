// Tracks live AI / MCP pending edits so engineers can Accept (✓) or Reject (✕) every single
// step or variable change individually (VS Code +/- diff workflow) or in bulk.
// Pure Node (zero Electron imports) for full unit-test coverage.
import type { PendingChange } from '../shared/ipc/mcp';
import type { StepDoc, StepGroupName } from '../shared/model/doc';
import { clone, type PropertyObject } from '../shared/model/property';
import type { PropTarget, SeqEditOp } from '../shared/ops/seq-edit-op';
import type { SeqDocStore } from '../shared/store/doc-store';

interface InternalChange {
  public: PendingChange;
  beforeProp?: PropertyObject | null;
  afterProp?: PropertyObject | null;
}

const groupArr = (seq: { setup: StepDoc[]; main: StepDoc[]; cleanup: StepDoc[] }, g: StepGroupName): StepDoc[] =>
  g === 'Setup' ? seq.setup : g === 'Cleanup' ? seq.cleanup : seq.main;

function propTarget(scope: 'Locals' | 'Parameters' | 'FileGlobals', sequence: string): PropTarget {
  if (scope === 'FileGlobals') return { tree: 'fileGlobals' };
  if (scope === 'Parameters') return { tree: 'parameters', seq: sequence };
  return { tree: 'locals', seq: sequence };
}

export class McpReviewStore {
  private items: InternalChange[] = [];
  private listeners = new Set<(all: PendingChange[]) => void>();
  private nextId = 1;

  constructor(private readonly store: SeqDocStore) {}

  private emit(): void {
    const snap = this.list();
    for (const cb of this.listeners) cb(snap);
  }

  onChange(cb: (all: PendingChange[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  list(docId?: string): PendingChange[] {
    const rows = docId ? this.items.filter((i) => i.public.docId === docId) : this.items;
    return rows.map((i) => ({ ...i.public }));
  }

  count(): number {
    return this.items.length;
  }

  clearDoc(docId: string): void {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.public.docId !== docId);
    if (this.items.length !== before) this.emit();
  }

  recordStepAdded(
    docId: string,
    sequence: string,
    group: StepGroupName,
    step: StepDoc,
    summary: string,
    clientName = 'MCP Agent',
  ): PendingChange {
    const entry: InternalChange = {
      public: {
        id: `chg-${this.nextId++}`,
        docId,
        sequence,
        group,
        kind: 'added',
        targetKind: 'step',
        stepId: step.id,
        stepName: step.name,
        afterStep: structuredClone(step),
        summary,
        clientName,
        timestamp: new Date().toISOString(),
      },
    };
    this.items.push(entry);
    this.emit();
    return { ...entry.public };
  }

  recordStepModified(
    docId: string,
    sequence: string,
    group: StepGroupName,
    beforeStep: StepDoc,
    afterStep: StepDoc,
    summary: string,
    clientName = 'MCP Agent',
  ): PendingChange {
    const existing = this.items.find((i) => i.public.docId === docId && i.public.targetKind === 'step' && i.public.stepId === afterStep.id);
    if (existing) {
      // If it was newly added, keep kind='added' and just update afterStep.
      // If it was already modified, keep the TRUE original beforeStep so Reject reverts all the way.
      existing.public.afterStep = structuredClone(afterStep);
      existing.public.stepName = afterStep.name;
      existing.public.summary = existing.public.kind === 'added'
        ? existing.public.summary
        : `${existing.public.summary}; ${summary}`;
      existing.public.timestamp = new Date().toISOString();
      this.emit();
      return { ...existing.public };
    }
    const entry: InternalChange = {
      public: {
        id: `chg-${this.nextId++}`,
        docId,
        sequence,
        group,
        kind: 'modified',
        targetKind: 'step',
        stepId: afterStep.id,
        stepName: afterStep.name,
        beforeStep: structuredClone(beforeStep),
        afterStep: structuredClone(afterStep),
        summary,
        clientName,
        timestamp: new Date().toISOString(),
      },
    };
    this.items.push(entry);
    this.emit();
    return { ...entry.public };
  }

  recordStepRemoved(
    docId: string,
    sequence: string,
    group: StepGroupName,
    beforeStep: StepDoc,
    originalIndex: number,
    summary: string,
    clientName = 'MCP Agent',
  ): PendingChange | null {
    const existingIdx = this.items.findIndex((i) => i.public.docId === docId && i.public.targetKind === 'step' && i.public.stepId === beforeStep.id);
    if (existingIdx >= 0) {
      const existing = this.items[existingIdx];
      if (existing.public.kind === 'added') {
        // Added then deleted before review -> net zero change.
        this.items.splice(existingIdx, 1);
        this.emit();
        return null;
      }
      // Was modified then removed -> preserve original beforeStep as a pending removal.
      existing.public.kind = 'removed';
      existing.public.originalIndex = originalIndex;
      existing.public.afterStep = undefined;
      existing.public.summary = summary;
      existing.public.timestamp = new Date().toISOString();
      this.emit();
      return { ...existing.public };
    }
    const entry: InternalChange = {
      public: {
        id: `chg-${this.nextId++}`,
        docId,
        sequence,
        group,
        kind: 'removed',
        targetKind: 'step',
        stepId: beforeStep.id,
        stepName: beforeStep.name,
        originalIndex,
        beforeStep: structuredClone(beforeStep),
        summary,
        clientName,
        timestamp: new Date().toISOString(),
      },
    };
    this.items.push(entry);
    this.emit();
    return { ...entry.public };
  }

  recordVariableChange(
    docId: string,
    sequence: string,
    scope: 'Locals' | 'Parameters' | 'FileGlobals',
    name: string,
    beforeProp: PropertyObject | null,
    afterProp: PropertyObject | null,
    summary: string,
    clientName = 'MCP Agent',
  ): PendingChange | null {
    const existingIdx = this.items.findIndex(
      (i) => i.public.docId === docId
        && i.public.targetKind === 'variable'
        && i.public.varScope === scope
        && (scope === 'FileGlobals' || i.public.sequence === sequence)
        && i.public.varName === name,
    );
    if (existingIdx >= 0) {
      const existing = this.items[existingIdx];
      existing.afterProp = afterProp ? clone(afterProp) : null;
      if (existing.beforeProp === null && afterProp === null) {
        this.items.splice(existingIdx, 1);
        this.emit();
        return null;
      }
      existing.public.kind = existing.beforeProp === null ? 'added' : afterProp === null ? 'removed' : 'modified';
      existing.public.summary = summary;
      existing.public.timestamp = new Date().toISOString();
      this.emit();
      return { ...existing.public };
    }
    const kind = beforeProp === null ? 'added' : afterProp === null ? 'removed' : 'modified';
    const entry: InternalChange = {
      public: {
        id: `chg-${this.nextId++}`,
        docId,
        sequence,
        kind,
        targetKind: 'variable',
        stepName: `${scope}.${name}`,
        varScope: scope,
        varName: name,
        summary,
        clientName,
        timestamp: new Date().toISOString(),
      },
      beforeProp: beforeProp ? clone(beforeProp) : null,
      afterProp: afterProp ? clone(afterProp) : null,
    };
    this.items.push(entry);
    this.emit();
    return { ...entry.public };
  }

  accept(id: string): boolean {
    const idx = this.items.findIndex((i) => i.public.id === id);
    if (idx < 0) return false;
    this.items.splice(idx, 1);
    this.emit();
    return true;
  }

  reject(id: string): { ok: boolean; error?: string } {
    const idx = this.items.findIndex((i) => i.public.id === id);
    if (idx < 0) return { ok: false, error: 'Pending change not found.' };
    const item = this.items[idx];
    const pub = item.public;

    try {
      const doc = this.store.get(pub.docId);

      if (pub.targetKind === 'step') {
        const seq = doc.sequences.find((s) => s.name === pub.sequence);
        const group = pub.group ?? 'Main';
        if (!seq) {
          this.items.splice(idx, 1);
          this.emit();
          return { ok: false, error: `Sequence "${pub.sequence}" no longer exists.` };
        }
        const arr = groupArr(seq, group);
        const ops: SeqEditOp[] = [];

        if (pub.kind === 'added' && pub.stepId) {
          if (arr.some((s) => s.id === pub.stepId)) {
            ops.push({ op: 'deleteSteps', stepIds: [pub.stepId] });
          }
        } else if (pub.kind === 'modified' && pub.stepId && pub.beforeStep) {
          const curIdx = arr.findIndex((s) => s.id === pub.stepId);
          if (curIdx >= 0) {
            ops.push({ op: 'deleteSteps', stepIds: [pub.stepId] });
            ops.push({ op: 'insertSteps', seq: pub.sequence, group, index: curIdx, steps: [structuredClone(pub.beforeStep)] });
          }
        } else if (pub.kind === 'removed' && pub.beforeStep) {
          if (!arr.some((s) => s.id === pub.beforeStep!.id)) {
            const insertAt = Math.max(0, Math.min(pub.originalIndex ?? arr.length, arr.length));
            ops.push({ op: 'insertSteps', seq: pub.sequence, group, index: insertAt, steps: [structuredClone(pub.beforeStep)] });
          }
        }

        if (ops.length > 0) {
          this.store.apply(pub.docId, ops, { label: `Reject MCP change: ${pub.stepName}`, source: 'user' });
        }
      } else if (pub.targetKind === 'variable' && pub.varScope && pub.varName) {
        const target = propTarget(pub.varScope, pub.sequence);
        const ops: SeqEditOp[] = [];
        if (!item.beforeProp) {
          ops.push({ op: 'deleteProperty', target, path: pub.varName });
        } else if (!item.afterProp) {
          ops.push({ op: 'insertProperty', target, parentPath: '', prop: clone(item.beforeProp) });
        } else {
          ops.push({ op: 'replaceProperty', target, path: pub.varName, prop: clone(item.beforeProp) });
        }
        this.store.apply(pub.docId, ops, { label: `Reject MCP change: ${pub.stepName}`, source: 'user' });
      }

      this.items.splice(idx, 1);
      this.emit();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  acceptAll(docId: string): number {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.public.docId !== docId);
    const count = before - this.items.length;
    if (count > 0) this.emit();
    return count;
  }

  rejectAll(docId: string): number {
    const ids = this.items.filter((i) => i.public.docId === docId).map((i) => i.public.id).reverse();
    let count = 0;
    for (const id of ids) {
      const r = this.reject(id);
      if (r.ok) count++;
    }
    return count;
  }
}
