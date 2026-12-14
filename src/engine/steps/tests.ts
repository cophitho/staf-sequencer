// Behaviours of the test step types (Task 16): limit comparisons, numeric display format and the four
// test types. Comparison semantics: NI docs: steps/limits-tab-numeric-limit-test-edit-tabs.txt.
import { array, clone, field, type PropertyObject } from '../../shared/model/property';
import type { Comparison, Measurement, StepBehavior, StepExec } from '../contracts';
import {
  StepRuntimeError, evalBool, evalNum, evalStr, plainScalar, setStepValue, stepBool, stepProp, stepStr,
  toArray, toNumber,
} from './util';

// ---- numeric comparisons ------------------------------------------------------------------------

/** Comparisons use 14 significant digits (NI: "Comparisons use 14 digits of precision"). */
export function round14(v: number): number {
  return Number.isFinite(v) ? Number(v.toPrecision(14)) : v;
}

/** Comparison types that use only the low limit. */
export const ONE_LIMIT: ReadonlySet<string> = new Set(['EQ', 'NE', 'GT', 'GE', 'LT', 'LE']);
export const ALL_COMPARISONS: Comparison[] =
  ['EQ', 'NE', 'GT', 'GE', 'LT', 'LE', 'GELE', 'GELT', 'GTLE', 'GTLT', 'LTGT', 'LEGE', 'LEGT', 'LTGE', 'LOG', 'EQT'];

/** True when `value` passes `comp` against the limits. EQT expects the computed low/high limits. */
export function compareNumeric(value: number, comp: Comparison | string, low: number, high = 0): boolean {
  const v = round14(value);
  const lo = round14(low);
  const hi = round14(high);
  switch (comp.toUpperCase()) {
    case 'EQ': return v === lo;
    case 'NE': return v !== lo;
    case 'GT': return v > lo;
    case 'GE': return v >= lo;
    case 'LT': return v < lo;
    case 'LE': return v <= lo;
    case 'GELE': case 'EQT': return v >= lo && v <= hi;
    case 'GELT': return v >= lo && v < hi;
    case 'GTLE': return v > lo && v <= hi;
    case 'GTLT': return v > lo && v < hi;
    case 'LTGT': return v < lo || v > hi;
    case 'LEGE': return v <= lo || v >= hi;
    case 'LEGT': return v <= lo || v > hi;
    case 'LTGE': return v < lo || v >= hi;
    case 'LOG': return true;
    default: throw new StepRuntimeError(`Unknown comparison type "${comp}"`);
  }
}

export type ThresholdType = 'PERCENTAGE' | 'PPM' | 'DELTA';

/** Low and high limits of an EQT comparison (Limits tab, Threshold Type table). */
export function eqtLimits(nominal: number, lowerThreshold: number, upperThreshold: number, type: ThresholdType | string): { low: number; high: number } {
  let low: number; let high: number;
  switch (type.toUpperCase()) {
    case 'PPM': low = nominal - (nominal * lowerThreshold) / 1e6; high = nominal + (nominal * upperThreshold) / 1e6; break;
    case 'DELTA': low = nominal - lowerThreshold; high = nominal + upperThreshold; break;
    default: low = nominal - (nominal * lowerThreshold) / 100; high = nominal + (nominal * upperThreshold) / 100;
  }
  return low <= high ? { low, high } : { low: high, high: low };
}

// ---- numeric format (printf subset used by the Numeric Format dialog) ---------------------------

/** Formats a number with a printf-style format: %[flags][width][.prec](f|e|E|g|G|d|i|u|x|X|o|b). */
export function formatNumber(v: number, fmt: string | undefined): string {
  if (!fmt) return String(v);
  return fmt.replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?([feEgGdiuxXob%])/g, (_m, flags: string, w: string, p: string, conv: string) => {
    if (conv === '%') return '%';
    const prec = p === undefined ? undefined : Number(p);
    let s: string;
    const n = Number(v);
    switch (conv) {
      case 'f': s = n.toFixed(prec ?? 6); break;
      case 'e': case 'E': s = expC(n, prec ?? 6); if (conv === 'E') s = s.toUpperCase(); break;
      case 'g': case 'G': {
        const pr = prec === 0 ? 1 : prec ?? 6;
        const exp = n === 0 ? 0 : Math.floor(Math.log10(Math.abs(n)));
        s = exp < -4 || exp >= pr ? expC(n, pr - 1) : n.toFixed(Math.max(0, pr - 1 - exp));
        if (!flags.includes('#')) s = s.replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '$1');
        if (conv === 'G') s = s.toUpperCase();
        break;
      }
      case 'd': case 'i': case 'u': s = String(Math.trunc(n)); break;
      case 'x': case 'X': s = (Math.trunc(n) >>> 0).toString(16); if (conv === 'X') s = s.toUpperCase(); if (flags.includes('#')) s = '0x' + s; break;
      case 'o': s = (Math.trunc(n) >>> 0).toString(8); break;
      default: s = (Math.trunc(n) >>> 0).toString(2);
    }
    if (flags.includes('+') && n >= 0 && /[feEgGdi]/.test(conv)) s = '+' + s;
    else if (flags.includes(' ') && n >= 0 && /[feEgGdi]/.test(conv)) s = ' ' + s;
    const width = w ? Number(w) : 0;
    if (s.length < width) s = flags.includes('-') ? s.padEnd(width) : flags.includes('0') ? padZero(s, width) : s.padStart(width);
    return s;
  });
}
function expC(n: number, prec: number): string {
  const [m, e] = n.toExponential(prec).split('e');
  const ev = Number(e);
  return `${m}e${ev < 0 ? '-' : '+'}${String(Math.abs(ev)).padStart(2, '0')}`;
}
function padZero(s: string, width: number): string {
  const sign = /^[+\- ]/.test(s) ? s[0] : '';
  const body = sign ? s.slice(1) : s;
  return sign + body.padStart(width - sign.length, '0');
}

