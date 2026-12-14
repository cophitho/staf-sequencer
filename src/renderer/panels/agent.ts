// Agent lane panel registrations (Tasks 63-64): the TestFlow Agent pane on the right in both modes, and the
// Specifications pane at the bottom of the editor.
import { registerPanel } from './registry';
import { AgentPane } from '../agent/AgentPane';
import { SpecificationsPane } from '../agent/SpecificationsPane';
import { startAgent } from '../agent/store';
import { startViewSync } from '../agent/view-sync';

registerPanel({ id: 'agent', title: 'TestFlow Agent', area: 'right', mode: 'both', component: AgentPane, order: 10, initiallyOpen: true, icon: 'paneAgent', command: 'view.testflowAgent', outer: true });

registerPanel({ id: 'agent.specifications', title: 'Specifications', area: 'bottom', mode: 'edit', component: SpecificationsPane, order: 60, icon: 'paneSpecifications', command: 'view.specifications' });

// The chat and the view follow the window from startup, whether or not the pane is showing.
startAgent();
startViewSync();
