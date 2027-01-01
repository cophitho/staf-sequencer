# STAF Sequencer — Living Project Memory & Engineering Ledger

> **Maintenance Rule:** Update this file alongside [`CHANGELOG.md`](CHANGELOG.md) and [`docs/whats-built.md`](docs/whats-built.md) whenever features, P1/P2 fixes, architectural contracts, or releases land on `main`.

**Product:** STAF Sequencer (`com.stafautomations.sequencer` / runtime variant `com.stafautomations.sequencer.runtime`)  
**Repository:** `https://github.com/cophitho/staf-sequencer` (`main`)  
**Baseline Version:** `0.6.0` (2027-01-01)

---

## 1. Architecture Map

| Layer | Key Modules & Entry Points | Responsibility |
|---|---|---|
| **Shared Model & Ops** | `src/shared/model/doc.ts`, `process-model.ts`, `property.ts`, `factory.ts`; `src/shared/ops/seq-edit-op.ts`, `apply.ts`; `src/shared/commands.ts` | Lossless sequence AST (`SequenceFileDoc`, `SequenceDoc`, `StepDoc`), undoable edit operations, menu/shortcut registry (`DEFAULT_MENUS`), and Process Model descriptor extraction. |
| **Shared IPC & Expressions** | `src/shared/ipc/editor.ts`, `station.ts`, `results.ts`; `src/shared/expr/` | Typed IPC contracts, `readStationOptions` / `writeStationOptions` (preserves untyped `InstrumentSessions`/`SwitchRoutes` & syncs `modelPath`), 84 TestStand-compatible expression functions. |
| **Execution Engine** | `src/engine/executor.ts`, `models.ts`, `calls.ts`, `callbacks.ts`, `plugins.ts`, `debug.ts`, `profiler.ts` | 37-action step execution order, flow control, local/thread/execution/remote sequence calls, Sequential/Parallel/Batch Process Models, callbacks, interactive step debugging, profiler. |
| **Station Backend & API** | `src/main/station-core.ts`, `station-engine.ts`, `station-metrics.ts`, `station-tasks.ts`, `api-server.ts`, `users.ts`, `environments.ts` | `StationCore`, `ExecutionTracker` (+ monotonic progress & ETA), shift/task FPY/Final Yield store (`station-metrics.json`), `StationTaskStore` (`station-tasks.json`), `UiProfileStore` (`ui-profiles.json`), gRPC API (`proto/testsequencer.v1.proto`, `127.0.0.1:50411`). |
| **Results & Adapters** | `src/results/plugins.ts`, `custom-plugin.ts`, `engine-plugins.ts`, `report/`, `db/`, `offline.ts`; `src/adapters/`, `hosts/` | HTML/XML/ATML/PDF/text reports, 8-table SQLite/Postgres/MSSQL/MySQL schema, offline `.tsqr` processing, real `.seq` custom model plug-ins (`customSeq`), Python/.NET (net8 + net48)/Native/COM/LabFlow/SCPI hosts. |
| **Sequence Editor UI** | `src/renderer/shell/`, `dialogs/`, `steps/`, `report/`, `run/`, `station/editor/UiBuilderWindow.tsx`, `theme/` | Dockview layout, Graphite Dark & Classic Light themes, dynamic Execute/Configure Process Model menus, Result Processing dialog, STAF UI Studio builder, Quick Drop (`CmdOrCtrl+K`), Profiler, IO Config, Type Conflict/Prototype Diff/SQL Builders. |
| **Operator UIs & SDKs** | `src/renderer/station/oi/{SimpleOI,FullOI,ProductionOI,CustomOI}.tsx`; `src/renderer/uikit/`; `sdk/{ts,python,dotnet}/` | Framework-agnostic Web Components (`sq-sequence-view`, `sq-execution-view`, `sq-report-view`, `sq-status-bar`, `sq-login`, `sq-progress-bar`, `sq-kpi-bar`), 4 built-in OI modes (`--oi=simple\|full\|production\|custom`), runtime packaging (`SQ_VARIANT=runtime`). |

---

## 2. Release Notes & Change Ledger (What We Have Implemented)