// ---- reading limits from a step or measurement container ----------------------------------------

interface LimitSet { comp: string; low: number; high?: number; nominal?: number; units?: string; format?: string; useCompExpr: boolean; compExpr: string }

/** Reads comparison and evaluated limits from a container that has Limits, Comp, CompExpr, UseCompExpr. */
function limitsOf(sx: StepExec, owner: PropertyObject, units: string, thresholdType: string, format: string): LimitSet {
  const L = field(owner, 'Limits');
  const get = (n: string) => (L ? field(L, n) : undefined);
  const numOf = (n: string) => Number(plainScalar(get(n)) ?? 0);
  const comp = String(field(owner, 'Comp')?.value ?? 'GELE').toUpperCase();
  const lowV = get('UseLowExpr')?.value ? evalNum(sx, String(get('LowExpr')?.value ?? '')) : numOf('Low');
  const highV = get('UseHighExpr')?.value ? evalNum(sx, String(get('HighExpr')?.value ?? '')) : numOf('High');
  const base = {
    comp, units, format,
    useCompExpr: Boolean(field(owner, 'UseCompExpr')?.value),
    compExpr: String(field(owner, 'CompExpr')?.value ?? ''),
  };
  if (comp === 'EQT') {
    const nominal = numOf('Nominal');
    const { low, high } = eqtLimits(nominal, numOf('LowThreshold'), numOf('HighThreshold'), thresholdType);
    return { ...base, low, high, nominal };
  }
  if (comp === 'LOG') return { ...base, low: lowV };
  return ONE_LIMIT.has(comp) ? { ...base, low: lowV } : { ...base, low: lowV, high: highV };
}

function judge(sx: StepExec, value: number, l: LimitSet): boolean {
  return l.useCompExpr ? evalBool(sx, l.compExpr, false) : compareNumeric(value, l.comp, l.low, l.high ?? 0);
}

function measurement(name: string | undefined, value: number, l: LimitSet, pass: boolean): Measurement {
  const m: Measurement = { value, comp: l.comp as Comparison, low: l.low, status: pass ? 'Passed' : 'Failed' };
  if (name) m.name = name;
  if (l.high !== undefined) m.high = l.high;
  if (l.units) m.units = l.units;
  if (l.format) m.format = l.format;
  if (l.nominal !== undefined) m.nominal = l.nominal;
  return m;
}

// ---- behaviours ---------------------------------------------------------------------------------

const passFail: StepBehavior = {
  type: 'PassFailTest',
  async run(sx) {
    await sx.callModule();
    const pass = evalBool(sx, stepStr(sx, 'DataSource') || 'Step.Result.PassFail', false);
    setStepValue(sx, 'Result.PassFail', pass);
    sx.addMeasurement({ value: pass, status: pass ? 'Passed' : 'Failed' });
    sx.setStatus(pass ? 'Passed' : 'Failed');
  },
};

const numericLimit: StepBehavior = {
  type: 'NumericLimitTest',
  async run(sx) {
    await sx.callModule();
    const value = evalNum(sx, stepStr(sx, 'DataSource') || 'Step.Result.Numeric');
    setStepValue(sx, 'Result.Numeric', value);
    const l = limitsOf(sx, sx.stepProps, stepStr(sx, 'Result.Units'), stepStr(sx, 'ThresholdType', 'PERCENTAGE'), stepStr(sx, 'NumericFormat'));
    const pass = judge(sx, value, l);
    sx.addMeasurement(measurement(undefined, value, l, pass));
    sx.setStatus(pass ? 'Passed' : 'Failed');
  },
};

