// Specify Module dialog boxes (Edit <Adapter> Call): the Module tab in a dialog, applied on OK.
// Used by operator interfaces and by the Steps grid's "Specify Module..." command.
import { useState } from 'react';
import type { ModuleCall, SequenceFileDoc, StepDoc } from '../../shared/model/doc';
import { resolve } from '../../shared/model/property';
import { adapterInfo } from '../settings/adapters';
import { applyOps } from '../settings/edit';
import { ModuleEditor } from '../settings/ModuleEditor';
import { openFilesNow } from '../settings/scope';
import { emptyModule } from '../settings/stepOps';
import { DialogFrame, openDialog } from './host';

export async function openSpecifyModule(docId: string, step: StepDoc): Promise<boolean> {
  const files = openFilesNow();
  const self = files.find((f) => f.docId === docId);
  if (!self) return false;
  const r = await openDialog<ModuleCall>((api) => (
    <Body step={step} self={{ doc: self.doc, path: self.path }} openFiles={files} close={api.close} />
  ));
  if (!r) return false;
  return applyOps(docId, [{ op: 'setModule', stepId: step.id, adapter: step.adapter, module: r }], `Edit ${adapterInfo(step.adapter).label} Call`);
}

function Body(props: { step: StepDoc; self: { doc: SequenceFileDoc; path: string | null }; openFiles: ReturnType<typeof openFilesNow>; close(m?: ModuleCall): void }) {
  const [m, setM] = useState<ModuleCall>(() => props.step.module ?? emptyModule(props.step.adapter));
  const label = props.step.adapter === 'Sequence' ? 'Edit Sequence Call' : `Edit ${adapterInfo(props.step.adapter).label} Call`;
  return (
    <DialogFrame title={label} wide tall onOk={() => props.close(m)} onCancel={() => props.close()} testId="specify-module">
      <ModuleEditor adapter={props.step.adapter} module={m} onChange={setM} self={props.self} openFiles={props.openFiles} hasInBuf={!!resolve(props.step.props, 'InBuf')} />
    </DialogFrame>
  );
}
