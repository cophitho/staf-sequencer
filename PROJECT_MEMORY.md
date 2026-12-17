# STAF Sequencer — Living Project Memory & Engineering Ledger

> **Maintenance Rule:** Update this file alongside [`CHANGELOG.md`](CHANGELOG.md) and [`docs/whats-built.md`](docs/whats-built.md) whenever features, P1/P2 fixes, architectural contracts, or releases land on `main`.

**Product:** STAF Sequencer (`com.stafautomations.sequencer` / runtime variant `com.stafautomations.sequencer.runtime`)  
**Repository:** `https://github.com/cophitho/test-sequencer` (`main`)  
**Baseline Version:** `0.2.0-rc.1` (commit `50424e4`, 2026-12-17)

---

## 1. Architecture Map

| Layer | Key Modules & Entry Points | Responsibility |
|---|---|---|
| **Shared Model & Ops** | `src/shared/model/doc.ts`, `process-model.ts`, `property.ts`, `factory.ts`; `src/shared/ops/seq-edit-op.ts`, `apply.ts`; `src/shared/commands.ts` | Lossless sequence AST (`SequenceFileDoc`, `SequenceDoc`, `StepDoc`), undoable edit operations, menu/shortcut registry (`DEFAULT_MENUS`), and Process Model descriptor extraction. |
| **Shared IPC & Expressions** | `src/shared/ipc/editor.ts`, `station.ts`, `results.ts`; `src/shared/expr/` | Typed IPC contracts, `readStationOptions` / `writeStationOptions` (preserves untyped `InstrumentSessions`/`SwitchRoutes` & syncs `modelPath`), 84 TestStand-compatible expression functions. |
| **Execution Engine** | `src/engine/executor.ts`, `models.ts`, `calls.ts`, `callbacks.ts`, `plugins.ts`, `debug.ts`, `profiler.ts` | 37-action step execution order, flow control, local/thread/execution/remote sequence calls, Sequential/Parallel/Batch Process Models, callbacks, interactive step debugging, profiler. |
| **Station Backend & API** | `src/main/station-core.ts`, `station-engine.ts`, `station-metrics.ts`, `station-tasks.ts`, `api-server.ts`, `users.ts`, `environments.ts` | `StationCore`, `ExecutionTracker` (+ monotonic progress & ETA), shift/task FPY/Final Yield store (`station-metrics.json`), `StationTaskStore` (`station-tasks.json`), `UiProfileStore` (`ui-profiles.json`), gRPC API (`proto/testsequencer.v1.proto`, `127.0.0.1:50411`). |
| **Results & Adapters** | `src/results/plugins.ts`, `custom-plugin.ts`, `engine-plugins.ts`, `report/`, `db/`, `offline.ts`; `src/adapters/`, `hosts/` | HTML/XML/ATML/PDF/text reports, 8-table SQLite/Postgres/MSSQL/MySQL schema, offline `.tsqr` processing, experimental `.seq` custom plugin metadata, Python/.NET (net8 + net48)/Native/COM/LabFlow/SCPI hosts. |
| **Sequence Editor UI** | `src/renderer/shell/`, `dialogs/`, `steps/`, `report/`, `run/`, `station/editor/UiBuilderWindow.tsx`, `theme/` | Dockview layout, Graphite Dark & Classic Light themes, dynamic Execute/Configure Process Model menus, Result Processing dialog, STAF UI Studio builder, Quick Drop (`CmdOrCtrl+K`), Profiler, IO Config. |
| **Operator UIs & SDKs** | `src/renderer/station/oi/{SimpleOI,FullOI,ProductionOI,CustomOI}.tsx`; `src/renderer/uikit/`; `sdk/{ts,python,dotnet}/` | Framework-agnostic Web Components (`sq-sequence-view`, `sq-execution-view`, `sq-report-view`, `sq-status-bar`, `sq-login`, `sq-progress-bar`, `sq-kpi-bar`), 4 built-in OI modes (`--oi=simple\|full\|production\|custom`), runtime packaging (`SQ_VARIANT=runtime`). |

