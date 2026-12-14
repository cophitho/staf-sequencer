// Operator interface entry (Task 54): a separate renderer page, opened by station.openOperatorInterface or
// the --oi flag. ?oi=simple shows the Simple OI; anything else the Full-featured OI.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../uikit/theme/station.css';
import './oi/oi.css';
import { defineUiKit } from '../uikit';
import { FullOI } from './oi/FullOI';
import { SimpleOI } from './oi/SimpleOI';
import { startOi } from './oi/store';

defineUiKit();
const kind = new URLSearchParams(location.search).get('oi') === 'simple' ? 'simple' : 'full';
document.title = kind === 'simple' ? 'Test Sequencer Simple Operator Interface' : 'Test Sequencer Operator Interface';
const root = document.getElementById('root');
if (!root) throw new Error('Test Sequencer could not find its root element.');
startOi();
createRoot(root).render(<StrictMode>{kind === 'simple' ? <SimpleOI /> : <FullOI />}</StrictMode>);
