# Changelog

## Unreleased

## 0.6.2 (2027-01-01)

- **`.NET` Enum Selection ComboBox & Reliable Type Resolution (`hosts/dotnet-host/Program.cs`, `src/shared/ipc/editor.ts`, `src/main/module-inspect.ts`, `src/renderer/settings/{DotNetModuleEditor,ModuleEditor,ParamsTable,modulePrototypes}.*`, `editor.css`):**
  - Added `isEnum`, `enumValues`, `isFlags`, and `returnIsEnum` reflection metadata across enum types, method parameters, properties, and fields.
  - Added a clean inline searchable **`▾`** dropdown (`EnumExprCell`) right inside the `.sqe-pgrid` `VALUE` cell (no extra databoxes) with numeric-to-name hints (e.g., `6` → `NiXnet`), `Enum (<Type>)` labels, live XML help fallback, and removal of bogus `DISPOSE` checkboxes and `▸` expand chevrons on enum parameters.
  - Hardened `ResolveTypeAcrossAssemblies` and added station-search-directory + resolved-assembly caching in `inspectDotNetType` so relative paths like `ComLIB.dll` resolve cleanly without `TypeLoadException`.
- **GitHub Update Center CJS/ESM Fix (`src/main/updater.ts`, `src/main/updater.test.ts`):**
  - Added `resolveAutoUpdater()` handling both ESM named exports and CJS default-wrapped `electron-updater` imports (fixing `Cannot read properties of undefined (reading 'checkForUpdates')`).
  - Made `setUpSelfUpdate()` idempotent via `ensureSelfUpdate()` and added a clean fallback to GitHub Releases API metadata when `ghInfo` succeeds.
- **Dockview Layout Self-Healing (`src/renderer/shell/dock.tsx`, `src/renderer/shell/dock.test.ts`, `src/renderer/steps/SequenceFileWindow.tsx`, `src/renderer/steps/actions.ts`):**
  - Added `sanitizeLayout()` to prune orphaned `doc:*` leaves missing from `panels` on both load and save, preventing stuck `"This file is closed."` tabs.
  - Added re-entrancy guards in `syncDocs()` / `onDidActivePanelChange()`, guaranteed close cleanup for orphaned tabs, a `Close Tab` fallback button, and explicit `docId` selection in `newSequenceInFile`.

## 0.6.1 (2027-01-01)

- **Native Complex `.NET` Types & Inline Collapsible Member Mapping (`hosts/dotnet-host/Program.cs`, `wire.ts`, `framework.ts`, `dotnet.ts`, `ParamsTable.tsx`, `ModuleEditor.tsx`, `modulePrototypes.ts`, `editor.css`):**
  - Complex `.NET` DTO classes (e.g., `UDSResponse` containing strings, primitives, arrays, `byte[]` as numeric arrays, and nested objects) now map directly into `Container` variables, stay as `$ref` handles, or **both at once** via `expandResult` / `expandArgs` (`"none" | "container" | "both"`), with `net48`-compatible cycle-safe serialization.
  - Added subtle inline **`▸`/`▾`** member expansion right inside the existing `.sqe-pgrid` parameter grid (zero extra databoxes) to lazily inspect public properties/fields and bind expressions per sub-member via `param.extra.fieldBindings` (with a muted `(N)` count when collapsed).
  - Friendly CLR type labels for `Dictionary (K, V)`, `Array of Number (Byte)`, and `Array of String`.
- **First-Class `Dictionary` Type, Key Indexing & Methods (`evaluator.ts`, `methods.ts`, `check.ts`, `exprIntelliSense.ts`, `VariablesPane.tsx`, `varOps.ts`, `tree.ts`):**
  - Full round-trip marshaling for `Dictionary<K, V>` (including non-string keys such as `Dictionary<int, string>`), `IReadOnlyDictionary<K, V>`, and non-generic `IDictionary`.
  - Enabled bracket key indexing on Containers/Dictionaries (`Locals.Dict["code"]`, `Locals.Dict[Locals.Key]`, chained `Locals.Dict["0x22"][1]`), upsert assignment (`Locals.Dict["U0100"] = "Lost Comm"`), and dynamic value-type replacement on `Dictionary`.
  - Added Dictionary methods: `.ContainsKey(key)`, `.GetValue(key [, default])`, `.SetValue(key, val)`, `.Remove(key)`, `.Keys()`, and `.Count()`.
  - Added **`Insert → Dictionary`** (and `Array of → Dictionary`) and **`Add Entry (Key / Value)...`** in the Variables pane, auto-quoted drag/copy lookups (`Locals.MyDict["0x22"]`), checker suppression for dynamic Dictionary member lookups, and IntelliSense support.

## 0.6.0 (2027-01-01)

