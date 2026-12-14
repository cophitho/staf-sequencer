// Type palettes (Task 5). A TestStand type palette file is a sequence file that holds types, so a palette
// is modelled as a SequenceFileDoc-shaped container of types. The files lane reads and writes the actual
// palette files (.ini / .seq, XML or converted) with its normal sequence file reader and writer, then uses
// loadPaletteFromDoc / paletteToDoc here. Nothing here does file I/O except through the `read` callback.
import type { SequenceFileDoc, TypeDef } from '../shared/model/doc';
import { newSequenceFile } from '../shared/model/factory';
import { clone } from '../shared/model/property';
import {
  type AutoResolvePolicy, type ConflictResolution, TypeRegistry, resolveTypeConflict, typesEqual,
} from '../shared/model/types';

export interface TypePalette {
  path: string;
  types: TypeDef[];
  /** The document the palette was read from, kept so saving changes nothing but the types. */
  source?: SequenceFileDoc;
}

/** A palette from a sequence-file document. Each type's sourceFile becomes the palette path. */
export function loadPaletteFromDoc(doc: SequenceFileDoc, path?: string): TypePalette {
  const p = path ?? doc.path ?? '';
  return { path: p, types: doc.types.map((t) => ({ ...clone(t), sourceFile: p })), source: doc };
}

/** The document to write for a palette. Reuses the source document so unknown content round-trips. */
export function paletteToDoc(palette: TypePalette): SequenceFileDoc {
  const base = palette.source ? clone(palette.source) : newSequenceFile({ sequences: [] });
  base.path = palette.path;
  base.types = palette.types.map((t) => ({ ...clone(t), sourceFile: palette.path }));
  return base;
}

export interface TypeConflict {
  typeName: string;
  palettePath: string;
  paletteVersion: string;
  fileVersion: string;
  resolution: ConflictResolution;
}

/**
 * The station's ordered list of palettes (Configure > Type Palettes). When two palettes define the same
 * type name, the earlier palette in the list wins lookups and the duplicate is reported.
 */
export class PaletteSet {
  private list: TypePalette[];

  constructor(palettes: TypePalette[] = []) {
    this.list = [...palettes];
  }

  palettes(): TypePalette[] {
    return [...this.list];
  }

  paths(): string[] {
    return this.list.map((p) => p.path);
  }

  add(p: TypePalette, index = this.list.length): void {
    if (this.list.some((q) => samePath(q.path, p.path))) throw new Error(`Type palette "${p.path}" is already in the list.`);
    this.list.splice(index, 0, p);
  }

  remove(path: string): boolean {
    const i = this.list.findIndex((p) => samePath(p.path, path));
    if (i < 0) return false;
    this.list.splice(i, 1);
    return true;
  }

  move(path: string, index: number): void {
    const i = this.list.findIndex((p) => samePath(p.path, path));
    if (i < 0) throw new Error(`Type palette "${path}" is not in the list.`);
    const [p] = this.list.splice(i, 1);
    this.list.splice(Math.max(0, Math.min(index, this.list.length)), 0, p);
  }

  get(path: string): TypePalette | undefined {
    return this.list.find((p) => samePath(p.path, path));
  }

  /** First palette (in list order) defining the type. */
  find(name: string): { type: TypeDef; palette: TypePalette } | undefined {
    const k = name.toLowerCase();
    for (const palette of this.list) {
      const type = palette.types.find((t) => t.name.toLowerCase() === k);
      if (type) return { type, palette };
    }
    return undefined;
  }

  /** Every palette type, first definition per name. */
  types(): TypeDef[] {
    const seen = new Set<string>();
    const out: TypeDef[] = [];
    for (const p of this.list)
      for (const t of p.types) {
        const k = t.name.toLowerCase();
        if (!seen.has(k)) { seen.add(k); out.push(t); }
      }
    return out;
  }

  /** Type names defined in more than one palette, with the palettes in list order. */
  duplicates(): { name: string; paths: string[] }[] {
    const by = new Map<string, { name: string; paths: string[] }>();
    for (const p of this.list)
      for (const t of p.types) {
        const e = by.get(t.name.toLowerCase()) ?? { name: t.name, paths: [] };
        e.paths.push(p.path);
        by.set(t.name.toLowerCase(), e);
      }
    return [...by.values()].filter((e) => e.paths.length > 1);
  }

  /** Standard types plus palette types (palettes override built-ins of the same name). */
  registry(): TypeRegistry {
    const reg = TypeRegistry.withStandardTypes();
    for (const t of [...this.types()].reverse()) reg.set(t);
    return reg;
  }

  /**
   * Run when a sequence file opens: every file type that a palette also defines, with a different version
   * or different contents, gets a resolution. 'prompt' entries must be shown to the user before the file
   * is used; nothing here changes either side.
   */
  checkFile(doc: SequenceFileDoc, opts: { policy?: AutoResolvePolicy; engineVersion?: string } = {}): TypeConflict[] {
    const out: TypeConflict[] = [];
    for (const ft of doc.types) {
      const hit = this.find(ft.name);
      if (!hit) continue;
      if (hit.type.version === ft.version && typesEqual(hit.type, ft)) continue;
      const incoming = ft.sourceFile ? ft : { ...ft, sourceFile: doc.path ?? 'the file' };
      out.push({
        typeName: ft.name,
        palettePath: hit.palette.path,
        paletteVersion: hit.type.version,
        fileVersion: ft.version,
        resolution: resolveTypeConflict(hit.type, incoming, { loadedIsPalette: true, incomingIsPalette: false, ...opts }),
      });
    }
    return out;
  }
}

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/**
 * Loads the station's palettes in order through the files lane's reader. A palette that fails to load is
 * reported and skipped; the rest still load.
 */
export async function loadStationPalettes(
  paths: string[], read: (path: string) => Promise<SequenceFileDoc>,
): Promise<{ set: PaletteSet; errors: { path: string; message: string }[] }> {
  const set = new PaletteSet();
  const errors: { path: string; message: string }[] = [];
  for (const p of paths) {
    try {
      set.add(loadPaletteFromDoc(await read(p), p));
    } catch (e) {
      errors.push({ path: p, message: (e as Error).message });
    }
  }
  return { set, errors };
}
