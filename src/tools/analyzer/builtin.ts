// The built-in rule set: every rule NI documents for its Sequence Analyzer, plus a few of ours.
import type { BuiltinRule } from './context';
import { GENERAL_RULES } from './rules-general';
import { FILE_RULES } from './rules-files';
import { OTHER_RULES } from './rules-other';
import { COMPAT_RULES } from './rules-compat';
import type { RuleDef } from './types';

export const BUILTIN_RULES: BuiltinRule[] = [...GENERAL_RULES, ...FILE_RULES, ...OTHER_RULES, ...COMPAT_RULES].map((r) => ({ ...r, source: 'builtin' }));

/** Plain rule definitions (no functions), safe to send over IPC. */
export function builtinRuleDefs(): RuleDef[] {
  return BUILTIN_RULES.map(({ checkFile: _f, checkSystem: _s, ...def }) => def);
}

export { R } from './rules-general';
export { RF } from './rules-files';
export { RO } from './rules-other';
export { RC } from './rules-compat';
