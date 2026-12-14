// Drag and drop formats between the Insertion Palette, the Steps grid, the Sequences pane and the Variables
// pane (another lane). JSON payloads; bigint values are tagged.

export const MIME = {
  /** { type } from the Step Types tree. */
  stepType: 'application/x-sq-steptype',
  /** { docId, ids } steps dragged from the grid. */
  steps: 'application/x-sq-steps',
  /** { docId, name } a sequence dragged from the Sequences pane. */
  sequence: 'application/x-sq-sequence',
  /** { id, kind } a template dragged from the Templates list. */
  template: 'application/x-sq-template',
  /** A PropertyObject (variable) dragged from the Variables pane; drop it on Templates to save it. */
  property: 'application/x-sq-property',
} as const;

const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === 'object' && typeof (v as { $bigint?: unknown }).$bigint === 'string' && Object.keys(v).length === 1
    ? BigInt((v as { $bigint: string }).$bigint) : v;

export function setDrag(dt: DataTransfer, mime: string, value: unknown): void {
  dt.setData(mime, JSON.stringify(value, replacer));
  dt.effectAllowed = 'copyMove';
}

export function getDrag<T>(dt: DataTransfer, mime: string): T | null {
  const raw = dt.getData(mime);
  if (!raw) return null;
  try { return JSON.parse(raw, reviver) as T; } catch { return null; }
}

export function hasDrag(dt: DataTransfer, mime: string): boolean {
  return Array.from(dt.types).includes(mime);
}
