// The function table: all 84 functions from NI docs: expression_functions.txt, keyed by lower-case name.
import { ARRAY_FUNCTIONS } from './array';
import { NUMERIC_FUNCTIONS } from './numeric';
import { OTHER_FUNCTIONS } from './other';
import { PROPERTY_FUNCTIONS } from './property';
import { STRING_FUNCTIONS } from './string';
import { SWITCHING_FUNCTIONS } from './switching';
import { TIME_FUNCTIONS } from './time';
import type { FnDef, Group } from './types';

export const ALL_FUNCTIONS: FnDef[] = [
  ...ARRAY_FUNCTIONS, ...NUMERIC_FUNCTIONS, ...OTHER_FUNCTIONS, ...PROPERTY_FUNCTIONS,
  ...STRING_FUNCTIONS, ...SWITCHING_FUNCTIONS, ...TIME_FUNCTIONS,
];

export const FUNCTIONS = new Map<string, FnDef>();
for (const f of ALL_FUNCTIONS) {
  FUNCTIONS.set(f.name.toLowerCase(), f);
  for (const alias of f.aliases ?? []) FUNCTIONS.set(alias.toLowerCase(), f);
}

export const GROUP_ORDER: Group[] = ['Array', 'Numeric', 'Other', 'Property', 'String', 'Switching', 'Time'];

export function functionNames(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const g of GROUP_ORDER) out[g] = ALL_FUNCTIONS.filter((f) => f.group === g).map((f) => f.name);
  return out;
}

export type { FnDef, Group };