const multipleNumericLimit: StepBehavior = {
  type: 'NI_MultipleNumericLimitTest',
  async run(sx) {
    await sx.callModule();
    const arr = stepProp(sx, 'Result.Measurement');
    if (!arr || arr.kind !== 'Array') throw new StepRuntimeError('Step.Result.Measurement is missing or is not an array.');
    const meas = arr.elements ?? [];
    let data: number[];
    if (stepBool(sx, 'UseIndividualDataSources')) {
      const srcs = stepProp(sx, 'DataSourceArray')?.elements ?? [];
      data = meas.map((_m, i) => evalNum(sx, String(srcs[i]?.value ?? '')));
    } else {
      data = toArray(sx.evaluate(stepStr(sx, 'DataSource') || 'Step.NumericArray')).map((v) => toNumber(v, 'Step.DataSource'));
    }
    if (data.length < meas.length && stepStr(sx, 'ExtraMeasAction', 'Error').toLowerCase() === 'error') {
      throw new StepRuntimeError(`The data source has ${data.length} value(s) for ${meas.length} measurement(s).`);
    }
    // Pairs of (measurement container, value). Extra data repeats measurements or is an error.
    const pairs: [PropertyObject, number][] = meas.slice(0, data.length).map((m, i) => [m, data[i]]);
    if (data.length > meas.length) {
      const action = stepStr(sx, 'ExtraDataAction', 'Ignore').toLowerCase();
      if (action === 'error') throw new StepRuntimeError(`The data source has ${data.length} values for ${meas.length} measurement(s).`);
      if (action === 'repeatone' || action === 'repeatall') {
        const which = Math.trunc(Number(plainScalar(stepProp(sx, 'MeasToRepeat')) ?? 0));
        for (let i = meas.length; i < data.length; i++) {
          const src = action === 'repeatone' ? meas[which] : meas[i % meas.length];
          if (!src) throw new StepRuntimeError(`Measurement ${which} to repeat does not exist.`);
          const copy = clone(src);
          copy.name = `${src.name}`;
          meas.push(copy);
          pairs.push([copy, data[i]]);
        }
        const grown = array(arr.name, arr.elementType ?? { kind: 'Container' }, meas);
        arr.lowerBounds = grown.lowerBounds; arr.upperBounds = grown.upperBounds;
      }
    }
    let all = true;
    for (const [m, value] of pairs) {
      const dataProp = field(m, 'Data');
      if (dataProp) dataProp.value = value;
      const l = limitsOf(sx, m, String(field(m, 'Units')?.value ?? ''), String(field(m, 'ThresholdType')?.value ?? 'PERCENTAGE'), String(field(m, 'NumericFormat')?.value ?? ''));
      const pass = judge(sx, value, l);
      const st = field(m, 'Status');
      if (st) st.value = pass ? 'Passed' : 'Failed';
      all &&= pass;
      sx.addMeasurement(measurement(m.name, value, l, pass));
    }
    sx.setStatus(all ? 'Passed' : 'Failed');
  },
};

/** String comparison: CaseSensitive, IgnoreCase, LOG, RegexCaseSensitive, RegexIgnoreCase (full match). */
export function compareString(value: string, comp: string, expected: string): boolean {
  switch (comp.toLowerCase()) {
    case 'casesensitive': return value === expected;
    case 'ignorecase': return value.toLowerCase() === expected.toLowerCase();
    case 'log': return true;
    case 'regexcasesensitive': return new RegExp(`^(?:${expected})$`).test(value);
    case 'regexignorecase': return new RegExp(`^(?:${expected})$`, 'i').test(value);
    default: throw new StepRuntimeError(`Unknown string comparison "${comp}"`);
  }
}

const stringValue: StepBehavior = {
  type: 'StringValueTest',
  async run(sx) {
    await sx.callModule();
    const value = evalStr(sx, stepStr(sx, 'DataSource') || 'Step.Result.String');
    setStepValue(sx, 'Result.String', value);
    const expected = stepBool(sx, 'Limits.UseStringExpr') ? evalStr(sx, stepStr(sx, 'Limits.StringExpr')) : stepStr(sx, 'Limits.String');
    const comp = stepStr(sx, 'Comp', 'IgnoreCase');
    const pass = stepBool(sx, 'UseCompExpr') ? evalBool(sx, stepStr(sx, 'CompExpr'), false) : compareString(value, comp, expected);
    sx.addMeasurement({ value, comp: (comp.toLowerCase() === 'casesensitive' ? 'CaseSensitive' : 'IgnoreCase'), low: expected, status: pass ? 'Passed' : 'Failed' });
    sx.setStatus(pass ? 'Passed' : 'Failed');
  },
};

export const testBehaviors: StepBehavior[] = [passFail, numericLimit, multipleNumericLimit, stringValue];
