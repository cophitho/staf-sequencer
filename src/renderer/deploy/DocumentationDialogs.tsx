// Tools > Sequence File Documentation and Workspace File Documentation dialogs. The text is generated in main
// (src/tools/docs); these dialogs pick the options and the destination.
import { useState } from 'react';
import type { SequenceDocOptions } from '../../tools/docs/sequence-doc';
import type { WorkspaceDocOptions } from '../../tools/docs/workspace-doc';
import { Dialog, notify, saveSetting, setting, showModal } from '../shell';
import { useDocs } from '../store/docs';

// Mirrors DEFAULT_SEQUENCE_DOC_OPTIONS; main fills anything missing from the real defaults.
const SEQ_DEFAULTS: SequenceDocOptions = {
  format: 'html', showParameters: true, showFileGlobals: true, showLocals: true, showStationGlobals: false,
  showSubproperties: true, showArrayElements: true, maxArrayElements: 10, showHiddenProperties: false,
  showSteps: true, showLimits: true, showModules: true, showSettings: true, showComments: true, showTypes: true,
};
const WS_DEFAULTS: WorkspaceDocOptions = { format: 'html', numberOfFiles: true, absolutePath: false, fileVersion: false, fileFormat: true, modificationDate: true };

type SeqBool = Exclude<keyof SequenceDocOptions, 'format' | 'maxArrayElements'>;
const SEQ_BOXES: [SeqBool, string][] = [
  ['showSteps', 'Steps'], ['showLimits', 'Limits'], ['showModules', 'Code modules'], ['showSettings', 'Step settings'], ['showComments', 'Comments'],
  ['showParameters', 'Parameters'], ['showLocals', 'Locals'], ['showFileGlobals', 'File globals'], ['showStationGlobals', 'Station globals'],
  ['showSubproperties', 'Subproperties'], ['showArrayElements', 'Array elements'], ['showHiddenProperties', 'Hidden properties'], ['showTypes', 'Types'],
];
type WsBool = Exclude<keyof WorkspaceDocOptions, 'format'>;
const WS_BOXES: [WsBool, string][] = [['numberOfFiles', 'Number of files'], ['absolutePath', 'Absolute paths'], ['fileVersion', 'File version'], ['fileFormat', 'File format'], ['modificationDate', 'Modification date']];

interface Choice<T> { options: T; launch: boolean }

function SeqForm({ close }: { close(v?: Choice<SequenceDocOptions>): void }) {
  const [o, setO] = useState<SequenceDocOptions>({ ...SEQ_DEFAULTS, ...setting<Partial<SequenceDocOptions>>('tools.seqDocOptions') });
  const [launch, setLaunch] = useState(true);
  return (
    <Dialog title="Sequence File Documentation" wide onCancel={() => close()} testId="seq-doc-dialog" buttons={<>
      <button type="button" className="sq-btn is-primary" onClick={() => close({ options: o, launch })}>Create...</button>
      <button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <label className="sq-form-row"><span>Format</span>
        <select className="sq-input" value={o.format} onChange={(e) => setO({ ...o, format: e.target.value as SequenceDocOptions['format'] })}><option value="html">HTML</option><option value="markdown">Markdown</option></select>
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
        {SEQ_BOXES.map(([k, label]) => <label key={k}><input type="checkbox" checked={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked })} /> {label}</label>)}
      </div>
      <label className="sq-form-row" style={{ marginTop: 8 }}><span>Array elements shown</span>
        <input className="sq-input" type="number" min={0} value={o.maxArrayElements} onChange={(e) => setO({ ...o, maxArrayElements: Math.max(0, Number(e.target.value)) })} />
      </label>
      <label><input type="checkbox" checked={launch} onChange={(e) => setLaunch(e.target.checked)} /> Open the documentation when it is done</label>
    </Dialog>
  );
}

function WsForm({ close }: { close(v?: Choice<WorkspaceDocOptions>): void }) {
  const [o, setO] = useState<WorkspaceDocOptions>({ ...WS_DEFAULTS, ...setting<Partial<WorkspaceDocOptions>>('tools.wsDocOptions') });
  const [launch, setLaunch] = useState(true);
  return (
    <Dialog title="Workspace File Documentation" onCancel={() => close()} testId="ws-doc-dialog" buttons={<>
      <button type="button" className="sq-btn is-primary" onClick={() => close({ options: o, launch })}>Create...</button>
      <button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <label className="sq-form-row"><span>Format</span>
        <select className="sq-input" value={o.format} onChange={(e) => setO({ ...o, format: e.target.value as WorkspaceDocOptions['format'] })}>
          <option value="html">HTML</option><option value="markdown">Markdown</option><option value="csv">Comma separated (CSV)</option>
        </select>
      </label>
      {WS_BOXES.map(([k, label]) => <div key={k}><label><input type="checkbox" checked={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked })} /> {label}</label></div>)}
      <label><input type="checkbox" checked={launch} onChange={(e) => setLaunch(e.target.checked)} /> Open the documentation when it is done</label>
    </Dialog>
  );
}

export async function sequenceFileDocumentation(): Promise<void> {
  const docId = useDocs.getState().selection.docId;
  if (!docId) { notify('Open a sequence file first.'); return; }
  const c = await showModal<Choice<SequenceDocOptions>>((close) => <SeqForm close={close} />);
  if (!c) return;
  saveSetting('tools.seqDocOptions', c.options);
  const r = await window.sq.tools.docs.sequenceFile(docId, c.options, undefined, c.launch);
  if (r.ok && r.value) notify(`Wrote ${r.value}.`); else if (r.error) notify(r.error);
}

export async function workspaceDocumentation(): Promise<void> {
  const c = await showModal<Choice<WorkspaceDocOptions>>((close) => <WsForm close={close} />);
  if (!c) return;
  saveSetting('tools.wsDocOptions', c.options);
  const r = await window.sq.tools.docs.workspace(null, c.options, undefined, c.launch);
  if (r.ok && r.value) notify(`Wrote ${r.value}.`); else if (r.error) notify(r.error);
}
