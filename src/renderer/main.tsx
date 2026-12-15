import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { App } from './App';
import { startDocMirror } from './store/docs';

const root = document.getElementById('root');
if (!root) throw new Error('STAF Sequencer could not find its root element.');
startDocMirror();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
