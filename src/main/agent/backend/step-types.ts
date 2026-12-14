// Step types and adapters as the agent names them (Ops.cs ResolveStepType, TypeAliases and the adapter words of
// StepAdd), resolved against our step catalog. The catalog wins; the templates below cover types whose family file
// has not registered yet, with the property names NI's step reference uses (the steps lane uses the same names).
import { baseResult, defaultSettings, newStep } from '../../../shared/model/factory';
import { array, bool, clone, container, field, num, str, type PropertyObject } from '../../../shared/model/property';
import type { AdapterId, ModuleCall, SequenceFileDoc, StepDoc, TypeDef } from '../../../shared/model/doc';
import { getStepType, stepTypes } from '../../../shared/steps/registry';
import { GatewayError } from './errors';

const ALIASES: Record<string, string> = {
  'numeric limit test': 'NumericLimitTest', 'pass/fail test': 'PassFailTest', 'pass fail test': 'PassFailTest',
  'string value test': 'StringValueTest', 'multiple numeric limit test': 'NI_MultipleNumericLimitTest',
  multiplenumericlimittest: 'NI_MultipleNumericLimitTest', 'message popup': 'MessagePopup', 'sequence call': 'SequenceCall',
  'call executable': 'CallExecutable', 'property loader': 'PropertyLoader', 'else if': 'ElseIf', 'for each': 'ForEach',
  'do while': 'DoWhile',
};

/** A step built from a template: Step.Result plus the type's own instance properties. */
function templated(type: string, name: string, result: PropertyObject[], props: PropertyObject[], recordResult = true): StepDoc {
  const r = baseResult();
  r.fields!.push(...result);
  return newStep(type, name, { props: container('Step', [r, ...props]), settings: defaultSettings(recordResult ? {} : { recordResult: false }) });
}

const limits = () => container('Limits', [num('Low', 0), num('High', 0)]);

/** Fallback templates, used only while the catalog has no type of that name. */
const TEMPLATES: Record<string, (name: string) => StepDoc> = {
  NumericLimitTest: (n) => templated('NumericLimitTest', n, [num('Numeric', 0), str('Units')], [limits(), str('Comp', 'GELE'), str('DataSource', 'Step.Result.Numeric')]),
  PassFailTest: (n) => templated('PassFailTest', n, [bool('PassFail', false)], [str('DataSource', 'Step.Result.PassFail')]),
  StringValueTest: (n) => templated('StringValueTest', n, [str('String')], [container('Limits', [str('String')]), str('Comp', 'IgnoreCase'), str('DataSource', 'Step.Result.String')]),
  NI_MultipleNumericLimitTest: (n) => templated('NI_MultipleNumericLimitTest', n,
    [array('Measurement', { kind: 'Container', typeName: 'NI_LimitMeasurement' }, [container('Measurement 0', [limits(), str('Units'), str('Comp', 'GELE'), num('Data', 0)], 'NI_LimitMeasurement')])],
    [str('DataSource', 'Step.NumericArray'), array('NumericArray', { kind: 'Number' }, [])]),
  MessagePopup: (n) => templated('MessagePopup', n, [num('ButtonHit', 0), str('Response')],
    [str('TitleExpr', '"Message Popup"'), str('MessageExpr', '""'), str('Button1Label', '"OK"'), str('Button2Label', '""'), num('DefaultButton', 1), bool('ShowResponse', false)], false),
  NI_Wait: (n) => templated('NI_Wait', n, [], [str('WaitType', 'Time'), str('TimeExpr', '0')], false),
  CallExecutable: (n) => templated('CallExecutable', n, [num('ExitCode', 0)],
    [str('Executable', ''), str('Arguments', ''), str('WorkingDirectory', ''), str('WaitCondition', 'WaitForExit'), str('ExitCodeComparison', 'NoCheck')]),
  PropertyLoader: (n) => templated('PropertyLoader', n, [num('NumPropertiesApplied', 0), num('NumPropertiesRead', 0)], [str('SourceType', 'File'), str('FilePath', '')]),
};

export interface ResolvedType {
  /** The type name the step gets (catalog, template or the file's custom type). */
  name: string;
  create(stepName: string): StepDoc;
  custom?: TypeDef;
  usesModule: boolean;
}

/** A custom step type's instance: its template deep-copied, its default settings, its adapter (Task 23 rules). */
export function instantiateCustom(t: TypeDef, name: string): StepDoc {
  const props = clone(t.root);
  props.name = 'Step';
  delete props.typeName;
  if (!field(props, 'Result')) (props.fields ??= []).unshift(baseResult());
  return newStep(t.name, name, {
    adapter: t.stepType?.adapter ?? t.stepType?.designAdapter ?? 'None',
    props,
    settings: defaultSettings(clone(t.stepType?.defaultSettings ?? {})),
  });
}

