// Custom step types at run and edit time (Task 23): substeps, the Edit substep, new steps from a code
// template, and version checks. The executor runs Pre-Step and Post-Step substeps itself at actions 14 and 18
// (executor.ts runSubsteps); these functions are the same rules for every other host: the editor's Run
// Selected Steps without an execution, the Edit <type> menu, and the insert-step path.
// Rules from NI docs: steps/um/using-substeps.txt and type-versioning.txt:
//  - Pre-Step substeps run before the module, Post-Step substeps after it, in the order the type lists them.
//  - Post-Step substeps run even when the module failed, so a substep can inspect or clear Step.Result.Error.
//  - An Edit substep is a module (usually a dialog) that edits the step's properties; Cancel discards edits.
//  - A Custom substep is a module the user starts from the step's context menu.
import type { ModuleCall, StepDoc, StepTypeSubstep, TypeDef } from '../../shared/model/doc';
import { clone, field, resolve } from '../../shared/model/property';
import { compareTypeVersions, instantiateStepType } from '../../shared/steps/builtins/custom';
import type { StepExec } from '../contracts';
import { StepRuntimeError } from './util';

export type SubstepKind = StepTypeSubstep['kind'];

export function substepsOf(t: TypeDef | undefined, kind: SubstepKind): StepTypeSubstep[] {
  return (t?.stepType?.substeps ?? []).filter((s) => s.kind === kind);
}

/** Runs the type's substeps of one kind through the step's adapter mapping. Returns how many ran. */
export async function runSubsteps(kind: 'PreStep' | 'PostStep' | 'Custom', sx: StepExec, name?: string): Promise<number> {
  const subs = substepsOf(sx.typeDef, kind).filter((s) => name === undefined || s.name === name);
  if (!subs.length) return 0;
  if (!sx.callModuleWith) throw new StepRuntimeError(`This host cannot call substep modules (${sx.step.type}).`);
  for (const s of subs) await sx.callModuleWith(s.module);
  return subs.length;
}

/** Step.Result.Error.Occurred, as a substep may leave it. */
function errorOccurred(sx: StepExec): boolean {
  try { return Boolean(resolve(sx.stepProps, 'Result.Error.Occurred')?.value); } catch { return false; }
}
function setError(sx: StepExec, e: Error & { code?: number }): void {
  const err = field(sx.stepProps, 'Result') && resolve(sx.stepProps, 'Result.Error');
  if (!err) return;
  for (const f of err.fields ?? []) {
    if (f.name === 'Occurred') f.value = true;
    if (f.name === 'Msg') f.value = e.message;
    if (f.name === 'Code') f.value = typeof e.code === 'number' ? e.code : -17500;
  }
}

/**
 * Actions 14, 16 and 18 for a host without the executor: Pre-Step substeps, the module (or the type's
 * behaviour), then Post-Step substeps, which run even after a module error. The module error is written to
 * Step.Result.Error before the Post-Step substeps run; when a substep clears Occurred the error is handled
 * and not rethrown.
 */
export async function executeWithSubsteps(sx: StepExec, body: () => Promise<void> | void = () => sx.callModule()): Promise<void> {
  await runSubsteps('PreStep', sx);
  let failure: unknown;
  try {
    await body();
  } catch (e) {
    failure = e;
    setError(sx, e as Error);
  }
  await runSubsteps('PostStep', sx);
  if (failure !== undefined && errorOccurred(sx)) throw failure;
  if (failure !== undefined) sx.setStatus('Done');
}

/** Edit and Custom substeps for the step's context menu ("Edit <name>", custom names). */
export function menuSubsteps(t: TypeDef | undefined): { edit: StepTypeSubstep[]; custom: StepTypeSubstep[] } {
  return { edit: substepsOf(t, 'Edit'), custom: substepsOf(t, 'Custom') };
}

/**
 * Runs an Edit substep: the module opens its dialog against a copy of the step. When the module reports OK
 * the edited copy is returned; on Cancel (or an error) the original step comes back unchanged.
 * `call` runs a module with Step.* bound to the given step (the adapters lane's interactive call).
 */
export async function editSubstep(
  t: TypeDef, step: StepDoc, call: (module: ModuleCall, step: StepDoc) => Promise<{ ok: boolean }>, name?: string,
): Promise<{ step: StepDoc; changed: boolean; substep: StepTypeSubstep }> {
  const subs = substepsOf(t, 'Edit');
  const sub = name === undefined ? subs[0] : subs.find((s) => s.name === name);
  if (!sub) throw new Error(name ? `${t.name} has no Edit substep named "${name}".` : `${t.name} has no Edit substep.`);
  const copy = clone(step);
  let ok = false;
  try { ok = (await call(sub.module, copy)).ok; } catch { ok = false; }
  if (!ok) return { step, changed: false, substep: sub };
  return { step: copy, changed: JSON.stringify(copy.props, big) !== JSON.stringify(step.props, big), substep: sub };
}
const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

/**
 * A new step of a custom type from one of its code templates: the type's instance properties and default
 * settings, plus a copy of the template's module call for the chosen adapter. With no template name the
 * first template for the adapter is used; a type without templates gives a step with an empty module.
 */
export function newStepFromTemplate(t: TypeDef, opts: { template?: string; adapter?: ModuleCall['adapter']; name?: string } = {}): StepDoc {
  const step = instantiateStepType(t, opts.name);
  const templates = t.stepType?.codeTemplates ?? [];
  const adapter = opts.adapter ?? t.stepType?.adapter ?? step.adapter;
  const tpl = opts.template !== undefined
    ? templates.find((x) => x.name === opts.template)
    : templates.find((x) => x.module && (!x.adapter || x.adapter === adapter)) ?? templates.find((x) => x.module);
  if (opts.template !== undefined && !tpl) throw new Error(`${t.name} has no code template named "${opts.template}".`);
  if (tpl?.module) {
    step.module = { ...clone(tpl.module), adapter: tpl.adapter ?? tpl.module.adapter ?? adapter };
    step.adapter = step.module.adapter;
  }
  return step;
}

/** Type_Versioning: a type whose Earliest Version is newer than this engine cannot be used. */
export function typeUsableBy(t: TypeDef, engineVersion: string): { ok: true } | { ok: false; reason: string } {
  if (t.earliestVersion && compareTypeVersions(t.earliestVersion, engineVersion) > 0) {
    return { ok: false, reason: `${t.name} needs engine version ${t.earliestVersion} or later; this engine is ${engineVersion}.` };
  }
  return { ok: true };
}
