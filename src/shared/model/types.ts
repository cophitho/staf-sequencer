// Type system (Task 5): named data types, the standard named types, instances, versioning with the
// documented conflict resolution, and password protection.
//
// Source for versioning: NI docs: Type_Versioning.txt. The rules we implement from it:
//   - Only one version of a type is in memory at a time.
//   - Normally the higher version wins automatically.
//   - When the type is in a type palette file, automatic resolution happens only if the palette holds the
//     higher version and the lower version is in a file that is not a palette. Otherwise the user decides:
//     a newer type in a sequence file never silently replaces a palette type (Review Focus 2).
//   - A station option makes this more or less strict (AutoResolvePolicy below).
//   - A type that names an earliest engine version newer than ours is ignored.
import type { TypeDef } from './doc';
import type { ElementMaker } from './arrays';
import { indexName, newElement } from './arrays';
import type { NumRep, PropertyObject, TypeRef } from './property';
import { clone, container, errorContainer, expr, num, path, str } from './property';
import { sha256Hex } from './sha256';

export class TypeSystemError extends Error {}
export class TypeProtectionError extends TypeSystemError {}

export const BUILT_IN_SOURCE = '<built-in>';
const DEFAULT_VERSION = '1.0.0.0';

// ---- definitions --------------------------------------------------------------------------------

/** A named data type whose default value is `root`. The root is renamed to the type name. */
export function dataType(name: string, root: PropertyObject, over: Partial<TypeDef> = {}): TypeDef {
  return {
    name, version: DEFAULT_VERSION, kind: 'DataType', sourceFile: '',
    ...over,
    root: { ...root, name, typeName: name },
  };
}

export const containerType = (name: string, fields: PropertyObject[], over: Partial<TypeDef> = {}) =>
  dataType(name, container(name, fields), over);

/** A named numeric type with a fixed representation (e.g. a UInt64 counter type). */
export const numericType = (name: string, numRep: NumRep, over: Partial<TypeDef> = {}) => dataType(name, num(name, 0, numRep), over);

export const referenceType = (name: string, over: Partial<TypeDef> = {}) =>
  dataType(name, { name, kind: 'Reference', value: null, flags: 0 }, over);

/** A named array type. Bounds default to an empty 1-D array. */
export function arrayType(name: string, elementType: TypeRef, lower = [0], upper = [-1], over: Partial<TypeDef> = {}): TypeDef {
  const root: PropertyObject = { name, kind: 'Array', elementType, lowerBounds: lower, upperBounds: upper, elements: [], flags: 0 };
  const t = dataType(name, root, over);
  // Fill default elements for non-empty default bounds.
  const n = lower.reduce((acc, l, d) => acc * Math.max(0, upper[d] - l + 1), 1);
  if (n > 0) {
    const els: PropertyObject[] = [];
    const idx = [...lower];
    for (let k = 0; k < n; k++) {
      els.push(newElement(elementType, indexName(idx)));
      for (let d = idx.length - 1; d >= 0; d--) { if (idx[d] < upper[d]) { idx[d]++; break; } idx[d] = lower[d]; }
    }
    t.root.elements = els;
  }
  return t;
}

export interface EnumValue { name: string; value: number }

/** A named enumeration. The default value is the first entry unless `defaultValue` is given. */
export function enumType(
  name: string, values: EnumValue[], opts: { strict?: boolean; flags?: boolean; defaultValue?: number } = {},
  over: Partial<TypeDef> = {},
): TypeDef {
  const seen = new Set<string>();
  for (const v of values) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) throw new TypeSystemError(`"${v.name}" is not a valid enumeration name.`);
    if (seen.has(v.name.toLowerCase())) throw new TypeSystemError(`Enumeration ${name} defines "${v.name}" twice.`);
    if (!Number.isInteger(v.value)) throw new TypeSystemError(`Enumeration value ${v.name} must be an integer.`);
    seen.add(v.name.toLowerCase());
  }
  const def = opts.defaultValue ?? values[0]?.value ?? 0;
  return dataType(name, { name, kind: 'Enum', enumType: name, value: def, flags: 0 }, {
    enumValues: values.map((v) => ({ ...v })),
    enumOptions: { strict: opts.strict ?? false, flags: opts.flags ?? false },
    ...over,
  });
}

// ---- enum validation ----------------------------------------------------------------------------

export interface EnumCheck { ok: boolean; value?: number; message?: string }

