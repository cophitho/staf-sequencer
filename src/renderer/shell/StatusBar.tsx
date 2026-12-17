// The 22px status bar: interactive User, Environment, Model segments, selection, Number of Steps.
import { invoke } from './commandState';
import { useCurrent } from '../store/docs';
import { useShell } from './store';

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function selectionText(count: number, index: number | undefined): string {
  if (count === 0) return 'No Steps Selected';
  if (count === 1) return `1 Step Selected${index !== undefined ? ` [${index}]` : ''}`;
  return `${count} Steps Selected`;
}

export function StatusBar() {
  const user = useShell((s) => s.user);
  const environment = useShell((s) => s.environment);
  const stationModel = useShell((s) => s.stationModel);
  const { doc, seq, selection } = useCurrent();
  let model = '';
  if (doc) model = doc.modelOption.kind === 'none' ? '<None>' : doc.modelOption.kind === 'file' && doc.modelOption.path ? base(doc.modelOption.path) : stationModel;
  const steps = seq ? seq.setup.length + seq.main.length + seq.cleanup.length : 0;
  let index: number | undefined;
  if (seq && selection.stepIds.length === 1) {
    const all = [...seq.setup, ...seq.main, ...seq.cleanup];
    const groupSteps = selection.group === 'Setup' ? seq.setup : selection.group === 'Cleanup' ? seq.cleanup : seq.main;
    const i = groupSteps.findIndex((s) => s.id === selection.stepIds[0]);
    index = i >= 0 ? i : all.findIndex((s) => s.id === selection.stepIds[0]);
  }
  return (
    <div className="sq-statusbar" data-testid="sq-statusbar" data-parity="statusBar">
      <button
        type="button"
        className="sq-status-seg sq-status-btn"
        data-testid="sq-status-user"
        title="Click to log in or switch user"
        onClick={() => invoke('file.login')}
      >
        User: {user || '<None>'}
      </button>
      <button
        type="button"
        className="sq-status-seg sq-status-btn"
        data-testid="sq-status-env"
        title="Click to configure environment"
        onClick={() => invoke('configure.environment')}
      >
        Environment: {environment}
      </button>
      <button
        type="button"
        className="sq-status-seg sq-status-btn"
        data-testid="sq-status-model"
        title="Click to configure Process Model & Model Options"
        onClick={() => invoke('configure.modelOptions')}
      >
        {doc ? `Model: ${model}` : `Model: ${stationModel || '<None>'}`}
      </button>
      <span className="sq-status-seg" data-testid="sq-status-selection">{doc ? selectionText(selection.stepIds.length, index) : ''}</span>
      <span className="sq-status-seg" data-testid="sq-status-steps">{doc ? `Number of Steps: ${steps}` : ''}</span>
      <span className="sq-status-fill" />
    </div>
  );
}
