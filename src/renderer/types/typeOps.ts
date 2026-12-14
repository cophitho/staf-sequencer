// Pure helpers for the Types window: new named types, edits that respect protection, and version bumps.
import type { TypeDef } from '../../shared/model/doc';
import type { NumRep, PropertyObject } from '../../shared/model/property';
import { bool, container, num, str } from '../../shared/model/property';
import { arrayType, bumpVersion, containerType, dataType, editType, enumType, numericType, referenceType } from '../../shared/model/types';
import type { SeqEditOp } from '../../shared/ops/seq-edit-op';
import { uniqueName } from '../variables/varOps';

export type NewTypeKind = 'Container' | 'Number' | 'Int64' | 'UInt64' | 'String' | 'Boolean' | 'Reference' | 'Enum' | 'ArrayOfNumber' | 'ArrayOfString';

export function newTypeDef(kind: NewTypeKind, taken: string[], sourceFile: string): TypeDef {
  const base = { Container: 'Type', Number: 'NumberType', Int64: 'Int64Type', UInt64: 'UInt64Type', String: 'StringType', Boolean: 'BooleanType', Reference: 'ReferenceType', Enum: 'EnumType', ArrayOfNumber: 'NumberArrayType', ArrayOfString: 'StringArrayType' }[kind];
  const name = uniqueName(base, taken);
  const over = { sourceFile };
  switch (kind) {
    case 'Container': return containerType(name, [], over);
    case 'Number': return dataType(name, num(name, 0), over);
    case 'Int64': case 'UInt64': return numericType(name, kind as NumRep, over);
    case 'String': return dataType(name, str(name), over);
    case 'Boolean': return dataType(name, bool(name), over);
    case 'Reference': return referenceType(name, over);
    case 'Enum': return enumType(name, [{ name: 'Value0', value: 0 }, { name: 'Value1', value: 1 }], {}, over);
    case 'ArrayOfNumber': return arrayType(name, { kind: 'Number' }, [0], [-1], over);
    case 'ArrayOfString': return arrayType(name, { kind: 'String' }, [0], [-1], over);
  }
}

/** One op that replaces a file's type with an edited copy; protection is checked by editType and the op. */
export function editTypeOp(def: TypeDef, mutate: (d: TypeDef) => void, password?: string): SeqEditOp {
  return { op: 'updateType', type: editType(def, mutate, password), password };
}

/** Renaming a type: TestStand types are keyed by name, so the file gets a delete and an add. */
export function renameTypeOps(def: TypeDef, newName: string, taken: string[]): SeqEditOp[] {
  if (taken.some((t) => t.toLowerCase() === newName.toLowerCase() && t !== def.name)) throw new Error(`A type named "${newName}" already exists.`);
  const next: TypeDef = { ...def, name: newName, root: { ...def.root, name: newName, typeName: newName }, modifiedSinceLastVersion: true };
  return [{ op: 'deleteType', name: def.name }, { op: 'addType', type: next }];
}

export function versionBumped(def: TypeDef): TypeDef {
  return { ...def, version: bumpVersion(def.version), modifiedSinceLastVersion: false };
}

/** Where a type lives, for grouping in the Types window. */
export function typeGroup(def: TypeDef): 'builtIn' | 'file' | 'palette' {
  if (def.sourceFile === '<built-in>') return 'builtIn';
  return /\.ini$/i.test(def.sourceFile) ? 'palette' : 'file';
}

export function emptyRoot(def: TypeDef): PropertyObject {
  return def.root ?? container(def.name);
}