/**
 * Validates a value for an enum type. Accepts the integer value, the element name ("Red") or a qualified
 * name ("Color.Red"). Strict enums refuse undefined values; flag enums accept OR-combinations of their
 * values. Non-strict enums accept any integer but report that it is not a defined value.
 */
export function checkEnumValue(def: TypeDef, v: number | bigint | string): EnumCheck {
  const values = def.enumValues ?? [];
  if (typeof v === 'string') {
    const nm = v.includes('.') ? v.slice(v.lastIndexOf('.') + 1) : v;
    const hit = values.find((e) => e.name.toLowerCase() === nm.trim().toLowerCase());
    if (!hit) return { ok: false, message: `"${v}" is not a value of ${def.name}.` };
    return { ok: true, value: hit.value };
  }
  const n = Number(v);
  if (!Number.isInteger(n)) return { ok: false, message: `${String(v)} is not an integer value for ${def.name}.` };
  if (values.some((e) => e.value === n)) return { ok: true, value: n };
  if (def.enumOptions?.flags) {
    const all = values.reduce((m, e) => m | e.value, 0);
    if ((n & ~all) === 0) return { ok: true, value: n };
  }
  if (def.enumOptions?.strict) return { ok: false, message: `${n} is not a value of ${def.name}.` };
  return { ok: true, value: n, message: `${n} is not a defined value of ${def.name}.` };
}

/** Name of an enum value, or the flag names joined with " | ", or undefined when not defined. */
export function enumName(def: TypeDef, value: number): string | undefined {
  const values = def.enumValues ?? [];
  const hit = values.find((e) => e.value === value);
  if (hit) return hit.name;
  if (def.enumOptions?.flags && value !== 0) {
    const parts = values.filter((e) => e.value !== 0 && (value & e.value) === e.value);
    if (parts.reduce((m, e) => m | e.value, 0) === value) return parts.map((e) => e.name).join(' | ');
  }
  return undefined;
}

// ---- standard named types -----------------------------------------------------------------------

/**
 * The standard named data types every station has. Structures follow NI's public docs where they describe
 * them; the waveform types are minimal.
 * TODO(Task 8): verify field names, numeric representations and versions against probe files.
 */
export function standardTypes(): TypeDef[] {
  const b = { sourceFile: BUILT_IN_SOURCE };
  const timing = () => [num('t0'), num('dt', 1)];
  return [
    dataType('Error', errorContainer('Error'), b),
    dataType('Path', path('Path'), b),
    dataType('Expression', expr('Expression'), b),
    containerType('CommonResults', [], b),
    containerType('AnalogWaveform', [
      ...timing(),
      { name: 'Y', kind: 'Array', elementType: { kind: 'Number' }, lowerBounds: [0], upperBounds: [-1], elements: [], flags: 0 },
      container('Attributes'),
    ], b),
    containerType('DigitalWaveform', [
      ...timing(),
      container('Y', [
        { name: 'Transitions', kind: 'Array', elementType: { kind: 'Number', numRep: 'UInt64' }, lowerBounds: [0], upperBounds: [-1], elements: [], flags: 0 },
        { name: 'Data', kind: 'Array', elementType: { kind: 'Number' }, lowerBounds: [0, 0], upperBounds: [-1, -1], elements: [], flags: 0 },
      ]),
      container('Attributes'),
    ], b),
  ];
}

/** Other names files use for the same standard types. */
const ALIASES: Record<string, string> = {
  labviewanalogwaveform: 'AnalogWaveform',
  labviewdigitalwaveform: 'DigitalWaveform',
};

// ---- registry -----------------------------------------------------------------------------------

/** Named types by name. Names match exactly first, then case-insensitively (TestStand lookups are). */
export class TypeRegistry {
  private map = new Map<string, TypeDef>();

  constructor(defs: TypeDef[] = []) {
    for (const d of defs) this.set(d);
  }

  static withStandardTypes(defs: TypeDef[] = []): TypeRegistry {
    return new TypeRegistry([...standardTypes(), ...defs]);
  }

  get(name: string): TypeDef | undefined {
    const k = name.toLowerCase();
    return this.map.get(k) ?? (ALIASES[k] ? this.map.get(ALIASES[k].toLowerCase()) : undefined);
  }

  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  /** Adds a type. Throws when a type of that name is already registered (resolve conflicts first). */
  add(def: TypeDef): void {
    if (this.map.has(def.name.toLowerCase())) throw new TypeSystemError(`Type "${def.name}" is already loaded.`);
    this.set(def);
  }

  /** Adds or replaces. */
  set(def: TypeDef): void {
    this.map.set(def.name.toLowerCase(), def);
  }

