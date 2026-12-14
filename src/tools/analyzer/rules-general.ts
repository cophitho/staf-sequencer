// General rules about expressions, step values and block structure (tsa-rules-description: General).
import type { SequenceDoc, StepDoc } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import { container, field, type PropertyObject } from '../../shared/model/property';
import { blockStructure, flowKind } from '../common/flow';
import { badEscapes, NO_VALIDATION, varRefs } from '../common/expr-scan';
import { groupSteps, stepExpressions, walkProps, type ExprRef } from '../common/walk';
import { FLOW_PROPS } from '../../shared/steps/contracts';
import type { BuiltinRule, FileCtx } from './context';

export const R = {
  expressions: 'SQ_ExpressionsValid',
  undefinedVars: 'SQ_VariablesDefined',
  dynamicProp: 'SQ_MissingDynamicProperty',
  escapes: 'SQ_ValidEscapes',
  suppress: 'SQ_NoValidationUsed',
  stepValues: 'SQ_StepPropertiesValid',
  blocks: 'SQ_BlockStructure',
  gotoIntoBlock: 'SQ_GotoIntoBlock',
  duplicateIds: 'SQ_DuplicateStepIds',
  runMode: 'SQ_NormalRunMode',
} as const;

/** The context shape expressions are checked against: the step's view of the property tree. */
export function exprContext(c: FileCtx, ref: ExprRef): PropertyObject {
  const seq = ref.place?.seq;
  const locals = seq ? structuredClone(seq.locals) : container('Locals');
  if (!field(locals, 'ResultList')) (locals.fields ??= []).push({ name: 'ResultList', kind: 'Array', elementType: { kind: 'Container' }, elements: [], lowerBounds: [0], upperBounds: [-1], flags: 0 });
  return container('ThisContext', [
    { ...locals, name: 'Locals' },
    { ...(seq ? seq.parameters : container('Parameters')), name: 'Parameters' },
    { ...c.doc.fileGlobals, name: 'FileGlobals' },
    { ...(c.deps.station?.stationGlobals ?? container('StationGlobals')), name: 'StationGlobals' },
    { ...(ref.place ? ref.place.step.props : container('Step')), name: 'Step' },
    container('RunState'),
  ]);
}

/** Resolves name segments under a variable root; returns the first missing name, or undefined if found. */
export function missingName(root: PropertyObject, names: string[]): string | undefined {
  let cur: PropertyObject | undefined = root;
  for (const n of names) {
    if (!cur) return undefined;
    // Past an array, a reference or an unexpanded named type we cannot know the shape at edit time.
    if (cur.kind === 'Array' || cur.kind === 'Reference') return undefined;
    if (cur.kind === 'Container' && !cur.fields?.length && cur.typeName) return undefined;
    if (cur.kind !== 'Container') return undefined;
    const next = field(cur, n);
    if (!next) return n;
    cur = next;
  }
  return undefined;
}

function rootOf(c: FileCtx, ref: ExprRef, scope: string): PropertyObject | undefined {
  const seq = ref.place?.seq;
  if (scope === 'Locals') return seq?.locals;
  if (scope === 'Parameters') return seq?.parameters;
  if (scope === 'FileGlobals') return c.doc.fileGlobals;
  if (scope === 'StationGlobals') return c.deps.station?.stationGlobals;
  return undefined;
}

function allExprs(c: FileCtx): ExprRef[] {
  return c.places.flatMap((p) => stepExpressions(p));
}

const expressions: BuiltinRule = {
  id: R.expressions, name: 'Expressions must evaluate to a value of the expected type', category: 'General', severity: 'error',
  description: 'Each expression must parse and evaluate to the type its property expects. Add #NoValidation to an expression you know is right at run time.',
  checkFile(c) {
    const check = c.deps.expr?.check;
    for (const ref of allExprs(c)) {
      if (NO_VALIDATION.test(ref.source)) continue;
      const src = ref.source;
      const undefinedSpans = varRefs(src).filter((v) => {
        const root = rootOf(c, ref, v.scope);
        return root && missingName(root, v.names) !== undefined;
      });
      if (!check) continue;
      let diags;
      try { diags = check(src, exprContext(c, ref)); } catch (e) { diags = [{ message: (e as Error).message, start: 0, end: src.length, severity: 'error' as const }]; }
      for (const d of diags) {
        if (d.severity !== 'error') continue;
        // Undefined variables get their own rule; dynamic RunState/Parameters lookups get theirs.
        if (undefinedSpans.some((v) => d.start < v.end && d.end > v.start)) continue;
        const text = src.slice(d.start, d.end);
        if (/^\s*(RunState|ThisContext\s*\.\s*RunState)\b/i.test(text) || /\bRunState\./i.test(d.message)) continue;
        c.hit(`${ref.where.property}: ${d.message} (expression: ${src})`, ref.where);
      }
    }
  },
};

