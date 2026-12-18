// Renderer mirror of the station document (Station Globals and Station Options), editor preferences,
// and the active Process Model descriptor (entry points and callbacks).
import { create } from 'zustand';
import {
  defaultEditorPrefs, defaultStationOptions, readStationOptions, writeStationOptions,
  type EditorPrefs, type StationOptions,
} from '../../shared/ipc/editor';
import type { ModelOption, StationDoc } from '../../shared/model/doc';
import type { ModelDescriptor } from '../../shared/model/process-model';
import { container } from '../../shared/model/property';
import { setStatus } from '../shell/store';
import { useDocs } from '../store/docs';

interface StationState {
  station: StationDoc;
  options: StationOptions;
  prefs: EditorPrefs;
  activeModel: ModelDescriptor | null;
  loaded: boolean;
}

export const emptyStation = (): StationDoc => ({
  stationGlobals: container('StationGlobals'),
  options: container('StationOptions'),
  searchDirectories: [],
  typePalettes: [],
  modelPath: 'SequentialModel.seq',
});

export const useStation = create<StationState>(() => ({
  station: emptyStation(),
  options: defaultStationOptions(),
  prefs: defaultEditorPrefs(),
  activeModel: null,
  loaded: false,
}));

const api = () => (typeof window !== 'undefined' ? window.sq?.editor : undefined);

export async function refreshActiveModel(option?: ModelOption, clientPath?: string | null): Promise<ModelDescriptor | null> {
  const a = api();
  if (!a?.modelInfo) return null;
  const sel = useDocs.getState().selection;
  const doc = sel.docId ? useDocs.getState().docs[sel.docId] : undefined;
  const path = clientPath !== undefined ? clientPath : (sel.docId ? useDocs.getState().infos[sel.docId]?.path ?? null : null);
  const opt = option ?? doc?.modelOption;
  try {
    const activeModel = await a.modelInfo(opt, path);
    useStation.setState({ activeModel });
    return activeModel;
  } catch {
    return null;
  }
}

let started = false;
export function startStationMirror(): void {
  const a = api();
  if (started || !a) return;
  started = true;
  a.station.onChange((station) => {
    const options = readStationOptions(station);
    useStation.setState({ station, options });
    setStatus({ stationModel: options.model.stationModel || station.modelPath || 'SequentialModel.seq' });
    void refreshActiveModel();
  });
  void a.station.get().then((station) => {
    const options = readStationOptions(station);
    useStation.setState({ station, options, loaded: true });
    setStatus({ stationModel: options.model.stationModel || station.modelPath || 'SequentialModel.seq' });
    void refreshActiveModel();
  });
  void a.prefs.get().then((prefs) => useStation.setState({ prefs }));

  let prevKey = '';
  useDocs.subscribe((s) => {
    const doc = s.selection.docId ? s.docs[s.selection.docId] : undefined;
    const path = s.selection.docId ? s.infos[s.selection.docId]?.path ?? '' : '';
    const key = `${s.selection.docId ?? ''}|${path}|${doc?.modelOption.kind ?? ''}|${doc?.modelOption.path ?? ''}`;
    if (key !== prevKey) {
      prevKey = key;
      void refreshActiveModel(doc?.modelOption, path || null);
    }
  });
}

/** Saves a whole station document (main persists it and echoes it back to every window). */
export async function saveStation(station: StationDoc): Promise<string | null> {
  const options = readStationOptions(station);
  useStation.setState({ station, options });
  setStatus({ stationModel: options.model.stationModel || station.modelPath || 'SequentialModel.seq' });
  const a = api();
  if (!a) return null;
  const r = await a.station.set(station);
  void refreshActiveModel();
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