### `0.6.0` (2027-01-01) — Expression IntelliSense, Visual Diff & Interactive 2-Way Merge, Live MCP Server & `+/-` Review
- **Expression IntelliSense (`src/renderer/settings/exprIntelliSense.ts`, `ExprField.tsx`, `editor.css`):** Live autocomplete on `.`, 2+ chars, or `Ctrl+Space` across all scope roots, nested properties, constants, and all 84 functions with signature & doc footer.
- **Visual Sequence Diff & Live 2-Way Merge (`src/tools/diff/apply-diff.ts`, `src/shared/store/doc-store.ts`, `src/main/handlers/tools.ts`, `src/renderer/diff/{DiffWindow.tsx,store.ts,diff.css}`, `SequenceFileWindow.tsx`):** `± Compare...` toolbar button, Open Sequences compare bar, `+`/`−`/`~`/`↕` filter pills, search box, split visual diff cards, and Undo/Redo-backed `← Copy to A` / `Copy to B →` / `Copy All` merging.
- **Built-in Live MCP Server & Inline `+`/`−`/`~` Review (`src/shared/ipc/mcp.ts`, `src/main/{mcp-review.ts,mcp-server.ts,handlers/mcp.ts}`, `src/preload/mcp.ts`, `src/renderer/{dialogs/McpServerDialog.tsx,steps/mcpStore.ts,steps/SequenceFileWindow.tsx,steps/StepsGrid.tsx,steps/steps.css,shell/StatusBar.tsx}`):** Streamable HTTP MCP server on `127.0.0.1:50490` with 10 tools, Bearer auth, client config tabs, live call log, and surgical per-change `✓`/`✕` accept/reject/restore inside the Steps Grid.
- **Documentation & README Media (`docs/getting-started.md`, `GettingStartedDialog.tsx`, `docs/media/staf-{intellisense,diff-merge,mcp-review,mcp-dialog}.png`, `README.md`):** Added complete Getting Started guide (in-app + Markdown) and 4 live feature screenshots.

### `0.5.1` (2027-01-01) — Redesigned Step Settings, Grouped `.NET` Parameter Grid & STAF README Screenshots
- **Redesigned Step Settings & Module Editors (`StepSettingsPane.tsx`, `ModuleEditor.tsx`, `DotNetModuleEditor.tsx`, `SearchableCombo.tsx`, `modulePrototypes.ts`, `ParamsTable.tsx`, `ExprField.tsx`, `editor.css`):** Adapter-badged Module tab with right-aligned Adapter dropdown, 3-row `.NET` header with unified inline `.NET Invocation` bar, collapsible grouped parameter tree grid with `DISPOSE` & borderless cells, softened theme-token dark-mode checkboxes, and unified `SearchableCombo` in Python/DLL/ActiveX editors.
- **README Media Refresh (`docs/media/`, `README.md`):** Replaced upstream default screenshots with live STAF Sequencer Graphite Dark captures (`staf-hero.png`, `staf-automotive.png`, `run.png`, `report.png`, `operator.png`).

### `0.5.0` (2026-12-31) — GitHub Update Center, Feature Calls, Plug-In Creator & Reference Test Framework
- **In-App GitHub Update Center (`src/main/updater.ts`, `src/renderer/dialogs/UpdateCenterDialog.tsx`, `src/renderer/shell/StatusBar.tsx`, `src/renderer/shell/builtins.tsx`):** Fetches `cophitho/staf-sequencer/releases/latest` metadata with release notes preview, download progress bar, clickable status-bar pill, and strict opt-in hardening (`autoDownload: false`, `autoInstallOnAppQuit: false`).
- **Feature Calls System (`src/shared/steps/feature-calls.ts`, `src/engine/steps/feature-calls.ts`, `src/renderer/settings/EditTabs.tsx`, `src/renderer/dialogs/FeatureCallsDialog.tsx`):** 6 built-in HAL/Automotive/MES calls plus custom CRUD persisted in `<userData>/feature-calls.json`, hydrated on renderer startup (`src/renderer/panels/editor.ts`), and JSON pack import/export.
- **Plug-In Creator Wizard (`src/tools/plugins/scaffold.ts`, `src/renderer/dialogs/PluginCreatorDialog.tsx`, `src/main/handlers/editor.ts`):** Scaffolds Result / MES `.seq` plug-ins (optional auto-registration in `rp.processing.configs`), `.NET 8` HAL drivers with XML docstrings, typed Python HAL drivers, and Feature Call Packs.
- **STAF Reference Test Framework (`src/tools/framework/scaffold.ts`, `src/renderer/dialogs/FrameworkWizardDialog.tsx`, `examples/framework/STAF_Reference_Framework/`):** Clean-room 2-tier `01_Library/` + `02_Projects/<Project>/` generator and shipped `SampleECU` project verified end-to-end (`src/tools/framework/scaffold.test.ts`).

### `0.4.1` (2026-12-30) — Native NI-XNET & Vector XL Transports, Multi-Frame ISO-TP, Hardware XCP & 4 Example Sequences
- **Automotive Hardware Transports (`src/engine/instruments/automotive.ts`, `src/engine/steps/automotive.ts`):** Added `NIXNET::CAN*` (paired `FrameInStream`/`FrameOutStream`, `:memory:`/`:can_fd:`/`:can_fd_brs:`, non-blocking `nxReadFrame(0.0)`, `encodeNiXnetFrame`/`decodeNiXnetFrames`, `listNiXnetInterfaces()`), `VectorXL::*` (`vxlapi64.dll`/`vxlapi.dll`), full multi-frame ISO-TP (FF/FC/CF + NRC `0x78`), and real hardware XCP-over-CAN CTO/DTO requests.
- **UI & Examples (`src/renderer/settings/EditTabs.tsx`, `src/renderer/dialogs/ExamplesDialog.tsx`, `examples/sequences/`):** Added `NIXNET::CAN1/2`, `PCAN::USBBUS1/2`, `VectorXL::0/1` dropdown presets plus 4 ready-to-open examples: `NI_XNET_CAN_UDS_XCP_Example.seq`, `Peak_PCAN_CAN_UDS_Example.seq`, `Vector_XL_CAN_UDS_Example.seq`, and `ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq`.

