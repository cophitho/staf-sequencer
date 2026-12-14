// A fixed layout of the editor lane's panes over a sample file, shown when the window URL ends with
// #editor-preview. Used for screenshots and e2e checks of these panes independently of the docking shell.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { StepDoc } from '../../shared/model/doc';
import { newStep } from '../../shared/model/factory';
import { array, bool, container, num, str } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/registry';
import { containerType, enumType } from '../../shared/model/types';
import { useDocs } from '../store/docs';
import { getPanel } from '../panels/registry';
import { StepSettingsPane } from './StepSettingsPane';
import { useCur } from './scope';

function make(type: string, name: string, over: Partial<StepDoc> = {}): StepDoc {
  const t = getStepType(type);
  const s = t ? t.create(name) : newStep(type, name);
  return { ...s, ...over, settings: { ...s.settings, ...(over.settings ?? {}) } };
}

async function seed(): Promise<void> {
  const sq = window.sq;
  const info = await sq.doc.create();
  const vin = make('NumericLimitTest', 'Measure VOUT', {
    adapter: 'Python',
    module: { adapter: 'Python', path: 'psu/measure.py', entry: 'measure_vout', params: [
      { name: 'channel', type: 'Number', direction: 'in', valueExpr: 'Locals.Channel', useDefault: false },
      { name: 'return', type: 'Number', direction: 'return', valueExpr: 'Step.Result.Numeric', useDefault: false },
    ], extra: { callType: 'Call Function' } },
  });
  const steps: StepDoc[] = [
    make('Action', 'Power On', { adapter: 'SCPI', module: { adapter: 'SCPI', entry: 'OUTP ON', params: [], extra: { resource: 'StationGlobals.PSU' } } }),
    vin,
    make('NI_MultipleNumericLimitTest', 'Check Rails'),
    make('StringValueTest', 'Read Serial'),
    make('MessagePopup', 'Ask Operator'),
    make('SequenceCall', 'Run Calibration', { adapter: 'Sequence', module: { adapter: 'Sequence', entry: 'Calibrate', params: [], seqCall: { useCurrentFile: true } } }),
  ];
  const seq = (await sq.doc.get(info.docId)).sequences[0]?.name ?? 'MainSequence';
  await sq.doc.apply(info.docId, [
    { op: 'insertSteps', seq, group: 'Main', index: 0, steps },
    { op: 'insertProperty', target: { tree: 'locals', seq }, parentPath: '', prop: num('Channel', 1) },
    { op: 'insertProperty', target: { tree: 'locals', seq }, parentPath: '', prop: str('Serial', 'SN-0042') },
    { op: 'insertProperty', target: { tree: 'locals', seq }, parentPath: '', prop: array('Readings', { kind: 'Number' }, [num('[0]', 4.98), num('[1]', 5.01), num('[2]', 5.02)]) },
    { op: 'insertProperty', target: { tree: 'parameters', seq }, parentPath: '', prop: bool('Verbose', false) },
    { op: 'insertProperty', target: { tree: 'fileGlobals' }, parentPath: '', prop: container('Limits', [num('VoutLow', 4.9), num('VoutHigh', 5.1)]) },
    { op: 'addType', type: enumType('TestMode', [{ name: 'Production', value: 0 }, { name: 'Engineering', value: 1 }], {}, { sourceFile: '' }) },
    { op: 'addType', type: containerType('BoardInfo', [str('Serial'), num('Revision', 3), bool('Calibrated')], { sourceFile: '', version: '1.2.0.0' }) },
    { op: 'addSequence', sequence: { name: 'Calibrate', kind: 'Normal', parameters: container('Parameters', [num('Gain', 1)]), locals: container('Locals'), setup: [], main: [], cleanup: [], props: container('Sequence') } },
  ], 'Preview sample');
  const ops = [
    ...[['Limits.Low', 4.9], ['Limits.High', 5.1]].map(([path, value]) => ({ op: 'setValue' as const, target: { tree: 'step' as const, stepId: vin.id }, path: path as string, value: value as number })),
    { op: 'setValue' as const, target: { tree: 'step' as const, stepId: vin.id }, path: 'Result.Units', value: 'V' },
  ];
  await sq.doc.apply(info.docId, ops, 'Preview limits');
  // The mirror receives the 'opened' event asynchronously; select once the document is there.
  for (let i = 0; i < 50 && !useDocs.getState().docs[info.docId]; i++) await new Promise((r) => setTimeout(r, 50));
  useDocs.getState().select({ docId: info.docId, sequence: seq, group: 'Main', stepIds: [vin.id] });
}

function StepList() {
  const { seq, selection } = useCur();
  const select = useDocs((s) => s.select);
  return (
    <div className="sqe-pane" data-testid="preview-steps">
      <div className="sqe-pane-title"><span className="sqe-pane-title-text">{seq?.name ?? 'No file'}</span></div>
      <div className="sqe-tree">
        {(seq?.main ?? []).map((s) => (
          <div key={s.id} className={selection.stepIds.includes(s.id) ? 'sqe-tree-row is-selected' : 'sqe-tree-row'} onClick={() => select({ stepIds: [s.id] })}>
            <span className="sqe-tree-label">{s.name}</span><span className="sqe-badge">{s.type}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Slot(props: { id: string; fallback?: React.ComponentType; className?: string }) {
  const C = getPanel(props.id)?.component ?? props.fallback;
  return <div className={props.className}>{C ? <C /> : null}</div>;
}

function Preview() {
  const [right, setRight] = useState(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('right') ?? 'editor.variables');
  useEffect(() => {
    const on = () => setRight(new URLSearchParams(location.hash.split('?')[1] ?? '').get('right') ?? 'editor.variables');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return (
    <div className="sqe-preview-root" data-testid="editor-preview">
      <StepList />
      <Slot id={right} />
      <Slot id="editor.stepSettings" fallback={StepSettingsPane} className="sqe-preview-bottom" />
    </div>
  );
}

let mounted = false;
export function installEditorPreview(): void {
  const go = () => {
    if (mounted || !location.hash.startsWith('#editor-preview') || !window.sq) return;
    mounted = true;
    const host = document.createElement('div');
    host.id = 'sqe-editor-preview';
    document.body.appendChild(host);
    createRoot(host).render(<Preview />);
    void seed();
  };
  window.addEventListener('hashchange', go);
  go();
}