- **VS Code-Style Expression IntelliSense (`ExprField.tsx`, `exprIntelliSense.ts`):**
  - Live autocomplete popover triggered on `.`, typing 2+ identifier chars, or `Ctrl+Space` inside any expression field.
  - Resolves dotted lookups for `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, `Step`, and `ThisContext` plus constants and **all 84 expression functions** with signatures, docs, and smart cursor placement inside `()`.
- **Visual Sequence Diff & Interactive 2-Way / 3-Way Merge (`DiffWindow.tsx`, `apply-diff.ts`, `SequenceFileWindow.tsx`):**
  - Added **`± Compare...`** toolbar button and **Open Sequences Compare Bar** to diff any two open `.seq` tabs live.
  - Upgraded `DiffWindow` with filterable `+` / `−` / `~` / `↕` pills, search box, **`Visual Diff` / `Table`** switcher, and split red/green monospace hunk cards.
  - Added one-click **`← Copy to A`**, **`Copy to B →`**, and **`Copy All`** live merging backed by `SeqDocStore.replaceDocument` with full Undo/Redo support.
- **Built-in Live MCP Server (`staf-mcp`) & Inline `+` / `−` / `~` AI Review:**
  - Embedded Streamable HTTP MCP server strictly bound to `127.0.0.1:50490` with **10 tools** (`staf_list_open_files`, `staf_read_sequence`, `staf_get_step`, `staf_list_step_types`, `staf_add_step`, `staf_update_step`, `staf_delete_step`, `staf_set_variable`, `staf_list_pending_changes`, `staf_run_sequence`), optional Bearer token auth, and `staf_run_sequence` disabled by default.
  - Added **`Tools > MCP Server (AI Agent Bridge)...`**, clickable status-bar pill (`MCP :50490` / `MCP OFF`), copy-paste configs for **Antigravity / Cursor**, **GitHub Copilot (`.vscode/mcp.json`)**, and **Claude Code CLI**, and live tool-call log.
  - Added VS Code-style **Pending Agent Changes** review bar (`+N ~M −K`, variable chips, **`✓ Accept All`**, **`✕ Reject All`**) plus inline green `+` added rows, amber `~` modified rows with deltas, and red `−` strikethrough ghost rows with per-row **`✓`** / **`✕`** controls inside `StepsGrid`.
- **Getting Started Guide & In-App Help (`docs/getting-started.md`, `GettingStartedDialog.tsx`):**
  - Added full user introduction and reference documentation covering editing, IntelliSense, Diff & Merge, MCP bridge, plug-ins, automotive protocols, and operator UIs, wired into **Help > Getting Started**.
- **Updated `README.md` Visual Demonstrations:**
  - Added live Graphite Dark screenshots: `staf-intellisense.png`, `staf-diff-merge.png`, `staf-mcp-review.png`, and `staf-mcp-dialog.png`.

## 0.5.1 (2027-01-01)

- **Redesigned Step Settings Pane & Grouped `.NET` Parameter Grid:**
  - Prefixed the Module tab with a compact adapter badge (`.N Module`, `Py Module`, `C Module`, `LV Module`, `COM Module`, `Seq Module`, `SCPI Module`, `EXE Module`) and moved the **Adapter** selector onto the right side of the tab bar.
  - Streamlined the `.NET` Module Editor to 3 clean rows (`Assembly:` with short filename & single metadata line, `Root Class:` using `SearchableCombo`, and a unified inline `.NET Invocation:` signature bar with inline `.Click here to add a call` chaining and `⌫` undo).
  - Upgraded `ParamsTable` to a collapsible grouped tree grid with borderless reflected cells, friendly CLR type labels, `DISPOSE` checkboxes for heap object references, compact borderless `ExprField` cells (`fx`/`✓`/`!`), and constructor `Return Value` synced with `extra.instance`.
  - Softened dark-mode checkboxes using theme tokens (`--input-bg`, `--border-strong`, `--accent`, `--accent-fg`) so unchecked boxes blend cleanly into Graphite Dark.
  - Unified `SearchableCombo` across `PythonModuleEditor`, `DllModuleEditor`, and `ActiveXModuleEditor`.
- **Fresh STAF Sequencer Screenshots in `README.md`:**
  - Replaced upstream screenshots in `README.md` with live Graphite Dark captures (`docs/media/staf-hero.png`, `staf-automotive.png`, `run.png`, `report.png`, `operator.png`).

## 0.5.0 (2026-12-31)

- **In-App GitHub Update Center (`Help > Check for Updates...`):**
  - Connects directly to `cophitho/staf-sequencer/releases/latest` with release notes preview, live download progress bar, and a clickable status-bar update badge (`Update vX.Y.Z` / `Restart to install`).
  - Preserves safe-station opt-in hardening (`autoDownload: false`, `autoInstallOnAppQuit: false`): nothing downloads or installs without an explicit user click.
- **Feature Calls System (`Tools > Feature Calls...` & Insertion Palette):**
  - Added 6 built-in domain calls under the **Feature Calls** palette category: `HAL: Power Supply Set`, `HAL: DMM Measure Voltage`, `HAL: Switch Connect Route`, `Auto: UDS Read DID`, `Auto: XCP Read Signal`, and `MES: Export TestRun Result`.
  - Added a guided **Feature Call** Step Settings tab, custom Feature Call CRUD persisted in `<userData>/feature-calls.json` (hydrated automatically at startup), and portable `.featurecalls.json` pack import/export.
- **Plug-In Creator Wizard (`Tools > Create Plug-In...`):**
  - One-click scaffolding for Result / MES `.seq` plug-ins (implementing `Model Plugin - Begin`, `UUT Start`, `UUT Done`, and `End` with optional auto-registration in Result Processing), `.NET 8` HAL drivers with XML docstrings, typed Python HAL drivers, and portable Feature Call Packs.
- **STAF Reference Test Framework (`File > New > Framework Project...` / `Tools > New Reference Framework...`):**
  - Generates a clean-room 2-tier layout (`01_Library/{01_HAL,02_Plugins,03_Public,04_OperatorUI}` + `02_Projects/<Project>/{Station.tsenv,Config/,Sequences/MainTest.seq}`) that runs out of the box on `SIM::` simulation and exports `staf.testrun.v1` MES JSON.
  - Ships a ready-to-run `SampleECU` project under `examples/framework/STAF_Reference_Framework/`.

## 0.4.1 (2026-12-30)

- **Native NI-XNET (`NIXNET::CAN*`) & Vector XL (`VectorXL::*`) Hardware Transports + Multi-Frame ISO-TP & XCP:**
  - Added pure NI-XNET raw variable-length frame codec (`encodeNiXnetFrame`, `decodeNiXnetFrames`), live `listNiXnetInterfaces()`, and lazy `__cdecl` `koffi` `nixnet.dll` transport supporting Classic CAN, CAN-FD, and CAN-FD+BRS (`:memory:`, `:can_fd:`, `:can_fd_brs:`) with non-blocking `nxReadFrame(timeout=0.0)` polling.
  - Added lazy `koffi` `vxlapi64.dll` / `vxlapi.dll` transport for `VectorXL::0` / `VectorXL::1`.
  - Upgraded hardware UDS (`udsRequest`) to full multi-frame ISO 15765-2 (ISO-TP First Frame + Flow Control + Consecutive Frames + NRC `0x78` handling) and upgraded `xcpCommand` to real ASAM MCD-1 CTO/DTO frames over CAN (`Connect`, `Disconnect`, `GetStatus`, `Synch`, `SetMta`, `ShortUpload`, `Download`).
  - Expanded Step Settings **Interface** dropdown presets (`NIXNET::CAN1/2`, `PCAN::USBBUS1/2`, `VectorXL::0/1`, `J2534::Default`) with custom alias hint.
  - Added 4 ready-to-open example sequences registered in **Help > Find Examples...**:
    - `examples/sequences/NI_XNET_CAN_UDS_XCP_Example.seq`
    - `examples/sequences/Peak_PCAN_CAN_UDS_Example.seq`
    - `examples/sequences/Vector_XL_CAN_UDS_Example.seq`
    - `examples/sequences/ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq`

## 0.4.0 (2026-12-30)

- **Native Automotive CAN / CAN-FD, UDS (ISO 14229) & XCP (ASAM MCD-1) Step Types:**
  - Added 6 built-in step types (`STAF_CanInit`, `STAF_CanTransmit`, `STAF_CanReceive`, `STAF_UdsRequest`, `STAF_XcpCommand`, `STAF_CanClose`) under **Automotive (CAN / UDS / XCP)** with dedicated guided Step Settings tabs (`CAN Settings`, `UDS Settings`, `XCP Settings`).
  - Built-in stateful `SIM::CAN*` / `SIM::ECU*` virtual bus, ISO 14229 diagnostic ECU (Session Control, TesterPresent, Read/Write DID, SecurityAccess seed/key, RoutineControl, Read/Clear DTC, ECU Reset, full NRC decoding), and ASAM MCD-1 XCP slave (Connect, Disconnect, GetStatus, SetMta, ShortUpload, Download, Synch) — always marked `simulated: true`.
  - Added optional Windows `PCANBasic.dll` lazy `koffi` hardware transport (`PCAN::USBBUS1..16`) plus clear guidance for `J2534::` and `VectorXL::` bridges.
  - Added ready-to-run `examples/sequences/Automotive_CAN_UDS_XCP_Demo.seq` wired into **Help > Find Examples...**.
- **Real Legacy Process Model Callback Execution (closes #3):**
  - Client-overridden `ReportOptions`, `DatabaseOptions`, `GetReportFilePath`, `ModifyReportHeader`, `ModifyReportEntry`, `ModifyReportFooter`, `TestReport`, and `LogToDatabase` now actually execute during model runs and apply their mutated parameters per execution without mutating global station settings.
- **Visible Custom `.seq` Plug-In Missing/Failure Warnings:**
  - `customSeq` now emits visible `t: 'error'` diagnostics (deduplicated once per execution) when no `.seq` file is configured or the file does not exist on disk, and `ModelRuntime.runPluginSequence` surfaces runtime errors instead of silently succeeding.
  - Added dismissible plug-in warning banners in both the **Execution Window** and **Production Operator UI**, plus an inline missing-file alert in **Result Processing > Custom Model Plug-In Options**.
- **Configurable Production Shift Schedules for FPY / UPH (closes #4):**
  - Added `shifts` configuration (`calendar` day vs. multi-shift schedule with overnight midnight-crossing support, e.g. `22:00–06:00`) in **Station Options > Preferences** and `station-metrics.ts` (`resolveActiveShift`), preserving legacy persisted buckets seamlessly.
  - Displayed the active shift badge in the **Production Operator UI** KPI bar.

## 0.3.2 (2026-12-30)

- **Universal Live Module Introspection & Guided Step Settings for ALL Adapters:**
  - **Python (`.py`):** Pure static source parser (`parsePythonSource`) discovering module docstrings, functions, classes, `__init__`, `@staticmethod`, `@classmethod`, `@property` get/set, type hints, and defaults — plus searchable pickers, `ParamsTable` auto-fill, and `extra.instance` alignment (`PythonModuleEditor.tsx`).
  - **LabVIEW (`.lvproj`, `.vi`, `.lvclass`, `.dll`):** `.lvproj` XML VI/class browser, VI `RSRC` header check + standard starter terminal loader, LabVIEW install badge, and automatic `DllModuleEditor` reuse for `.dll` targets (`LabViewModuleEditor.tsx`).
  - **C/C++ DLL & LabWindows/CVI:** Inline function filter (`>12`), C doc-comment extraction (`/** ... */`, `/// ...`) into `XML Help`, and CVI `.c` `sourceFile` prototype parsing (`DllModuleEditor.tsx`).
  - **ActiveX / COM:** Searchable **`Browse COM`** ProgID modal picker + Windows `ITypeLib` / `IDispatch` reflection (`com.describe` in `hosts/dotnet-host/Program.cs`) listing interfaces, methods, properties (`Get`/`Set`), typed parameters, and COM documentation strings (`ActiveXModuleEditor.tsx`).
  - **SCPI Instrument:** Resource quick-picker (`SIM::DMM`/`SIM::PSU`/`SIM::SCOPE`/VISA), searchable 16-command IEEE-488.2/SCPI library, timeout, and session-close option (`ScpiModuleEditor.tsx`).
  - **Call Executable:** Bound `extra.arguments` (migrating legacy `entry`), added working directory, wait mode/timeout, and one-click `ExitCode`/`StdOut`/`StdErr` output population (`ExecutableModuleEditor.tsx`).
  - **Sequence Call:** Added searchable sequence filter (`>15`) and automatic prototype parameter loading when selecting a sequence with empty `params` (`SequenceCallEditor.tsx`).

