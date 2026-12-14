# NI dialog box map

Every dialog box in the TestStand Environment Reference table of contents (166), with the task that builds it in
Test Sequencer, or why it does not apply. Names are NI's, used only to match the TOC. Paths are under `src/renderer/`.

Status: **Built** (in the app now), **Built (other lane)** (another lane's component), **Planned** (its task has not
built it yet), **Not applicable** (one line why). "Placement inferred" marks two entries whose NI page is not in
`NI docs: pages`, so the owning area was judged from the name.

Counts: Built 50, Built (other lane) 31, Planned 79, Not applicable 6.

| # | NI dialog box | Task | Status | Where, or why not |
|---|---|---|---|---|
| 1 | Add File To Workspace Dialog Box | 45 | Built | `file.addToWorkspace`, system file picker into the first project (workspace/WorkspacePane.tsx) |
| 2 | Add Tools Menu Item Dialog Box | 53 | Built (other lane) | station/editor/CustomizeTools.tsx |
| 3 | Advanced Result Processing Settings Dialog Box | 28 | Built (other lane) | report/ResultProcessingDialog.tsx |
| 4 | Array Bounds Dialog Box | 44 | Built | dialogs/VariableDialogs.tsx `openArrayBounds` |
| 5 | Attributes Dialog Box | 43 | Built | dialogs/Attributes.tsx |
| 6 | Backup Prompt Dialog Box | 10 | Planned | shown by the save path; its setting is in Sequence Editor Options (dialogs/EditorOptions.tsx) |
| 7 | Basic Step Time Report Configuration Dialog Box | 28 | Planned | settings of the step-time report plug-in |
| 8 | Batch Results Dialog Box | 27 | Planned | batch model end-of-batch results |
| 9 | Block Structure Dialog Box | 18 | Planned | asked when deleting or moving one end of a flow-control block |
| 10 | Breakpoint Settings Dialog Box | 29 | Built (other lane) | run/dialogs.tsx (Breakpoints/Watches) |
| 11 | Browse Sequence Context and Variables Dialog Box | 43 | Built | Variables tab of dialogs/ExpressionBrowser.tsx |
| 12 | Build SQL Select Statement Dialog Box | 20 | Planned | Database step types |
| 13 | Choose Code Template Dialog Box | 32 | Planned | code templates when creating a module |
| 14 | Close All Windows Modified Files Dialog Box | 40 | Built (other lane) | shell/overlays.tsx `askSave` from `window.closeAll` |
| 15 | Code Template Parse Error Dialog Box | 32 | Planned | code template loading |
| 16 | Configuration Properties Dialog Box | 42 | Planned | step list column configuration (Sequence File window) |
| 17 | Configuration VI Passwords To Use Dialog Box | 37 | Planned | LabVIEW adapter, passwords for protected VIs |
| 18 | Configure Default Additional Results Dialog Box | 43 | Planned | the per-step Additional Results panel is built (settings/PropertiesPanels.tsx); this defaults dialog is not |
| 19 | Configure Environment Dialog Box | 53 | Built (other lane) | station/editor/ConfigureEnvironment.tsx |
| 20 | Configure External Viewers Dialog Box | 47 | Built | dialogs/EditorOptions.tsx `openExternalViewers`, `configure.externalViewers` |
| 21 | Configure Parameter Filter Dialog Box | 34 | Planned | member filter in the .NET Module tab (placement inferred) |
| 22 | Configure Preconfigured Additional Results Dialog Box | 43 | Planned | "Add Result From List" covers parameters; the preconfigured list editor is not built |
| 23 | Configure Property Node Dialog Box | 37 | Planned | LabVIEW adapter, class property node calls |
| 24 | Configure Sequence Analyzer Available Rules Dialog Box | 56 | Built (other lane) | analyzer/AnalyzerProjectWindow.tsx |
| 25 | Configure Type Palettes Dialog Box | 44 | Built | types/TypeProperties.tsx `openConfigurePalettes` |
| 26 | Create Code Templates Dialog Box | 23 | Planned | step type code templates |
| 27 | Create Columns Dialog Box | 42 | Planned | step list column configuration |
| 28 | Create Custom Data Type from Cluster Dialog Box | 37 | Planned | LabVIEW adapter |
| 29 | Create/Update Custom Data Type from CVI and C/C++ Enum Dialog Box | 35 | Planned | C/C++ DLL and CVI adapters |
| 30 | Create/Update Custom Data Type from CVI Struct Dialog Box | 35 | Planned | C/C++ DLL and CVI adapters |
| 31 | Create/Update Custom Data Type from LabVIEW Enum Dialog Box | 37 | Planned | LabVIEW adapter |
| 32 | Create/Update Custom Data Type from .NET Enum Dialog Box | 34 | Planned | .NET adapter |
| 33 | Create/Update Custom Data Type from Python Enum Dialog Box | 33 | Planned | Python adapter |
| 34 | Customize Tools Menu Dialog Box | 53 | Built (other lane) | station/editor/CustomizeTools.tsx, `tools.customize` (export and import through the station tools IPC) |
| 35 | Data Link Properties Dialog Box | 50 | Planned | database connection strings |
| 36 | Database Options Dialog Box | 50 | Built (other lane) | report/DatabaseOptionsDialog.tsx |
| 37 | Debug Options Dialog Box | 47 | Built | dialogs/EditorOptions.tsx `openDebugOptions`, `configure.debugOptions` |
| 38 | Edit Analysis Module Dialog Box | 56 | Planned | Sequence Analyzer rule modules |
| 39 | Errors/Warnings Dialog Box | 50 | Planned | validation messages inside Database Options |
| 40 | Edit Breakpoints/Watch Expressions Dialog Box | 29 | Built (other lane) | run/dialogs.tsx `editBreakpointsAndWatches` |
| 41 | Edit Code Template Dialog Box | 23 | Planned | step type code templates |
| 42 | Edit Data Link Dialog Box | 50 | Planned | database connection strings |
| 43 | Edit Data Type Flags Dialog Box | 44 | Built | flags of a type, dialogs/VariableDialogs.tsx `openEditFlags` from the Types window |
| 44 | Edit Enumeration Value Dialog Box | 44 | Built | enumerators in types/TypeProperties.tsx |
| 45 | Edit LabVIEW NXG VI Call Dialog Box | - | Not applicable | LabVIEW NXG was discontinued; NXG steps load, save and edit as unsupported-adapter steps (plan A4). |
| 46 | Edit Rule Settings Enumerations Dialog Box | 56 | Planned | Sequence Analyzer rule settings |
| 47 | Edit Enumerators Dialog Box | 44 | Built | enumerators in types/TypeProperties.tsx |
| 48 | Edit Flags Dialog Box | 44 | Built | dialogs/VariableDialogs.tsx `openEditFlags` |
| 49 | Edit Paths Dialog Box | 46 | Built | find/EditPaths.tsx `openEditPaths(docId)`, `edit.paths` |
| 50 | Edit Paths in Files Dialog Box | 46 | Built | find/EditPaths.tsx `openEditPaths()`, `edit.pathsInFiles` |
| 51 | Edit Property Value Dialog Box | 17 | Planned | Import/Export Properties value editing |
| 52 | Edit Rule Dialog Box | 56 | Planned | Sequence Analyzer rules |
| 53 | Edit Rule Settings Enumeration Items Dialog Box | 56 | Planned | Sequence Analyzer rule settings |
| 54 | Edit Search Directories Dialog Box | 47 | Built | Search Directories tab of dialogs/StationOptions.tsx, `configure.searchDirectories` |
| 55 | Edit Step List Configurations Dialog Box | 42 | Planned | step list column configurations |
| 56 | Error Dialog Box | 40 | Built (other lane) | shell/overlays.tsx `showMessage` |
| 57 | Export Items to File Dialog Box | 44 | Built | Variables pane menu, variables/itemsFile.ts + `editor.exportItems` |
| 58 | Export Tools Menu Dialog Box | 53 | Built (other lane) | station/editor/CustomizeTools.tsx |
| 59 | Expression Browser Dialog Box | 43 | Built | dialogs/ExpressionBrowser.tsx |
| 60 | Expression Editing Options Dialog Box | 43 | Planned | expression field options (autocomplete, colours); not built yet |
| 61 | File Conflict Dialog Box | 13 | Planned | opening a file whose name matches an open file |
| 62 | File Format Options Dialog Box | 47 | Built | dialogs/EditorOptions.tsx `openFileFormatOptions`, `edit.fileFormatOptions` |
| 63 | File Not Found Dialog Box | 32 | Planned | module and sequence file lookup; governed by the "Prompt to find files" station option |
| 64 | Find/Replace Dialog Box | 46 | Built | find/FindDialogs.tsx `openFindReplace`, `edit.findReplace` |
| 65 | Find/Replace in Files Dialog Box | 46 | Built | find/FindDialogs.tsx `openFindInFiles`, `edit.findReplaceInFiles` |
| 66 | Get Latest Version Dialog Box | 59 | Built (other lane) | git/GitPane.tsx, `sourceControl.getLatestVersion` |
| 67 | GLL Source Code Files Dialog | 35 | Planned | LabWindows/CVI adapter |
| 68 | Import/Export Properties Dialog Box | 17 | Planned | `tools.importExportProperties` |
| 69 | Import/Update from Specification Compliance Manager (SCM) Tool | - | Not applicable | Specification Compliance Manager is an NI product; spec import is the Specifications pane (Task 64). |
| 70 | Import/Update Automatic Properties Panel Types from .NET Assembly Dialog Box | 34 | Planned | .NET adapter |
| 71 | Import Items from File Dialog Box | 44 | Built | Variables pane menu, variables/itemsFile.ts + `editor.importItems` |
| 72 | Incomplete Executions Dialog Box | 29 | Built (other lane) | run/dialogs.tsx |
| 73 | Installer Cache Dialog Box | 60 | Planned | Deployment Utility |
| 74 | IO Configuration Dialog Box | 22 | Planned | instrument sessions and IO configurations |
| 75 | IO Configurations Options Dialog Box | 22 | Planned | instrument sessions and IO configurations |
| 76 | IO Session Dialog Box | 22 | Planned | instrument sessions and IO configurations |
| 77 | Legacy Import/Export Properties Dialog Box | 17 | Planned | Legacy Property Loader |
| 78 | Legacy Model Switcher | 27 | Planned | process models |
| 79 | Load Sequence Prototype Dialog Box | 43 | Built | Load Prototype in settings/SequenceCallEditor.tsx |
| 80 | Lock/Unlock File Dialog Box | 10 | Planned | protection read on load is kept on save and never bypassed; creating new locks waits on format research (probes item 41) |
| 81 | Logout Modified Files Dialog Box | 52 | Built (other lane) | users lane, `file.logout` |
| 82 | Loop on Selected Steps Dialog Box | 29 | Planned | interactive execution |
| 83 | Manage Result Processing Configurations Dialog Box | 28 | Built (other lane) | report/ResultProcessingDialog.tsx |
| 84 | Model Options Dialog Box | 27 | Built (other lane) | run/dialogs.tsx |
| 85 | Modified Types Warning Dialog Box | 5 | Planned | save path; governed by the File Format station options (dialogs/StationOptions.tsx) |
| 86 | Modify Boolean Value Dialog Box | 44 | Built | in-place value editing in the Variables pane (edit mode, and run mode when paused) |
| 87 | Modify Numeric Value Dialog Box | 44 | Built | in-place value editing in the Variables pane |
| 88 | Modify Reference Value Dialog Box | 44 | Built | in-place value editing in the Variables pane |
| 89 | Modify String Value Dialog Box | 44 | Built | in-place value editing in the Variables pane |
| 90 | New User Dialog Box | 52 | Built (other lane) | users/UserManagerWindow.tsx |
| 91 | Numeric Format Dialog Box | 44 | Built | dialogs/VariableDialogs.tsx `openNumericFormat` |
| 92 | ODBC Data Source Administrator Dialog Box | - | Not applicable | a Windows system tool; data sources are entered as connection strings in Database Options (Task 50). |
| 93 | Offline Results File Generation Options Dialog Box | 51 | Built (other lane) | report/ResultProcessingDialog.tsx `editInstanceOptions` |
| 94 | Open File Dialog Box | 1 | Built | native system dialog through the main process |
| 95 | Open Multiple File Dialog Box | 1 | Built | native system dialog (`editor.pickFiles` with multi) |
| 96 | Optional Parameters Dialog Box | 43 | Built | dialogs/OptionalParameters.tsx |
| 97 | Password Protect Type Definitions Dialog Box | 44 | Built | protection in types/TypeProperties.tsx |
| 98 | Precondition Builder Dialog Box | 43 | Built | dialogs/PreconditionBuilder.tsx |
| 99 | Preconditions Dialog Box | 43 | Built | dialogs/PreconditionBuilder.tsx (opened from the Preconditions panel and Step Properties) |
| 100 | Preload Progress Dialog Box | 24 | Planned | module preloading at execution start |
| 101 | Problem Reading Function Parameter List Dialog Box | 35 | Planned | C/C++ DLL adapter prototype reading |
| 102 | Properties Dialog Box | 44 | Built | Variables pane property menu: Edit Flags, Bounds, Numeric Format, Comment |
| 103 | Prototypes Conflict Dialog Box | 35 | Planned | C/C++ DLL adapter |
| 104 | Quick Drop Dialog Box | 41 | Planned | keyboard step insertion from the Insertion Palette |
| 105 | Replace Step Code Dialog Box | 32 | Planned | code templates |
| 106 | Replace Text in All Paths Dialog Box | 46 | Built | find/EditPaths.tsx `openReplaceInPaths`, previews before apply |
| 107 | Report Options Dialog Box | 49 | Built (other lane) | report/ReportOptionsDialog.tsx |
| 108 | Resolve Differences Between Function Call and Prototype Dialog Box | 35 | Planned | C/C++ DLL adapter |
| 109 | Resolve File Saving Conflict Dialog Box | 13 | Planned | file changed on disk since it was opened |
| 110 | Result Processing Dialog Box | 28 | Built (other lane) | report/ResultProcessingDialog.tsx, `configure.resultProcessing` |
| 111 | Rule Settings Dialog Box | 56 | Built (other lane) | analyzer/AnalyzerProjectWindow.tsx (Configure rule) |
| 112 | Run-Time Error Dialog Box | 29 | Built (other lane) | run/dialogs.tsx |
| 113 | Run LV NXG VI Asynchronously Step Configuration Dialog Box | - | Not applicable | LabVIEW NXG was discontinued; these steps load and save as unsupported-adapter steps (plan A4). |
| 114 | Save All Modified Files Dialog Box | 40 | Built (other lane) | shell/overlays.tsx `askSave` |
| 115 | Schema Validation Dialog Box | 49 | Planned | XML report and results schema validation |
| 116 | Select a Class from LabVIEW LLB Dialog Box | 37 | Planned | LabVIEW adapter |
| 117 | Select a Class from LabVIEW Packed Project Library Dialog Box | 37 | Planned | LabVIEW adapter |
| 118 | Select a Class from LabVIEW Project Dialog Box | 37 | Planned | LabVIEW adapter |
| 119 | Select a Class Member from LabVIEW Project Dialog Box | 37 | Planned | LabVIEW adapter |
| 120 | Select a Class Member From LabVIEW Class Dialog Box | 37 | Planned | LabVIEW adapter |
| 121 | Select a VI Dialog Box | 37 | Planned | LabVIEW adapter |
| 122 | Select a VI from LabVIEW Packed Project Library Dialog Box | 37 | Planned | LabVIEW adapter |
| 123 | Select Code Templates To Add To Step Type Dialog Box | 23 | Planned | step type code templates |
| 124 | Select Data Link Dialog Box | 50 | Planned | database connection strings |
| 125 | Select Directory Dialog Box | 1 | Built | native system dialog (`editor.pickFiles` with directory) |
| 126 | Select Module From GLL Dialog Box | 35 | Planned | LabWindows/CVI adapter |
| 127 | Select Module From Project Dialog Box | 37 | Planned | LabVIEW adapter |
| 128 | Select Multiple Directory Dialog Box | 1 | Built | native system dialog (directory, multi), used by Search Directories |
| 129 | Select Sequence File Dialog Box | 1 | Built | native system dialog filtered to .seq |
| 130 | Select Sequence File Callbacks Dialog Box | 26 | Planned | `edit.sequenceFileCallbacks` |
| 131 | Select Types Dialog Box | 44 | Planned | multi-type chooser; a single-type chooser exists (dialogs/VariableDialogs.tsx `openChooseType`) |
| 132 | Sequence Analyzer Options Dialog Box | 56 | Built (other lane) | `debug.analyzerOptions` |
| 133 | Sequence Editor Options Dialog Box | 47 | Built | dialogs/EditorOptions.tsx, `configure.sequenceEditorOptions` |
| 134 | Sequence File Documentation Dialog Box | 58 | Built (other lane) | deploy/DocumentationDialogs.tsx |
| 135 | Sequence File Properties Dialog Box | 47 | Built | dialogs/FileProperties.tsx, `edit.sequenceFileProperties` |
| 136 | Sequence Properties Dialog Box | 47 | Built | dialogs/FileProperties.tsx `openSequencePropertiesFull`; the steps lane registers a basic one for `edit.sequenceProperties` |
| 137 | Shutdown Modified Files Dialog Box | 40 | Built (other lane) | run/dialogs.tsx `installQuitGuard` and shell `askSave` |
| 138 | Smart Rename Dialog Box | 46 | Built | dialogs/SmartRename.tsx, `edit.smartRename` |
| 139 | Source Code Control Operations Dialog Box | 59 | Built (other lane) | git/GitPane.tsx |
| 140 | Specify Parameter as Array or Pointer Dialog Box | 35 | Planned | C/C++ DLL adapter |
| 141 | Specify Sequence Call Expressions Dialog Box | 43 | Built | expression mode in settings/SequenceCallEditor.tsx |
| 142 | Station Options Dialog Box | 47 | Built | dialogs/StationOptions.tsx, all ten tabs, `configure.stationOptions` |
| 143 | Step Properties Dialog Box | 43 | Built | dialogs/StepProperties.tsx |
| 144 | Step Type Menu Editor Dialog Box | 23 | Planned | custom step types |
| 145 | Step Type Properties Dialog Box | 23 | Planned | custom step types |
| 146 | TestStand Remote EXE Server Dialog Box | - | Not applicable | configures Windows DCOM for NI remote calls; our remote sequence calls use the engine service (Task 25). |
| 147 | Time Limit Exceeded Dialog Box | 29 | Planned | raised by the executor from the Time Limits station options |
| 148 | Traversing Options Dialog Box | 58 | Planned | which sequence calls documentation follows (placement inferred) |
| 149 | Type Conflict In File Dialog Box | 5 | Planned | type conflict resolution on load |
| 150 | Type Properties Dialog Box | 44 | Built | types/TypeProperties.tsx |
| 151 | Unlock Type Definitions Dialog Box | 44 | Built | password field in types/TypeProperties.tsx |
| 152 | Update Large Address Aware Flag Dialog Box | - | Not applicable | sets a 32-bit Windows executable flag; Test Sequencer ships 64-bit only. |
| 153 | Update VI Calls Dialog Box | 37 | Planned | `tools.updateViCalls` |
| 154 | Use Unique Ids Dialog Box | 46 | Built | dialogs/UseUniqueIds.tsx, `edit.useUniqueIds` |
| 155 | User/Group Properties Dialog Box | 52 | Built (other lane) | users/UserManagerWindow.tsx |
| 156 | UUT Information Dialog Box (Batch Model) | 27 | Built (other lane) | run/dialogs.tsx (Batch UUT Information) |
| 157 | UUT Information Dialog Box (Parallel Model) | 27 | Planned | parallel model serial number entry |
| 158 | UUT Information Dialog Box (Sequential Model) | 27 | Planned | sequential model serial number entry |
| 159 | Values Conflict Dialog Box | 5 | Planned | default values that differ between a file type and the loaded type |
| 160 | Warning Unsupported Engine Options Included Dialog Box | 53 | Planned | environment and station options import |
| 161 | Watch Expression Settings Dialog Box | 29 | Built (other lane) | run/dialogs.tsx (Breakpoints/Watches) |
| 162 | Workspace Browser Dialog Box | 45 | Built | workspace/WorkspaceDialogs.tsx `browseWorkspace` |
| 163 | Workspace Documentation Dialog Box | 58 | Built (other lane) | deploy/DocumentationDialogs.tsx |
| 164 | Workspace Folder Properties Dialog Box | 45 | Built | workspace/WorkspaceDialogs.tsx (Properties on a folder) |
| 165 | Workspace Object Properties Dialog Box | 45 | Built | workspace/WorkspaceDialogs.tsx (Properties on a project or file) |
| 166 | -17600: Failed to Load VI | 37 | Planned | LabVIEW adapter load error |
