<div align="center">

<img src="docs/media/staf-banner.svg" alt="STAF Sequencer by STAF Automations" width="100%" />

<br/>

**A free, open-source, AI-native test executive by [STAF Automations](https://staf-automations-hq.web.app).**

Build, run, diff, and report automated tests in a modern Sequence Editor—compatible with XML `.seq` files, mixed **32/64-bit DLL & .NET** execution, **CAN / CAN-FD / UDS / XCP**, and a built-in **Live MCP Server** ready for **Google Antigravity**, **GitHub Copilot**, **Cursor**, and **Claude Code**.

[![CI](https://github.com/cophitho/staf-sequencer/actions/workflows/ci.yml/badge.svg)](https://github.com/cophitho/staf-sequencer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/cophitho/staf-sequencer?color=38bdf8&label=release)](https://github.com/cophitho/staf-sequencer/releases/latest)
[![MCP Ready](https://img.shields.io/badge/MCP-Antigravity%20%7C%20Copilot%20%7C%20Cursor%20%7C%20Claude%20Code-10b981.svg)](#ai-ready-connect-antigravity-github-copilot-cursor--claude-code)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](https://github.com/cophitho/staf-sequencer/releases/latest)
[![Website](https://img.shields.io/badge/web-STAF%20Automations-f59e0b.svg)](https://staf-automations-hq.web.app)
[![Price: free](https://img.shields.io/badge/price-free-20a671.svg)](./LICENSE)

<br/>

[**Download v0.6.2**](https://github.com/cophitho/staf-sequencer/releases/latest) · [**STAF Website**](https://staf-automations-hq.web.app) · [**AI Agents & MCP**](#ai-ready-connect-antigravity-github-copilot-cursor--claude-code) · [**Get Started**](docs/getting-started.md) · [**Features**](#features) · [**Developer API**](docs/api/README.md) · [**Honest Limits**](#honest-limits) · [**Changelog**](CHANGELOG.md)

</div>

---

> Based on **Test Sequencer by [TestFlow](https://testflowinc.com)** (MIT licensed; see [LICENSE](LICENSE) and [NOTICE](NOTICE)). Maintained independently by **STAF Automations** with proven Windows support, mixed 32/64-bit DLL execution, native `.NET` DTO/Enum/Dictionary support, built-in MCP server for AI agents, CAN/UDS/XCP step types, Graphite Dark theme, and safe-station hardening. Not affiliated with TestFlow, National Instruments, or Emerson.

<div align="center">

<img src="docs/media/staf-hero.png" alt="STAF Sequencer — Sequence Editor in Graphite Dark with redesigned .NET Step Settings and grouped parameter grid" width="100%" />

</div>

_STAF Sequencer running in **Graphite Dark** mode: `ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq` open with live `.NET Framework 4.8` reflection (`139 classes`), the compact 3-row `.NET` module header, and the grouped `AutomationManager` parameter grid._

---

## AI-Ready: Connect Antigravity, GitHub Copilot, Cursor & Claude Code

STAF Sequencer ships with a **built-in Streamable HTTP MCP Server** (`127.0.0.1:50490/mcp`) so your preferred AI coding agent can connect directly to a running editor session and work on real sequences live—with **no cloud relay required**.

| AI Agent / Client | Status | Quick Setup |
|---|---|---|
| **Google Antigravity** | ✅ Ready | Add `http://127.0.0.1:50490/mcp` under `mcpServers` |
| **GitHub Copilot (VS Code)** | ✅ Ready | Add to `.vscode/mcp.json` (`"type": "http"`) |
| **Cursor** | ✅ Ready | Add `http://127.0.0.1:50490/mcp` to MCP settings |
| **Claude Code CLI** | ✅ Ready | `claude mcp add --transport http staf-sequencer http://127.0.0.1:50490/mcp` |
| **Any MCP Client** | ✅ Ready | Standard Streamable HTTP MCP (`10` live tools, optional Bearer token) |

### What an AI Agent Can Do Inside STAF Sequencer

- **Generate test sequences from specs:** Drop in requirements or limit tables and let your agent insert `NumericLimitTest`, `PassFailTest`, `StringValueTest`, and flow-control blocks with exact limits.
- **Wire real code modules & automotive buses:** Add or update `.NET`, Python, C/C++ DLL, SCPI, `STAF_UdsRequest`, and `STAF_XcpCommand` steps against your live open file.
- **Inspect & edit variables and dictionaries:** Read/create `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, and `Dictionary` entries without manual clicking.
- **Surgical `+` / `−` / `~` inline review:** Every agent edit lands as a reviewable diff right inside the Steps Grid—click **`✓`** to accept or **`✕`** to reject/restore each step or variable individually, or use **Accept All / Reject All**.
- **Optional gated execution:** `staf_run_sequence` is disabled by default; enable it only when you want an agent to trigger simulated bench runs and triage results.

### One-Click MCP Config Snippets

**Antigravity / Cursor**
```json
{
  "mcpServers": {
    "staf-sequencer": {
      "url": "http://127.0.0.1:50490/mcp"
    }
  }
}
```

**GitHub Copilot (`.vscode/mcp.json`)**
```json
{
  "servers": {
    "staf-sequencer": {
      "type": "http",
      "url": "http://127.0.0.1:50490/mcp"
    }
  }
}
```

**Claude Code CLI**
```bash
claude mcp add --transport http staf-sequencer http://127.0.0.1:50490/mcp
```

<div align="center">

<img src="docs/media/staf-mcp-review.png" alt="Inline + / - / ~ MCP agent review bar and controls inside the STAF Sequencer Steps Grid" width="100%" />

_Live edits made over HTTP MCP (`staf_add_step`, `staf_update_step`, `staf_delete_step`, `staf_set_variable`) waiting for engineer review with per-row `✓`/`✕` and bulk `Accept All` / `Reject All`._

<br/>

<img src="docs/media/staf-mcp-dialog.png" alt="STAF Sequencer Live MCP Server configuration dialog with Antigravity, Copilot, and Claude Code snippets" width="100%" />

_Click **`MCP OFF` / `MCP :50490`** in the status bar to start/stop the bridge, copy ready-made configs for Antigravity, Copilot, Cursor, or Claude Code, and inspect recent tool calls._

</div>

---

## Native `.NET` Complex Types, Inline Enum Dropdowns & Dictionaries

STAF Sequencer reflects live `.NET 8+` and `.NET Framework 4.8` assemblies (including sibling `.xml` documentation) and keeps Step Settings clean and uncluttered:

- **Inline Enum ComboBox:** Enum parameters display as `Enum (<Type>)` with a searchable **`▾`** dropdown inside the `VALUE` cell, numeric-to-name hints (e.g., `6` → `NiXnet`), live XML help, and no bogus `DISPOSE` checkbox or expand chevron.
- **Complex DTO classes & structs:** Expand any class/struct parameter (e.g. `UDSResponse`) inline via **`▸`/`▾`** to bind variables to individual sub-members (`StatusCode`, `Message`, `Payload`, nested structs) — or marshal the entire object into a `Container`, keep a `$ref` handle, or **both at once**.
- **First-class `Dictionary` type:** Full `.NET` round-trip for `Dictionary<K, V>` (including non-string keys like `Dictionary<int, string>`), `IReadOnlyDictionary<K, V>`, and `IDictionary`, bracket indexing (`Locals.Dict["code"]`, `Locals.Dict["0x22"][1]`), upsert assignment, **`Insert → Dictionary`** in the Variables pane, and helper methods (`.ContainsKey()`, `.GetValue()`, `.SetValue()`, `.Remove()`, `.Keys()`, `.Count()`).

<div align="center">

<img src="docs/media/staf-dotnet-enums.png" alt="STAF Sequencer .NET Enum ComboBox open on AddCAN showing Kvaser, VectorXL, Peak, RP1210C, J2534, Any, and NiXnet with numeric hints" width="100%" />

_Live `.NET` Enum picker on `ComLIB.Automation.AutomationInitializationPlan.AddCAN`: searchable `Enum (ComLIB.Core.DeviceType)` dropdown alongside numeric-to-name hints (`Baud500K`, `Baud2M`, `Extended`, `Classic`) and XML help._

</div>

---

## Overview

STAF Sequencer is a test executive: you lay out a test as a sequence of steps (Setup, Main, Cleanup), each step calls a code module or an instrument, compares the measurement against limits, and records a result. A process model wraps the sequence with serial numbers, UUT loops, and reports. It supports industry-standard XML `.seq` sequence files, process model entry points, callbacks, and a compatible expression language.

- **Free and open source.** MIT licensed. No license server, no per-seat fee, no runtime license on the test station.
- **Your files, not a new format.** Opens compatible XML `.seq` files, preserves unknown elements verbatim, and saves them back in the same format.
- **Built for both AI coding agents and test engineers.** Use your own MCP agent (`Antigravity`, `Copilot`, `Cursor`, `Claude Code`) **or** the built-in optional AI Agent pane (TestFlow account).

---

## Features

### A Modern Sequence Editor

Ten menus in the order you expect, self-healing docking layout with pinned and auto-hidden panes, the Insertion Palette, a virtualised steps grid with Setup, Main and Cleanup groups, block indentation for flow control, drag and drop, clipboard, inline rename, and Step Settings with a tab for every step type. Layouts per mode (edit and run) are saved, and toolbars and menus are customizable.

### Opens and Saves `.seq` Files

- **XML `.seq`** in both the 2019 and the 2026 XML layouts, read and written without loss: unknown elements and attributes stay in place.
- **INI `.seq`** (legacy) read support.
- **Binary `.seq`**: detected with header version diagnostics and convertible to XML via an installed external converter (or the TestFlow add-on). The original file is never modified.
- **Workspaces and projects** (`.tsw`, `.tpj`), **station globals**, **station options**, and **Users.ini** import and export.
- **`sq-convert`** command line converter, a translator API for custom formats (a CSV test list translator is included), and TestFlow `.tfseq` sequence import and export.

### Full Step Catalog & Automotive Bus Steps

- **Tests:** Pass/Fail, Numeric Limit (every comparison type, units and numeric format), Multiple Numeric Limit, String Value.
- **Actions:** Action, Sequence Call, Statement, Label, Message Popup, Call Executable, Additional Results, FTP Files, Property Loader and Import/Export Properties.
- **Flow control:** If, Else If, Else, For, For Each, While, Do While, Break, Continue, Select, Case, Goto, End, plus Sweep Loop.
- **Synchronization:** Lock, Rendezvous, Queue, Notification, Wait, Batch Synchronization, Auto Schedule, Semaphore, Thread Priority, CPU Affinity.
- **Database:** Open Database, Open and Close SQL Statement, Data Operation, Close Database (SQLite, PostgreSQL, SQL Server, MySQL).
- **Data streams:** CSV input and output streams, Write Record, Stream Loop.
- **Automotive (CAN / CAN-FD / UDS / XCP):** `STAF_CanInit`, `STAF_CanTransmit`, `STAF_CanReceive`, `STAF_UdsRequest`, `STAF_XcpCommand`, `STAF_CanClose` with built-in `SIM::CAN0` virtual ECU plus **NI-XNET**, **PEAK PCAN**, and **Vector XL** hardware transports.
- **Instruments & DAQ:** DMM, Scope, Function Generator, Power Supply, Switch and Tools class steps over SCPI, named sessions shared across steps, named switch routes, and DAQ class steps (`Analog Input`, `Analog Output`, `Digital I/O`, `Counter / Timer`, `Task Control`) with stateful `SIM::DAQ` loopback simulation and Windows NI-DAQmx (`nicaiu.dll`) support.
- **Feature Calls & Plug-In Studio:** 6 built-in HAL/Automotive/MES calls plus custom CRUD, scaffolding wizards for `.seq` plug-ins, `.NET 8` HAL drivers, Python drivers, and the 2-tier STAF Reference Test Framework.

### The Engine

- **Structured step execution order**, all 37 actions, including preconditions, pre and post expressions, status expressions, looping, post actions, and run-time error handling.
- **Expression language** with all 84 functions, `RunState`, `ThisContext`, and `Dictionary` key indexing (`Locals.Dict["code"]`), written as our own parser and evaluator (no `eval`).
- **Process models** as sequence files: Sequential, Parallel and Batch, with the Test UUTs and Single Pass entry points, model callbacks, real legacy callbacks, and custom `.seq` model plug-ins.
- **Debugging:** breakpoints with conditions and pass counts, step over, into and out, set next step, run selected steps, loop on selected steps, watches, tracing, and a profiler.
- **Crash recovery** with a registered recovery sequence.

### Code Modules in Any Language

| Adapter | How it runs |
|---|---|
| Python | Out-of-process host, interpreter sessions per sequence or execution, any venv |
| .NET | .NET 8 host + Windows .NET Framework 4.8 (`x64` & `x86`), DTOs, enums, dictionaries & live XML docs |
| C/C++ DLL and CVI | Out-of-process host (`koffi` x64 + `bin-fx-x86 --native` 32-bit bridge), C header prototypes, structs and arrays |
| ActiveX/COM | Late binding through the .NET host (Windows) with `ITypeLib` / `IDispatch` reflection |
| LabVIEW | Direct NI LabVIEW adapter: Windows ActiveX VI Server (`LabVIEW.Application`), TCP Runtime Bridge, `LabVIEWCLI.exe`, and Shared Libraries (`.dll`); LabFlow optional |
| SCPI | Ordered writes and queries on a named instrument session |
| Executable | Any program, with wait, timeout, exit code and output capture |

Every host runs out of process, so a crashing module never takes the editor down, and Abort stops a hung module within a second.

### VS Code-Style Expression IntelliSense

Type `.` after `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, or `Step`, type 2+ characters, or press `Ctrl+Space` inside any expression field to get live suggestions with types, values, Dictionary keys & methods, and signatures for all 84 expression functions.

<div align="center">

<img src="docs/media/staf-intellisense.png" alt="VS Code-style Expression IntelliSense inside STAF Sequencer showing Locals members, types, values, and live diagnostics" width="100%" />

_Live Expression IntelliSense showing `Locals.*` members, types, current values, and real-time validation diagnostics directly inside Step Settings._

</div>

### Visual Sequence Diff & Interactive 2-Way / 3-Way Merge

Click **`± Compare...`** in the Steps toolbar (or **Edit > Diff Sequence File Against...**) to compare any two open sequence files or files on disk across **Sequences, Steps, Locals, Parameters, FileGlobals, and Types**. Filter with **`+` / `−` / `~` / `↕`** pills or search text, and copy changes directly into either side (**`← Copy to A`** / **`Copy to B →`** / **`Copy All`**) with full Undo/Redo.

<div align="center">

<img src="docs/media/staf-diff-merge.png" alt="Visual Sequence Diff and interactive 2-way merge comparing two open sequences side by side" width="100%" />

_Comparing two open sequences (`NI_XNET_CAN_UDS_XCP_Example.seq` vs `Automotive_CAN_UDS_XCP_Demo.seq`) with color-coded diff cards, filter pills, and one-click merge buttons._

</div>

### Automotive CAN / UDS / XCP

<div align="center">

<img src="docs/media/staf-automotive.png" alt="STAF Sequencer — Automotive CAN/UDS/XCP demo sequence with guided UDS Settings tab" width="100%" />

_`Automotive_CAN_UDS_XCP_Demo.seq` open in STAF Sequencer with the guided `UDS Settings` tab (`0x22 — ReadDataByIdentifier`, DID `0xF190`) alongside the full 17-step CAN/UDS/XCP sequence._

</div>

### Execution & Reports

HTML, XML (with stylesheets), ATML (IEEE 1636.1), text and PDF reports, generated on the fly or at the end, with the failure chain at the top. Database logging uses the default 8-table schema on SQLite, PostgreSQL, SQL Server and MySQL. Offline results files can be processed later on another machine.

<div align="center">

<img src="docs/media/run.png" alt="The Execution window after running Automotive_CAN_UDS_XCP_Demo.seq: Passed Simulated step statuses, Threads View, and Watch View" width="100%" />

_The Execution window after running `Automotive_CAN_UDS_XCP_Demo.seq` on the built-in `SIM::CAN0` virtual ECU. Every step status (`Passed Simulated` / `Done Simulated`), result, and provenance label comes directly from the engine._

<br/>

<img src="docs/media/report.png" alt="The Report tab after running Automotive_CAN_UDS_XCP_Demo.seq, showing UUT Result Passed and simulated provenance notice" width="100%" />

_The Report tab of the same `Automotive_CAN_UDS_XCP_Demo.seq` execution (17 results, `0.03041 s`, `UUT Result: Passed`, with explicit simulated-session provenance)._

</div>

### Production Operator Interfaces & Visual UI Builder

Simple, Full-featured, Production (FPY, Pass/Fail counts, configurable shifts, live progress bar, station task recipes, barcode scan-to-test), and Visual Operator UI Builder (`Tools > Operator Interface Builder...`) for custom factory-floor layouts. They scale from 1920 px down to a 480 px panel PC, and a runtime-only build opens straight into the Production Operator Interface.

<div align="center">

<img src="docs/media/operator.png" alt="The Production Operator Interface logged in with Automotive_CAN_UDS_XCP_Demo.seq loaded, showing FPY, Pass/Fail, shift, barcode scan, and entry buttons" width="100%" />

_The Production Operator Interface logged in as `administrator` with `Automotive_CAN_UDS_XCP_Demo.seq` loaded: live KPI cards (FPY, Pass/Fail, Total Tested, UPH), configurable shift badge, Barcode Scan-to-Test, Station Tasks, and entry-point controls._

</div>

### Optional Built-In AI Agent Pane

Alongside the built-in MCP Server (for Antigravity, Copilot, Cursor, and Claude Code), STAF Sequencer also retains the optional **AI Agent pane** powered by a [TestFlow](https://testflowinc.com) account (39 tools, spec-to-test generation, **Keep** / **Undo all**). Everything else in STAF Sequencer—including the live MCP Server—works completely free with no account. See [PRIVACY.md](PRIVACY.md) for what the optional TestFlow pane sends.

---

## Get Started

### Download Latest Release (`v0.6.2`)

Download installers directly from the [**STAF Sequencer Releases page**](https://github.com/cophitho/staf-sequencer/releases/latest):

| Platform | Installer |
|---|---|
| **Windows (x64)** | `STAF-Sequencer-<version>-win-x64-setup.exe` |
| **Linux (Debian/Ubuntu)** | `STAF-Sequencer-<version>-linux-amd64.deb` |
| **Linux (Portable)** | `STAF-Sequencer-<version>-linux-x86_64.AppImage` |
| **Linux (Fedora/RHEL)** | `STAF-Sequencer-<version>-linux-x86_64.rpm` |
| **macOS (Apple Silicon / Intel)** | `STAF-Sequencer-<version>-mac-{arm64,x64}.dmg` *(latest available build)* |

The builds are unsigned for now. On macOS, open it once, dismiss the warning, then go to System Settings > Privacy & Security and choose Open Anyway. On Windows, choose More info, then Run anyway, if SmartScreen warns.

**In-App GitHub Update Center (`Help → Check for Updates...`).** On Windows and Linux (AppImage), STAF Sequencer checks `cophitho/staf-sequencer` directly and shows release notes inside the app—but **never** downloads or installs an update without your explicit click (safe-station opt-in hardening). *(Note: if you are on `v0.6.1` or older, install `v0.6.2` once manually to pick up the `electron-updater` interop fix.)*

### Build from Source

You need Node.js 24. The .NET 8 SDK and Python 3 are only needed for the .NET and Python adapters.

```bash
git clone https://github.com/cophitho/staf-sequencer.git
cd staf-sequencer && npm ci
npm run dev
```

Build the `.NET` adapter hosts (`net8.0` + Windows `net48` x64 & x86) and package installers (see [docs/building.md](docs/building.md)):

```bash
node scripts/build-hosts.mjs --only dotnet
npx electron-vite build && npx electron-builder --config electron-builder.config.cjs
```

---

## How to Use It

See the complete walkthrough in **[Getting Started & User Guide](docs/getting-started.md)**!

- **Open an example:** Start screen lists ready-to-run simulated examples (`examples/sequences`), including CAN/UDS/XCP, mixed 32/64-bit DLLs, and `ComLIB`.
- **Add steps:** Drag from the Insertion Palette, drop `.py`/`.dll`/`.vi` files straight onto the grid, or ask **Antigravity / Copilot / Cursor / Claude Code** via MCP.
- **Run:** `Execute → Single Pass` or `Test UUTs` runs the sequence through the station's process model.
- **CLI tools:** After `npm run build`, run `npm run sq-convert`, `npm run sq-analyze`, `npm run sq-diff`, or `npm run sq-deploy`.

---

## Architecture

```mermaid
flowchart LR
  subgraph AI["AI Coding Agents (MCP)"]
    AG["Antigravity · Copilot\nCursor · Claude Code"]
  end
  subgraph Renderer["Renderer (React, sandboxed)"]
    UI["Sequence Editor\nIntelliSense · Diff & Merge\nExecution & Reports\nProduction Operator UI"]
  end
  subgraph Main["Main process (Electron)"]
    Store["SeqDocStore\n(one edit path, undo groups)"]
    MCP["Live MCP Server\n127.0.0.1:50490"]
    Files["Files\nXML / INI / converter"]
    Users["Users & privileges"]
    API["gRPC API"]
    Results["Reports, database,\noffline results"]
  end
  subgraph Engine["Engine (utility process)"]
    Exec["Executor\n37 step actions"]
    Expr["Expression language\n(84 fns + Dictionary)"]
    Models["Process models\nand plug-ins"]
  end
  subgraph Hosts["Adapter hosts (out of process)"]
    Py["Python"]
    Net[".NET 8 & net48\n(x64 + x86)"]
    Dll["C/C++ DLL\n(x64 + x86)"]
    LV["LabVIEW"]
    Scpi["SCPI & CAN/UDS/XCP"]
  end
  AG <-- "HTTP MCP\n(+/−/~ review)" --> MCP
  MCP --> Store
  UI <-- "typed IPC" --> Store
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

---

## Safe Station Mode

For production stations or confidential customer sequences, STAF Sequencer is hardened so nothing leaves the machine unless you explicitly ask for it:

- **Freeze the version.** Use the Runtime variant, or launch with `SQ_NO_UPDATE=1` (Windows: `setx SQ_NO_UPDATE 1`). Updates are never downloaded or installed automatically.
- **Local-only MCP & gRPC.** Both the Live MCP Server (`127.0.0.1:50490`) and gRPC API (`127.0.0.1:50411`) bind strictly to localhost; optional Bearer auth protects MCP, and `staf_run_sequence` is off by default.
- **No telemetry.** `posthogKey` ships empty and the build/runtime refuse any injected key unless you explicitly set `SQ_ALLOW_TELEMETRY=1`.
- **Offline ready.** Works with outbound network traffic blocked.

## Developer API Documentation

Full API reference and integration guides live in [`docs/api/`](docs/api/README.md):

- [**API Hub & Architecture**](docs/api/README.md) — system diagram, official SDKs (TypeScript, C#/.NET, Python), security & provenance model
- [**gRPC Engine API (`testsequencer.v1`)**](docs/api/grpc-engine-api.md) — all 7 services, RPCs, Bearer auth, mutual TLS (`api.json`), and SDK quickstarts
- [**Adapters, Mixed 32/64-bit DLLs & Host Protocol**](docs/api/adapters-and-code-modules.md) — running **32-bit (x86) and 64-bit (x64)** C/C++ DLLs and .NET assemblies side-by-side, C headers, `TestSequencer.ApiShim`, Direct LabVIEW, DAQ, and stdio framing
- [**Custom Operator UI, Web Monitor & Extensions**](docs/api/custom-operator-ui-and-web-api.md) — `window.sq.*` preload IPC, `ui-profiles.json`, Web Station Monitor HTTP/SSE API, portable distribution bundles, and process model / plug-in contracts

## Honest Limits

- **Alpha.** Tested on macOS, Linux, and Windows CI against simulated instruments, virtual DAQ (`SIM::DAQ`), virtual CAN (`SIM::CAN0`), and real Windows system APIs. Not yet broadly proven on external production benches.
- **Mixed 32-bit & 64-bit Windows support is verified locally.** A single 64-bit instance detects PE/CLR bitness and routes both **32-bit (x86)** and **64-bit (x64)** native DLLs and `.NET` assemblies side-by-side (verified against `SysWOW64\kernel32.dll`, `System32\kernel32.dll`, and [`examples/dlls/staf-sim-dut/`](examples/dlls/staf-sim-dut/README.md)). Pending live proof on real NI hardware (`nicaiu.dll`, `LabVIEW.Application`).
- **Binary `.seq` files** expose header diagnostics and convert cleanly via a compatible external converter on Windows; no native binary decompression reader exists yet.
- **Format details** are checked against our XML corpus (`RTS.Type` `0/1/3/5/7`, `ModelOption` `0/1/2`, and `EPNameExpr` `ResStr` rules). Broader third-party `.seq` testing remains on the roadmap.
- **101 of 160 planned desktop dialog boxes** are built; see [What's built](docs/whats-built.md).
- **Direct LabVIEW adapter** runs via Windows ActiveX VI Server, TCP Runtime Bridge, `LabVIEWCLI.exe`, or `.dll` shared libraries (LabFlow optional).
- **Unsigned builds** until code signing secrets (`CSC_LINK` / SignPath / Apple Developer ID) are configured. Clean-machine installer smoke testing is recommended before production rollout.

## Contributing

Issues and pull requests are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md). Run `npm run typecheck` and `npm test` before opening a PR.

## About This Fork

STAF Sequencer is maintained by [**STAF Automations**](https://staf-automations-hq.web.app) as an independent open-source fork of Test Sequencer by TestFlow Technologies Inc. (MIT). Internal identifiers (`SQ_*`, `sq-*`, `.tfseq`/`.tsqw`, SDK names) stay stable for compatibility.

## Code Signing Policy

Free code signing provided by SignPath.io, certificate by SignPath Foundation. Releases are built from this repository by GitHub Actions; each release signing request is manually approved before publication. Team roles — Authors / Reviewers / Approvers: **@cophitho**.

## License

MIT. See [LICENSE](LICENSE).

STAF Sequencer is an independent project and is not affiliated with, endorsed by or sponsored by National Instruments or Emerson. TestStand, LabVIEW, LabWindows/CVI and National Instruments are trademarks of National Instruments Corporation, used here only to describe compatibility.
