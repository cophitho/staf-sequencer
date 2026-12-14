// TestStand property flags (PropertyObject.flags). Names and bit values match NI's public PropertyFlags
// page (NI docs: expr/PropertyFlags.txt), because files, the API and expressions use them.
//
// Flags are an unsigned 32-bit word. Unknown bits (anything a file sets that we do not name) must survive
// every read, edit and write untouched, so helpers here never mask the word down to the known bits.

export enum PropFlags {
  None = 0,
  NotEditable = 0x1,
  PassByReference = 0x4,
  Hidden = 0x8,
  HiddenInTypes = 0x10,
  IntermediateExprValue = 0x40,
  DontTypeCheckParameter = 0x80,
  Propagate = 0x100,
  PermitPropagation = 0x200,
  IsMeasurementValue = 0x400,
  DontCopyToResults = 0x800,
  IsLimit = 0x1000,
  IncludeInReport = 0x2000,
  ExcludeFromComparison = 0x10000,
  Shared = 0x20000,
  SharedAtRunTime = 0x40000,
  ExcludeFromCopy = 0x80000,
  UnstructuredProperty = 0x200000,
  NotDeletable = 0x400000,
  CommentNotEditable = 0x1000000,
  SerializeAlias = 0x2000000,
  NameNotEditable = 0x4000000,
  /** Alias kept for existing callers. TestStand has no ReadOnly flag; NotEditable is the read-only bit. */
  ReadOnly = NotEditable,
  /** Alias kept for existing callers of the earlier name. */
  IsMeasurement = IsMeasurementValue,
}

/** Our aliases; never reported by flagNames and never written to files. */
const ALIASES = new Set<string>(['ReadOnly', 'IsMeasurement']);

/** Every documented flag (excluding None and aliases), in bit order. */
export const PROP_FLAG_NAMES: (keyof typeof PropFlags)[] = (Object.keys(PropFlags) as (keyof typeof PropFlags)[])
  .filter((k) => Number.isNaN(Number(k)) && k !== 'None' && !ALIASES.has(k))
  .sort((a, b) => PropFlags[a] - PropFlags[b]);

const u32 = (n: number) => n >>> 0;

export function hasFlag(flags: number, flag: PropFlags | number): boolean {
  return flag !== 0 && u32(flags & flag) === u32(flag);
}

/** Returns the flags word with `flag` set (on=true) or cleared. Unknown bits are kept. */
export function setFlag(flags: number, flag: PropFlags | number, on = true): number {
  return on ? u32(flags | flag) : u32(flags & ~flag);
}

/** Names of the known flags set in a word. */
export function flagNames(flags: number): (keyof typeof PropFlags)[] {
  return PROP_FLAG_NAMES.filter((n) => hasFlag(flags, PropFlags[n]));
}

/** Bits set in the word that no named flag covers. Kept verbatim on save. */
export function unknownFlagBits(flags: number): number {
  const known = PROP_FLAG_NAMES.reduce((m, n) => m | PropFlags[n], 0);
  return u32(flags & ~known);
}

/** Builds a word from names. Throws on a name we do not know. */
export function flagsFromNames(names: string[]): number {
  return names.reduce((w, n) => {
    const v = (PropFlags as unknown as Record<string, number>)[n];
    if (typeof v !== 'number') throw new Error(`Unknown property flag "${n}".`);
    return u32(w | v);
  }, 0);
}