  remove(name: string): boolean {
    return this.map.delete(name.toLowerCase());
  }

  list(): TypeDef[] {
    return [...this.map.values()];
  }
}

// ---- instances ----------------------------------------------------------------------------------

/** A new property that is an instance of a named type, with the type's default value. */
export function instantiate(types: TypeRegistry | TypeDef[], typeName: string, name?: string): PropertyObject {
  const reg = Array.isArray(types) ? new TypeRegistry(types) : types;
  const def = reg.get(typeName);
  if (!def) throw new TypeSystemError(`Unknown type "${typeName}".`);
  const p = clone(def.root);
  p.name = name ?? def.name;
  p.typeName = def.name;
  if (def.root.kind === 'Enum') p.enumType = def.name;
  return p;
}

/** An array ElementMaker that instantiates named element types from a registry. */
export function elementMaker(reg: TypeRegistry): ElementMaker {
  return (index, t) =>
    t?.typeName && reg.has(t.typeName) ? instantiate(reg, t.typeName, indexName(index)) : newElement(t, indexName(index));
}

// ---- versions -----------------------------------------------------------------------------------

/** Compares dotted versions numerically ("1.0.10.0" > "1.0.9.0"); missing parts count as 0. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Increments the last part of a version: "1.0.0.3" -> "1.0.0.4". */
export function bumpVersion(v: string): string {
  const parts = (v || DEFAULT_VERSION).split('.');
  parts[parts.length - 1] = String((parseInt(parts[parts.length - 1], 10) || 0) + 1);
  return parts.join('.');
}

// Files-lane bookkeeping (`xml`) says how a file was written, not what the type is.
const contentReplacer = (k: string, v: unknown) =>
  k === 'xml' ? undefined : typeof v === 'bigint' ? `${v}n` : v;
const contentKey = (t: TypeDef) =>
  JSON.stringify({ k: t.kind, r: t.root, e: t.enumValues, o: t.enumOptions, s: t.stepType }, contentReplacer);

/** True when two definitions have the same content (version, source and bookkeeping ignored). */
export function typesEqual(a: TypeDef, b: TypeDef): boolean {
  return contentKey(a) === contentKey(b);
}

/**
 * Station Options > File > Allow Automatic Type Conflict Resolution. These are our names for the three
 * strictness levels the docs describe; 'paletteHigher' is the documented default behaviour.
 * TODO(Task 8): map to the option's stored values in station config files.
 */
export type AutoResolvePolicy = 'always' | 'paletteHigher' | 'never';

export interface ConflictOptions {
  /** The loaded (in-memory) definition came from a type palette file. */
  loadedIsPalette?: boolean;
  /** The incoming definition (the file being opened) is a type palette file. */
  incomingIsPalette?: boolean;
  policy?: AutoResolvePolicy;
  /** Our engine's version, checked against the incoming type's earliestVersion. */
  engineVersion?: string;
}

export interface ConflictResolution {
  /** keep: use the loaded definition. useIncoming: replace it. prompt: ask the user, naming both versions. */
  action: 'keep' | 'useIncoming' | 'prompt';
  message: string;
}

const where = (t: TypeDef) => (t.sourceFile && t.sourceFile !== BUILT_IN_SOURCE ? ` in "${t.sourceFile}"` : '');

