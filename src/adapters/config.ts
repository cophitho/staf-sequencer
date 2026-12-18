// Adapter Configuration dialog data (NI adapter-configuration-dialog-box and the per-adapter dialogs).
// One plain object per adapter; the UI lane edits it, the station saves it, adapters read it at call time.

export type PythonInterpreterMode = 'global' | 'perExecution' | 'perThread';

export interface AdapterSettings {
  /** Adapter list: which adapter new steps use, and which are hidden from the Insertion Palette. */
  selected: string;
  hidden: string[];
  python: {
    interpreter: PythonInterpreterMode;
    /** Python Virtual Environment folder ('' = the default interpreter). */
    venv: string;
    /** Explicit interpreter executable; wins over venv and version. */
    pythonPath: string;
    /** Version shown in the dialog ("3.12"); picks `python3.12` when no path is set. */
    version: string;
    reloadModifiedModules: boolean;
    displayConsole: boolean;
    passArrayOfNumbersAs: 'list' | 'numpy';
  };
  dotnet: { showArguments: boolean; dotnetPath: string; x86DotnetPath: string };
  dll: { showArguments: boolean; defaultStructPacking: 1 | 2 | 4 | 8 | 16; x86NodePath: string };
  cvi: { showArguments: boolean; defaultStructPacking: 1 | 2 | 4 | 8 | 16; executeInExternalCvi: boolean };
  activex: { lateBinding: boolean; showArguments: boolean; unloadServersAfterExecution: boolean };
  labview: {
    /** Route order: direct LabVIEW (ActiveX/CLI/DLL) first, then direct TCP Runtime bridge, then optional LabFlow. */
    routes: ('direct' | 'runtime' | 'labflow')[];
    /** Direct LabVIEW execution mode when using the 'direct' route. */
    serverMode: 'activeX' | 'cli' | 'bridge';
    /** Optional explicit path to LabVIEW.exe or LabVIEWCLI.exe. */
    labviewPath: string;
    /** LVBRIDGE::host::port of the gateway next to the user's LabVIEW Runtime ('' = local on Windows). */
    bridgeResource: string;
  };
  sequence: { showArguments: boolean };
  htbasic: { server: string; workingDirectory: string };
  /** Where the LabFlow app lives (its engine and VI importer run in the LabFlow host). */
  labflowRoot: string;
}

export function defaultAdapterSettings(): AdapterSettings {
  return {
    selected: 'Python',
    hidden: ['Sequence', 'HTBasic'],
    python: { interpreter: 'global', venv: '', pythonPath: '', version: '', reloadModifiedModules: false, displayConsole: false, passArrayOfNumbersAs: 'list' },
    dotnet: { showArguments: true, dotnetPath: '', x86DotnetPath: '' },
    dll: { showArguments: true, defaultStructPacking: 8, x86NodePath: '' },
    cvi: { showArguments: true, defaultStructPacking: 8, executeInExternalCvi: false },
    activex: { lateBinding: true, showArguments: true, unloadServersAfterExecution: true },
    labview: { routes: ['direct', 'runtime', 'labflow'], serverMode: 'activeX', labviewPath: '', bridgeResource: '' },
    sequence: { showArguments: true },
    htbasic: { server: '', workingDirectory: '' },
    labflowRoot: process.env.SQ_LABFLOW_ROOT ?? '',
  };
}

let current: AdapterSettings = defaultAdapterSettings();

export function adapterSettings(): AdapterSettings {
  return current;
}

/** Shallow-merges each adapter's group, so callers can change one option. */
export function setAdapterSettings(patch: { [K in keyof AdapterSettings]?: Partial<AdapterSettings[K]> | AdapterSettings[K] }): AdapterSettings {
  const next = { ...current } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    const cur = (current as unknown as Record<string, unknown>)[k];
    next[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' ? { ...cur, ...v } : v;
  }
  current = next as unknown as AdapterSettings;
  return current;
}

export function resetAdapterSettings(): void {
  current = defaultAdapterSettings();
}