const undefinedVars: BuiltinRule = {
  id: R.undefinedVars, name: 'Variables must be defined', category: 'General', severity: 'error',
  description: 'Every Locals, Parameters, FileGlobals and StationGlobals lookup in an expression must name a variable that exists.',
  settings: [{ name: 'checkStationGlobals', type: 'boolean', default: true, label: 'Check StationGlobals' }],
  checkFile(c) {
    for (const ref of allExprs(c)) {
      if (NO_VALIDATION.test(ref.source)) continue;
      for (const v of varRefs(ref.source)) {
        if (v.scope === 'StationGlobals' && (!c.settings.checkStationGlobals || !c.deps.station)) continue;
        if (v.scope === 'Locals' && v.names[0]?.toLowerCase() === 'resultlist') continue;
        const root = rootOf(c, ref, v.scope);
        if (!root) continue;
        const miss = missingName(root, v.names);
        if (miss !== undefined) {
          const lookup = [v.scope, ...v.names.slice(0, v.names.indexOf(miss) + 1)].join('.');
          c.hit(`${ref.where.property}: ${lookup} is not defined.`, ref.where);
        }
      }
    }
  },
};

const dynamicProp: BuiltinRule = {
  id: R.dynamicProp, name: 'Expression error caused by missing dynamic property', category: 'General', severity: 'warning',
  description: 'Expressions that use dynamic properties such as RunState cannot be fully checked at edit time. Make sure the property exists at run time.',
  checkFile(c) {
    const check = c.deps.expr?.check;
    if (!check) return;
    for (const ref of allExprs(c)) {
      if (NO_VALIDATION.test(ref.source)) continue;
      let diags;
      try { diags = check(ref.source, exprContext(c, ref)); } catch { continue; }
      for (const d of diags) {
        const text = ref.source.slice(d.start, d.end);
        if (d.severity === 'error' && (/^\s*(ThisContext\s*\.\s*)?RunState\b/i.test(text) || /\bRunState\./i.test(d.message))) {
          c.hit(`${ref.where.property}: ${d.message}`, ref.where);
        }
      }
    }
  },
};

const escapes: BuiltinRule = {
  id: R.escapes, name: 'All escape sequences used in expressions must be valid', category: 'General', severity: 'error',
  description: 'String literals must use valid escape sequences. A path like "C:\\Temp" needs doubled backslashes.',
  checkFile(c) {
    for (const ref of allExprs(c)) {
      for (const b of badEscapes(ref.source)) c.hit(`${ref.where.property}: invalid escape sequence "${b.text}" in ${ref.source}`, ref.where);
    }
  },
};

const suppress: BuiltinRule = {
  id: R.suppress, name: 'Find expressions that suppress evaluation errors', category: 'General', severity: 'info',
  description: 'Expressions with the #NoValidation directive are not checked and might hide real run-time errors.',
  checkFile(c) {
    for (const ref of allExprs(c)) if (NO_VALIDATION.test(ref.source)) c.hit(`${ref.where.property} uses #NoValidation: ${ref.source}`, ref.where);
  },
};

const COMPARISONS = new Set(['EQ', 'NE', 'GT', 'LT', 'GE', 'LE', 'GELE', 'GTLT', 'GELT', 'GTLE', 'LTGT', 'LEGE', 'LEGT', 'LTGE', 'LOG']);
const RANGE = new Set(['GELE', 'GTLT', 'GELT', 'GTLE']);

function num(p: PropertyObject | undefined): number | undefined {
  if (!p || p.kind !== 'Number' || p.value === null || p.value === undefined) return undefined;
  return Number(p.value);
}

