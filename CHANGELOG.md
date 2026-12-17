# Changelog

## Unreleased

- Living project ledger added in [`PROJECT_MEMORY.md`](PROJECT_MEMORY.md) tracking architecture, TestStand migration compatibility, releases, and parity roadmap.

- **Production Operator UI & Visual UI Builder (`STAF UI Studio`):**
  - New `--oi=production` Shop-Floor Operator Interface (`ProductionOI.tsx`) with live sequence execution progress bar (`<sq-progress-bar>`), shift First Pass Yield (`FPY %`), Unique-Unit Final Yield, Pass/Fail/Error/Retest counters (`<sq-kpi-bar>`), per-socket progress & FPY breakdown, Station Task recipe selector, regex-validated Barcode Scan-to-Test bound to execution lifecycle, CSV yield export (formula-safe), and privilege-gated Station Config & Tasks drawer.
  - New Visual Operator UI Builder (`Tools > Operator Interface Builder...`) with 12-column grid layout designer, 12 live widgets, starter templates (Production Line, Multi-Socket, Kiosk Minimal, Blank), `.stafui.json` profiles (`--oi=custom --ui-profile=<id>`), and standalone UI bundle export; `SQ_VARIANT=runtime` defaults to Production OI.
  - FPY/yield accuracy safeguards: excludes interactive/debug runs, `Single Pass`, direct sequence runs, simulated leaks, unserialized UUTs, Errors, and Terminations from first-pass yield denominators, tracks daily shift boundaries (`shiftDate`), attributes UUTs to the task active at execution start, and keeps partial `%` progress on Terminated/Aborted executions.

- **Process Model Integration & TestStand Parity Overhaul:**
  - Unified modal dialog system across themes (`classic`, `dark`, `station-dark`, `station-light`), redesigned Station Login (`file.login`/`file.logout`), Sequential/Parallel UUT Info, Batch UUT Info + Batch Results Summary, Run-Time Error, and UUT Banner popups, plus interactive Status Bar (`User`, `Environment`, `Model`) and Execution/Model toolbar controls.
  - Dynamic Process Model entry points & callbacks discovery (`process-model.ts`), dynamic `Execute` and `Configure` entry-point submenus, MRU file lists, `Edit > Sequence File Callbacks...`, `Configure > Model Options...`, full `Sequence Properties` (`Model / Entry Point` tab), upgraded Sequences pane kind badges, and File Lock/Unlock (`setFileProtection`).
  - Result Processing rebuild (`ResultProcessingDialog.tsx`) with Manage Configs, Reset, Global Disable, polished `ReportOptions`/`DatabaseOptions`, plus Execution Profiler (`tools.profileExecution`), `Configure > Instruments / IO Configuration...`, `Quick Drop` (`CmdOrCtrl+K`), `Import/Export Properties`, and `Run Selected Steps Using` / empty `PreUUT` override infinite-loop protection.
  - Synced `StationOptions.model.stationModel` with `StationDoc.modelPath` and preserved untyped `InstrumentSessions`/`SwitchRoutes` across restarts.

- New Graphite Dark app icon (done/running/pending steps), distinct from upstream.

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
