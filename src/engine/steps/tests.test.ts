import { describe, expect, it } from 'vitest';
import { array, field, num, resolve, str } from '../../shared/model/property';
import { MULTIPLE_NUMERIC_LIMIT_TEST, NUMERIC_LIMIT_TEST, PASS_FAIL_TEST, STRING_VALUE_TEST, limitMeasurement } from '../../shared/steps/builtins/tests';
import { compareNumeric, compareString, eqtLimits, formatNumber, testBehaviors } from './tests';
import { fakeExec, runBehavior } from './testing';
import { setValue } from '../../shared/model/property';

const B = (t: string) => testBehaviors.find((b) => b.type === t)!;

// One row per comparison type: value, low, high, expected.
const TABLE: [string, number, number, number, boolean][] = [
  ['EQ', 5, 5, 0, true], ['EQ', 5.000000000000001, 5, 0, true], ['EQ', 5.1, 5, 0, false],
  ['NE', 5, 5, 0, false], ['NE', 4, 5, 0, true],
  ['GT', 6, 5, 0, true], ['GT', 5, 5, 0, false],
  ['GE', 5, 5, 0, true], ['GE', 4.9, 5, 0, false],
  ['LT', 4, 5, 0, true], ['LT', 5, 5, 0, false],
  ['LE', 5, 5, 0, true], ['LE', 5.1, 5, 0, false],
  ['GELE', 1, 1, 2, true], ['GELE', 2, 1, 2, true], ['GELE', 2.1, 1, 2, false],
  ['GELT', 1, 1, 2, true], ['GELT', 2, 1, 2, false],
  ['GTLE', 1, 1, 2, false], ['GTLE', 2, 1, 2, true],
  ['GTLT', 1.5, 1, 2, true], ['GTLT', 1, 1, 2, false], ['GTLT', 2, 1, 2, false],
  ['LTGT', 0.5, 1, 2, true], ['LTGT', 2.5, 1, 2, true], ['LTGT', 1, 1, 2, false], ['LTGT', 2, 1, 2, false],
  ['LEGE', 1, 1, 2, true], ['LEGE', 2, 1, 2, true], ['LEGE', 1.5, 1, 2, false],
  ['LEGT', 1, 1, 2, true], ['LEGT', 2, 1, 2, false], ['LEGT', 2.1, 1, 2, true],
  ['LTGE', 1, 1, 2, false], ['LTGE', 0.9, 1, 2, true], ['LTGE', 2, 1, 2, true],
  ['LOG', 123, 0, 0, true],
];