/** A step type by its name, the short name the editor shows ("If"), TestStand's ("NI_Flow_If") or a custom type. */
export function resolveStepType(type: string, doc?: SequenceFileDoc): ResolvedType {
  const wanted = String(type || '').trim();
  if (!wanted) throw new GatewayError('bad_request', 'type is required.');
  const canon = ALIASES[wanted.toLowerCase()] ?? wanted;
  const custom = doc?.types.find((t) => t.kind === 'StepType' && t.name.toLowerCase() === canon.toLowerCase());
  if (custom) return { name: custom.name, create: (n) => instantiateCustom(custom, n), custom, usesModule: true };
  const base = canon.replace(/^NI_Flow_/i, '').replace(/^NI_/i, '');
  for (const c of [canon, base, `NI_Flow_${base}`, `NI_${base}`]) {
    const info = getStepType(c) ?? stepTypes().find((t) => t.type.toLowerCase() === c.toLowerCase());
    if (info) {
      if (info.unsupported) throw new GatewayError('bad_request', `${info.displayName} is an NI-only step type: Test Sequencer keeps it in files but cannot add or run it.`);
      return { name: info.type, create: (n) => info.create(n), usesModule: info.usesModule };
    }
  }
  for (const c of [canon, base, `NI_${base}`]) {
    const key = Object.keys(TEMPLATES).find((k) => k.toLowerCase() === c.toLowerCase());
    if (key) return { name: key, create: TEMPLATES[key], usesModule: /Test$|^CallExecutable$/.test(key) };
  }
  throw new GatewayError('not_found', `Test Sequencer has no step type named "${wanted}". ts_station lists the ones on this station.`);
}

/** Every step type the agent can add: the catalog, the fallback templates, and the file's custom types. */
export function knownStepTypes(doc?: SequenceFileDoc): { name: string; palette: string; displayName?: string }[] {
  const seen = new Set<string>();
  const out: { name: string; palette: string; displayName?: string }[] = [];
  for (const t of stepTypes()) {
    if (t.unsupported || seen.has(t.type)) continue;
    seen.add(t.type);
    out.push({ name: t.type, palette: 'built-in', displayName: t.displayName });
  }
  for (const k of Object.keys(TEMPLATES)) if (!seen.has(k)) { seen.add(k); out.push({ name: k, palette: 'built-in' }); }
  for (const t of doc?.types ?? []) if (t.kind === 'StepType' && !seen.has(t.name)) out.push({ name: t.name, palette: 'this file' });
  return out;
}

export const ADAPTERS: AdapterId[] = ['None', 'Sequence', 'Python', 'DotNet', 'DLL', 'CVI', 'ActiveX', 'LabVIEW', 'HTBasic', 'LabFlow', 'SCPI', 'Executable'];

/** Names an engineer uses -> our adapter ids. */
export function adapterId(word: string): AdapterId {
  const k = String(word || '').trim().toLowerCase().replace(/ adapter$/, '');
  const id: AdapterId | undefined =
    k === 'labview' || k === 'lv' || k === 'g' || k === 'g flexible vi' ? 'LabVIEW'
      : k === '.net' || k === 'dotnet' || k === 'net' ? 'DotNet'
        : k === 'cvi' || k === 'c' || k === 'labwindows/cvi' || k === 'c/cvi' ? 'CVI'
          : k === 'dll' || k === 'c/c++ dll' || k === 'dll flexible' ? 'DLL'
            : k === 'activex' || k === 'com' || k === 'automation' ? 'ActiveX'
              : k === 'python' ? 'Python'
                : k === 'htbasic' ? 'HTBasic'
                  : k === 'none' || k === '' ? 'None'
                    : k === 'sequence' ? 'Sequence'
                      : ADAPTERS.find((a) => a.toLowerCase() === k);
  if (!id) throw new GatewayError('not_found', `Test Sequencer has no adapter named like ${word}. Adapters: ${ADAPTERS.join(', ')}.`);
  return id;
}

/** The empty module a new step gets for its adapter (the Python Return Value always exists, as in TestStand). */
export function emptyModule(adapter: AdapterId): ModuleCall | undefined {
  if (adapter === 'None') return undefined;
  if (adapter === 'Python') return { adapter, path: '', entry: '', params: [{ name: 'Return Value', valueExpr: '', direction: 'return' }] };
  return { adapter, path: '', entry: '', params: [] };
}
