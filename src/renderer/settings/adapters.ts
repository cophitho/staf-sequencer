// Adapter catalogue for the Module tab, the General panel's adapter ring and Adapter Configuration.
// Platform support follows plan A4: Windows-only adapters still load, save and edit everywhere, and are
// flagged so the user knows the step will fail with "Module not supported on this platform".

export interface AdapterInfo {
  id: string;
  label: string;
  /** Module file extensions for the browse dialog. */
  extensions: string[];
  windowsOnly?: boolean;
  /** NI-only adapters we load and keep but cannot run (plan A4). */
  unsupported?: boolean;
  /** Call types offered by the Module tab ring. */
  callTypes?: string[];
  /** Adapter Configuration dialog fields: id, label, kind, default. */
  config: { id: string; label: string; kind: 'bool' | 'text' | 'choice'; choices?: string[]; def: string | boolean }[];
}

export const ADAPTERS: AdapterInfo[] = [
  { id: 'None', label: '<None>', extensions: [], config: [] },
  { id: 'LabVIEW', label: 'LabVIEW', extensions: ['vi', 'vim', 'lvproj', 'llb', 'lvlibp', 'dll', 'lfp'], callTypes: ['VI Call', 'Class Member Call', 'Shared Library (.dll)'],
    config: [
      { id: 'server', label: 'LabVIEW Server', kind: 'choice', choices: ['LabVIEW Development System (ActiveX / Direct)', 'LabVIEW Run-Time Engine (Direct Bridge)', 'LabVIEW CLI', 'LabFlow (Optional)'], def: 'LabVIEW Development System (ActiveX / Direct)' },
      { id: 'labviewPath', label: 'LabVIEW / LabVIEWCLI Path', kind: 'text', def: '' },
      { id: 'bridgeResource', label: 'Runtime Bridge (LVBRIDGE::host::port)', kind: 'text', def: '' },
      { id: 'reserveLoaded', label: 'Reserve Loaded VIs for Execution', kind: 'bool', def: true },
      { id: 'templates', label: 'Code Template Policy', kind: 'choice', choices: ['Allow Only New Templates', 'Allow Legacy and New Templates', 'Allow Only Legacy Templates'], def: 'Allow Only New Templates' },
    ] },
  { id: 'LabVIEWNXG', label: 'LabVIEW NXG', extensions: ['gvi', 'gll'], unsupported: true, config: [] },
  { id: 'CVI', label: 'LabWindows/CVI', extensions: ['dll', 'obj', 'lib', 'c'], windowsOnly: true,
    config: [
      { id: 'executeInProcess', label: 'Execute Steps In-Process', kind: 'bool', def: true },
      { id: 'debugger', label: 'Step into the LabWindows/CVI debugger', kind: 'bool', def: false },
    ] },
  { id: 'DLL', label: 'C/C++ DLL', extensions: ['dll', 'so', 'dylib'], callTypes: ['Call Function'],
    config: [
      { id: 'defaultCallingConvention', label: 'Default Calling Convention', kind: 'choice', choices: ['C (cdecl)', 'Standard (stdcall)'], def: 'C (cdecl)' },
      { id: 'host', label: 'Run in', kind: 'choice', choices: ['Auto-detect PE bitness (x64 / x86)', 'Out-of-process host (x64)', 'Out-of-process host (x86)'], def: 'Auto-detect PE bitness (x64 / x86)' },
    ] },
  { id: 'DotNet', label: '.NET', extensions: ['dll', 'exe'], callTypes: ['Create Object', 'Call Method', 'Call Static Method', 'Get Property', 'Set Property'],
    config: [
      { id: 'runtime', label: 'Runtime', kind: 'choice', choices: ['.NET 8 or later', '.NET Framework 4.8 (Windows)'], def: '.NET 8 or later' },
      { id: 'x86DotnetPath', label: '32-bit (x86) dotnet.exe Path (blank = auto)', kind: 'text', def: '' },
      { id: 'debugInVisualStudio', label: 'Allow debugging in Visual Studio', kind: 'bool', def: false },
    ] },
  { id: 'ActiveX', label: 'ActiveX/COM', extensions: ['dll', 'exe', 'ocx', 'tlb'], windowsOnly: true, callTypes: ['Create Object', 'Use Existing Object', 'Call Method', 'Get Property', 'Set Property'],
    config: [{ id: 'earlyBinding', label: 'Use Early Binding', kind: 'bool', def: false }] },
  { id: 'HTBasic', label: 'HTBasic', extensions: ['prg', 'txt'], unsupported: true, config: [] },
  { id: 'Sequence', label: 'Sequence Adapter', extensions: ['seq'],
    config: [
      { id: 'allowRemote', label: 'Allow Remote Execution', kind: 'bool', def: false },
      { id: 'remoteTimeout', label: 'Remote Host Timeout (s)', kind: 'text', def: '30' },
    ] },
  { id: 'Python', label: 'Python', extensions: ['py', 'pyc'], callTypes: ['Call Function', 'Create Class Instance', 'Call Method', 'Get Attribute', 'Set Attribute'],
    config: [
      { id: 'interpreter', label: 'Python Interpreter', kind: 'text', def: 'python3' },
      { id: 'virtualEnv', label: 'Virtual Environment', kind: 'text', def: '' },
      { id: 'sessionPerExecution', label: 'Use a separate interpreter session per execution', kind: 'bool', def: false },
    ] },
  { id: 'LabFlow', label: 'LabFlow', extensions: ['lfp'], config: [{ id: 'labflowPath', label: 'LabFlow Location', kind: 'text', def: '' }] },
  { id: 'SCPI', label: 'SCPI', extensions: [], callTypes: ['Write', 'Query'], config: [{ id: 'defaultTimeout', label: 'Default Timeout (ms)', kind: 'text', def: '5000' }] },
  { id: 'Executable', label: 'Executable', extensions: ['exe', 'sh', 'bat', 'cmd', ''], config: [] },
];

export function adapterInfo(id: string): AdapterInfo {
  return ADAPTERS.find((a) => a.id === id) ?? { id, label: id, extensions: [], unsupported: true, config: [] };
}

/** Why a step with this adapter cannot run here, or null when it can. */
export function adapterBlocked(id: string, platform: string): string | null {
  const a = adapterInfo(id);
  if (a.unsupported) return `${a.label} modules load and save, but do not run in STAF Sequencer.`;
  if (a.windowsOnly && platform !== 'win32') return `Module not supported on this platform: ${a.label}. It runs on Windows.`;
  return null;
}
