<div align="center">

<img src="build/icon.png" alt="STAF Sequencer app icon" width="128" />

# STAF Sequencer

### A free, open source test executive by STAF Automations.

**Build, run and report automated tests in a familiar Sequence Editor. It opens and saves compatible XML `.seq` files, runs them, and ships with an optional AI Agent pane.**

By **STAF Automations**. Based on **Test Sequencer by [TestFlow](https://testflowinc.com)**, MIT licensed (see [LICENSE](LICENSE) and [NOTICE](NOTICE)); this fork adds proven Windows support, mixed 32/64-bit DLL execution, the Graphite Dark theme and safe-station hardening. Not affiliated with TestFlow or National Instruments.

Sequence Editor · XML `.seq` compatibility · Expression IntelliSense & 84 functions · Visual Sequence Diff & 2-Way/3-Way Merge · Built-in Live MCP Server (`+`/`−`/`~` review) · Sequential, Parallel and Batch process models · Python, .NET, C/C++ DLL, COM, LabVIEW, DAQ, CAN/CAN-FD/UDS/XCP and SCPI code modules · Feature Calls, Plug-In Creator & 2-tier Reference Test Framework · HTML, XML, ATML and PDF reports · Database logging · Production Operator UI & Visual UI Builder · In-App GitHub Update Center · gRPC API · AI Agent (optional, TestFlow account)

[Get started](docs/getting-started.md) · [How to use it](#how-to-use-it) · [Developer API](docs/api/README.md) · [Overview](#overview) · [Architecture](#architecture) · [Features](#features) · [Honest limits](#honest-limits) · [What's built](docs/whats-built.md) · [Coming from TestStand](docs/coming-from-teststand.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

[![CI](https://github.com/cophitho/staf-sequencer/actions/workflows/ci.yml/badge.svg)](https://github.com/cophitho/staf-sequencer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
![Status: alpha](https://img.shields.io/badge/status-alpha-orange.svg)
![Platform: macOS, Windows, Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)
![Price: free](https://img.shields.io/badge/price-free-20a671.svg)

</div>

---

<div align="center">

<img src="docs/media/staf-hero.png" alt="STAF Sequencer — Sequence Editor in Graphite Dark with redesigned .NET Step Settings and grouped parameter grid" width="100%" />

[Download the latest release](https://github.com/cophitho/staf-sequencer/releases/latest)

</div>

_STAF Sequencer running in Graphite Dark mode: `ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq` open with live `.NET Framework 4.8` reflection (`139 classes`), the compact 3-row `.NET` module header, and the grouped `AutomationManager` parameter grid._

## Overview

STAF Sequencer is a test executive: you lay out a test as a sequence of steps (Setup, Main,
Cleanup), each step calls a code module or an instrument, compares the measurement against
limits, and records a result. A process model wraps the sequence with serial numbers, UUT
loops and reports. It supports industry-standard XML `.seq` sequence files, process model
entry points, callbacks, and a compatible expression language.

**Free and open source.** MIT licensed. No license server, no per-seat fee, no runtime
license on the test station. Build it yourself or download a release.

**Your files, not a new format.** STAF Sequencer opens compatible XML `.seq` files, keeps
unknown elements it does not understand, and saves them back in the same format.

**An optional AI Agent pane.** Describe the test you want in a sentence. The agent adds
the steps, sets limits, wires code modules, runs the sequence and reads the results, all
through the same edit path as your own clicks, so one Undo all reverts it.

### What it feels like

You open `PowerBoard_Test.seq`. The Insertion Palette is on the left, the steps grid in the
middle, Variables and the AI Agent on the right, Step Settings at the bottom. You type
"After the 5V Rail test, add a headroom check: 5V minus 3V3 between 1.5 and 1.9 V" into the
agent pane. A Numeric Limit Test appears in the grid with its data source and limits already
set, and the agent lists each edit under its answer. You press Single Pass. Status cells turn green one by one, Input Current
turns red, and the report opens with the failing step at the top.

## Features

### A Sequence Editor you already know

Ten menus in the order you expect, a docking layout with pinned and auto-hidden panes, the
Insertion Palette, a virtualised steps grid with Setup, Main and Cleanup groups, block
indentation for flow control, drag and drop, clipboard, inline rename, and Step Settings
with a tab for every step type. Layouts per mode (edit and run) are saved, and toolbars and
menus are customizable.

### Opens and saves `.seq` files

- **XML `.seq`** in both the 2019 and the 2026 XML layouts, read and written without loss:
  unknown elements and attributes stay in place.
- **INI `.seq`** (legacy) read support.
- **Binary `.seq`**: detected with header version diagnostics and convertible to XML via an
  installed external converter (or the TestFlow add-on). The original file is never modified.
- **Workspaces and projects** (`.tsw`, `.tpj`), **station globals**, **station options** and
  **Users.ini** import and export.
- **`sq-convert`** command line converter, a translator API for custom formats (a CSV test
  list translator is included), and TestFlow `.tfseq` sequence import and export.

### The full step catalog

- **Tests:** Pass/Fail, Numeric Limit (every comparison type, units and numeric format),
  Multiple Numeric Limit, String Value.
- **Actions:** Action, Sequence Call, Statement, Label, Message Popup, Call Executable,
  Additional Results, FTP Files, Property Loader and Import/Export Properties.
- **Flow control:** If, Else If, Else, For, For Each, While, Do While, Break, Continue,
  Select, Case, Goto, End, plus Sweep Loop.
- **Synchronization:** Lock, Rendezvous, Queue, Notification, Wait, Batch Synchronization,
  Auto Schedule, Semaphore, Thread Priority, CPU Affinity.
- **Database:** Open Database, Open and Close SQL Statement, Data Operation, Close Database
  (SQLite, PostgreSQL, SQL Server, MySQL).
- **Data streams:** CSV input and output streams, Write Record, Stream Loop.
- **Instruments & DAQ:** DMM, Scope, Function Generator, Power Supply, Switch and Tools class
  steps over SCPI, named sessions shared across steps, named switch routes, and DAQ class steps
  (`Analog Input`, `Analog Output`, `Digital I/O`, `Counter / Timer`, `Task Control`) with stateful
  `SIM::DAQ` loopback simulation and Windows NI-DAQmx (`nicaiu.dll`) support.
- **Custom step types** with substeps, code templates and versioned type definitions.

### The engine

- **Structured step execution order**, all 37 actions, including preconditions, pre and
  post expressions, status expressions, looping, post actions and run-time error handling.
- **The expression language** with all 84 functions, `RunState` and `ThisContext`, written
  as our own parser and evaluator (no `eval`).
- **Process models** as sequence files: Sequential, Parallel and Batch, with the Test UUTs
  and Single Pass entry points, model callbacks and model plug-ins.
- **Sequence calls** by value or by reference, in a new thread or a new execution, by
  expression, and on a remote station.
- **Debugging:** breakpoints with conditions and pass counts, step over, into and out, set
  next step, run selected steps, loop on selected steps, watches, tracing, and a profiler.
- **Crash recovery** with a registered recovery sequence.

### Code modules in any language

| Adapter | How it runs |
|---|---|
| Python | Out-of-process host, interpreter sessions per sequence or execution, any venv |
| .NET | .NET 8 host (and .NET Framework on Windows), instances kept across steps |
| C/C++ DLL and CVI | Out-of-process host on koffi, C header prototypes, structs and arrays |
| ActiveX/COM | Late binding through the .NET host (Windows) |
| LabVIEW | Direct NI LabVIEW adapter: Windows ActiveX VI Server (`LabVIEW.Application`), direct TCP Runtime Bridge (`LVBRIDGE::host::port`), `LabVIEWCLI.exe`, and Shared Libraries (`.dll`); LabFlow optional |
| SCPI | Ordered writes and queries on a named instrument session |
| Executable | Any program, with wait, timeout, exit code and output capture |

Every host runs out of process, so a crashing module never takes the editor down, and Abort
stops a hung module within a second.

### Run it and see every result

<div align="center">

<table><tr><td>

<img src="docs/media/run.png" alt="The Execution window after running Automotive_CAN_UDS_XCP_Demo.seq: Passed Simulated step statuses, Threads View, and Watch View" width="100%" />

</td></tr></table>

</div>

_The Execution window after running `Automotive_CAN_UDS_XCP_Demo.seq` on the built-in `SIM::CAN0` virtual ECU. Every step status (`Passed Simulated` / `Done Simulated`), result, and provenance label comes directly from the engine._

### Reports and databases

HTML, XML (with stylesheets), ATML (IEEE 1636.1), text and PDF reports, generated on the
fly or at the end, with the failure chain at the top. Database logging uses TestStand's
default 8-table schema on SQLite, PostgreSQL, SQL Server and MySQL. Offline results files
can be processed later on another machine.

<div align="center">

<table><tr><td>

<img src="docs/media/report.png" alt="The Report tab after running Automotive_CAN_UDS_XCP_Demo.seq, showing UUT Result Passed and simulated provenance notice" width="100%" />

</td></tr></table>

</div>

_The Report tab of the same `Automotive_CAN_UDS_XCP_Demo.seq` execution (17 results, `0.03041 s`, `UUT Result: Passed`, with explicit simulated-session provenance)._

### Operator interfaces

Simple, Full-featured, Production (FPY, Pass/Fail counts, live progress bar, station task recipes, barcode scan-to-test), and Visual Operator UI Builder (`Tools > Operator Interface Builder...`) for custom factory-floor layouts. They scale from 1920 px down to a 480 px panel PC, and a runtime-only build opens straight into the Production Operator Interface.

<div align="center">

<table><tr><td>

<img src="docs/media/operator.png" alt="The Production Operator Interface logged in with Automotive_CAN_UDS_XCP_Demo.seq loaded, showing FPY, Pass/Fail, shift, barcode scan, and entry buttons" width="100%" />

</td></tr></table>

</div>

_The Production Operator Interface logged in as `administrator` with `Automotive_CAN_UDS_XCP_Demo.seq` loaded: live KPI cards (FPY, Pass/Fail, Total Tested, UPH), configurable shift badge, Barcode Scan-to-Test, Station Tasks, and entry-point controls._

### Users, privileges and stations

Users and groups with the TestStand privilege tree (Operate, Debug, Develop, Configure and
custom privileges), environments, localization through string resource files, and a
customizable Tools menu.

### An API for your own tools

A gRPC API (`proto/testsequencer.v1.proto`) for sequence files, executions, UI messages,
users and reports, with clients for TypeScript, .NET and Python, web components for your own
operator interface, and two example operator interfaces built only on the public API.

### VS Code-Style Expression IntelliSense

Type `.` after `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, or `Step`, type 2+ characters, or press `Ctrl+Space` inside any expression field to get live suggestions with types, values, container counts, and signatures for all 84 expression functions.

<div align="center">

<table><tr><td>

<img src="docs/media/staf-intellisense.png" alt="VS Code-style Expression IntelliSense inside STAF Sequencer showing Locals members, types, values, and live diagnostics" width="100%" />

</td></tr></table>

</div>

_Live Expression IntelliSense showing `Locals.*` members, types, current values, and real-time validation diagnostics directly inside Step Settings._

### Visual Sequence Diff & Interactive 2-Way / 3-Way Merge

Click **`± Compare...`** in the Steps toolbar (or **Edit > Diff Sequence File Against...**) to compare any two open sequence files or files on disk across **Sequences, Steps, Locals, Parameters, FileGlobals, and Types**. Filter with **`+` / `−` / `~` / `↕`** pills or search text, and copy changes directly into either side (**`← Copy to A`** / **`Copy to B →`** / **`Copy All`**) with full Undo/Redo.

<div align="center">

<table><tr><td>

<img src="docs/media/staf-diff-merge.png" alt="Visual Sequence Diff and interactive 2-way merge comparing two open sequences side by side" width="100%" />

</td></tr></table>

</div>

_Comparing two open sequences (`NI_XNET_CAN_UDS_XCP_Example.seq` vs `Automotive_CAN_UDS_XCP_Demo.seq`) with color-coded diff cards, filter pills, and one-click merge buttons._

### Built-in Live MCP Server & Inline `+` / `−` / `~` AI Review

Connect **Antigravity**, **GitHub Copilot**, **Cursor**, or **Claude Code** straight to a running STAF Sequencer instance via the built-in localhost Streamable HTTP MCP server (`127.0.0.1:50490/mcp`, 10 tools, optional Bearer token, execution disabled by default). Every edit appears directly in the Steps Grid with VS Code-style **`+`** (green added), **`~`** (amber modified with delta), and **`−`** (red strikethrough ghost deleted) controls — accept (**`✓`**) or reject/restore (**`✕`**) each change individually or in bulk.

<div align="center">

<table><tr><td>

<img src="docs/media/staf-mcp-review.png" alt="Inline + / - / ~ MCP agent review bar and controls inside the STAF Sequencer Steps Grid" width="100%" />

</td></tr></table>

</div>

_Live edits made over HTTP MCP (`staf_add_step`, `staf_update_step`, `staf_delete_step`, `staf_set_variable`) waiting for engineer review with per-row `✓`/`✕` and bulk `Accept All` / `Reject All`._

<div align="center">

<table><tr><td>

<img src="docs/media/staf-mcp-dialog.png" alt="STAF Sequencer Live MCP Server configuration dialog with Antigravity, Copilot, and Claude Code snippets" width="100%" />

</td></tr></table>

</div>

_Click **`MCP OFF` / `MCP :50490`** in the status bar to start/stop the bridge, copy ready-made configs for Antigravity / Copilot / Claude Code, and inspect recent tool calls._

See the full walkthrough in **[Getting Started & User Guide](docs/getting-started.md)**!

### Tools

Sequence Analyzer with the built-in rules and your own JavaScript rules (`sq-analyze`, JUnit
output for CI), semantic diff and three-way merge of sequence files (`sq-diff` works as a git
difftool and mergetool), sequence file documentation, a git pane, and a Deployment Utility
that finds every dependency and builds an installer image.

## The AI Agent

<div align="center">

<table><tr><td>

<img src="docs/media/staf-automotive.png" alt="STAF Sequencer — Automotive CAN/UDS/XCP demo sequence with guided UDS Settings tab" width="100%" />

</td></tr></table>

</div>

_`Automotive_CAN_UDS_XCP_Demo.seq` open in STAF Sequencer with the guided `UDS Settings` tab (`0x22 — ReadDataByIdentifier`, DID `0xF190`) alongside the full 17-step CAN/UDS/XCP sequence._

The AI Agent uses the same TestFlow account service and 39 tools as the agent that runs inside TestStand as the TestFlow add-on: it reads files, steps, modules, the station and the model; adds and edits
steps, variables, sequences and types; runs sequences, controls executions and reads the
results.

- **It edits through the same path you do.** Every change is a normal edit on the open
  file, grouped per request, with **Keep** and **Undo all**.
- **It never invents a number.** Run results, values and verdicts come only from what the
  engine recorded.
- **Specifications in, tests out.** Drop a PDF, Excel, CSV or Word spec into the
  Specifications pane. The agent proposes tests that cite the spec row they come from, and
  any limit wider than its spec is flagged and refused.
- **Edits wait while a run holds the file.**

The agent uses a [TestFlow](https://testflowinc.com) account: click **Sign up** in the agent pane, or the
**AI Agent** button at the right of the toolbar. Everything else in STAF Sequencer works without an
account. What the agent sends, and what never leaves your machine: [PRIVACY.md](PRIVACY.md).

## Get started

### Download

No STAF Sequencer release has been published yet — build from source below. Installers will be published on the [fork releases page](https://github.com/cophitho/staf-sequencer/releases) and named `STAF-Sequencer-<version>-...`. (Upstream Test Sequencer installers do not include this fork's Windows fixes, Graphite Dark theme or hardening.)

The builds are unsigned for now. On macOS, open it once, dismiss the warning, then go to System Settings > Privacy & Security
and choose Open Anyway. On Windows, choose More info, then Run anyway, if SmartScreen warns.

**Updates.** On Windows and Linux (AppImage), STAF Sequencer checks for new versions but never
downloads or installs one without asking first (this fork's hardening; upstream downloads in the
background). On macOS it tells you when a new version is out and opens the
download page (the Mac app is not yet signed with an Apple Developer ID, which macOS requires for
self-updates). Check any time with Help > Check for Updates.

### Build from source

You need Node.js 24. The .NET 8 SDK and Python 3 are only needed for the .NET and Python
adapters.

```bash
git clone https://github.com/cophitho/staf-sequencer.git
```

```bash
cd staf-sequencer && npm ci
```

```bash
npm run dev
```

Build the .NET adapter host and an installer (details, other platforms and the LabFlow host:
[docs/building.md](docs/building.md)):

```bash
node scripts/build-hosts.mjs --only dotnet
```

```bash
npx electron-vite build && npx electron-builder --config electron-builder.config.cjs
```

## How to use it

### Start with an example

The Start screen lists two example sequences that run on simulated instruments, so no bench is needed:
a board bring-up test and an LDO characterization the AI Agent built from one request. They are in
[examples/sequences](examples/sequences).

### Open or create a sequence file

File > Open opens `.seq` files (XML, INI, or binary through the converter), workspaces and
projects. File > New Sequence File starts an empty file with Setup, Main and Cleanup.

### Add steps

Drag a step type from the Insertion Palette into the grid, or drop a `.py`, `.dll`, `.vi` or
`.lfp` file on the grid to create an Action step that calls it. Set limits, the module and
the step's properties in Step Settings.

### Run

Execute > Single Pass or Test UUTs runs the sequence through the station's process model.
Run Mode switches to the Execution window: status cells, the current step, Threads, Call
Stack, Watch View and Output. The Report tab shows the report as it is written.

### Operator stations

Start with `--oi` (or install the runtime-only build) to open the operator interface instead
of the editor.

### Command line

From a source checkout, after `npm run build`, run them as `npm run sq-analyze -- file.seq` (and the same for
the others).

| Command | What it does |
|---|---|
| `sq-convert` | Converts sequence files to XML, recursively, with a dry run |
| `sq-analyze` | Runs the Sequence Analyzer, text, JSON or JUnit output, non-zero exit on errors |
| `sq-diff` | Diff and merge of sequence files, also as git difftool, mergetool and merge driver |
| `sq-deploy` | Builds a deployment image from a `.tsqd` spec |

## Architecture

```mermaid
flowchart LR
  subgraph Renderer["Renderer (React, sandboxed)"]
    UI["Sequence Editor\nExecution window\nOperator interfaces\nAI Agent pane"]
  end
  subgraph Main["Main process (Electron)"]
    Store["SeqDocStore\n(one edit path, undo groups)"]
    Files["Files\nXML / INI / converter"]
    Users["Users and privileges"]
    Agent["AI Agent\n39 tools"]
    API["gRPC API"]
    Results["Reports, database,\noffline results"]
  end
  subgraph Engine["Engine (utility process)"]
    Exec["Executor\n37 step actions"]
    Expr["Expression language"]
    Models["Process models\nand plug-ins"]
  end
  subgraph Hosts["Adapter hosts (out of process)"]
    Py["Python"]
    Net[".NET"]
    Dll["C/C++ DLL"]
    LV["LabVIEW via LabFlow"]
    Scpi["SCPI instruments"]
  end
  UI <-- "typed IPC" --> Store
  UI <-- "typed IPC" --> Agent
  Agent --> Store
  Agent --> Exec
  Store --> Files
  Store -- "run copy" --> Exec
  Exec --> Expr
  Exec --> Models
  Models --> Results
  Exec <-- "length-prefixed JSON" --> Py & Net & Dll & LV
  Exec --> Scpi
  API --> Exec
  API --> Store
```

### Components

- **Data model:** a PropertyObject tree with TestStand lookup strings (`Locals.x`,
  `Step.Result.Numeric`, `FileGlobals.arr[2]`), typed sequence file, sequence and step
  documents, named types with versioning.
- **One edit path:** every change, from a click, the agent or the API, is a `SeqEditOp`
  applied with immer patches, so undo and the agent's Undo all behave the same.
- **Engine:** runs in its own utility process with a run-time copy of the file, so the open
  document is never written during a run, and a crash in the engine never takes the editor.
- **Adapters:** each code module host is its own process speaking length-prefixed JSON.
- **Provenance:** reports, the UI and the agent read results only from the engine's result
  records. Values from simulated instruments are labelled Simulated.

## Safety model

- **No module runs in the editor's process.** Hosts are separate processes; Abort kills them.
- **Files are never overwritten blindly.** Saves are atomic, binary files are never
  replaced unless you ask, and INI files keep a backup.
- **The agent asks first** before it runs, saves, changes station options or creates files.
- **Privileges are enforced** on every engine request and UI command.

## Themes

The Sequence Editor defaults to **Graphite Dark**: layered neutral grays with a muted
steel-blue accent, designed to be easy on the eyes during long sessions (no pure black/white
extremes). Switch any time from **View > Theme > Graphite Dark / Classic Light**; the choice
is saved in settings. The operator interfaces keep their own station themes.

## Safe station mode

For a production station or customer sequences, this fork is hardened so nothing leaves the
machine unless you explicitly ask for it:

- **Freeze the version.** Use the Runtime variant, or start the editor with `SQ_NO_UPDATE=1`
  (Windows: `setx SQ_NO_UPDATE 1`). Even without it, updates are never downloaded or installed
  without a click; builds are unsigned, so a station should not change version mid-shift.
- **Do not sign in to the AI Agent (TestFlow account)** on that machine. With a session, prompts and whatever
  the agent reads from the open sequence are sent to TestFlow's gateway and to Claude. Without a
  session it sends nothing. Delete `agent/session.bin` under the app's user-data folder if a
  session was ever saved there.
- **No telemetry.** `posthogKey` ships empty, the build fails if a key is baked into
  `build/agent-config.json`, and the runtime refuses a key in `resources/config.json` — unless
  you explicitly opt in with `SQ_ALLOW_TELEMETRY=1`. Verify `posthogKey` is empty in the
  installed `resources/config.json` if you did not build from this fork.
- **Local API.** The gRPC API listens on `127.0.0.1` only; the remote listener is opt-in and
  requires mutual TLS. If you do not use it, disable it with `"enabled": false` in `api.json`
  in the config folder.
- **Offline firewall.** The app works with outbound traffic blocked. For a fully offline station,
  block `*.cloudfunctions.net`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`,
  `us.i.posthog.com` and `api.github.com` (the last only affects the update check).


## Developer API Documentation

Full API reference and integration guides live in [`docs/api/`](docs/api/README.md):

- [**API Hub & Architecture**](docs/api/README.md) — system diagram, official SDKs (TypeScript, C#/.NET, Python), security & provenance model
- [**gRPC Engine API (`testsequencer.v1`)**](docs/api/grpc-engine-api.md) — all 7 services, RPCs, Bearer auth, mutual TLS (`api.json`), and SDK quickstarts
- [**Adapters, Mixed 32/64-bit DLLs & Host Protocol**](docs/api/adapters-and-code-modules.md) — running **32-bit (x86) and 64-bit (x64)** C/C++ DLLs and .NET assemblies from one 64-bit station, C headers, `TestSequencer.ApiShim`, Direct LabVIEW, DAQ, and stdio framing
- [**Custom Operator UI, Web Monitor & Extensions**](docs/api/custom-operator-ui-and-web-api.md) — `window.sq.*` preload IPC, `ui-profiles.json`, Web Station Monitor HTTP/SSE API, portable distribution bundles, and process model / plug-in contracts

## Honest limits

- **Alpha.** Tested on macOS and Windows CI against simulated instruments, virtual DAQ (`SIM::DAQ`), and real Windows system APIs. It has not yet been run against real external benches by outside users.
- **Mixed 32-bit & 64-bit Windows support is verified locally.** A single 64-bit STAF Sequencer instance automatically detects PE machine type and CLR COR20 flags (`peImageInfo`) and routes both **32-bit (x86)** and **64-bit (x64)** native C/C++ DLLs (via `koffi` x64 and the built-in `bin-fx-x86 --native` bridge) as well as **32-bit and 64-bit `.NET 8+` and `.NET Framework 4.8`** assemblies side-by-side in the same sequence — verified against `SysWOW64\kernel32.dll`, `System32\kernel32.dll`, and the 5 prebuilt simulation DLLs in [`examples/dlls/staf-sim-dut/`](examples/dlls/staf-sim-dut/README.md) via `Mixed_32bit_64bit_DLL_Demo.seq`. Batch files (`.bat`/`.cmd`) launch through `cmd.exe`, and Abort/timeout stop the whole process tree (`taskkill /T`). Batch arguments containing `"`, `%` or a line break are rejected before spawning for safety. Still pending real-station proof: live NI hardware (`nicaiu.dll`, `LabVIEW.Application`).
- **Binary `.seq` files** expose header diagnostics (`inspectTof1Header` detects file kind and
  format version) and convert cleanly when a compatible external converter is installed on
  Windows; there is still no native binary decompression reader.
- **Format details** are checked against our XML corpus (`RTS.Type` `0/1/3/5/7`, `ModelOption`
  `0/1/2`, and `EPNameExpr` `ResStr` rules). Broader compatibility testing across third-party
  `.seq` files remains on the roadmap.
- **DAQ class steps are built** (`STAF_DaqAnalogInput`, `STAF_DaqAnalogOutput`, `STAF_DaqDigitalIO`,
  `STAF_DaqCounter`, `STAF_DaqTask`) with stateful `SIM::DAQ` simulation and Windows NI-DAQmx
  (`nicaiu.dll` via `koffi`) bindings. Live hardware counter/timer tasks remain simulation-only
  until bench hardware is verified.
- **101 of 160 planned desktop dialog boxes** are built (including `Step Type Properties`,
  `Create Enum Type from Code`, `File Not Found`, `Edit Step List Columns`, and `Time Limit Exceeded`).
  The full list is in [What's built](docs/whats-built.md).
- **Direct LabVIEW adapter (no LabFlow required).** LabVIEW steps run directly through Windows
  ActiveX VI Server (`LabVIEW.Application`), direct TCP Runtime Bridge (`LVBRIDGE::host::port`),
  `LabVIEWCLI.exe`, or `.dll` shared libraries. LabFlow remains purely optional.
- **Unsigned builds** until code signing secrets (`CSC_LINK` / SignPath / Apple Developer ID) are
  configured, so SmartScreen may warn on Windows. Clean-machine installer smoke testing is still
  recommended before production rollout.

## Roadmap

- Live bench validation against physical DAQ hardware and LabVIEW Runtime/VI Server.
- Broader third-party XML `.seq` compatibility validation across real customer test suites.
- Signed installers for macOS, Linux, and Windows.
- Additional instrument & automotive bus drivers (CAN/CAN-FD/UDS, Modbus, OPC-UA).

## Repository layout

```
src/
  main/        Electron main process: windows, IPC handlers, users, API server, agent
  renderer/    React UI: shell, palette, steps grid, settings, run, report, station, agent
  engine/      executor, step behaviours, process models, sync, profiler, instruments
  adapters/    Python, .NET, DLL, COM, LabVIEW, SCPI, executable adapters
  files/       XML, INI and binary routes, workspaces, station files, converter
  results/     reports, database logging, offline results
  shared/      data model, edit ops, document store, expression language, step catalog
  tools/       analyzer, diff and merge, documentation, deployment
  cli/         sq-convert, sq-analyze, sq-diff, sq-deploy
hosts/         out-of-process adapter hosts (Python, .NET, native, LabFlow)
models/        Sequential, Parallel and Batch process models as sequence files
proto/         the gRPC API
sdk/           TypeScript, .NET and Python API clients
examples/      example sequences, and operator interfaces built on the public API
evals/         AI Agent evaluation sets
e2e/           end-to-end tests
docs/          step types, expression functions, file format notes, release notes
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), [the code of conduct](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md) for reporting security problems. Questions go to [Discussions](https://github.com/cophitho/staf-sequencer/discussions). Run
`npm run typecheck` and `npm test` before you open a pull request.

## About this fork

STAF Sequencer is maintained by STAF Automations as an independent fork of Test Sequencer by TestFlow Technologies Inc. (MIT). The optional AI Agent still uses a TestFlow account and TestFlow's gateway when you sign in; everything else runs locally. Internal identifiers (`SQ_*` environment variables, `sq-*` CLI commands, `.tfseq`/`.tsqw` formats, SDK package names) are kept stable for compatibility. The app data folder follows the product name, so first launch creates a fresh `STAF Sequencer` user-data folder; copy settings from the old folder if needed.

## Code Signing Policy

Free code signing provided by SignPath.io, certificate by SignPath Foundation.

STAF Sequencer releases are built from this repository by GitHub Actions.
Each release signing request is manually approved before the signed
Windows installer is published.

Team roles:

- Authors: @cophitho
- Reviewers: @cophitho
- Approvers: @cophitho

## License

MIT. See [LICENSE](LICENSE).

STAF Sequencer is an independent project and is not affiliated with, endorsed by or
sponsored by National Instruments or Emerson. TestStand, LabVIEW, LabWindows/CVI and
National Instruments are trademarks of National Instruments Corporation. They are used here
only to describe compatibility.
