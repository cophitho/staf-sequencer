// Step Type Properties dialog: inspect metadata for any built-in or custom step type.
import { useMemo, useState } from 'react';
import { getStepType, stepTypes } from '../../shared/steps/registry';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Field, Select } from './ui';

function StepTypePropertiesBody({ initialType, close }: { initialType?: string; close(): void }) {
  const all = useMemo(() => stepTypes(), []);
  const { selection, docs } = useDocs.getState();
  const doc = selection.docId ? docs[selection.docId] : undefined;
  const seq = doc?.sequences.find((s) => s.name === selection.sequence);
  const selStep = seq && selection.stepIds.length === 1
    ? [...seq.setup, ...seq.main, ...seq.cleanup].find((st) => st.id === selection.stepIds[0])
    : undefined;

  const [typeName, setTypeName] = useState(initialType || selStep?.type || all[0]?.type || 'Action');
  const info = getStepType(typeName);
  const customDef = doc?.types.find((t) => t.name === typeName && t.kind === 'StepType');

  return (
    <DialogFrame
      title="Step Type Properties"
      subtitle="Inspect built-in and custom step type definitions, categories, adapters, and edit tabs."
      icon="types"
      wide
      onCancel={close}
      testId="step-type-props-dialog"
    >
      <Field label="Step Type">
        <Select<string>
          value={typeName}
          onChange={setTypeName}
          options={all.map((t) => ({ value: t.type, label: `${t.displayName} (${t.type})` }))}
        />
      </Field>

      {info ? (
        <div className="sqe-group-box">
          <Field label="Internal Type Name"><span className="is-mono">{info.type}</span></Field>
          <Field label="Display Name"><span>{info.displayName}</span></Field>
          <Field label="Palette Category"><span>{info.category}</span></Field>
          <Field label="Uses Code Module"><span>{info.usesModule ? 'Yes' : 'No'}</span></Field>
          <Field label="Fixed Adapter"><span>{info.fixedAdapter ?? 'Any'}</span></Field>
          <Field label="Edit Tabs"><span>{info.editTabs.join(', ') || 'Common Properties only'}</span></Field>
          <Field label="Version"><span>{customDef?.version || '1.0.0.0 (built-in)'}</span></Field>
          <Field label="Description"><span className="sqe-muted">{info.description}</span></Field>
          {info.unsupported ? (
            <div className="sqe-flag">{info.unsupportedReason || 'Unsupported on this platform.'}</div>
          ) : null}
        </div>
      ) : (
        <div className="sqe-empty">Step type metadata not found.</div>
      )}
    </DialogFrame>
  );
}

export function openStepTypeProperties(initialType?: string): Promise<void> {
  return openDialog<void>((api) => <StepTypePropertiesBody initialType={initialType} close={() => api.close()} />).then(() => undefined);
}