function stepIdsOf(seq: SequenceDoc): Map<string, StepDoc> {
  const m = new Map<string, StepDoc>();
  for (const g of STEP_GROUPS) for (const s of groupSteps(seq, g)) m.set(s.id, s);
  return m;
}

const stepValues: BuiltinRule = {
  id: R.stepValues, name: 'Step properties must have valid values', category: 'General', severity: 'error',
  description: 'Step properties must hold values the engine accepts: comparison types, limits, loop counts, goto targets, lock names and callbacks.',
  checkFile(c) {
    const seqNames = new Set(c.doc.sequences.map((s) => s.name.toLowerCase()));
    for (const p of c.places) {
      const { step, seq } = p;
      const where = { sequence: seq.name, group: p.group, stepId: step.id, stepName: step.name };
      const comp = field(step.props, 'Comp') ?? field(step.props, 'ComparisonType');
      const compVal = comp && typeof comp.value === 'string' ? comp.value.toUpperCase() : undefined;
      if (compVal !== undefined && compVal !== '' && !COMPARISONS.has(compVal)) c.hit(`Comparison type "${comp!.value}" is not valid.`, { ...where, property: 'Comp' });
      const limits = field(step.props, 'Limits');
      if (limits && compVal && RANGE.has(compVal)) {
        const lo = num(field(limits, 'Low'));
        const hi = num(field(limits, 'High'));
        if (lo !== undefined && hi !== undefined && lo > hi) c.hit(`Low limit ${lo} is greater than high limit ${hi}.`, { ...where, property: 'Limits' });
      }
      const loop = step.settings.looping;
      if (loop.type === 'FixedIterations' && (loop.iterations === undefined || !Number.isInteger(loop.iterations) || loop.iterations < 0)) {
        c.hit(`Loop iterations must be a whole number of 0 or more (is ${loop.iterations}).`, { ...where, property: 'Looping.Iterations' });
      }
      if (loop.type === 'PassFailCount') {
        for (const k of ['passCount', 'failCount'] as const) {
          const v = loop[k];
          if (v !== undefined && (!Number.isInteger(v) || v < 0)) c.hit(`Loop ${k} must be a whole number of 0 or more.`, { ...where, property: `Looping.${k}` });
        }
      }
      if (step.settings.lock?.lockType === 'useLockName' && !step.settings.lock.name.trim()) c.hit('The step lock has no lock name.', { ...where, property: 'Lock' });
      const ids = stepIdsOf(seq);
      const checkAction = (a: typeof step.settings.onPass, name: string): void => {
        if (a.kind === 'goto' && !ids.has(a.stepId)) c.hit(`${name} goes to a step that does not exist in ${seq.name}.`, { ...where, property: name });
        if (a.kind === 'callback' && !seqNames.has(a.sequence.toLowerCase())) c.hit(`${name} calls sequence "${a.sequence}", which is not in this file.`, { ...where, property: name });
        if (a.kind === 'customCondition') { checkAction(a.onTrue, `${name}.OnTrue`); checkAction(a.onFalse, `${name}.OnFalse`); }
      };
      checkAction(step.settings.onPass, 'OnPass');
      checkAction(step.settings.onFail, 'OnFail');
      if (flowKind(step) === 'Goto') {
        const t = field(step.props, FLOW_PROPS.target);
        const id = t ? String(t.value ?? '') : '';
        if (!id) c.hit('The Goto step has no destination.', { ...where, property: 'Target' });
        else if (!ids.has(id)) c.hit('The Goto step goes to a step that does not exist.', { ...where, property: 'Target' });
      }
      if (flowKind(step) === 'For') {
        const custom = field(step.props, FLOW_PROPS.useCustomLoop);
        const n = num(field(step.props, FLOW_PROPS.numLoops));
        if (!custom?.value && n !== undefined && (n < 0 || !Number.isInteger(n))) c.hit(`The For loop count must be a whole number of 0 or more (is ${n}).`, { ...where, property: 'NumLoops' });
      }
    }
  },
};

