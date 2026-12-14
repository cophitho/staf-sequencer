// Public shell API for other lanes. Import from 'src/renderer/shell' only.
export { dock, usePanel, selectDoc, closeDocument, DOC_COMPONENT, docPanelId } from './dock';
export { useShell, setRunning, setStatus, notify, saveSetting, setting, type ShellMode } from './store';
export { Icon, stepTypeIcon, adapterIcon, statusIcon, isIconName, type IconName } from './icons';
export { showModal, Dialog, promptText, askSave, showMessage, showContextMenu, closeContextMenu, type MenuItem } from './overlays';
export { setEditTarget, setDefaultEditTarget, textFocused, type EditTarget, type EditAction } from './builtins';
export { cmdStatus, invoke } from './commandState';

/** Opens (or reveals) a registered pane or window by id. */
export const openPanel = (id: string) => import('./dock').then((m) => m.dock.openPanel(id));
