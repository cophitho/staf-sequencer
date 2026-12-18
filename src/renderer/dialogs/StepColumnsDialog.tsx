// Edit Step List Columns dialog: toggle optional columns in the Steps Grid and persist in shell settings.
import { useState } from 'react';
import { notify, saveSetting, setting } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Check } from './ui';

export type StepColumnId = 'step' | 'description' | 'settings' | 'comment' | 'stepId' | 'adapter';

const ALL_COLS: { id: StepColumnId; label: string; locked?: boolean }[] = [
  { id: 'step', label: 'Step Name', locked: true },
  { id: 'description', label: 'Description' },
  { id: 'settings', label: 'Settings' },
  { id: 'comment', label: 'Comment' },
  { id: 'stepId', label: 'Step ID' },
  { id: 'adapter', label: 'Adapter' },
];

function StepColumnsBody({ close }: { close(): void }) {
  const saved = setting<StepColumnId[]>('grid.visibleCols') ?? ['step', 'description', 'settings'];
  const [cols, setCols] = useState<Set<StepColumnId>>(() => new Set(saved));

  const toggle = (id: StepColumnId) => {
    if (id === 'step') return;
    setCols((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const apply = () => {
    saveSetting('grid.visibleCols', ALL_COLS.map((c) => c.id).filter((id) => cols.has(id)));
    notify('Step list columns updated.');
    close();
  };

  return (
    <DialogFrame
      title="Edit Step List Columns"
      subtitle="Choose which columns appear in the Steps grid."
      icon="customize"
      onOk={apply}
      onCancel={close}
      testId="step-columns-dialog"
    >
      <div className="sqe-group-box">
        {ALL_COLS.map((c) => (
          <Check
            key={c.id}
            label={c.label}
            checked={cols.has(c.id)}
            disabled={!!c.locked}
            onChange={() => toggle(c.id)}
          />
        ))}
      </div>
    </DialogFrame>
  );
}

export function openStepColumnsDialog(): Promise<void> {
  return openDialog<void>((api) => <StepColumnsBody close={() => api.close()} />).then(() => undefined);
}