const blocks: BuiltinRule = {
  id: R.blocks, name: 'Steps must have expected block structure', category: 'General', severity: 'error',
  description: 'Flow control steps must have matching End steps, End steps need a matching start, Case steps sit directly in a Select, and Break and Continue sit in a loop.',
  checkFile(c) {
    for (const seq of c.doc.sequences) {
      for (const g of STEP_GROUPS) {
        for (const pr of blockStructure(groupSteps(seq, g)).problems) {
          c.hit(pr.message, { sequence: seq.name, group: g, stepId: pr.stepId, stepName: pr.stepName });
        }
      }
    }
  },
};

const gotoIntoBlock: BuiltinRule = {
  id: R.gotoIntoBlock, name: 'Goto must not jump into a block', category: 'General', severity: 'error',
  description: 'A Goto step or a Goto post action can leave a block but cannot jump into the middle of another block or into a different step group.',
  checkFile(c) {
    for (const seq of c.doc.sequences) {
      const groupOf = new Map<string, string>();
      const blockPath = new Map<string, string[]>();
      for (const g of STEP_GROUPS) {
        const info = blockStructure(groupSteps(seq, g));
        for (const s of groupSteps(seq, g)) { groupOf.set(s.id, g); blockPath.set(s.id, info.path.get(s.id) ?? []); }
      }
      for (const g of STEP_GROUPS) {
        for (const s of groupSteps(seq, g)) {
          const targets: [string, string][] = [];
          if (flowKind(s) === 'Goto') { const t = field(s.props, FLOW_PROPS.target); if (t?.value) targets.push([String(t.value), 'Target']); }
          for (const [a, name] of [[s.settings.onPass, 'OnPass'], [s.settings.onFail, 'OnFail']] as const) if (a.kind === 'goto') targets.push([a.stepId, name]);
          for (const [id, prop] of targets) {
            if (!groupOf.has(id)) continue; // missing targets are a Step properties finding
            const where = { sequence: seq.name, group: g, stepId: s.id, stepName: s.name, property: prop };
            const target = [...groupSteps(seq, groupOf.get(id) as typeof g)].find((x) => x.id === id)!;
            if (groupOf.get(id) !== g) { c.hit(`"${s.name}" jumps to "${target.name}" in the ${groupOf.get(id)} group.`, where); continue; }
            const from = blockPath.get(s.id) ?? [];
            const to = blockPath.get(id) ?? [];
            const inside = to.every((b, i) => from[i] === b);
            if (!inside) c.hit(`"${s.name}" jumps into a block at "${target.name}".`, where);
          }
        }
      }
    }
  },
};

const duplicateIds: BuiltinRule = {
  id: R.duplicateIds, name: 'Step ids must be unique', category: 'General', severity: 'error',
  description: 'Every step in a sequence file needs its own unique id. Duplicate ids break Goto targets, results and merges.',
  checkFile(c) {
    const seen = new Map<string, string>();
    for (const seq of c.doc.sequences) {
      for (const g of STEP_GROUPS) {
        for (const s of groupSteps(seq, g)) {
          const prev = seen.get(s.id);
          if (prev) c.hit(`"${s.name}" has the same id as ${prev}.`, { sequence: seq.name, group: g, stepId: s.id, stepName: s.name });
          else seen.set(s.id, `"${s.name}" in ${seq.name}`);
        }
      }
    }
  },
};

const runMode: BuiltinRule = {
  id: R.runMode, name: 'Steps should have Normal run mode', category: 'General', severity: 'warning',
  description: 'Steps set to Skip, Force Pass or Force Fail do not test anything. Set the run mode back to Normal unless it is on purpose.',
  settings: [{ name: 'allowSkip', type: 'boolean', default: false, label: 'Allow Skip' }],
  checkFile(c) {
    for (const p of c.doc.sequences.flatMap((seq) => STEP_GROUPS.flatMap((g) => groupSteps(seq, g).map((step) => ({ seq, g, step }))))) {
      const m = p.step.settings.runMode;
      if (m === 'Normal' || (m === 'Skip' && c.settings.allowSkip)) continue;
      c.hit(`"${p.step.name}" has run mode ${m}.`, { sequence: p.seq.name, group: p.g, stepId: p.step.id, stepName: p.step.name, property: 'RunMode' });
    }
  },
};

export const GENERAL_RULES: BuiltinRule[] = [expressions, undefinedVars, dynamicProp, stepValues, blocks, gotoIntoBlock, duplicateIds, runMode, escapes, suppress];

// Kept for rules that walk every property object of a step.
export { walkProps };
