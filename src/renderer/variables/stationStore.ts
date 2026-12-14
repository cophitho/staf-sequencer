// Renderer mirror of the station document (Station Globals and Station Options) and the editor
// preferences, both owned by main (src/main/handlers/editor.ts).
import { create } from 'zustand';
import { defaultEditorPrefs, defaultStationOptions, readStationOptions, writeStationOptions, type EditorPrefs, type StationOptions } from '../../shared/ipc/editor';
import type { StationDoc } from '../../shared/model/doc';
import { container } from '../../shared/model/property';

interface StationState {
  station: StationDoc;
  options: StationOptions;
  prefs: EditorPrefs;
  loaded: boolean;
}

export const emptyStation = (): StationDoc => ({ stationGlobals: container('StationGlobals'), options: container('StationOptions'), searchDirectories: [], typePalettes: [], modelPath: 'SequentialModel.seq' });

export const useStation = create<StationState>(() => ({ station: emptyStation(), options: defaultStationOptions(), prefs: defaultEditorPrefs(), loaded: false }));

const api = () => (typeof window !== 'undefined' ? window.sq?.editor : undefined);

let started = false;
export function startStationMirror(): void {
  const a = api();
  if (started || !a) return;
  started = true;
  a.station.onChange((station) => useStation.setState({ station, options: readStationOptions(station) }));
  void a.station.get().then((station) => useStation.setState({ station, options: readStationOptions(station), loaded: true }));
  void a.prefs.get().then((prefs) => useStation.setState({ prefs }));
}

/** Saves a whole station document (main persists it and echoes it back to every window). */
export async function saveStation(station: StationDoc): Promise<string | null> {
  useStation.setState({ station, options: readStationOptions(station) });
  const a = api();
  if (!a) return null;
  const r = await a.station.set(station);
  return r.ok ? null : (r.error ?? 'The station settings could not be saved.');
}

export function saveStationOptions(options: StationOptions): Promise<string | null> {
  return saveStation(writeStationOptions(useStation.getState().station, options));
}

export async function savePrefs(patch: Partial<EditorPrefs>): Promise<void> {
  const merged = { ...useStation.getState().prefs, ...patch } as EditorPrefs;
  useStation.setState({ prefs: merged });
  const a = api();
  if (a) useStation.setState({ prefs: await a.prefs.set(patch) });
}

/** Mutates a copy of StationGlobals and saves it. */
export function editStationGlobals(fn: (globals: StationDoc['stationGlobals']) => void): Promise<string | null> {
  const st = useStation.getState().station;
  const globals = structuredClone(st.stationGlobals);
  fn(globals);
  return saveStation({ ...st, stationGlobals: globals });
}