---

## 2. Release Notes & Change Ledger (What We Have Implemented)

### `50424e4` (2026-12-17) — P1/P2 Production Hardening & Reliability Pass
- **Model Sync & IO Config Persistence:** `writeStationOptions` (`src/shared/ipc/editor.ts`) now keeps `StationDoc.modelPath` synchronized with `options.model.stationModel` and preserves untyped extension containers (`InstrumentSessions`, `SwitchRoutes`), fixing reset-on-restart data loss and station-model mismatches across `resolveModel` (`src/engine/models.ts`), `launch` (`src/renderer/run/commands.ts`), and `StationCore` (`src/main/station-core.ts`).
- **Interactive Entry Point Safety:** Fixed `Run Selected Steps Using` (`src/engine/executor.ts`) to target the client `MainSequence` (not the outer Process Model frame) and fail upfront in `Engine.start()` if selected step IDs are unmatched rather than falsely returning `Passed`.
- **Empty `PreUUT` Loop Guard:** Updated `src/engine/calls.ts` & `src/engine/models.ts` to stop UUT loops cleanly when a client overrides `PreUUT` with zero steps (even without declared parameters).
- **Shop-Floor FPY & Shift Telemetry Hardening:** Updated `src/main/station-metrics.ts` & `src/main/station-core.ts`:
  - Excluded debug/interactive, `Single Pass`, direct-sequence, simulated-leak, unserialized, `Error`, and `Terminated` runs from polluting production FPY denominators.
  - Defined `finalYieldPercent` strictly per unique serialized unit (`latestStatusByUnit`).
  - Added daily `shiftDate` rollover, per-socket FPY (`bySocket`), start-time `taskId` attribution, atomic temp-file JSON writes, 5,000-row CSV log with formula-injection escaping, and `simulated` KPI labeling.
  - Preserved partial progress percentages on `Terminated`/`Aborted` runs (`src/main/station-engine.ts`).
- **Station Task Activation, Barcode Race & Bundle Security:**
  - `taskActivate` (`src/main/handlers/station.ts`) opens the sequence file *before* switching the active task and fails loudly on error; `metricsReset` broadcasts `metricsChanged`.
  - Bound `pendingBarcode` (`src/renderer/station/oi/store.ts`) to a specific `executionId` + 15s expiry and honored `autoStartOnScan`.
  - Gated custom UI export with `Configure.ConfigEngine`, sanitized profile slugs, wrote into `staf-oi-<id>/` subfolders, escaped HTML strings, and added explicit missing-profile handling in `CustomOI.tsx`.
  - Clearly labeled `.seq` Custom Model Plug-Ins as experimental lifecycle logging (`custom-plugin.ts`) and legacy report callbacks (`ReportOptions`, `DatabaseOptions`, `TestReport`, `ModifyReport*`, `GetReportFilePath`, `LogToDatabase`) as compatibility placeholders (`SequenceFileCallbacks.tsx`).
  - Updated `README.md` (typo-free `origin/main` base + Production OI & Visual UI Builder overview).

### `b88a1ce` & Tag `v0.2.0-rc.1` (2026-12-17) — Production Operator UI & STAF UI Studio
- **Windows Installer Release:** GitHub Actions `Release (Windows)` run `50163009128` succeeded and published pre-release `v0.2.0-rc.1` (`STAF-Sequencer-0.2.0-rc.1-win-x64-setup.exe` + `latest.yml`).
- **Live Sequence Progress & Shift Yield Core:** Added `ExecutionProgress` across `src/shared/ipc/station.ts`, `proto/testsequencer.v1.proto`, `api-server.ts`, `station-engine.ts`; added `StationMetricsStore`, `StationTaskStore`, and `UiProfileStore`.
- **UI Kit & Shop-Floor OIs:** Added `<sq-kpi-bar>` and `<sq-progress-bar>` Web Components, built `ProductionOI.tsx` (`--oi=production`, default for `SQ_VARIANT=runtime`) and `CustomOI.tsx` (`--oi=custom --ui-profile=<id>`), and built **STAF UI Studio** (`src/renderer/station/editor/UiBuilderWindow.tsx`, `Tools > Operator Interface Builder...`).

