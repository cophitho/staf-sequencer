// Optional Parameters dialog box: which optional parameters a legacy LabVIEW or CVI code module receives.
// Input Buffer dims when the step has no Step.InBuf property (NI).
import { useState } from 'react';
import { DialogFrame, openDialog } from './host';
import { Check } from './ui';

export interface OptionalParams { inputBuffer: boolean; sequenceContext: boolean; invocationInfo: boolean }

export function openOptionalParameters(initial: Partial<OptionalParams> | undefined, hasInBuf: boolean): Promise<OptionalParams | undefined> {
  return openDialog<OptionalParams>((api) => <Body initial={{ inputBuffer: false, sequenceContext: false, invocationInfo: false, ...initial }} hasInBuf={hasInBuf} close={api.close} />);
}

function Body(props: { initial: OptionalParams; hasInBuf: boolean; close(r?: OptionalParams): void }) {
  const [v, setV] = useState(props.initial);
  return (
    <DialogFrame title="Optional Parameters" onOk={() => props.close(v)} onCancel={() => props.close()}>
      <div className="sqe-form">
        <Check label="Input Buffer" checked={v.inputBuffer && props.hasInBuf} disabled={props.hasInBuf ? false : 'This step type has no Step.InBuf property.'} onChange={(x) => setV({ ...v, inputBuffer: x })} />
        <Check label="Sequence Context Pointer" checked={v.sequenceContext} onChange={(x) => setV({ ...v, sequenceContext: x })} />
        <Check label="Invocation Info" checked={v.invocationInfo} onChange={(x) => setV({ ...v, invocationInfo: x })} />
      </div>
    </DialogFrame>
  );
}
