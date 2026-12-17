// Station lane registrations for the Sequence Editor (Task 53): Configure Environment, Customize Tools Menu,
// the runtime Tools menu items, status bar data, and opening the operator interfaces.
import { createElement } from 'react';
import { registerCommand, registerPanel } from '../../panels/registry';
import { dock } from '../../shell/dock';
import { showModal } from '../../shell/overlays';
import { commandAllowed } from '../../users/store';
import { ConfigureEnvironmentDialog } from './ConfigureEnvironment';
import { CustomizeToolsDialog } from './CustomizeTools';
import { UiBuilderWindow } from './UiBuilderWindow';

registerPanel({ id: 'station.uiBuilder', title: 'Operator Interface Builder', area: 'window', mode: 'edit', component: UiBuilderWindow, order: 76, icon: 'customize' });

registerCommand('configure.environment', () => { void showModal<void>((close) => createElement(ConfigureEnvironmentDialog, { onClose: () => close() })); }, () => commandAllowed('configure.environment'));
registerCommand('tools.customize', () => { void showModal<void>((close) => createElement(CustomizeToolsDialog, { onClose: () => close() })); }, () => commandAllowed('tools.customize'));
registerCommand('station.openOperatorInterface', () => { void window.sq.station.openOperatorInterface('full'); });
registerCommand('station.openSimpleOperatorInterface', () => { void window.sq.station.openOperatorInterface('simple'); });
registerCommand('station.openProductionOperatorInterface', () => { void window.sq.station.openOperatorInterface('production'); });
registerCommand('tools.openUiBuilder', () => dock.openPanel('station.uiBuilder'));

/** The editor's menu bar builds Tools from this each time the menu opens (Engine.GetRunTimeToolMenuItems). */
export const runtimeToolItems = () => window.sq.station.toolsRuntime();
export const invokeToolItem = (id: string) => window.sq.station.toolsInvoke(id);
/** The status bar's User, Environment and Model fields. */
export const stationStatus = () => window.sq.station.status();