## 0.3.1 (2026-12-30)

- **Inherited `.NET` Members in Step Settings:** `Describe()` in `hosts/dotnet-host/Program.cs` now includes inherited public properties, methods, and fields (deduplicating overrides by most-derived declaration, sorting class/base members before `System.Object`), so derived adapters/classes immediately expose their full callable API.
- **Sibling C# XML Documentation (`XML Help` Column):** Added zero-dependency `parseXmlDoc()` in `src/main/module-inspect.ts` loading sibling `.xml` documentation files (e.g., `ComLIB.xml` next to `ComLIB.dll`) and displaying `<summary>`, `<param>`, and `<returns>` docs inline under Root Class / `.NET Invocation` and in the new **`XML Help`** column of `ParamsTable`.
- **Searchable Class & Member Pickers:** Added inline filter inputs on **Root Class** (when >12 classes) and **`.NET Invocation`** (when >15 members) for fast browsing of large assemblies (e.g. 130+ classes).

## 0.3.0 (2026-12-18)

First official **0.3.0** release of STAF Sequencer, rolling up everything validated through `0.3.0-rc.1`–`0.3.0-rc.4`:

- **Chained `.NET` Invocations:** End-to-end support for multi-segment `.NET` call chains (e.g., `BenchSimulator("SN-1").MeasureVoltage(5.0, 10.0)` or `Obj().Prop.DisplayName - Get`) with cross-assembly `describeType` reflection, searchable chain member dropdown (`Property - Get` / `Property - Set` / `Method(Args)`), chain undo (`⌫`), and runtime execution in one step.
- **Live `.NET` GAC Picker & C/C++ DLL Export/Header Inspector:** Searchable Windows GAC (`GAC_MSIL`/`GAC_32`/`GAC_64`) and `.NET 8+` runtime browser, Root Class & Invocation prototype dropdowns, PE export directory reader (`peExports()`), auto-detected `.h` C header parsing, and automatic `ParamsTable` population preserving existing `valueExpr` values.
- **Mixed 32-bit (x86) & 64-bit (x64) DLL Execution:** Automatic PE/CLR bitness routing across `.NET 8+` (x64/x86), `.NET Framework 4.8` (x64/x86), and native C/C++ DLLs (via `koffi` x64 and the built-in `bin-fx-x86 --native` bridge), backed by 5 prebuilt simulation DLLs and `Mixed_32bit_64bit_DLL_Demo.seq`.
- **Direct NI LabVIEW Adapter & DAQ Class Steps:** ActiveX VI Server, direct TCP `LVBRIDGE::host::port`, `LabVIEWCLI.exe`, and Shared Libraries (`.dll`) with LabFlow optional; 5 DAQ class steps (`SIM::DAQ` loopback + Windows NI-DAQmx `nicaiu.dll`).
- **Innovation Suite & Manufacturing UI:** SPC & Yield Analytics (`Cp`/`Cpk`/Pareto), Time-Travel Trace Replay & Golden Diff, Portable Test Distribution Builder (SHA-256 manifest + launchers), Live Web Station Monitor (HTTP/SSE), Production Operator UI, Visual UI Builder (`STAF UI Studio`), and 101/160 built dialogs.
- **Developer API Documentation:** Complete guides under `docs/api/` covering gRPC (`testsequencer.v1`), SDKs (TS/C#/Python), mixed-bitness adapters & host wire protocol, preload IPC, Custom OI profiles, and Web Monitor REST/SSE endpoints.
- **Trademark-Neutral README:** Cleaned up `README.md` to describe XML `.seq` compatibility concisely without over-referencing third-party product names.

## 0.3.0-rc.4 (2026-12-18, Pre-release)

- **Live `.NET` Reflection, GAC Browser & Prototype Dropdowns in Step Settings:** Added `DotNetModuleEditor` with a searchable **GAC / .NET Runtime** assembly picker (`GAC_MSIL`, `GAC_32`, `GAC_64`, and `.NET 8+` shared runtimes), assembly full name + bitness/framework subtitle, **Root Class** dropdown, **`.NET Invocation`** dropdown (`<Use Existing Object>`, constructors `[Create Object]`, static methods `(static)`, instance methods, and property/field `[get]`/`[set]`), and automatic `ParamsTable` fill preserving existing `valueExpr` values and exact CLR types. Fixed `extra.objectRef` vs. `extra.instance` / `memberKind` / `static` / `access` synchronization.
- **Native C/C++ DLL Export & C Header Inspector in Step Settings:** Added `peExports()` PE export directory parsing (`src/adapters/c-proto.ts`) and `DllModuleEditor` with bitness badge, auto-detected/selectable `.h` header parsing, function prototype dropdown, calling convention auto-fill, and automatic `out`/`return`/string-buffer parameter population.
- **Enhanced `.NET` Host `Describe()`:** Added `ReflectionTypeLoadException` resilience, alphabetical type sorting, property `isStatic`, parameter defaults, `assemblyFullName`, and host `arch`/`pointerSize`.

## 0.3.0-rc.3 (2026-12-18, Pre-release)

- **Mixed 32-bit (x86) & 64-bit (x64) DLL Execution on One 64-bit Station:** Added `peImageInfo()` PE/CLR bitness inspection (`src/adapters/c-proto.ts`), 4-host routing in `DotNetAdapter` (`core`, `core-x86`, `fx`, `fx-x86`), fixed Windows x86 detection in `NativeAdapter.locate()`, and built `hosts/dotnet-host/NativeBridge.cs` (`--native` mode via `DynamicMethod`/`EmitCalli`) so 64-bit STAF Sequencer runs 32-bit native C/C++ DLLs and 32-bit `.NET 8+`/`.NET Framework 4.8` assemblies side-by-side with 64-bit libraries.
- **Explicit x64 & x86 .NET Framework 4.8 Hosts:** Updated `hosts/dotnet-host/DotNetHost.csproj` (`HostArch` / `Prefer32Bit`) and `scripts/build-hosts.mjs` (clears `obj/Release/net48` between architectures) to publish both `bin-fx` (`0x8664`) and `bin-fx-x86` (`0x014c`).
- **Prebuilt Simulation DLLs & Demo Sequence:** Added `examples/dlls/staf-sim-dut/` (source + reproducible build script + 5 prebuilt DLLs for x86/x64 native C, x86/x64 `.NET 8`, and x86 `.NET Framework 4.8`) and `examples/sequences/Mixed_32bit_64bit_DLL_Demo.seq`, verified end-to-end in `src/adapters/mixed-bitness.test.ts` (including `SysWOW64\kernel32.dll`).
- **Rich `DLL`/`DotNet` XML Round-Trip:** Preserved `direction`, `type`, and `extra` metadata inside optional `SQ_Meta` in `src/files/xml/step-codec.ts`.
- **Developer API Documentation (`docs/api/`):** Added comprehensive guides covering gRPC (`testsequencer.v1`), SDKs (TS/C#/Python), mixed 32/64-bit adapters & stdio host wire protocol, `window.sq.*` IPC, Custom OI profiles, Web Station Monitor REST/SSE API, Portable Distributions, and Process Model/Plug-in contracts.

## 0.3.0-rc.2 (2026-12-18, Pre-release)

- **Direct NI LabVIEW Adapter (No LabFlow Required):** Added Windows ActiveX VI Server (`LabVIEW.Application`), direct Node TCP Runtime Bridge (`LVBRIDGE::host::port`), `LabVIEWCLI.exe`, and Shared Library (`.dll`) routes in `src/adapters/labview-direct.ts` & `labflow.ts`; LabFlow is now strictly optional.
- **DAQ Class Steps (`SIM::DAQ` + Windows NI-DAQmx):** Added `STAF_DaqAnalogInput`, `STAF_DaqAnalogOutput`, `STAF_DaqDigitalIO`, `STAF_DaqCounter`, and `STAF_DaqTask` with stateful loopback simulation (`simulated: true` provenance) and Windows `nicaiu.dll` (`koffi`) bindings.
- **Windows Native DLL Tests & Format Diagnostics:** Added real `kernel32.dll` (`MulDiv`, `GetCurrentProcessId`, `lstrlenA`) tests in `native.test.ts` (no C compiler needed), added `inspectTof1Header()` for binary `.seq` version reporting, and expanded NI TestStand 2021/2026 XML compatibility tests.
- **5 Additional Dialogs (101 of 160 built):** Added `Step Type Properties`, `Create Enum Type from Code` (C#/C/C++/Python parser), `File Not Found`, `Edit Step List Columns`, and `Time Limit Exceeded`.
- **Docs Sync:** Updated `README.md` Honest Limits and `docs/whats-built.md` to reflect real current state.

## 0.3.0-rc.1 (2026-12-18, Pre-release)

- **Built-In SPC & Yield Analytics (`Tools > SPC & Yield Analytics...`):** Live `Mean`, `StdDev`, `Cp`, `Cpk`, inline SVG Run Chart with LSL/USL limits, early drift warnings (`< 1.33`, `< 1.0`, 10% margin, 5-sample trend), Failure Pareto, and formula-safe CSV export.
- **Time-Travel Trace Replay & Golden Diff (`Tools > Time-Travel Trace & Golden Diff...`):** Automatic `.staftrace.json` snapshots with Golden Run pinning, offline step scrubber (no hardware needed), first-divergence detection, measurement deltas, timing deltas, and import/export.
- **Portable Test Distribution Builder (`Tools > Build Portable Test Distribution...`):** Self-contained station folder builder (`Sequences/`, `Modules/`, `Models/`, `Data/`, `Station.tsenv`, `manifest.stafdist.json` SHA-256 integrity manifest, Windows/Linux/macOS launchers), integrity verifier, and direct launch.
- **Live Web Station Monitor (`Tools > Web Station Monitor...`):** Built-in zero-dependency HTTP/SSE browser dashboard streaming live FPY, socket progress, SPC drift alerts, Pareto, and recent UUTs, with optional LAN access and token-protected remote Pause/Resume/Terminate controls.

- **TestStand Process Model XML Compatibility:**
  - Fixed `RTS.Type` sequence kind mapping in `src/files/xml/map.ts` to match NI TestStand `tsapicvi.h` (`0=Normal`, `1=Callback`, `3=ExecutionEntryPoint`, `5=ConfigurationEntryPoint`, `7=ReservedCallback`).
  - Fixed swapped `ModelOption` mapping (`0=UseStationModel`, `1=NoModel`, `2=RequireSpecificModel`) and regenerated shipped `models/{SequentialModel,ParallelModel,BatchModel}.seq`.
  - Added NI `<RTS>` entry point property support (`EPNameExpr` with `ResStr("MODEL", ...)` decoding, `EPEnabledExpr`, `EPIgnoreClient`, `ShowEPAlways`, `ShowEPForFileWin` internal-EP hiding) and `modelKind(doc)` filename fallback for models loaded from disk.
- **Step Settings Persistence & Usability:**
  - Fixed Step Settings disappearing after running: returning to a `.seq` document tab, opening a file, or closing the Execution window automatically switches back to Edit mode; `editor.stepSettings` is now registered with `mode: 'both', openIn: ['edit']`; `load('run')` heals stale `closed.run` entries blocking `run.execution`.
  - Added live `stationModel` sync across `stationStore` / `StatusBar` / `Toolbar`, a quick **"Switch Station Process Model"** submenu, **"Edit Mode"** / **"Step Settings"** toolbar buttons, **"Step Settings / Properties..."** in the Steps grid context menu, and a labelled **Callbacks** button in the Sequences pane.
- **Demo Process Model Sequences & Examples Browser:**
  - Added `examples/sequences/Sequential_Model_Demo.seq` (modular 4-stage test + callbacks), `examples/sequences/Parallel_Model_Demo.seq` (2-socket parallel demo with `ModelOptions` callback), `examples/sequences/Batch_Model_Demo.seq` (2-socket synchronized batch demo), `examples/sequences/Result_Processing_Demo.seq` + `examples/sequences/Custom_Result_Plugin_Demo.seq` (working `.seq` Result Processing plug-in), and `examples/sequences/Custom_ProcessModel_Demo.seq` + `examples/sequences/Custom_Model_Client_Demo.seq` (custom entry points `Burn-In Qualification`, `Calibration Pass`, `Configure Burn-In Limits`), all verified end-to-end through the real engine.
  - Wired **Help > Find Examples...** (`ExamplesDialog.tsx`) and automatic companion `.seq` copying in `openExample`.
- **TestStand-Style Callbacks Dialog & Clean-Room Model Templates:**
  - Rebuilt **Edit > Sequence File Callbacks...** (`SequenceFileCallbacks.tsx`) as a multi-checkbox dialog ordered Engine Callbacks first, then Model Callbacks (including `MainSequence` checked & disabled), batching adds/removes on **OK** with a safe starter `PreUUT` step and `RTS.Type=7` for engine callbacks. Added a visible **Callbacks...** button in the Sequence File steps toolbar.
  - Ported clean-room equivalents under `models/`: `ModelSupport.seq`, `STAF_ResultProcessor_Template.seq` (14 standard `Model Plugin - *` entry points), `STAF_ReportGen_HTML.seq`, and `STAF_ReportGen_ATML.seq`, and enriched `SequentialModel.seq`, `ParallelModel.seq`, and `BatchModel.seq` with NI-compatible `<RTS>` properties and helper sequences.

## 0.2.0-rc.2 (2026-12-17, Pre-release)

- **TestStand Migration & Parity Suite:**
  - **Migration Readiness Analyzer (`RC` rules):** Added `SQ_CompatBinaryFile`, `SQ_CompatLegacyCallbacks`, `SQ_CompatUnsupportedAdapters` (LabVIEW NXG / HTBasic / NI-DAQmx), `SQ_CompatHardcodedNiPaths`, and `SQ_CompatActiveX32Bit` plus Markdown readiness report (`toMigrationMarkdown`).
  - **Station Config Bundle Import/Export:** Added `File > Import/Export Station Config (Cfg)...` (`StationConfigTransfer.tsx`, `editor:stationImportCfg`, `editor:stationExportCfg`) reading/writing NI TestStand `StationGlobals.ini`, `TestExec.ini`, and `SearchDirectories.cfg` with automatic `modelPath` sync and untyped option preservation.
  - **Real `.seq` Custom Model Plug-In Execution:** Upgraded `customSeq` (`Custom Model Plug-In (.seq)`) from lifecycle logger to executing real customer `.seq` `Model Plugin - Begin / Pre UUT / UUT Start / OnTheFly Step Results / UUT Done / Post UUT / Batch Done / End` entry points in child engine executions.
  - **Station Task Runtime Enforcement:** `StationCore.start()` now applies active task overrides (`processModelOverride`, `numTestSockets`, `enabledSockets[]`, `resultConfigName`, and `stationGlobalsOverrides`) per run.
  - **Type Conflict, Prototype Diff, Additional Results & SQL Builders:** Added `Tools > Resolve Type Conflicts...`, `Tools > Resolve Module Prototype Diff...`, `Configure > Additional Results...`, and `Tools > Data Link / SQL Query Builder...` (also embedded directly inside `Database Options`).
  - **Code Signing Readiness:** Enabled automatic macOS notarization and Windows Authenticode support in `electron-builder.config.cjs` whenever signing secrets are present in CI.
  - Living project ledger maintained in [`PROJECT_MEMORY.md`](PROJECT_MEMORY.md).

## 0.2.0-rc.1 (2026-12-17, Pre-release)

- First STAF Sequencer release candidate from the STAF Automations fork (unsigned Windows NSIS installer published via GitHub Releases).
- Included initial **Process Model Integration**, **Result Processing**, **Production Operator UI (`--oi=production`)**, **Visual UI Builder (`STAF UI Studio`)**, P1 production FPY/shift telemetry hardening (`50424e4`), and dialog/UI overhaul (`3b67913`–`80e6e77`).

- Renamed to **STAF Sequencer** (STAF Automations), based on Test Sequencer by TestFlow (MIT; LICENSE/NOTICE unchanged). New appId `com.stafautomations.sequencer`, installer/executable names, updater and publish target now point at the cophitho fork; agent pane relabelled "AI Agent" (sign-in still uses a TestFlow account). Internal `SQ_*`/`sq-*` identifiers kept for compatibility; user-data folder follows the new product name.

- UI (this fork): Graphite Dark is the new default editor theme — layered grays, steel-blue
  accent, clearer menu/toolbar/tab states, themed scrollbars and focus rings. Classic Light
  remains available under View > Theme.

- Windows: batch files (.bat/.cmd) launch via cmd.exe, Abort/timeout kills the whole
  process tree, Python venv paths and case-insensitive deployment destinations fixed,
  and CI runs the suite on windows-latest again. Batch arguments that cmd.exe cannot
  transport literally (quotes, %) are rejected before spawning.
- Hardening (this fork): updates are never downloaded or installed without asking first
  (`autoDownload`/`autoInstallOnAppQuit` off); a PostHog key in the agent config fails the
  build and is refused at runtime unless `SQ_ALLOW_TELEMETRY=1`; README documents a
  "Safe station mode" for production stations and customer sequences.

## 0.2.0-rc.1 (2026-12-17, Pre-release)

First STAF Sequencer release candidate from the STAF Automations fork (Windows NSIS installer published via GitHub Releases; unsigned, so SmartScreen will warn: More info > Run anyway). Includes the initial **Process Model Integration**, **Result Processing**, **Production Operator UI**, and **Visual UI Builder** milestones (see Unreleased notes above for subsequent `50424e4` production hardening & P1 fixes).

- Renamed to **STAF Sequencer** (see Unreleased notes above for the full rename scope).
- Windows support proven in CI on windows-latest: batch files via cmd.exe with
  injection-safe argument handling, Abort/timeout kills the process tree, Python venv
  and deployment path fixes, .NET host (net8.0 + net48) and COM tests running.
- Hardening / safe station mode: updates never download or install without asking,
  no telemetry unless explicitly opted in (`SQ_ALLOW_TELEMETRY=1`), AI Agent sends
  nothing without a TestFlow sign-in.
- Graphite Dark default theme with View > Theme selector; Classic Light retained.
- Known limits: alpha, unsigned, not yet smoke-tested on a real bench or clean
  Windows machine; binary .seq needs TestStand's converter once.

## 0.1.1 (2026-12-14)

- Auto-update: Windows and Linux (AppImage) update themselves from GitHub releases; macOS shows
  when a new version is out and opens the download page. Help > Check for Updates.
- Two example sequences on the Start screen, running on simulated instruments.
- `sq-convert` is built with the other command line tools; `npm run sq-*` runs them.
- Windows fixes: Windows short (8.3) path names in the git pane; the .NET host test build no
  longer races with itself.
- Installer file names have no spaces.

## 0.1.0 (2026-12-14)

First public release. Alpha.

- Sequence Editor: docking layout, Insertion Palette, steps grid, Step Settings, Variables,
  Types, Workspace, Find/Replace and Smart Rename, Station Options and the editor dialogs.
- Files: TestStand XML `.seq` read and write without loss (2019 and 2026 layouts), INI read,
  binary `.seq` through NI's converter or the TestFlow add-on, workspaces, station files,
  Users.ini, `sq-convert`, translators, `.tfseq`.
- Engine: the 37-action step execution order, the expression language with all 84
  functions, flow control, sequence calls (local, new thread, new execution, remote),
  callbacks, Sequential, Parallel and Batch process models, model plug-ins, debugging,
  profiler, crash recovery.
- Step types: tests, actions, Property Loader, synchronization, database, data streams,
  instrument class steps over SCPI, switching, custom step types.
- Adapters: Python, .NET, C/C++ DLL and CVI, ActiveX/COM, LabVIEW via LabFlow, SCPI,
  executable.
- Results: Execution window, HTML/XML/ATML/text/PDF reports, database logging in the
  default schema, offline results.
- Station: users and privileges, environments, localization, Tools menu, Simple and
  Full-featured operator interfaces, gRPC API with TypeScript, .NET and Python clients.
- Tools: Sequence Analyzer, diff and merge, documentation, git pane, Deployment Utility.
- TestFlow Agent with 39 tools, Specifications pane, Keep and Undo all.
