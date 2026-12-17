// Sequence File window and Sequences pane registrations (Task 42), plus the commands they own.
import { DOC_COMPONENT } from '../shell/dock';
import { registerCommand, registerPanel } from '../panels/registry';
import { useDocs } from '../store/docs';
import { setRunMode } from './actions';
import { SequenceFileWindow, SequencesPane } from './SequenceFileWindow';
import { openSequencePropertiesFull } from '../dialogs/FileProperties';

// One centre tab per open file; the shell opens it with params { docId }.
registerPanel({ id: DOC_COMPONENT, title: 'Sequence File', area: 'center', mode: 'both', component: SequenceFileWindow, icon: 'sequenceFile' });
registerPanel({
  id: 'sequences', title: 'Sequences', area: 'right', mode: 'edit', component: SequencesPane, order: 60,
  initiallyOpen: true, icon: 'paneSequences', command: 'view.sequences',
});

const hasSeq = () => (useDocs.getState().selection.docId ? true : 'No sequence is selected.');
const hasSteps = () => (useDocs.getState().selection.stepIds.length ? true : 'Select steps first.');
registerCommand('edit.sequenceProperties', () => void openSequencePropertiesFull(), hasSeq);
registerCommand('debug.runModeForcePass', () => void setRunMode('ForcePass'), hasSteps);
registerCommand('debug.runModeForceFail', () => void setRunMode('ForceFail'), hasSteps);
registerCommand('debug.runModeSkip', () => void setRunMode('Skip'), hasSteps);
registerCommand('debug.runModeNormal', () => void setRunMode('Normal'), hasSteps);
