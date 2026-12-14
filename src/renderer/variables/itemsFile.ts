// Export Items to File and Import Items from File (Variables pane, NI's dialog boxes of the same names).
// Items are PropertyObjects as JSON; Int64 values travel as {"$bigint": "..."} because JSON has no bigint.
import type { PropertyObject } from '../../shared/model/property';
import { uniqueName } from './varOps';

export interface ItemsFile { format: 'test-sequencer-items'; version: 1; items: unknown[] }

export function exportablePlain(items: PropertyObject[]): ItemsFile {
  const plain = JSON.parse(JSON.stringify(items, (_k, v) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v))) as unknown[];
  return { format: 'test-sequencer-items', version: 1, items: plain };
}

const revive = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.$bigint === 'string' && Object.keys(o).length === 1) return BigInt(o.$bigint);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
};

const isProp = (v: unknown): v is PropertyObject =>
  !!v && typeof v === 'object' && typeof (v as PropertyObject).name === 'string' && typeof (v as PropertyObject).kind === 'string';

/** Validates a file's items and renames any that clash with `taken` (Name_1, Name_2...). */
export function importedItems(data: unknown, taken: string[]): { items: PropertyObject[] } | { error: string } {
  const f = data as Partial<ItemsFile>;
  if (!f || f.format !== 'test-sequencer-items' || !Array.isArray(f.items)) return { error: 'That file does not hold exported items.' };
  const items = f.items.map(revive);
  if (!items.every(isProp)) return { error: 'The file has items without a name or kind.' };
  const names = [...taken];
  return { items: items.map((p) => { const name = names.some((n) => n.toLowerCase() === p.name.toLowerCase()) ? uniqueName(p.name, names) : p.name; names.push(name); return { ...p, name }; }) };
}
