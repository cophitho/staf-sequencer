// Station lane registrations for the Sequence Editor (Task 53): Configure Environment, Customize Tools Menu,
// the runtime Tools menu items, status bar data, and opening the operator interfaces.
import { createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { registerCommand } from '../../panels/registry';
import { commandAllowed } from '../../users/store';
import { ConfigureEnvironmentDialog } from './ConfigureEnvironment';
import { CustomizeToolsDialog } from './CustomizeTools';

function openDialog(C: ComponentType<{ onClose: () => void }>): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(createElement(C, { onClose: () => { root.unmount(); host.remove(); } }));
}

registerCommand('configure.environment', () => openDialog(ConfigureEnvironmentDialog), () => commandAllowed('configure.environment'));
registerCommand('tools.customize', () => openDialog(CustomizeToolsDialog), () => commandAllowed('tools.customize'));
registerCommand('station.openOperatorInterface', () => { void window.sq.station.openOperatorInterface('full'); });
registerCommand('station.openSimpleOperatorInterface', () => { void window.sq.station.openOperatorInterface('simple'); });

/** The editor's menu bar builds Tools from this each time the menu opens (Engine.GetRunTimeToolMenuItems). */
export const runtimeToolItems = () => window.sq.station.toolsRuntime();
export const invokeToolItem = (id: string) => window.sq.station.toolsInvoke(id);
/** The status bar's User, Environment and Model fields. */
export const stationStatus = () => window.sq.station.status();