describe('numeric comparison types', () => {
  it.each(TABLE)('%s: value %d against [%d, %d] is %s', (comp, v, lo, hi, want) => {
    expect(compareNumeric(v, comp, lo, hi)).toBe(want);
  });

  it.each(TABLE)('Numeric Limit Test step with %s: value %d against [%d, %d] is %s', async (comp, v, lo, hi, want) => {
    const step = NUMERIC_LIMIT_TEST.create('Voltage');
    setValue(step.props, 'Comp', comp);
    setValue(step.props, 'Limits.Low', lo);
    setValue(step.props, 'Limits.High', hi);
    setValue(step.props, 'Result.Units', 'V');
    const sx = fakeExec(step, { module: (s) => setValue(s.stepProps, 'Result.Numeric', v) });
    await runBehavior(B('NumericLimitTest'), sx);
    expect(sx.status).toBe(want ? 'Passed' : 'Failed');
    expect(sx.measurements[0]).toMatchObject({ value: v, comp, low: lo, units: 'V', status: want ? 'Passed' : 'Failed' });
    expect('high' in sx.measurements[0]).toBe(!['EQ', 'NE', 'GT', 'GE', 'LT', 'LE', 'LOG'].includes(comp));
  });

  it('EQT computes limits from nominal and thresholds', () => {
    expect(eqtLimits(10, 5, 10, 'PERCENTAGE')).toEqual({ low: 9.5, high: 11 });
    expect(eqtLimits(1e6, 100, 200, 'PPM')).toEqual({ low: 999900, high: 1000200 });
    expect(eqtLimits(3, 0.1, 0.2, 'DELTA')).toEqual({ low: 2.9, high: 3.2 });
    expect(compareNumeric(10.9, 'EQT', 9.5, 11)).toBe(true);
  });

  it('EQT step uses Nominal and thresholds, and the data source', async () => {
    const step = NUMERIC_LIMIT_TEST.create('Tol');
    setValue(step.props, 'Comp', 'EQT');
    setValue(step.props, 'Limits.Nominal', 5);
    setValue(step.props, 'Limits.LowThreshold', 0.1);
    setValue(step.props, 'Limits.HighThreshold', 0.1);
    setValue(step.props, 'ThresholdType', 'DELTA');
    setValue(step.props, 'DataSource', 'Locals.V * 2');
    const sx = fakeExec(step, { locals: [num('V', 2.55)] });
    await runBehavior(B('NumericLimitTest'), sx);
    expect(sx.status).toBe('Passed');
    expect(resolve(step.props, 'Result.Numeric')!.value).toBeCloseTo(5.1);
    expect(sx.measurements[0]).toMatchObject({ comp: 'EQT', low: 4.9, high: 5.1, nominal: 5 });
  });

  it('limit expressions and comparison expressions', async () => {
    const step = NUMERIC_LIMIT_TEST.create();
    setValue(step.props, 'Limits.UseLowExpr', true);
    setValue(step.props, 'Limits.LowExpr', 'Locals.Lo');
    setValue(step.props, 'Limits.High', 10);
    const sx = fakeExec(step, { locals: [num('Lo', 3)], module: (s) => setValue(s.stepProps, 'Result.Numeric', 2) });
    await runBehavior(B('NumericLimitTest'), sx);
    expect(sx.status).toBe('Failed');
    expect(sx.measurements[0].low).toBe(3);

    const step2 = NUMERIC_LIMIT_TEST.create();
    setValue(step2.props, 'UseCompExpr', true);
    setValue(step2.props, 'CompExpr', 'Step.Result.Numeric > 100');
    const sx2 = fakeExec(step2, { module: (s) => setValue(s.stepProps, 'Result.Numeric', 150) });
    await runBehavior(B('NumericLimitTest'), sx2);
    expect(sx2.status).toBe('Passed');
  });

  it('numeric format renders the Numeric Format dialog formats', () => {
    expect(formatNumber(3.14159, '%.2f')).toBe('3.14');
    expect(formatNumber(255, '%x')).toBe('ff');
    expect(formatNumber(255, '%#X')).toBe('0xFF');
    expect(formatNumber(8, '%o')).toBe('10');
    expect(formatNumber(5, '%b')).toBe('101');
    expect(formatNumber(12345.678, '%.3e')).toBe('1.235e+04');
    expect(formatNumber(0.5, '%g')).toBe('0.5');
    expect(formatNumber(42.9, '%d')).toBe('42');
    expect(formatNumber(7, '%05d')).toBe('00007');
    expect(formatNumber(7, '%+d')).toBe('+7');
  });

  it('numeric format is recorded on the measurement', async () => {
    const step = NUMERIC_LIMIT_TEST.create();
    setValue(step.props, 'NumericFormat', '%.3f');
    const sx = fakeExec(step);
    await runBehavior(B('NumericLimitTest'), sx);
    expect(sx.measurements[0].format).toBe('%.3f');
  });
});

describe('Pass/Fail Test', () => {
  it('uses Step.Result.PassFail and a custom data source', async () => {
    const step = PASS_FAIL_TEST.create();
    const sx = fakeExec(step, { module: (s) => setValue(s.stepProps, 'Result.PassFail', true) });
    await runBehavior(B('PassFailTest'), sx);
    expect(sx.status).toBe('Passed');

    const step2 = PASS_FAIL_TEST.create();
    setValue(step2.props, 'DataSource', 'Locals.Gain * 2 > 12');
    const sx2 = fakeExec(step2, { locals: [num('Gain', 5)] });
    await runBehavior(B('PassFailTest'), sx2);
    expect(sx2.status).toBe('Failed');
    expect(resolve(step2.props, 'Result.PassFail')!.value).toBe(false);
  });
});

