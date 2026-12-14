// Renderer mirror of the result processing settings (main owns the file).
import { create } from 'zustand';
import { activeConfig, type ResultProcessingSettings } from '../../results/plugins';
import { defaultReportOptions, normalizeReportOptions, type ReportOptions } from '../../results/report/options';
import type { ResultsSettingsView } from '../../shared/ipc/results';

export const useResultsSettings = create<{ view: ResultsSettingsView | null }>(() => ({ view: null }));

export async function loadResultsSettings(): Promise<ResultsSettingsView | null> {
  if (!window.sq?.results) return null;
  const view = await window.sq.results.settings();
  useResultsSettings.setState({ view });
  return view;
}

export async function saveProcessing(p: ResultProcessingSettings): Promise<string | null> {
  const r = await window.sq.results.setProcessing(p);
  if (!r.ok) return r.error ?? 'Could not save the settings.';
  const v = useResultsSettings.getState().view;
  if (v) useResultsSettings.setState({ view: { ...v, processing: p } });
  return null;
}

/** Options of the report instance whose Display box is checked (the Report tab renders with them). */
export function displayReportOptions(v: ResultsSettingsView | null): ReportOptions {
  if (!v) return defaultReportOptions();
  const inst = activeConfig(v.processing).instances.find((i) => i.kind === 'report' && i.enabled && i.display);
  return normalizeReportOptions(inst?.options as Partial<ReportOptions> | undefined);
}
