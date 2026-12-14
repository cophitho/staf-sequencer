// Our own 16px icon set (Task 2). Drawn for Test Sequencer on a 16x16 grid; nothing is traced from NI artwork.
// Each icon is a list of path elements. An element is "<flags>|<d>" or just "<d>":
//   flags: comma list of `f` (filled instead of stroked) and a tone name (run, stop, ok, bad, warn, flow,
//   breakpoint, accent, current, adapter-<family>). Tones map to theme tokens in shell.css; the standalone SVGs
//   in build/icons use currentColor for everything.
// Strokes are 1.25px, round caps and joins, in currentColor.

export const ICONS = {
  // ---- toolbar ----
  back: ['M10 3.5 5.5 8l4.5 4.5'],
  forward: ['M6 3.5 10.5 8 6 12.5'],
  new: ['M3.5 1.5h6l3 3v10h-9z', 'M9.5 1.5v3h3', 'M8 7.5v5M5.5 10h5'],
  open: ['M1.5 12.5v-9h4l1.5 1.5h5v2', 'M1.5 12.5l2-5.5h11l-2 5.5z'],
  save: ['M2.5 2.5h9l2 2v9h-11z', 'M5 2.5v3.5h5V2.5', 'M4.5 13.5v-4h7v4'],
  saveAll: ['M5.5 1.5h7l2 2v7', 'M1.5 4.5h8l1.5 1.5v8.5h-9.5z', 'M3.5 4.5v2.5h4V4.5', 'M3 14.5v-3h6v3'],
  undo: ['M5.5 4 2.5 7l3 3', 'M2.5 7h6.5a3.5 3.5 0 0 1 0 7H6'],
  redo: ['M10.5 4l3 3-3 3', 'M13.5 7H7a3.5 3.5 0 0 0 0 7h3'],
  stationGlobals: ['M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'M8 1.5c-2.2 2-2.2 11 0 13c2.2-2 2.2-11 0-13z', 'M1.5 8h13'],
  types: ['M6 1.5h4v3H6z', 'M1.5 11.5h4v3h-4z', 'M10.5 11.5h4v3h-4z', 'M8 4.5v3.5M3.5 11.5V8h9v3.5'],
  workspace: ['M8 1.5 14.5 5 8 8.5 1.5 5z', 'M1.5 8 8 11.5 14.5 8', 'M1.5 11 8 14.5 14.5 11'],
  userManager: ['M8 2a2.75 2.75 0 1 0 0 5.5A2.75 2.75 0 1 0 8 2z', 'M2.5 14.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5'],
  profiler: ['M2 11.5a6 6 0 1 1 12 0', 'M8 11.5l3-4', 'M3.8 7.3l.9.7M8 5.5v1.1M12.2 7.3l-.9.7', 'M2 13.5h12'],
  analyzer: ['M7 2a5 5 0 1 0 0 10A5 5 0 1 0 7 2z', 'M10.6 10.6l3.9 3.9', 'M4.8 7l1.5 1.5L9.3 5.5'],
  help: ['M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'M6 6.2a2 2 0 1 1 2.8 1.8c-.6.3-.8.7-.8 1.3v.4', 'f|M8 10.9a.85.85 0 1 0 0 1.7a.85.85 0 1 0 0-1.7z'],
  run: ['f,run|M4 2.5v11l9-5.5z'],
  runDrop: ['f,run|M2.5 3v10l7-5z', 'M11.5 7l1.5 1.5L14.5 7'],
  pause: ['f|M4 3h2.6v10H4zM9.4 3H12v10H9.4z'],
  stop: ['f,stop|M3.5 3.5h9v9h-9z'],
  stepOver: ['M2.5 9.5a5.5 5.5 0 0 1 10.5-2.3', 'M13.5 3.8v3.7H9.8', 'f|M8 11.2a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z'],
  stepInto: ['M8 1.5v7', 'M5 5.5l3 3 3-3', 'f|M8 11.2a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z'],
  stepOut: ['M8 9V2', 'M5 5l3-3 3 3', 'f|M8 11.2a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z'],
  cut: ['M4.5 10.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z', 'M11.5 10.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z', 'M5.8 11 11 1.5M10.2 11 5 1.5'],
  copy: ['M5.5 5.5h8v9h-8z', 'M10.5 5.5v-3h-8v9h3'],
  paste: ['M4.5 2.5h-2v12h11v-12h-2', 'M5.5 1.5h5v2.5h-5z', 'M5 8h6M5 10.5h4'],
  delete: ['M3.5 3.5l9 9M12.5 3.5l-9 9'],
  rename: ['M2.5 13.5h3l8-8-3-3-8 8z', 'M9 4l3 3'],
  find: ['M6.5 2a4.5 4.5 0 1 0 0 9A4.5 4.5 0 1 0 6.5 2z', 'M9.8 9.8l4.7 4.7'],
  breakpoint: ['f,breakpoint|M8 3a5 5 0 1 0 0 10A5 5 0 1 0 8 3z'],
  lock: ['M3.5 7.5h9v7h-9z', 'M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5'],
  unlock: ['M3.5 7.5h9v7h-9z', 'M5.5 7.5V5a2.5 2.5 0 0 1 5 0'],
  pin: ['M5.5 1.5h5', 'M6.5 1.5v4.5L4.5 8.5h7L9.5 6V1.5', 'M8 8.5v6'],
  unpin: ['M14.5 5.5v5', 'M14.5 6.5H10L7.5 4.5v7L10 9.5h4.5', 'M7.5 8H1.5'],
  close: ['M4 4l8 8M12 4l-8 8'],
  chevronDown: ['M4 6l4 4 4-4'],
  chevronUp: ['M4 10l4-4 4 4'],
  chevronRight: ['M6 4l4 4-4 4'],
  chevronLeft: ['M10 4 6 8l4 4'],
  caretDown: ['f|M4.5 6.5h7L8 10.5z'],
  plus: ['M8 3v10M3 8h10'],
  minus: ['M3 8h10'],
  boxPlus: ['M3.5 3.5h9v9h-9z', 'M8 5.5v5M5.5 8h5'],
  boxMinus: ['M3.5 3.5h9v9h-9z', 'M5.5 8h5'],
  gear: ['M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'],
  flag: ['M3.5 14.5v-13', 'f,warn|M4 2h8.5l-2 3 2 3H4z'],
  folder: ['M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z'],
  file: ['M3.5 1.5h6l3 3v10h-9z', 'M9.5 1.5v3h3'],
  sequence: ['M2.5 2.5h11v11h-11z', 'M5 5.5h6M5 8h6M5 10.5h6'],
  sequenceFile: ['M3.5 1.5h6l3 3v10h-9z', 'M9.5 1.5v3h3', 'M5.5 8h5M5.5 10h5M5.5 12h3'],
  template: ['M2.5 3.5h11v10h-11z', 'M2.5 6.5h11', 'M5 9h3M5 11h5', 'M4.5 1.5v2M11.5 1.5v2'],
  comment: ['M2 3h12v8H7l-3 2.5V11H2z'],
  customize: ['M2.5 4h11M2.5 8h11M2.5 12h11', 'f|M5 2.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3zM10.5 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3zM7 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z'],
  reset: ['M3 8a5 5 0 1 0 1.5-3.6', 'M4.5 1.5v3h3'],
  exit: ['M9.5 2.5h-7v11h7', 'M6.5 8h8', 'M12 5.5 14.5 8 12 10.5'],
  login: ['M6.5 2.5h7v11h-7', 'M1.5 8h8', 'M7 5.5 9.5 8 7 10.5'],
  window: ['M1.5 2.5h13v11h-13z', 'M1.5 5.5h13'],
  tile: ['M1.5 2.5h6v5h-6zM8.5 2.5h6v5h-6zM1.5 8.5h6v5h-6zM8.5 8.5h6v5h-6z'],
  cascade: ['M1.5 1.5h9v7h-9z', 'M4 4v-.5M5.5 5.5h9v9h-9z'],
  dot: ['f|M8 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'],
  more: ['f|M3 7a1 1 0 1 0 0 2a1 1 0 1 0 0-2zM8 7a1 1 0 1 0 0 2a1 1 0 1 0 0-2zM13 7a1 1 0 1 0 0 2a1 1 0 1 0 0-2z'],
  filter: ['M1.5 2.5h13l-5 6v5l-3 1.5v-6.5z'],
  stepList: ['M2 3.5h2M2 8h2M2 12.5h2', 'M6 3.5h8M6 8h8M6 12.5h8'],

  // ---- step types ----
  stepTest: ['M2.5 2.5h11v11h-11z', 'M5 8l2 2 4-4.5'],
  stepNumeric: ['M4.5 3H2.5v10h2M11.5 3h2v10h-2', 'f|M8 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z'],
  stepMultiNumeric: ['M4.5 3H2.5v10h2M11.5 3h2v10h-2', 'f|M6 6.5a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6zM10 6.9a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6z'],
  stepString: ['M3.5 4.5v3M6 4.5v3M10 4.5v3M12.5 4.5v3', 'M3 11.5h10'],
  stepPassFail: ['M1.5 8.5l2 2 3.5-4.5', 'M9.5 6l4 4M13.5 6l-4 4'],
  stepAction: ['M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z'],
  stepSequenceCall: ['M2.5 2.5h8v11h-8z', 'M4.5 5.5h4M4.5 8h4M4.5 10.5h4', 'M11 8h3.5M13 6.5 14.5 8 13 9.5'],
  stepFlow: ['flow|M8 1.5 12.5 6 8 10.5 3.5 6z', 'flow|M8 10.5v4'],
  stepIf: ['flow|M8 1.5 12.5 6 8 10.5 3.5 6z', 'flow|M3.5 6H1.5v8.5M12.5 6h2v8.5'],
  stepElse: ['flow|M4 2.5v7.5h8.5', 'flow|M10.5 8l2 2-2 2'],
  stepLoop: ['flow|M12.5 6A5 5 0 0 0 3 6.5', 'flow|M3.5 10a5 5 0 0 0 9.5-.5', 'flow|M12.5 2.5V6H9', 'flow|M3.5 13.5V10H7'],
  stepEnd: ['flow|M8 3.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z'],
  stepSelect: ['flow|M8 1.5v3', 'flow|M2.5 4.5h11', 'flow|M2.5 4.5v3M8 4.5v3M13.5 4.5v3', 'flow|M1.5 7.5h2v3h-2zM7 7.5h2v3H7zM12.5 7.5h2v3h-2z'],
  stepGoto: ['flow|M2.5 13.5V6a3 3 0 0 1 3-3h6', 'flow|M9.5 1 12 3 9.5 5'],
  stepBreak: ['flow|M2.5 8h4M9.5 8h4', 'flow|M6.5 4.5v7M9.5 4.5v7'],
  stepSync: ['M4.5 1.5h7M4.5 14.5h7', 'M5 1.5c0 3.5 6 3.5 6 6.5s-6 3-6 6.5', 'M11 1.5c0 3.5-6 3.5-6 6.5s6 3 6 6.5'],
  stepDb: ['M2.5 4c0-1.4 2.5-2.5 5.5-2.5s5.5 1.1 5.5 2.5S11 6.5 8 6.5 2.5 5.4 2.5 4z', 'M2.5 4v8c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V4', 'M2.5 8c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5'],
  stepPopup: ['M2 2.5h12v8.5H7l-3 2.5V11H2z', 'M8 4.5v3', 'f|M8 8.6a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z'],
  stepExecutable: ['M1.5 2.5h13v11h-13z', 'M4 6l2.5 2L4 10', 'M8 10.5h4'],
  stepStatement: ['M7.5 2.5c-1.5 0-2.5.8-2.5 2.5v9', 'M3 7h4', 'M9 7l4.5 6.5M13.5 7 9 13.5'],
  stepLabel: ['M1.5 3.5h8l5 4.5-5 4.5h-8z', 'f|M10 7.2a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z'],
  stepPropertyLoader: ['M8.5 1.5h5v13h-5', 'M1.5 8h8', 'M6.5 5 9.5 8l-3 3'],
  stepAdditionalResults: ['M2.5 3.5h7M2.5 7h7M2.5 10.5h4', 'M12 8.5v6M9 11.5h6'],
  stepFtp: ['M5 14V2.5', 'M2.5 5 5 2.5 7.5 5', 'M11 2v11.5', 'M8.5 11l2.5 2.5 2.5-2.5'],
  stepInstrument: ['M1.5 3.5h13v9h-13z', 'M3.5 9.5l2-3 2 4 2-5 2 4 1.5-1.5'],
  stepSwitch: ['f|M2.5 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3zM13.5 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z', 'M3.5 8l8-4', 'M12 8h-.5'],
  stepDataStream: ['M1.5 5c2-2 4-2 6.5 0s4.5 2 6.5 0', 'M1.5 9c2-2 4-2 6.5 0s4.5 2 6.5 0', 'M1.5 13c2-2 4-2 6.5 0s4.5 2 6.5 0'],
  stepCustom: ['M8 1.5l1.9 4.1 4.6.5-3.4 3.1.9 4.5L8 11.4l-4 2.3.9-4.5L1.5 6.1l4.6-.5z'],
  stepIoConfig: ['M2.5 2.5h4v4h-4zM9.5 9.5h4v4h-4z', 'M6.5 4.5h3.5v5', 'M9.5 11.5H6v-5'],

  // ---- adapters (our own letter marks) ----
  adapterNone: ['M8 2a6 6 0 1 0 0 12A6 6 0 1 0 8 2z', 'M3.8 12.2l8.4-8.4'],
  adapterLabVIEW: ['adapter-labview|M5 2.5v11h6.5'],
  adapterNXG: ['adapter-labview|M3.5 13.5v-11l9 11v-11'],
  adapterCVI: ['adapter-cvi|M12.5 4.3A5.5 5.5 0 1 0 12.5 11.7'],
  adapterDLL: ['adapter-dll|M3.5 2.5h3.5a5.5 5.5 0 0 1 0 11H3.5z'],
  adapterDotNet: ['f,adapter-dotnet|M2.8 11.3a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6z', 'adapter-dotnet|M6 13.5v-11l7.5 11v-11'],
  adapterActiveX: ['adapter-activex|M3.5 2.5l9 11M12.5 2.5l-9 11'],
  adapterPython: ['adapter-python|M4.5 13.5v-11h4.5a3.25 3.25 0 0 1 0 6.5H4.5'],
  adapterSequence: ['adapter-sequence|M11.8 4.5C11.3 3.3 10 2.5 8 2.5c-2.2 0-3.5 1.2-3.5 2.7 0 3.3 7.3 2.3 7.3 5.6 0 1.6-1.5 2.7-3.8 2.7-2 0-3.3-.8-3.8-2'],
  adapterHTBasic: ['adapter-other|M3.5 2.5v11M12.5 2.5v11M3.5 8h9'],
  adapterLabFlow: ['adapter-labflow|M2 2.5v11h4.5', 'adapter-labflow|M9 13.5v-11h5M9 8h4'],
  adapterSCPI: ['adapter-scpi|M1.5 3.5h13v9h-13z', 'adapter-scpi|M4 8c1-2 2-2 3 0s2 2 3 0 2-2 2-2'],
  adapterExecutable: ['adapter-other|M1.5 2.5h13v11h-13z', 'adapter-other|M4 6l2.5 2L4 10', 'adapter-other|M8 10.5h4'],

  // ---- statuses ----
  statusPassed: ['ok|M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'ok|M5 8.2l2 2 4-4.4'],
  statusFailed: ['bad|M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'bad|M5.5 5.5l5 5M10.5 5.5l-5 5'],
  statusDone: ['M3 8.5l3 3 7-7'],
  statusError: ['bad|M8 1.5 15 14H1z', 'bad|M8 6v4', 'f,bad|M8 11.3a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z'],
  statusSkipped: ['M2.5 4l5 4-5 4zM8.5 4l5 4-5 4z'],
  statusTerminated: ['warn|M3.5 3.5h9v9h-9z'],
  statusRunning: ['run|M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'f,run|M6.5 5v6l5-3z'],
  statusLooping: ['run|M12.5 6A5 5 0 0 0 3 6.5', 'run|M3.5 10a5 5 0 0 0 9.5-.5', 'run|M12.5 2.5V6H9', 'run|M3.5 13.5V10H7'],
  currentStep: ['f,current|M2 3.5h6V1.5L14 8l-6 6.5v-2H2z'],

  // ---- panes ----
  paneInsertionPalette: ['M1.5 1.5h5v5h-5zM9.5 1.5h5v5h-5zM1.5 9.5h5v5h-5z', 'M12 9.5v5M9.5 12h5'],
  paneSteps: ['M2.5 2.5h11v11h-11z', 'M2.5 6h11M2.5 9.5h11', 'M6 2.5v11'],
  paneVariables: ['M5.5 2.5c-1.5 0-2 .5-2 2v2l-1 1.5 1 1.5v2c0 1.5.5 2 2 2', 'M10.5 2.5c1.5 0 2 .5 2 2v2l1 1.5-1 1.5v2c0 1.5-.5 2-2 2', 'M6.5 6l3 4M9.5 6l-3 4'],
  paneSequences: ['M2.5 2.5h11v11h-11z', 'M5 5.5h6M5 8h6M5 10.5h6'],
  paneStepSettings: ['M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'],
  paneOutput: ['M1.5 2.5h13v11h-13z', 'M4 6h8M4 8.5h8M4 11h5'],
  paneWorkspace: ['M8 1.5 14.5 5 8 8.5 1.5 5z', 'M1.5 8 8 11.5 14.5 8', 'M1.5 11 8 14.5 14.5 11'],
  paneWindows: ['M1.5 1.5h9v7h-9z', 'M1.5 3.5h9', 'M5.5 7.5h9v7h-9z', 'M5.5 9.5h9'],
  paneCallStack: ['M2.5 2.5h11v3h-11zM2.5 6.5h11v3h-11zM2.5 10.5h11v3h-11z'],
  paneThreads: ['M3 2v12M8 2v12M13 2v12', 'M1.5 5 3 3.5 4.5 5M6.5 9 8 7.5 9.5 9M11.5 6 13 4.5 14.5 6'],
  paneWatch: ['M4.5 7a2.75 2.75 0 1 0 0 5.5A2.75 2.75 0 1 0 4.5 7zM11.5 7a2.75 2.75 0 1 0 0 5.5a2.75 2.75 0 1 0 0-5.5z', 'M7.2 9.5h1.6', 'M1.8 9.5 3 4.5M14.2 9.5 13 4.5'],
  paneFindResults: ['M6.5 2a4.5 4.5 0 1 0 0 9A4.5 4.5 0 1 0 6.5 2z', 'M9.8 9.8l4.7 4.7', 'M4.5 6.5h4'],
  paneAnalysisResults: ['M7 2a5 5 0 1 0 0 10A5 5 0 1 0 7 2z', 'M10.6 10.6l3.9 3.9', 'M4.8 7l1.5 1.5L9.3 5.5'],
  paneGit: ['M4.5 1.5a1.75 1.75 0 1 0 0 3.5a1.75 1.75 0 1 0 0-3.5zM4.5 11a1.75 1.75 0 1 0 0 3.5a1.75 1.75 0 1 0 0-3.5zM11.5 4a1.75 1.75 0 1 0 0 3.5a1.75 1.75 0 1 0 0-3.5z', 'M4.5 5v6', 'M11.5 7.5c0 2.5-3 2.5-7 3.5'],
  paneAgent: ['accent|M8 1.5c.6 3.4 2.6 5.4 6.5 6.5-3.9 1.1-5.9 3.1-6.5 6.5-.6-3.4-2.6-5.4-6.5-6.5 3.9-1.1 5.9-3.1 6.5-6.5z'],
  paneSpecifications: ['M3.5 1.5h6l3 3v10h-9z', 'M9.5 1.5v3h3', 'M5.5 8h5M5.5 10.5h3', 'M9 12l1 1 2-2.2'],
  paneHierarchy: ['M6 1.5h4v3H6z', 'M1.5 11.5h4v3h-4z', 'M10.5 11.5h4v3h-4z', 'M8 4.5v3.5M3.5 11.5V8h9v3.5'],
  paneReport: ['M3.5 1.5h9v13h-9z', 'M5.5 11.5v-2M8 11.5V7M10.5 11.5V5'],
  paneTemplates: ['M2.5 3.5h11v10h-11z', 'M2.5 6.5h11', 'M5 9h3M5 11h5', 'M4.5 1.5v2M11.5 1.5v2'],
  paneExecution: ['M1.5 2.5h13v11h-13z', 'f,run|M6 5v6l5-3z'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;

export interface IconPart { d: string; fill: boolean; tone?: string }

/** Parses an icon's element strings into paths. */
export function iconParts(name: IconName): IconPart[] {
  return ICONS[name].map((spec) => {
    const bar = spec.indexOf('|');
    if (bar < 0) return { d: spec, fill: false };
    const flags = spec.slice(0, bar).split(',');
    const tone = flags.find((f) => f !== 'f');
    return { d: spec.slice(bar + 1), fill: flags.includes('f'), tone };
  });
}

export function isIconName(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, name);
}

/** Standalone SVG text for build/icons (monochrome, currentColor). */
export function iconSvg(name: IconName): string {
  const parts = iconParts(name)
    .map((p) => (p.fill ? `  <path d="${p.d}" fill="currentColor" stroke="none"/>` : `  <path d="${p.d}"/>`))
    .join('\n');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" ' +
    'stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">\n' +
    `  <!-- Test Sequencer icon "${name}". (c) 2026 TestFlow Technologies Inc. -->\n${parts}\n</svg>\n`
  );
}