describe('Multiple Numeric Limit Test', () => {
  function mnlt(meas: ReturnType<typeof limitMeasurement>[], data: number[]) {
    const step = MULTIPLE_NUMERIC_LIMIT_TEST.create();
    const r = resolve(step.props, 'Result.Measurement')!;
    r.elements = meas; r.lowerBounds = [0]; r.upperBounds = [meas.length - 1];
    const na = resolve(step.props, 'NumericArray')!;
    const filled = array('NumericArray', { kind: 'Number' }, data.map((d, i) => num(`[${i}]`, d)));
    Object.assign(na, filled);
    return step;
  }

  it('passes when every measurement passes, each with its own comparison', async () => {
    const step = mnlt([limitMeasurement('Vcc', 'GELE', 4.5, 5.5), limitMeasurement('Icc', 'LT', 0.2)], [5, 0.1]);
    const sx = fakeExec(step);
    await runBehavior(B('NI_MultipleNumericLimitTest'), sx);
    expect(sx.status).toBe('Passed');
    expect(sx.measurements.map((m) => m.name)).toEqual(['Vcc', 'Icc']);
    expect(field(resolve(step.props, 'Result.Measurement')!.elements![1], 'Data')!.value).toBe(0.1);
  });

  it('fails when one fails; extra data repeats or errors as configured', async () => {
    const step = mnlt([limitMeasurement('A', 'GELE', 0, 1)], [0.5, 2, 0.7]);
    setValue(step.props, 'ExtraDataAction', 'RepeatOne');
    const sx = fakeExec(step);
    await runBehavior(B('NI_MultipleNumericLimitTest'), sx);
    expect(sx.measurements.map((m) => m.status)).toEqual(['Passed', 'Failed', 'Passed']);
    expect(sx.status).toBe('Failed');

    const step2 = mnlt([limitMeasurement('A', 'GELE', 0, 1)], [0.5, 2]);
    setValue(step2.props, 'ExtraDataAction', 'Error');
    await expect(runBehavior(B('NI_MultipleNumericLimitTest'), fakeExec(step2))).rejects.toThrow(/2 values for 1/);

    const step3 = mnlt([limitMeasurement('A'), limitMeasurement('B')], [0.5]);
    await expect(runBehavior(B('NI_MultipleNumericLimitTest'), fakeExec(step3))).rejects.toThrow(/1 value/);
  });

  it('individual data sources', async () => {
    const step = mnlt([limitMeasurement('A', 'GT', 1), limitMeasurement('B', 'LT', 1)], []);
    setValue(step.props, 'UseIndividualDataSources', true);
    const dsa = resolve(step.props, 'DataSourceArray')!;
    Object.assign(dsa, array('DataSourceArray', { kind: 'String' }, [str('[0]', 'Locals.X'), str('[1]', 'Locals.X - 2')]));
    const sx = fakeExec(step, { locals: [num('X', 2)] });
    await runBehavior(B('NI_MultipleNumericLimitTest'), sx);
    expect(sx.status).toBe('Passed');
  });
});

describe('String Value Test', () => {
  it.each([
    ['CaseSensitive', 'SYS OK', 'SYS OK', true], ['CaseSensitive', 'sys ok', 'SYS OK', false],
    ['IgnoreCase', 'sys ok', 'SYS OK', true], ['IgnoreCase', 'sys', 'SYS OK', false],
    ['RegexCaseSensitive', 'FW 1.2.3', 'FW \\d+\\.\\d+\\.\\d+', true], ['RegexIgnoreCase', 'fw 1.2', 'FW \\d+\\.\\d+', true],
    ['LOG', 'anything', 'x', true],
  ])('%s: "%s" vs "%s" is %s', async (comp, value, expected, want) => {
    expect(compareString(value, comp, expected)).toBe(want);
    const step = STRING_VALUE_TEST.create();
    setValue(step.props, 'Comp', comp);
    setValue(step.props, 'Limits.String', expected);
    const sx = fakeExec(step, { module: (s) => setValue(s.stepProps, 'Result.String', value) });
    await runBehavior(B('StringValueTest'), sx);
    expect(sx.status).toBe(want ? 'Passed' : 'Failed');
  });

  it('expected string by expression', async () => {
    const step = STRING_VALUE_TEST.create();
    setValue(step.props, 'Limits.UseStringExpr', true);
    setValue(step.props, 'Limits.StringExpr', '"Rev" + Locals.R');
    setValue(step.props, 'DataSource', '"REVB"');
    const sx = fakeExec(step, { locals: [str('R', 'B')] });
    await runBehavior(B('StringValueTest'), sx);
    expect(sx.status).toBe('Passed');
  });
});
