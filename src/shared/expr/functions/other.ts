// Other functions (NI "Other Expression Functions", NI docs: expr/<Name>.txt). Functions that reach
// outside the property tree call ExprEnv hooks; a missing hook is a run-time error naming the function.
import { hasFlag, PropFlags, setFlag } from '../../model/flags';
import type { PropertyObject } from '../../model/property';
import { makeEnum } from '../evaluator';
import { fail, numCompare, numEqual, truthy } from '../values';
import { findStepIn, groupOf } from './property';
import { ANY, bool, int, num, str, type FnDef } from './types';

const SEVERITY = ['Information', 'Warning', 'Error'];

/** NI Limits Tab: single-limit comparisons use Low; two-limit ones use Low and High. */
function compare(value: number, low: number, high: number, type: string): boolean {
  const lt = (a: number, b: number) => numCompare(a, b) < 0;
  const gt = (a: number, b: number) => numCompare(a, b) > 0;
  const le = (a: number, b: number) => !gt(a, b) && !Number.isNaN(a) && !Number.isNaN(b);
  const ge = (a: number, b: number) => !lt(a, b) && !Number.isNaN(a) && !Number.isNaN(b);
  switch (type) {
    case 'EQ': return numEqual(value, low);
    case 'NE': return !numEqual(value, low);
    case 'GT': return gt(value, low);
    case 'LT': return lt(value, low);
    case 'GE': return ge(value, low);
    case 'LE': return le(value, low);
    case 'GTLT': return gt(value, low) && lt(value, high);
    case 'GELE': case 'EQT': return ge(value, low) && le(value, high);
    case 'GELT': return ge(value, low) && lt(value, high);
    case 'GTLE': return gt(value, low) && le(value, high);
    case 'LTGT': return lt(value, low) || gt(value, high);
    case 'LEGE': return le(value, low) || ge(value, high);
    case 'LEGT': return le(value, low) || gt(value, high);
    case 'LTGE': return lt(value, low) || ge(value, high);
  }
  return fail(`CheckLimits(): unknown comparison type "${type}".`);
}

const SINGLE = new Set(['EQ', 'NE', 'GT', 'LT', 'GE', 'LE']);

