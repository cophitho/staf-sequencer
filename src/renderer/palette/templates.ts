// The Templates list, persisted in editor settings ('templates'), as TestStand keeps Templates.ini.
import { create } from 'zustand';
import { saveSetting, setting } from '../shell/store';
import type { Template } from './model';

interface TemplatesState { list: Template[]; loaded: boolean }
export const useTemplates = create<TemplatesState>(() => ({ list: [], loaded: false }));

export function loadTemplates(): void {
  if (useTemplates.getState().loaded) return;
  const list = setting<Template[]>('templates');
  useTemplates.setState({ list: Array.isArray(list) ? list : [], loaded: true });
}

function save(list: Template[]): void {
  useTemplates.setState({ list });
  saveSetting('templates', list);
}

export function addTemplate(t: Template): void { loadTemplates(); save([...useTemplates.getState().list, t]); }
export function removeTemplate(id: string): void { save(useTemplates.getState().list.filter((t) => t.id !== id)); }
export function renameTemplate(id: string, name: string): void {
  save(useTemplates.getState().list.map((t) => (t.id === id ? { ...t, name } : t)));
}
export function getTemplate(id: string): Template | undefined {
  loadTemplates();
  return useTemplates.getState().list.find((t) => t.id === id);
}
