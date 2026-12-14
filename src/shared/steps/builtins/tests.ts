// Test step types (Task 16): Pass/Fail Test, Numeric Limit Test, Multiple Numeric Limit Test, String Value
// Test. Property names follow NI's step reference (NI docs: steps/*-test-step.txt).
import { register } from '../catalog';
import { array, bool, container, num, str, type PropertyObject } from '../../model/property';
import { defineStepType, exprProp } from './custom';

/** Limits container shared by Numeric Limit Test and each NI_LimitMeasurement. */
export function numericLimits(low = 0, high = 0): PropertyObject {
  return container('Limits', [
    num('Low', low), num('High', high),
    exprProp('LowExpr'), exprProp('HighExpr'), bool('UseLowExpr'), bool('UseHighExpr'),
    // EQT (== +/-): Nominal plus Lower/Upper thresholds, interpreted by Step.ThresholdType.
    num('Nominal', 0), num('LowThreshold', 0), num('HighThreshold', 0),
  ]);
}

/** One element of Step.Result.Measurement (NI_LimitMeasurement). */
export function limitMeasurement(name: string, comp = 'GELE', low = 0, high = 0): PropertyObject {
  return container(name, [
    numericLimits(low, high), str('Units'), str('Comp', comp), exprProp('CompExpr'), bool('UseCompExpr'),
    num('Data', 0), str('Status'), str('ThresholdType', 'PERCENTAGE'), str('NumericFormat'),
  ], 'NI_LimitMeasurement');
}

export const PASS_FAIL_TEST = defineStepType({
  type: 'PassFailTest', displayName: 'Pass/Fail Test', category: 'Tests', usesModule: true, adapter: 'None',
  description: 'Calls a code module that makes its own pass/fail determination.',
  editTabs: ['Data Source'],
  result: () => [bool('PassFail', false)],
  props: () => [str('InBuf'), exprProp('DataSource', 'Step.Result.PassFail')],
});

export const NUMERIC_LIMIT_TEST = defineStepType({
  type: 'NumericLimitTest', displayName: 'Numeric Limit Test', category: 'Tests', usesModule: true, adapter: 'None',
  description: 'Compares a numeric measurement against limits.',
  editTabs: ['Limits', 'Data Source'],
  result: () => [num('Numeric', 0), str('Units')],
  props: () => [
    numericLimits(),
    container('RawLimits', [str('Low', '0'), str('High', '0'), str('Nominal', '0')]),
    str('Comp', 'GELE'), exprProp('CompExpr'), bool('UseCompExpr'),
    str('ThresholdType', 'PERCENTAGE'), str('NumericFormat'),
    str('InBuf'), exprProp('DataSource', 'Step.Result.Numeric'),
  ],
});

export const MULTIPLE_NUMERIC_LIMIT_TEST = defineStepType({
  type: 'NI_MultipleNumericLimitTest', displayName: 'Multiple Numeric Limit Test', category: 'Tests', usesModule: true, adapter: 'None',
  description: 'Limit checks a set of related measurements in one step; passes when all pass.',
  editTabs: ['Limits', 'Data Source'],
  result: () => [array('Measurement', { kind: 'Container', typeName: 'NI_LimitMeasurement' }, [limitMeasurement('Measurement 0')])],
  props: () => [
    exprProp('DataSource', 'Step.NumericArray'),
    array('NumericArray', { kind: 'Number' }, []),
    bool('UseIndividualDataSources', false),
    array('DataSourceArray', { kind: 'String' }, [str('[0]', '')]),
    num('ExpectedNumMeasure', 1),
    // Ignore | RepeatOne | RepeatAll | Error  /  Ignore | Error
    str('ExtraDataAction', 'Ignore'), num('MeasToRepeat', 0), str('ExtraMeasAction', 'Error'),
    str('InBuf'),
  ],
});

export const STRING_VALUE_TEST = defineStepType({
  type: 'StringValueTest', displayName: 'String Value Test', category: 'Tests', usesModule: true, adapter: 'None',
  description: 'Compares a string the code module returns with the expected string.',
  editTabs: ['Limits', 'Data Source'],
  result: () => [str('String')],
  props: () => [
    container('Limits', [str('String'), exprProp('StringExpr'), bool('UseStringExpr')]),
    // CaseSensitive | IgnoreCase | LOG, plus RegexCaseSensitive | RegexIgnoreCase (ECMAScript patterns)
    str('Comp', 'IgnoreCase'), exprProp('CompExpr'), bool('UseCompExpr'),
    str('InBuf'), exprProp('DataSource', 'Step.Result.String'),
  ],
});

register(PASS_FAIL_TEST, NUMERIC_LIMIT_TEST, MULTIPLE_NUMERIC_LIMIT_TEST, STRING_VALUE_TEST);
