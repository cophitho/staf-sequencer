// Insertion Palette registration (Task 41): left pane, edit mode.
import { registerPanel } from '../panels/registry';
import { InsertionPalette } from './InsertionPalette';

registerPanel({
  id: 'insertionPalette', title: 'Insertion Palette', area: 'left', mode: 'edit', component: InsertionPalette,
  order: 10, initiallyOpen: true, icon: 'paneInsertionPalette', command: 'view.insertionPalette',
});
