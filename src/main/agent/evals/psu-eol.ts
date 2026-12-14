// The shared eval bench file (evals/agent/teststand-read.json): PSU_EOL.seq as the add-on's bench ships it, built
// with our own model so the backend tests and the scripted evals read the same facts the add-on evals check.
import { bool, container, num, str } from '../../../shared/model/property';
import { newSequence, newSequenceFile } from '../../../shared/model/factory';
import type { SequenceFileDoc, StationDoc, StepDoc } from '../../../shared/model/doc';
import { assign, resolve } from '../../../shared/model/property';
import { resolveStepType } from '../backend/step-types';

export const PSU_EOL_PATH = 'C:\\tf\\ts-bench\\PSU_EOL.seq';

function set(step: StepDoc, lookup: string, v: number | string): StepDoc {
  assign(resolve(step.props, lookup)!, v);
  return step;
}

function limitTest(name: string, comp: string, low: number, high: number, units: string, source: string): StepDoc {
  const s = resolveStepType('NumericLimitTest').create(name);
  set(s, 'Comp', comp);
  set(s, 'Limits.Low', low);
  set(s, 'Limits.High', high);
  set(s, 'Result.Units', units);
  set(s, 'DataSource', source);
  return s;
}

function statement(name: string, expr: string): StepDoc {
  const s = resolveStepType('Statement').create(name);
  s.settings.postExpression = expr;
  return s;
}

export function psuEol(): SequenceFileDoc {
  const main = newSequence('MainSequence');
  main.locals = container('Locals', [num('Vin', 0), num('Iq', 0)]);
  main.setup = [statement('Power up', 'Locals.Vin = 12.08, Locals.Iq = 0.031')];
  const call = resolveStepType('SequenceCall').create('Call TestFlow_Rail5V');
  call.module = { adapter: 'Sequence', path: '', entry: 'TestFlow_Rail5V', params: [], seqCall: { useCurrentFile: true, executionMode: 'sameThread' } };
  call.adapter = 'Sequence';
  main.main = [
    limitTest('Measure Vin', 'GELE', 12, 12.2, 'V', 'Locals.Vin'),
    limitTest('Measure Iq', 'LE', 0.05, 0, 'A', 'Locals.Iq'),
    call,
  ];
  main.cleanup = [statement('Outputs off', 'Locals.Vin = 0')];
  const rail = newSequence('TestFlow_Rail5V', { comment: 'Checks the 5 V rail.' });
  rail.locals = container('Locals', [num('Vout', 5.02)]);
  rail.main = [limitTest('Measure Vout', 'GELE', 4.9, 5.1, 'V', 'Locals.Vout')];
  return newSequenceFile({ path: PSU_EOL_PATH, sequences: [main, rail], modelOption: { kind: 'station' } });
}

export function benchStation(): StationDoc {
  return {
    stationGlobals: container('StationGlobals', [str('StationName', 'TS-BENCH-1')]),
    options: container('StationOptions', [str('RTEOption', 'ShowDialog'), bool('TracingEnabled', true)]),
    searchDirectories: [],
    typePalettes: [],
    modelPath: 'SequentialModel.seq',
  };
}