### `3b67913` (2026-12-17) — Process Model Integration, Dialog Overhaul & Result Processing
- Unified `<Dialog>`/`showModal` chrome, Station Login (`LoginDialog.tsx` + `file.login`/`file.logout`), redesigned UUT Info, Batch Info + Batch Results Summary, Run-Time Error, and UUT Banner dialogs; added interactive StatusBar segments and execution Toolbar strip.
- Added `src/shared/model/process-model.ts`, dynamic `Execute` and `Configure` entry-point submenus, MRU file lists, `SequenceFileCallbacks.tsx`, `ModelOptionsDialog.tsx`, full Sequence Properties (`Model / Entry Point` tab), `SequencesPane` kind badges, File Lock/Unlock (`setFileProtection`).
- Rebuilt `ResultProcessingDialog.tsx` (Manage Configs, Reset, Global Disable, `customSeq` entry, Advanced modal) and polished `ReportOptionsDialog.tsx` / `DatabaseOptionsDialog.tsx`.
- Added `ProfilerWindow.tsx`, `IoConfigDialog.tsx`, `QuickDrop.tsx` (`CmdOrCtrl+K`), `ImportExportProperties.tsx`, and debug/loop/unload commands.

### `f5e0468`..`1a3c61e` (2026-12-15..2026-12-17) — Fork Identity, Graphite Theme & Hardening
- Rebranded fork to **STAF Sequencer** (`STAF Automations`), added Graphite Dark theme, Windows adapter/batch/Abort hardening, empty-`posthogKey` release guard, and safe manual update checks.

---

## 3. NI TestStand Compatibility & Migration Matrix

