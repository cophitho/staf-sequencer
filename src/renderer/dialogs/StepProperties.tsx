// Step Properties dialog box: the Properties panels of Step Settings in a dialog (operator interfaces
// and the Steps grid's "Properties..." command). Edits apply live, so the dialog only closes.
import { useState } from 'react';
import { PropertiesTab, type PanelId } from '../settings/PropertiesPanels';
import { useExprScope } from '../settings/scope';
import { useDocs } from '../store/docs';
import { STEP_GROUPS } from '../../shared/model/doc';
import { DialogFrame, openDialog } from './host';
import { Empty } from './ui';

function Body(props: { docId: string; stepId: string; close(): void }) {
  const doc = useDocs((s) => s.docs[props.docId]);
  const locked = useDocs((s) => s.infos[props.docId]?.locked);
  const scope = useExprScope();
  const [panel, setPanel] = useState<PanelId>('general');
  let found: { seq: NonNullable<typeof doc>['sequences'][number]; step: NonNullable<typeof doc>['sequences'][number]['main'][number] } | undefined;
  for (const seq of doc?.sequences ?? [])
    for (const g of STEP_GROUPS) {
      const st = seq[g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup'].find((s) => s.id === props.stepId);
      if (st) found = { seq, step: st };
    }
  return (
    <DialogFrame title={found ? `Step Properties: ${found.step.name}` : 'Step Properties'} wide tall onCancel={props.close} testId="step-properties">
      {found ? <PropertiesTab docId={props.docId} step={found.step} seq={found.seq} scope={{ ...scope, seq: found.seq, step: found.step }} panel={panel} onPanel={setPanel} disabled={!!locked} /> : <Empty>The step no longer exists.</Empty>}
    </DialogFrame>
  );
}

export function openStepProperties(docId: string, stepId: string): Promise<void> {
  return openDialog<void>((api) => <Body docId={docId} stepId={stepId} close={() => api.close()} />).then(() => undefined);
}