export const OTHER_FUNCTIONS: FnDef[] = [
  {
    name: 'AllOf', group: 'Other', min: 1, max: ANY, sig: 'Boolean AllOf(Boolean parameter1, Boolean parameter2, Boolean paramete3, etc.)',
    notes: 'Logical AND with short-circuit: stops at the first False.',
    impl: (a) => a.every((x) => truthy(x.value())),
  },
  {
    name: 'AnyOf', group: 'Other', min: 1, max: ANY, sig: 'Boolean AnyOf(Boolean parameter1, Boolean parameter2, Boolean parameter3, etc.)',
    notes: 'Logical OR with short-circuit: stops at the first True.',
    impl: (a) => a.some((x) => truthy(x.value())),
  },
  {
    name: 'CheckLimits', group: 'Other', min: 4, max: 7,
    sig: 'String CheckLimits(Number value, Number high, Number low, String comparisonType, Boolean doNotCopyToResults = True, Number nominal = 0, String thresholdType = "")',
    notes: 'Returns "Passed" or "Failed" with Numeric Limit Test semantics (14-digit comparisons; single-limit types use low). LOG always passes. EQT uses nominal with PERCENTAGE, PPM or DELTA thresholds taken from low/high. doNotCopyToResults sets DontCopyToResults on limit properties the comparison does not use.',
    impl: (a, fx) => {
      const value = num(fx, a, 0);
      let high = num(fx, a, 1);
      let low = num(fx, a, 2);
      const type = str(fx, a, 3).toUpperCase().replace(/\s|\(.*\)/g, '');
      const dontCopy = bool(fx, a, 4, true);
      const nominal = num(fx, a, 5, 0);
      const threshold = (a[6] ? str(fx, a, 6) : '').toUpperCase();
      if (dontCopy) {
        // Mark limit properties the comparison ignores so they stay out of the result list.
        const mark = (k: number) => {
          const p = a[k].prop();
          if (p && p.kind === 'Number' && !hasFlag(p.flags, PropFlags.DontCopyToResults)) p.flags = setFlag(p.flags, PropFlags.DontCopyToResults);
        };
        if (type === 'LOG') { mark(1); mark(2); } else if (SINGLE.has(type)) mark(1);
      }
      if (type === 'LOG') return 'Passed';
      if (type === 'EQT') {
        const [lowT, highT] = [low, high];
        switch (threshold) {
          case 'PERCENTAGE': low = nominal - (nominal * lowT) / 100; high = nominal + (nominal * highT) / 100; break;
          case 'PPM': low = nominal - (nominal * lowT) / 1e6; high = nominal + (nominal * highT) / 1e6; break;
          case 'DELTA': case '': low = nominal - lowT; high = nominal + highT; break;
          default: return fail(`CheckLimits(): unknown threshold type "${threshold}".`);
        }
      }
      return compare(value, low, high, type) ? 'Passed' : 'Failed';
    },
  },
  {
    name: 'ConvertColor', group: 'Other', min: 1, max: 1, sig: 'Number ConvertColor(Number color)',
    notes: 'Swaps the red and blue bytes: 0x00BBGGRR <-> 0x00RRGGBB.',
    impl: (a, fx) => {
      const c = int(fx, a, 0) >>> 0;
      return ((c & 0xff) << 16 | (c & 0xff00) | ((c >>> 16) & 0xff) | (c & 0xff000000)) >>> 0;
    },
  },
  {
    name: 'CurrentUserHasPrivilege', group: 'Other', min: 1, max: 1, sig: 'Boolean CurrentUserHasPrivilege(String privilegeName)',
    notes: 'Asks the users service (env.currentUserHasPrivilege, Task 52). "*" asks whether anyone is logged in.',
    impl: (a, fx) => fx.hook('currentUserHasPrivilege')(str(fx, a, 0)),
  },
  {
    name: 'Enum', group: 'Other', min: 1, max: 2, sig: 'Enum(String enumType, [String/Number value])',
    notes: 'An enumeration of the named type (env.enumValues). A string picks the enumerator; a number must be a defined value. Without a value, the first enumerator.',
    impl: (a, fx) => makeEnum(str(fx, a, 0), a[1]?.value(), fx.env),
  },
  {
    name: 'Evaluate', group: 'Other', min: 1, max: 1, sig: 'PropertyObject Evaluate(String string)',
    notes: 'Parses and evaluates the string as an expression in the same context.',
    impl: (a, fx) => fx.evaluate(str(fx, a, 0)),
  },
  {
    name: 'FindFile', group: 'Other', min: 1, max: 7, out: [2, 5],
    sig: 'Boolean FindFile(String fileToFind, Boolean useCurSeqFileDir = True, [String PathToFile], Number promptFlag = 1, Number searchFlag = 1, [Out] [Boolean canceled], Boolean isCommand = False)',
    notes: 'Searches the search directories through env.findFile. Writes the full path (or "") to PathToFile; canceled is always False (no prompt).',
    impl: (a, fx) => {
      const name = str(fx, a, 0);
      bool(fx, a, 1, true);
      const found = fx.hook('findFile')(name);
      a[2]?.set(found ?? '');
      a[5]?.set(false);
      return found !== undefined && found !== '';
    },
  },
  {
    name: 'GetEngine', group: 'Other', min: 0, max: 0, sig: 'Engine GetEngine()',
    notes: 'A reference to the engine object (env.getEngine).',
    impl: (_a, fx) => fx.hook('getEngine')(),
  },
  {
    name: 'NoValidation', group: 'Other', min: 0, max: ANY, sig: '#NoValidation(Expression expr)',
    notes: 'Written #NoValidation. Turns off edit-time checking for its argument, or for the rest of the expression when used without parentheses. At run time it returns its argument.',
    impl: (a) => (a.length ? a[a.length - 1].value() : null),
  },
  {
    name: 'OutputMessage', group: 'Other', min: 1, max: 5,
    sig: 'OutputMessage(String message, String category = "", Number severity = 0, [Number textColor], [String icon])',
    notes: 'Sends a message to the Output pane (env.outputMessage). Severity 0 Information, 1 Warning, 2 Error. Returns 0.',
    impl: (a, fx) => {
      const msg = str(fx, a, 0);
      const category = str(fx, a, 1, '');
      const sev = int(fx, a, 2, 0);
      if (sev < 0 || sev > 2) fail(`OutputMessage(): severity must be 0, 1 or 2, found ${sev}.`);
      const extra: { textColor?: number; icon?: string } = {};
      if (a[3]) extra.textColor = int(fx, a, 3);
      if (a[4]) extra.icon = str(fx, a, 4);
      fx.hook('outputMessage')(msg, category, SEVERITY[sev], extra);
      return 0;
    },
  },
  {
    name: 'RGB', group: 'Other', min: 3, max: 3, sig: 'Number RGB(Number redComponent, Number greenComponent, Number blueComponent)',
    notes: 'Little-endian colour 0x00BBGGRR. Components are 0 to 255.',
    impl: (a, fx) => {
      const c = [0, 1, 2].map((k) => {
        const v = int(fx, a, k);
        if (v < 0 || v > 255) fail(`RGB() component ${k + 1} must be 0 to 255, found ${v}.`);
        return v;
      });
      return c[0] | (c[1] << 8) | (c[2] << 16);
    },
  },
  {
    name: 'TargetName', group: 'Other', min: 2, max: 6,
    sig: 'String TargetName(PropertyObject propertyObject, String stepIdOrName, Boolean isExpression = False, Boolean includeStepGroup = False, Number/String stepGroup = -1, Number/String stepGroupToOmit = -1)',
    notes: 'Display name of a Goto target: the step name, optionally prefixed with its step group ("Main: Step"). Uses env.targetName when the host provides it; otherwise searches the tree.',
    impl: (a, fx) => {
      const po = a[0].prop() ?? fail('TargetName() parameter 1 must be a Sequence or SequenceFile.');
      let idOrName = str(fx, a, 1);
      const isExpression = bool(fx, a, 2, false);
      const includeStepGroup = bool(fx, a, 3, false);
      const groupArg = a[4]?.value();
      const omitArg = a[5]?.value();
      const opts = {
        isExpression, includeStepGroup,
        stepGroup: typeof groupArg === 'string' || typeof groupArg === 'number' ? groupArg : -1,
        stepGroupToOmit: typeof omitArg === 'string' || typeof omitArg === 'number' ? omitArg : -1,
      };
      if (fx.env.targetName) return fx.env.targetName(po, idOrName, opts);
      if (isExpression) {
        const v = fx.evaluate(idOrName);
        if (typeof v !== 'string') return fail('TargetName(): the step expression must evaluate to a string.');
        idOrName = v;
      }
      const hit = findStepIn(po, (s) => stepIdOf(s) === idOrName) ?? findStepIn(po, (s, g) => s.name === idOrName && groupMatches(g, opts.stepGroup));
      if (!hit) return idOrName;
      const group = groupOf(hit.group);
      const omit = groupName(opts.stepGroupToOmit);
      return includeStepGroup && group && group.toLowerCase() !== omit?.toLowerCase() ? `${group}: ${hit.step.name}` : hit.step.name;
    },
  },
];

const GROUPS = ['Setup', 'Main', 'Cleanup'];
function groupName(g: number | string): string | undefined {
  if (typeof g === 'string') return g;
  return g >= 0 ? GROUPS[g] : undefined;
}
function groupMatches(group: string, want: number | string): boolean {
  const w = groupName(want);
  return !w || w.toLowerCase() === group.toLowerCase();
}
function stepIdOf(s: PropertyObject): string | undefined {
  const ts = s.fields?.find((f) => f.name.toLowerCase() === 'ts');
  const id = ts?.fields?.find((f) => f.name.toLowerCase() === 'id');
  return typeof id?.value === 'string' ? id.value : undefined;
}
