# STAF Sequencer — Living Project Memory & Engineering Ledger

> **Maintenance Rule:** Update this file alongside [`CHANGELOG.md`](CHANGELOG.md) and [`docs/whats-built.md`](docs/whats-built.md) whenever features, P1/P2 fixes, architectural contracts, or releases land on `main`.

**Product:** STAF Sequencer (`com.stafautomations.sequencer` / runtime variant `com.stafautomations.sequencer.runtime`)  
**Repository:** `https://github.com/cophitho/test-sequencer` (`main`)  
**Baseline Version:** `0.2.0-rc.2` (2026-12-17)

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