### `0.4.0` (2026-12-30) — Native CAN/UDS/XCP, Legacy Callbacks, Plug-In Warnings & Configurable Shifts
- **Automotive Bus & Protocol Steps (`src/shared/steps/builtins/automotive.ts`, `src/engine/instruments/automotive.ts`, `src/engine/steps/automotive.ts`, `src/renderer/settings/EditTabs.tsx`):** Added 6 native step types (`STAF_CanInit`, `STAF_CanTransmit`, `STAF_CanReceive`, `STAF_UdsRequest`, `STAF_XcpCommand`, `STAF_CanClose`), built-in `SIM::CAN*`/`SIM::ECU*` virtual bus/ECU/XCP slave, optional Windows `PCANBasic.dll` transport, guided `CAN/UDS/XCP Settings` Step Settings tabs, `examples/sequences/Automotive_CAN_UDS_XCP_Demo.seq`, and `src/engine/steps/automotive.test.ts`.
- **Real Legacy Callbacks (`src/engine/models.ts`, `src/engine/plugins.ts`, `src/results/engine-plugins.ts`, `src/results/report/{plugin,render}.ts`, `src/tools/analyzer/rules-compat.ts`):** Executed client-overridden `ReportOptions`, `DatabaseOptions`, `GetReportFilePath`, `ModifyReportHeader/Entry/Footer`, `TestReport`, and `LogToDatabase` with real per-execution effects (closes #3). Verified by `src/engine/legacy-callbacks.test.ts`.
- **Visible Custom `.seq` Plug-In Warnings (`src/results/custom-plugin.ts`, `src/main/engine-host.ts`, `src/main/station-core.ts`, `src/renderer/report/{index.ts,ResultProcessingDialog.tsx}`, `src/renderer/run/{model.ts,ExecutionPanel.tsx,run.css}`, `src/renderer/station/oi/ProductionOI.tsx`):** Emits visible, deduplicated errors for empty/missing/failing custom `.seq` plug-ins and displays inline dismissible banners across Execution, Production OI, and Result Processing. Verified by `src/results/custom-plugin.test.ts`.
- **Configurable Shift Schedules (`src/shared/ipc/{station,editor}.ts`, `src/main/station-metrics.ts`, `src/main/station-core.ts`, `src/main/handlers/{editor,station}.ts`, `src/renderer/dialogs/StationOptions.tsx`, `src/renderer/station/oi/ProductionOI.tsx`):** Added `resolveActiveShift` supporting calendar day and multi-shift schedules including overnight shifts crossing midnight, live reload on Station Options save, and active shift badge in Production OI (closes #4). Verified by `src/main/station-metrics.test.ts`.
- **Real Windows `ComLIB.dll` Verification (`src/adapters/comlib-smoke.test.ts`):** Conditional integration test verifying `inspectDotNet` reflection (100+ classes, inherited members, `ComLIB.xml` help docs), `.NET Framework 4.8` (`bin-fx`) object creation & method invocation, and HTML report output.

### `0.3.2` (2026-12-30) — Universal Guided Module Introspection for ALL Adapters (Python, LabVIEW, C/CVI, COM, SCPI, Executable, Sequence Call)
- **COM `ITypeLib` / `IDispatch` Reflection (`hosts/dotnet-host/Program.cs`, `src/adapters/com.ts`):** Added `com.describe` reflecting `.tlb`/`.dll`/`.ocx` type libraries and live registered ProgIDs (`Scripting.Dictionary`, etc.) with docstrings and typed parameters.
- **Pure Backend Inspectors (`src/main/module-inspect.ts`, `src/shared/ipc/editor.ts`, `preload/editor.ts`, `handlers/editor.ts`):** Added `parsePythonSource`, `parseLvprojXml`, `inspectViBytes`, `listComServers`, `inspectCom`, and C doc-comment + CVI `.c` extraction in `inspectDll`.
- **Guided Step Settings Editors (`src/renderer/settings/`):** Added `PythonModuleEditor.tsx`, `LabViewModuleEditor.tsx`, `ActiveXModuleEditor.tsx`, `ScpiModuleEditor.tsx`, `ExecutableModuleEditor.tsx`; upgraded `DllModuleEditor.tsx`, `SequenceCallEditor.tsx`, `modulePrototypes.ts`, and `ModuleEditor.tsx`.

### `0.3.1` (2026-12-30) — Inherited `.NET` Members, Sibling XML Help Docs & Searchable Class/Member Pickers
- **Inherited `.NET` Members (`hosts/dotnet-host/Program.cs`):** `Describe()` now calls `DescribeSingleType(t, includeInherited: true)`, deduplicating overrides by most-derived declaration and sorting non-`System.Object` members first so derived classes expose base-class properties/methods directly.
- **C# XML Documentation (`src/main/module-inspect.ts`, `src/shared/ipc/editor.ts`, `modulePrototypes.ts`, `ParamsTable.tsx`):** Added `parseXmlDoc()` loading sibling `<stem>.xml` doc files into `doc`/`returnDoc`, displayed under Root Class / `.NET Invocation` and in the new **`XML Help`** column in `ParamsTable`.
- **Searchable Class & Member Pickers (`DotNetModuleEditor.tsx`):** Added inline filter inputs when an assembly has `>12` classes or `>15` members (verified live against real `.NET Framework 4.8` `ComLIB.dll` + `ComLIB.xml`).

### `0.3.0` (2026-12-18) — Official Release: Chained `.NET` Invocations, GAC/Reflection, Mixed 32/64-bit DLLs & Trademark-Clean README
- **Chained `.NET` Invocations (`hosts/dotnet-host/Program.cs`, `src/adapters/dotnet.ts`, `src/main/module-inspect.ts`, `src/renderer/settings/modulePrototypes.ts`, `DotNetModuleEditor.tsx`):** Added `describeType` cross-assembly type inspection (with inherited members sorted alphabetically), `CallChain` runtime execution with handle chaining across segments, `inspectDotNetType` IPC, and searchable chain UI (`Property - Get` / `Property - Set` / `Method(Args)` + `⌫`).
- **README Trademark Cleanup (`README.md`):** Trimmed repetitive NI/TestStand mentions across Overview, Features, Honest limits, and Roadmap to focus on XML `.seq` compatibility while retaining the standard non-affiliation disclaimer.
- **Official Release Bump:** Promoted `package.json` to `0.3.0` combining all `rc.1`–`rc.4` capabilities (SPC, Time-Travel Trace, Portable Test Distribution, Web Station Monitor, Direct LabVIEW, DAQ Class Steps, Mixed 32/64-bit DLLs, Developer API Docs, Live GAC/Reflection).

### `0.3.0-rc.4` (2026-12-18) — Live .NET & C/C++ DLL Reflection, GAC Picker & Prototype Auto-Fill
- **PE Export Directory Reader & Resilient `.NET` `Describe()` (`src/adapters/c-proto.ts`, `hosts/dotnet-host/Program.cs`, `src/adapters/dotnet.ts`):** Added `peExports()` with shared `rvaToOffset()`, hardened `Describe()` against `ReflectionTypeLoadException` with sorted types, property `isStatic`, parameter defaults, `assemblyFullName`, and `arch`/`pointerSize`.
- **Module Introspection Service & IPC (`src/main/module-inspect.ts`, `src/shared/ipc/editor.ts`, `src/preload/editor.ts`, `src/main/handlers/editor.ts`):** Pure-Node discovery of Windows GAC (`GAC_MSIL`/`GAC_32`/`GAC_64`) and `.NET 8+` shared runtime assemblies, live x86/x64 `.NET` class/member reflection, and native DLL PE export + sibling/selected `.h` C header inspection.
- **Upgraded Step Settings Module Tab (`DotNetModuleEditor.tsx`, `DllModuleEditor.tsx`, `modulePrototypes.ts`, `ParamsTable.tsx`, `ModuleEditor.tsx`):** Added searchable GAC modal picker, Root Class dropdown, `.NET Invocation` prototype dropdown (Create Object, Static/Instance methods, Property/Field get/set), DLL Function prototype dropdown, exact CLR/C type display in `ParamsTable`, and `extra.instance` synchronization. Verified by `module-inspect.test.ts` (4/4) and `StepSettings.test.tsx` (20/20).

### `0.3.0-rc.3` (2026-12-18) — Mixed 32-bit & 64-bit DLL Execution (.NET + Native C/C++) + Simulation DLLs + Developer API Docs
- **Automatic PE & CLR Bitness Routing (`src/adapters/c-proto.ts`, `dotnet.ts`, `native.ts`, `config.ts`, `renderer/settings/adapters.ts`):** Added `peImageInfo()` inspecting PE machine type and CLR COR20 flags (`ILONLY` / `32BITREQUIRED`). Upgraded `DotNetAdapter` to 4 hosts (`core`, `core-x86`, `fx`, `fx-x86`) with `x86DotnetPath` auto-detection, fixed Windows x86 routing in `NativeAdapter.locate()`, and added automatic zero-setup fallback to `bin-fx-x86/publish/TestSequencer.DotNetHost.exe --native` (or x86 `dotnet.exe --native`).
- **Built-in 32-bit Native Bridge & Explicit x64/x86 Hosts (`hosts/dotnet-host/NativeBridge.cs`, `Program.cs`, `DotNetHost.csproj`, `scripts/build-hosts.mjs`):** Implemented `LoadLibraryW`/`GetProcAddress` + `DynamicMethod`/`EmitCalli` supporting `cdecl`/`stdcall`/`fastcall`/`thiscall`, strings, output buffers, arrays, opaque handles, and `#pragma pack` structs. `build-hosts.mjs` now clears `obj/Release/net48` between x64 and x86 publishes to guarantee true `0x8664` and `0x014c` PE headers.
- **Rich `DLL`/`DotNet` XML Round-Trip (`src/files/xml/step-codec.ts`):** Added optional `SQ_Meta` field inside `SData` so `direction` (`out`/`inout`), `type`, and `extra` (`static`, `header`, `instance`, `memberKind`, `bufferSize`) survive save/reload without altering native TestStand XML compatibility.
- **Prebuilt 32-bit & 64-bit Simulation DLLs & Demo Sequence (`examples/dlls/staf-sim-dut/`, `examples/sequences/Mixed_32bit_64bit_DLL_Demo.seq`):** Built 5 clean-room simulation DLLs (`StafSimNative_x86.dll`, `StafSimNative_x64.dll`, `StafSimDotNet_x86.dll`, `StafSimDotNet_x64.dll`, `StafSimDotNetFx_x86.dll`) and a runnable demo sequence verified end-to-end (`mixed-bitness.test.ts`, 6/6 passed).
- **Developer API Documentation (`docs/api/`):** Added `README.md`, `grpc-engine-api.md`, `adapters-and-code-modules.md`, and `custom-operator-ui-and-web-api.md`.

### `0.3.0-rc.2` (2026-12-18) — Closing Solvable Honest Limits (Direct LabVIEW, DAQ Class Steps, Windows Native DLL Tests & 101/160 Dialogs)
- **Direct NI LabVIEW Adapter (`src/adapters/labview-direct.ts`, `labflow.ts`, `config.ts`, `adapters.ts`):** Removed the hard LabFlow dependency. LabVIEW steps now run directly via Windows ActiveX VI Server (`LabVIEW.Application`), direct Node TCP Runtime Bridge (`LVBRIDGE::host::port`), `LabVIEWCLI.exe`, or Shared Libraries (`.dll`). LabFlow remains optional.
- **DAQ Class Steps (`src/shared/steps/builtins/daq.ts`, `src/engine/instruments/daq.ts`, `src/engine/steps/daq.ts`):** Added 5 built-in DAQ steps (`STAF_DaqAnalogInput`, `STAF_DaqAnalogOutput`, `STAF_DaqDigitalIO`, `STAF_DaqCounter`, `STAF_DaqTask`) backed by stateful `SIM::DAQ` loopback simulation (strict `simulated: true` provenance) and Windows NI-DAQmx (`nicaiu.dll` via `koffi`).
- **Windows Native DLL Verification & TOF1/XML Diagnostics (`native.test.ts`, `tof1/detect.ts`, `tof1/convert.ts`, `xml/read.test.ts`):** Added real Windows `kernel32.dll` tests (`MulDiv`, `GetCurrentProcessId`, `lstrlenA`) requiring no C compiler, added `inspectTof1Header()` reporting binary `.seq` kind and TestStand version, and added NI TestStand 2021/2026 `RTS.Type`/`ModelOption` XML tests.
- **5 High-Value Dialogs (101 of 160 built):** Added `StepTypePropertiesDialog`, `CreateEnumTypeDialog` (C#/C/C++/Python enum parser), `FileNotFoundDialog`, `StepColumnsDialog`, and `TimeLimitDialog` (`timeLimitExceeded` handler).
- **Honest Limits Synced:** Updated `README.md` and `docs/whats-built.md` to reflect actual proven capabilities vs. remaining hardware/signing dependencies.

### `0.3.0-rc.1` (2026-12-18) — Innovation Suite, Portable Test Distribution, Web Station Monitor & TestStand Process Model Parity
- **Built-In SPC & Yield Analytics (`src/main/station-spc.ts`, `SpcPanel.tsx`):** Zero-add-on statistical capability engine computing `Mean`, `StdDev`, `Cp`, `Cpk`, inline SVG Run Chart with LSL/USL lines, monotonic/margin Drift Warnings, Failure Pareto, and formula-safe CSV export (`station-spc.json`).
- **Time-Travel Trace Replay & Golden-Run Diff (`src/main/station-trace.ts`, `TraceReplayPanel.tsx`):** Records `.staftrace.json` execution bundles under `LocalAppData/Traces/` with Golden pin support, offline step-by-step time-travel scrubber, first-divergence detection, measurement deltas, timing regression comparison, and export/import.
- **Portable Test Distribution Builder (`src/tools/deploy/portable-dist.ts`, `TestDistributionDialog.tsx`):** Packages an entry sequence, relative subsequences/modules, bound process model + `ModelSupport.seq`, isolated `Data/CommonAppData/Cfg` + `Data/LocalAppData` + `Data/Public`, NI-compatible `Station.tsenv`, SHA-256 integrity manifest (`manifest.stafdist.json`), and one-click Windows/Linux/macOS launchers (`Launch_Production_OI.bat`, `Launch_Editor.bat`, `launch_production_oi.sh`) + Integrity Verifier and direct launch.
- **Live Web Station Monitor (`src/main/web-monitor.ts`, `WebMonitorDialog.tsx`):** Built-in zero-dependency HTTP + Server-Sent Events dashboard (`127.0.0.1:50480` or LAN `0.0.0.0`) streaming live FPY, Final Yield, active execution progress bars, socket yield, SPC drift alerts, Failure Pareto, recent UUTs, and token-protected remote Pause/Resume/Terminate controls.
- **TestStand Process Model & Callbacks Parity (included from prior working batch):** Fixed `RTS.Type` (`0/1/3/5/7`) and `ModelOption` (`0/1/2`), added NI `<RTS>` metadata support, Step Settings persistence & auto Edit/Run mode switching, multi-checkbox `Sequence File Callbacks` dialog, 7 clean-room shipped `models/*.seq` files (including `ModelSupport.seq`, `STAF_ResultProcessor_Template.seq`, `STAF_ReportGen_HTML.seq`, `STAF_ReportGen_ATML.seq`), and 9 runnable demo examples including Sequential, Parallel, Batch, Result Processing + custom `.seq` plug-in, and Custom Process Model (`Burn-In Qualification`).

### `Unreleased` (after `v0.2.0-rc.2`) — TestStand Process Model Parity, Step Settings Persistence & Demo Sequences
- **Authoritative NI TestStand XML Enums (`src/files/xml/map.ts`, `models/*.seq`):** Fixed `RTS.Type` mapping to match NI TestStand `tsapicvi.h` (`0=Normal`, `1=Callback`, `3=ExecutionEntryPoint`, `5=ConfigurationEntryPoint`, `7=ReservedCallback`) and fixed swapped `ModelOption` mapping (`0=station`, `1=none`, `2=file`). Regenerated shipped `models/{SequentialModel,ParallelModel,BatchModel}.seq`.
- **NI Entry Point Metadata & Disk Model Kind (`src/shared/model/process-model.ts`, `FileProperties.tsx`, `src/engine/models.ts`):** Added reading/writing of NI `<RTS>` fields (`EPNameExpr` including `ResStr("MODEL", ...)` decoding, `EPEnabledExpr`, `EPIgnoreClient`, `ShowEPAlways`), hidden detection for `ShowEPForFileWin=false` socket helper entry points, and filename fallback in `modelKind(doc)`.
- **Step Settings Persistence & Mode UX (`dock.tsx`, `panels/editor.ts`, `Toolbar.tsx`, `StepsGrid.tsx`, `SequenceFileWindow.tsx`, `stationStore.ts`):**
  - Made `editor.stepSettings` openable in both modes (`mode: 'both', openIn: ['edit']`).
  - Clicking back onto a `.seq` document tab, opening a file, or closing the Execution window automatically returns from Run mode to Edit mode (restoring Step Settings, Sequences, and Palette), and `load('run')` self-heals stale `closed.run` entries containing `run.execution`.
  - Live-synced `StatusBar`/`Toolbar` station model label via `setStatus`, added **"Switch Station Process Model"** submenu and **"Edit Mode" / "Step Settings"** toolbar buttons, added **"Step Settings / Properties..."** in the Steps grid context menu, and labelled the **Callbacks** button in `SequencesPane`.
- **Sequential & Parallel Demo Sequences + Examples Browser (`examples/sequences/`, `ExamplesDialog.tsx`):** Added `Sequential_Model_Demo.seq` (4 modular stages + callbacks) and `Parallel_Model_Demo.seq` (2-socket parallel execution via `ModelOptions` callback), tested through the real `Engine`, and wired **Help > Find Examples...**.
- **TestStand-Style Multi-Checkbox Callbacks Dialog (`SequenceFileCallbacks.tsx`, `process-model.ts`, `SequenceFileWindow.tsx`):** Rebuilt `Sequence File Callbacks` as a multi-select checkbox table (`Engine Callbacks` first, then `Model Callbacks` including locked `MainSequence`), batch-applying additions/removals on `OK`, setting `RTS.Type=7` for engine callbacks and `1` for model callbacks, adding safe starter `PreUUT`/`ModelOptions` defaults, and exposing a visible **`Callbacks...`** button right in the Sequence File steps toolbar.
- **Clean-Room NI Process Models, `ModelSupport.seq` & Result Processor Templates (`src/engine/models/`, `models/*.seq`):** Shipped 7 clean-room files under `models/` (`SequentialModel.seq`, `ParallelModel.seq`, `BatchModel.seq`, `ModelSupport.seq`, `STAF_ResultProcessor_Template.seq` with all 14 `Model Plugin - *` entry points, `STAF_ReportGen_HTML.seq`, `STAF_ReportGen_ATML.seq`) with NI-compatible `<RTS>` metadata (`EPNameExpr`, `EPEnabledExpr`, `EPIgnoreClient`, `ShowEPForFileWin`, `ShowEPAlways`).
- **Batch, Result Processing & Custom Process Model Demos (`examples/sequences/`, `handlers/doc.ts`):** Added `Batch_Model_Demo.seq`, `Custom_Result_Plugin_Demo.seq` (working `.seq` plug-in), `Result_Processing_Demo.seq`, `Custom_ProcessModel_Demo.seq` (`Burn-In Qualification`, `Calibration Pass`, `Single Pass`, `Configure Burn-In Limits`), and `Custom_Model_Client_Demo.seq` (with automatic companion file copy in `openExample`).

### `0.2.0-rc.2` (2026-12-17) — TestStand Migration & Parity Suite (#1–#6 + Signing Readiness)
- **TestStand Migration Readiness Analyzer (`src/tools/analyzer/rules-compat.ts`, `report.ts`):** Added 5 migration compatibility rules (`SQ_CompatBinaryFile`, `SQ_CompatLegacyCallbacks`, `SQ_CompatUnsupportedAdapters`, `SQ_CompatHardcodedNiPaths`, `SQ_CompatActiveX32Bit`) + `toMigrationMarkdown()` readiness report.
- **Station Config Bundle Import/Export (`StationConfigTransfer.tsx`, `handlers/editor.ts`):** Added `File > Import/Export Station Config (Cfg)...` reading/writing `StationGlobals.ini`, `TestExec.ini`, and `SearchDirectories.cfg` via `readStation`/`writeStation`.
- **Real `.seq` Custom Model Plug-In Execution (`src/results/custom-plugin.ts`, `engine-plugins.ts`, `src/engine/models.ts`):** `customSeq` invokes customer `.seq` `Model Plugin - Begin / Pre UUT / UUT Start / OnTheFly Step Results / UUT Done / Post UUT / Batch Done / End` entry points in child executions via `runPluginSequence`.
- **Station Task Runtime Enforcement (`src/main/station-core.ts`, `src/engine/models.ts`, `ProductionOI.tsx`):** `StationCore.start()` applies per-task `processModelOverride`, `numTestSockets`, `TaskEnabledSockets`, `resultConfigName`, and `stationGlobalsOverrides`.
- **Migration & Database Dialogs (`96` of `160` dialogs built):** Added `TypeConflictDialog.tsx` (`Tools > Resolve Type Conflicts...`), `PrototypeDiffDialog.tsx` (`Tools > Resolve Module Prototype Diff...`), `AdditionalResultsDialog.tsx` (`Configure > Additional Results...`), and `DataLinkSqlDialog.tsx` (`Tools > Data Link / SQL Query Builder...` + button in `DatabaseOptionsDialog`).
- **Signing-Ready Packaging (`electron-builder.config.cjs`, `docs/release-checklist.md`):** Enabled automatic macOS notarization and Authenticode env support (`CSC_LINK` / `APPLE_ID`) when secrets are configured in GitHub Actions.

### `50424e4` (2026-12-17) — P1/P2 Production Hardening & Reliability Pass
- **Model Sync & IO Config Persistence:** `writeStationOptions` (`src/shared/ipc/editor.ts`) keeps `StationDoc.modelPath` synchronized with `options.model.stationModel` and preserves untyped extension containers (`InstrumentSessions`, `SwitchRoutes`).
- **Interactive Entry Point Safety & PreUUT Guard:** `Run Selected Steps Using` targets client `MainSequence` and fails upfront if step IDs do not match; empty `PreUUT` client overrides stop loops cleanly cleanly.
- **Shop-Floor FPY & Shift Telemetry Hardening:** Filtered debug/Single Pass/simulated/unserialized/Error/Terminated runs out of FPY denominators, fixed unique-unit `finalYieldPercent`, added daily shift rollover, per-socket FPY, start-time `taskId` attribution, atomic JSON persistence, CSV formula-injection protection, `executionId`-bound `pendingBarcode`, loud `taskActivate` failures, and hardened UI bundle export.

### `b88a1ce` & Tag `v0.2.0-rc.1` (2026-12-17) — Production Operator UI & STAF UI Studio
- Windows NSIS pre-release published (`Release (Windows)` `50163009128`), `ProductionOI.tsx` (`--oi=production`), `CustomOI.tsx` (`--oi=custom`), `<sq-kpi-bar>`, `<sq-progress-bar>`, `UiBuilderWindow.tsx` (`STAF UI Studio`), `StationMetricsStore`, `StationTaskStore`, and `UiProfileStore`.

### `3b67913` (2026-12-17) — Process Model Integration, Dialog Overhaul & Result Processing
- Unified modal chrome, LoginDialog, runtime UUT/Batch/Error/Banner popups, StatusBar/Toolbar controls, `process-model.ts`, `SequenceFileCallbacks`, `ModelOptionsDialog`, full Sequence Properties `Model / Entry Point` tab, rebuilt `ResultProcessingDialog`, `ProfilerWindow`, `IoConfigDialog`, `QuickDrop` (`CmdOrCtrl+K`), `ImportExportProperties`, File Protection.

---

## 3. NI TestStand Compatibility & Migration Matrix

### What Migrates Cleanly (1:1 or Near-1:1)
- **File Format:** TestStand XML `.seq` (2019 & 2026 schemas) read/written round-trip with unknown XML element preservation (`src/files/xml/`). Legacy INI read + converter CLI (`sq-convert`).
- **Execution Semantics:** Setup / Main / Cleanup groups, 37-action step lifecycle, preconditions, pre/post/status expressions, looping, post actions, run-time error policies.
- **Expression Engine & Context:** All 84 expression functions, `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, `ThisContext`.
- **Process Models, Callbacks & Plug-Ins:** Sequential, Parallel, Batch, custom `.seq` models, customer `.seq` `Model Plugin - *` plug-in sequences, and native `Report`/`Database`/`OfflineResults` plug-ins.
- **Security & Station Layout:** TestStand privilege tree, `Users.ini`, `StationGlobals.ini`, `TestExec.ini`, `SearchDirectories.cfg`, `.tsenv` environments, `Import/Export Station Config (Cfg)`.
- **Reporting & DB:** HTML, XML, ATML, PDF, text reports; standard 8-table database logging schema across SQLite, PostgreSQL, SQL Server, MySQL + visual Data Link & SQL Select Builder.

### Known Migration Gaps & Explicit Differences
- **Binary `.seq` Files:** Require one-time conversion to XML (using NI's converter if installed on the workstation).
- **Legacy Report Callbacks:** Overriding `ReportOptions`/`DatabaseOptions`/`TestReport`/`ModifyReport*`/`GetReportFilePath`/`LogToDatabase` in a sequence file remains a compatibility placeholder flagged by `SQ_CompatLegacyCallbacks` when Result Processing plug-ins handle reporting.
- **Hardware / NI-Specific Steps:** No DAQ (`NI-DAQmx`) class steps (SCPI instrument & Switch classes supported); LabVIEW VIs execute via LabFlow (`SQ_LABFLOW_ROOT`) or Windows LV Runtime; LV NXG steps load/save as unsupported placeholders.
- **Packaging / Code Signing:** Installers remain unsigned until `CSC_LINK` (Windows) and Apple Developer secrets are added to GitHub Repository Secrets.

---

## 4. Roadmap Status (TestStand Parity & Migration)

| Status | Feature | Implementation & Details |
|---|---|---|
| Done (`0.2.0-rc.2`) | **TestStand Migration Readiness Analyzer** | `src/tools/analyzer/rules-compat.ts` (`RC` rules) + `toMigrationMarkdown()`. |
| Done (`0.2.0-rc.2`) | **Station Config Bundle Importer / Exporter** | `File > Import/Export Station Config (Cfg)...` (`StationConfigTransfer.tsx`, `handlers/editor.ts`). |
| Done (`0.2.0-rc.2`) | **Real `.seq` Custom Model Plug-In Runner** | `customSeq` executes `Model Plugin - Begin / Pre UUT / UUT Start / OnTheFly Step Results / UUT Done / Post UUT / Batch Done / End`. |
| Done (`0.2.0-rc.2`) | **Type Conflict Resolver & Module Prototype Diff** | `Tools > Resolve Type Conflicts...` and `Tools > Resolve Module Prototype Diff...`. |
| Done (`0.2.0-rc.2`) | **Task Runtime Enforcement** | `StationCore.start()` applies `processModelOverride`, `numTestSockets`, `TaskEnabledSockets`, `resultConfigName`, `stationGlobalsOverrides`. |
| Done (`0.2.0-rc.2`) | **Additional Results & Data Link / SQL Builder UI** | `Configure > Additional Results...` and `Tools > Data Link / SQL Query Builder...`. |
| Ready (Secrets + `workflow` scope) | **Signed Multi-OS Release Installers** | Add `CSC_LINK` / Apple Developer secrets in GitHub Settings & refresh `gh auth refresh -h github.com -s workflow` for `.exe`, `.AppImage`, `.deb`, and `.dmg` matrix builds. |

---

## 5. Verification Baseline

- **Local (`main` @ `0.2.0-rc.2`, Windows 11, Node 24):** Verified `npm run typecheck`, targeted Vitest suites (`compat`, `MigrationDialogs`, `models`, `station-production`, `Options`, `tokens`, `commands`, `branding`, `engine-plugins`, `analyzer`), and `npm run build`.
- **GitHub Actions CI:** Automated 3-OS matrix (`ubuntu-latest`, `windows-latest`, `macos-latest`) on every push to `main` + `Release (Windows)` workflow on `v*` tags.
