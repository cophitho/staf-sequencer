// Field controls bound to a step's instance properties (Step.<path>). Each commit is one undoable op;
// missing properties are created with the right kind, as TestStand step types define them.
import type { StepDoc } from '../../shared/model/doc';
import type { PropKind, Scalar } from '../../shared/model/property';
import { Check, CommitInput, Field, NumberInput, Select, type Option } from '../dialogs/ui';
import { applyOps } from './edit';
import { ExprField } from './ExprField';
import { readProp, stepPropOps } from './stepOps';

export interface Bound { docId: string; step: StepDoc; disabled?: boolean }

export function setStepProp(b: Bound, path: string, value: Scalar, kind: PropKind, label?: string): Promise<boolean> {
  return applyOps(b.docId, stepPropOps(b.step, path, value, kind), label ?? `Edit ${b.step.name}`);
}

export function PropExpr(p: Bound & { path: string; label: string; def?: string; placeholder?: string }) {
  return (
    <Field label={p.label}>
      <ExprField value={String(readProp(p.step, p.path, p.def ?? ''))} placeholder={p.placeholder} disabled={p.disabled} ariaLabel={p.label}
        onCommit={(v) => void setStepProp(p, p.path, v, 'String')} />
    </Field>
  );
}

export function PropText(p: Bound & { path: string; label: string; def?: string; multiline?: boolean }) {
  return (
    <Field label={p.label}>
      <CommitInput value={String(readProp(p.step, p.path, p.def ?? ''))} multiline={p.multiline} disabled={p.disabled} ariaLabel={p.label}
        onCommit={(v) => void setStepProp(p, p.path, v, 'String')} />
    </Field>
  );
}

export function PropNum(p: Bound & { path: string; label: string; def?: number }) {
  return (
    <Field label={p.label}>
      <NumberInput value={Number(readProp(p.step, p.path, p.def ?? 0))} disabled={p.disabled} ariaLabel={p.label} onCommit={(v) => void setStepProp(p, p.path, v, 'Number')} />
    </Field>
  );
}

export function PropBool(p: Bound & { path: string; label: string; def?: boolean }) {
  return <Check label={p.label} checked={Boolean(readProp(p.step, p.path, p.def ?? false))} disabled={p.disabled} onChange={(v) => void setStepProp(p, p.path, v, 'Boolean')} />;
}

export function PropSelect(p: Bound & { path: string; label: string; options: Option<string>[]; def?: string; kind?: 'String' | 'Number' }) {
  const v = String(readProp(p.step, p.path, (p.def ?? p.options[0]?.value ?? '') as Scalar));
  return (
    <Field label={p.label}>
      <Select value={v} options={p.options} disabled={p.disabled} ariaLabel={p.label}
        onChange={(x) => void setStepProp(p, p.path, p.kind === 'Number' ? Number(x) : x, p.kind ?? 'String')} />
    </Field>
  );
}