/** Decides what happens when a file brings a type whose name is already loaded. Never upgrades a palette silently. */
export function resolveTypeConflict(loaded: TypeDef, incoming: TypeDef, opts: ConflictOptions = {}): ConflictResolution {
  const policy = opts.policy ?? 'paletteHigher';
  const lp = !!opts.loadedIsPalette;
  const ip = !!opts.incomingIsPalette;
  const L = `version ${loaded.version}${where(loaded)}`;
  const I = `version ${incoming.version}${where(incoming)}`;

  if (incoming.earliestVersion && opts.engineVersion && compareVersions(opts.engineVersion, incoming.earliestVersion) < 0)
    return { action: 'keep', message: `Type "${incoming.name}" ${I} needs engine version ${incoming.earliestVersion} or later, so ${L} stays in use.` };

  const cmp = compareVersions(incoming.version, loaded.version);
  const same = typesEqual(loaded, incoming);
  if (cmp === 0 && same) return { action: 'keep', message: '' };

  const prompt = (why: string): ConflictResolution => ({
    action: 'prompt',
    message: `Type "${loaded.name}" conflict: the loaded type is ${L}; the file has ${I}. ${why} Choose which version to use.`,
  });
  if (policy === 'never') return prompt('Automatic type conflict resolution is off.');

  if (cmp === 0) {
    // Same version, different content: someone edited a type without raising its version.
    if (loaded.modifiedSinceLastVersion || incoming.modifiedSinceLastVersion)
      return prompt('Both have the same version number but different contents.');
    if (ip && !lp) return { action: 'useIncoming', message: `The palette's ${I} is used for type "${loaded.name}" (same version as ${L}).` };
    return { action: 'keep', message: `${lp ? "The palette's " : 'The loaded '}${L} is used for type "${loaded.name}" (same version as ${I}).` };
  }

  const newer = cmp > 0 ? incoming : loaded;
  const newerIsPalette = cmp > 0 ? ip : lp;
  const olderIsPalette = cmp > 0 ? lp : ip;
  const auto: ConflictResolution = cmp > 0
    ? { action: 'useIncoming', message: `Type "${loaded.name}" updated to ${I} (was ${L}).` }
    : { action: 'keep', message: `Type "${loaded.name}" ${L} is used; the file's ${I} is older and will be updated.` };

  if (policy === 'always') return auto;
  // paletteHigher: when a palette is involved, only a palette may hold the newer version, and the older
  // version must be in a file that is not a palette.
  if (olderIsPalette && !newerIsPalette)
    return prompt(`The newer version ${newer.version} is not in a type palette, so it is not applied automatically.`);
  if (olderIsPalette && newerIsPalette) return prompt('Both versions are in type palette files.');
  return auto;
}

// ---- protection ---------------------------------------------------------------------------------

const HASH_PREFIX = 'sq-sha256';

function randomSalt(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Returns a copy protected with a password ('none' clears protection and the hash). */
export function setTypeProtection(def: TypeDef, protection: 'none' | 'view' | 'edit', password = '', currentPassword?: string): TypeDef {
  if (isProtected(def) && !verifyTypePassword(def, currentPassword))
    throw new TypeProtectionError(`Type "${def.name}" is password protected. Enter its password to change protection.`);
  const next = clone(def);
  if (protection === 'none') { next.protection = 'none'; delete next.passwordHash; return next; }
  if (!password) throw new TypeProtectionError('A protected type needs a password.');
  const salt = randomSalt();
  next.protection = protection;
  next.passwordHash = `${HASH_PREFIX}:${salt}:${sha256Hex(`${salt}:${password}`)}`;
  return next;
}

export const isProtected = (def: TypeDef) => def.protection === 'edit' || def.protection === 'view';

/** True when the password unlocks the type. A protected type with no hash we understand never unlocks. */
export function verifyTypePassword(def: TypeDef, password?: string): boolean {
  if (!isProtected(def)) return true;
  if (password === undefined || !def.passwordHash) return false;
  const [prefix, salt, hash] = def.passwordHash.split(':');
  return prefix === HASH_PREFIX && !!salt && sha256Hex(`${salt}:${password}`) === hash;
}

/** Edit and view protection both block editing the definition. */
export function canEditType(def: TypeDef, password?: string): boolean {
  return verifyTypePassword(def, password);
}

export function assertCanEditType(def: TypeDef, password?: string): void {
  if (!canEditType(def, password))
    throw new TypeProtectionError(`Type "${def.name}" is password protected. Enter its password to edit it.`);
}

/**
 * Edits a type definition on a copy. Refuses a protected type without its password. Protection, the
 * password hash and the source are kept; the copy is marked modified since its last version.
 */
export function editType(def: TypeDef, mutate: (draft: TypeDef) => void, password?: string): TypeDef {
  assertCanEditType(def, password);
  const next = clone(def);
  mutate(next);
  next.name = def.name;
  next.protection = def.protection;
  if (def.passwordHash) next.passwordHash = def.passwordHash; else delete next.passwordHash;
  next.sourceFile = def.sourceFile;
  next.modifiedSinceLastVersion = true;
  return next;
}

/** True when the type's contents must be hidden (view protection, no valid password). */
export function isTypeHidden(def: TypeDef, password?: string): boolean {
  return def.protection === 'view' && !verifyTypePassword(def, password);
}

/**
 * The definition as the Types window may show it. View-protected types without the password come back
 * with their contents removed: name, version and kind only. Instances still work at run time.
 */
export function viewType(def: TypeDef, password?: string): TypeDef {
  if (!isTypeHidden(def, password)) return def;
  const { name, version, kind, protection, sourceFile } = def;
  return { name, version, kind, protection, sourceFile, root: { name, kind: def.root.kind, typeName: name, flags: 0 } };
}
