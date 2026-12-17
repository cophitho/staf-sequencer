// Operator interface entry (Task 54): a separate renderer page, opened by station.openOperatorInterface or
// the --oi flag. ?oi=simple shows the Simple OI; anything else the Full-featured OI.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../uikit/theme/station.css';
import './oi/oi.css';
import { defineUiKit } from '../uikit';
import { FullOI } from './oi/FullOI';
import { SimpleOI } from './oi/SimpleOI';
import { ProductionOI } from './oi/ProductionOI';
import { CustomOI } from './oi/CustomOI';
import { startOi } from './oi/store';

defineUiKit();
const qs = new URLSearchParams(location.search);
const kind = qs.get('oi') ?? 'full';
const profileId = qs.get('profile');
const titleMap: Record<string, string> = {
  simple: 'STAF Sequencer Simple Operator Interface',
  production: 'STAF Sequencer Production Operator Interface',
  custom: 'STAF Sequencer Custom Operator Interface',
  full: 'STAF Sequencer Operator Interface',
};
document.title = titleMap[kind] ?? titleMap.full;
const root = document.getElementById('root');
if (!root) throw new Error('STAF Sequencer could not find its root element.');
startOi();
const view =
  kind === 'simple' ? <SimpleOI />
    : kind === 'production' ? <ProductionOI />
      : kind === 'custom' ? <CustomOI profileId={profileId} />
        : <FullOI />;
createRoot(root).render(<StrictMode>{view}</StrictMode>);