### What Migrates Cleanly (1:1 or Near-1:1)
- **File Format:** TestStand XML `.seq` (2019 & 2026 schemas) read/written round-trip with unknown XML element preservation (`src/files/xml/`). Legacy INI read + converter CLI (`sq-convert`).
- **Execution Semantics:** Setup / Main / Cleanup groups, 37-action step lifecycle, preconditions, pre/post/status expressions, looping, post actions, run-time error policies (`ShowDialog`, `RunCleanup`, `Ignore`, `Retry`, `Abort`).
- **Expression Engine & Context:** All 84 expression functions, `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, `ThisContext`.
- **Process Models & Callbacks:** `SequentialModel.seq`, `ParallelModel.seq`, `BatchModel.seq`, custom model files, `Test UUTs` & `Single Pass`, `PreUUT`/`PostUUT`/`PreUUTLoop`/`PostUUTLoop`/`ProcessSetup`/`ProcessCleanup`/`PreMainSequence`/`PostMainSequence`, engine callbacks.
- **Security & Station Layout:** TestStand privilege tree, `Users.ini` import, Search Directories, Environments (`.tsenv`), Tools menu `.ini` import/export.
- **Reporting & DB:** HTML, XML, ATML, PDF, text reports; standard 8-table database logging schema across SQLite, PostgreSQL, SQL Server, MySQL.
- **Operator Interfaces:** gRPC Engine API (`proto/testsequencer.v1.proto`) + `.NET`, `Python`, `TypeScript` SDKs, Web Components UI Kit, built-in OIs + runtime-only build variant (`SQ_VARIANT=runtime`).

### Known Migration Gaps & Explicit Differences
- **Binary `.seq` Files:** Require one-time conversion to XML (using NI's converter if installed on the workstation).
- **Custom `.seq` Model Plug-Ins & Legacy Report Callbacks:** Result Processing uses native TS/JS plug-ins (`Report`, `Database`, `OfflineResults`); `.seq`-based plug-in entries (`customSeq`) are experimental lifecycle loggers only, and overriding `ReportOptions`/`DatabaseOptions`/`TestReport`/`ModifyReport*`/`GetReportFilePath`/`LogToDatabase` in a sequence file is currently a compatibility placeholder rather than active runtime override hooks.
- **Hardware / NI-Specific Steps:** No DAQ (`NI-DAQmx`) class steps (SCPI instrument & Switch classes supported); LabVIEW VIs execute via LabFlow (`SQ_LABFLOW_ROOT`) or Windows LV Runtime; LV NXG steps load/save as unsupported placeholders.
- **Packaging / Code Signing:** Windows/Linux/macOS electron-builder targets are unsigned until signing certificates are supplied.

---

## 4. Prioritized Next-Step Roadmap (TestStand Parity & Migration)

| Priority | Feature / Gap | Value for TestStand Migration & Factory Competition |
|---|---|---|
| **1** | **TestStand Migration Readiness Analyzer & Path Remapper** (`sq-analyze --compat`) | Scans legacy `.seq` / `.tsw` folders before running: flags binary files, LabVIEW NXG / DAQ steps, missing DLL/Python/.NET paths, legacy report callbacks, and ActiveX ProgIDs with actionable migration HTML/JSON reports. |
| **2** | **Station Config Bundle Importer / Exporter** | One-click import/export of `StationGlobals.ini`, `SearchDirectories.cfg`, `Users.ini`, and portable station packages between TestStand benches and STAF stations. |
| **3** | **Real `.seq` Custom Model Plug-In Runner** | Execute customer `.seq` `Model Plugin - Initialize / UUT Start / UUT Done / OnTheFly / End` sequences as true model plug-ins, and optionally honor `ReportOptions` / `DatabaseOptions` callbacks for 1:1 legacy file migration. |
| **4** | **Type Conflict Resolver & Module Prototype Diff** | Implement TestStand's `Type Conflict In File`, `Modified Types Warning`, and `Resolve Differences Between Function Call and Prototype` dialogs so evolved customer libraries never break existing sequences. |
| **5** | **Task Runtime Enforcement** | Wire `StationTask.numTestSockets`, `enabledSockets[]`, `resultConfigName`, and `stationGlobalsOverrides` into `StationCore.start()` so switching a task automatically configures sockets and reporting per product without manual Station Options edits. |
| **6** | **Additional Results & Data Link Builder UI** | Add UI dialogs for `Configure Preconfigured Additional Results` and visual `Data Link Properties` / `Build SQL Select Statement` for test engineers migrating complex database steps. |
| **7** | **Multi-OS Release Workflow Activation** | Refresh GitHub CLI token (`gh auth refresh -s workflow`) or apply the Linux + macOS + Windows matrix to `.github/workflows/release.yml` so tags publish `.exe`, `.AppImage`, `.deb`, and `.dmg` simultaneously. |

---

## 5. Verification Baseline

- **Local (`main` @ `50424e4`, Windows 11, Node 24):**
  - `npm run typecheck` (`tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json`): **Pass (exit 0)**
  - Core & guardrail Vitest suites (`10/10` files, `55/55` tests): **Pass (exit 0)**
  - `npm run build` (`electron-vite build`): **Pass (exit 0)**
  - Note: Local Windows host has no system `python` (`python.test.ts` / Python host tests require Python 3 on `PATH`), while CI runs Python 3.12 + Node 24 + .NET 8 across Ubuntu, Windows, and macOS.
- **GitHub Actions CI:**
  - `ubuntu-latest` & `windows-latest` passed on `50167127389` (`50424e4`); `Release (Windows)` `50163009128` succeeded for tag `v0.2.0-rc.1`.
