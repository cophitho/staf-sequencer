# STAF Sequencer — Getting Started & Introduction Guide

Welcome to **STAF Sequencer**, an open-source test executive and sequence editor by **STAF Automations**. This guide walks through everything from your first test sequence to AI-assisted editing via MCP, interactive sequence diff & merge, automotive protocols, and factory-floor operator interfaces.

---

## 1. Quick Start

1. **Install or launch** the latest release for Windows (`.exe`), Linux (`.AppImage`, `.deb`, `.rpm`), or macOS (`.dmg`) from [GitHub Releases](https://github.com/cophitho/staf-sequencer/releases/latest).
2. **Open an example sequence** via **Help > Find Examples...**, such as:
   - `Automotive_CAN_UDS_XCP_Demo.seq` — runs cleanly offline on `SIM::CAN0`.
   - `ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq` — `.NET` driver example showcasing live class reflection.
   - `Mixed_32bit_64bit_DLL_Demo.seq` — calls both 32-bit (x86) and 64-bit (x64) DLLs in one sequence.
3. Click **Run** (or **Single Pass** when a Process Model is bound) to execute and inspect the **Execution** window and **Report** tab.

---

## 2. Sequence Editor Layout

| Pane | Purpose |
|---|---|
| **Insertion Palette** (left) | Insert Tests, Actions, Flow Control, Sync, Database, Data Streams, Instruments, DAQ, **Automotive (CAN / UDS / XCP)**, and **Feature Calls**. |
| **Steps Grid** (center) | Virtualized Setup / Main / Cleanup groups with block indentation, `Callbacks...`, **`± Compare...`**, and inline MCP `+`/`−`/`~` review controls. |
| **Step Settings** (bottom) | Compact adapter-badged Module tab (`.N Module`, `Py Module`, `C Module`, `LV Module`, `COM Module`) with right-aligned **Adapter** selector, 3-row `.NET` header, and collapsible grouped parameter tree grid with `DISPOSE` and inline `XML Help`. |
| **Variables / Sequences** (right) | Live tree for `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, plus sequences, entry points, and callbacks. |

---

## 3. Code Modules & Mixed 32/64-Bit Execution

- **`.NET` (`net8.0` & `.NET Framework 4.8`, x86/x64):** Browse `.dll`/`.exe` or click **GAC**, pick a **Root Class** with `SearchableCombo`, click the inline **`.NET Invocation`** bar, and chain calls via **`.Click here to add a call`**. Sibling C# `.xml` documentation appears automatically in the `XML Help` column.
- **Python (`.py`), C/C++ DLL (`.dll` + `.h`), LabVIEW (`.vi` / `.lvproj` / `.dll`), ActiveX/COM, SCPI, Executable:** All share unified `SearchableCombo` pickers with automatic parameter population.
- **Native Automotive:** `STAF_CanInit`, `STAF_CanTransmit`, `STAF_CanReceive`, `STAF_UdsRequest`, `STAF_XcpCommand`, `STAF_CanClose` supporting `SIM::CAN0`, `NIXNET::CAN*`, `PCAN::USBBUS*`, and `VectorXL::*` with multi-frame ISO-TP and ASAM MCD-1 XCP.

---

## 4. VS Code-Style Expression IntelliSense

Inside any expression field (`ExprField` in Step Settings or the parameter grid):
- Type **`.`** after `Locals`, `Parameters`, `FileGlobals`, `StationGlobals`, `RunState`, or `Step` to browse nested properties and their types/values.
- Type **2+ characters** or press **`Ctrl+Space`** anywhere to search scope roots, constants (`True`, `False`, `Nothing`, `PI`), and **all 84 expression functions** with live signature & documentation tooltips.
- Use **`↑` / `↓`** to navigate, **`Tab` / `Enter`** to accept (cursor jumps inside `()` for functions), and **`Esc`** to dismiss.

---

## 5. Visual Sequence Diff & Interactive 2-Way / 3-Way Merge

Click **`± Compare...`** in the Steps toolbar (or **Edit > Diff Sequence File Against...** / **Diff Against Saved Version**):
- **Compare Open Sequences:** Pick any two open `.seq` tabs in the top bar and click **`Compare Open`**.
- **Visual Diff Cards (default):** Side-by-side red (`−`) and green (`+`) monospace hunks grouped by section (`Sequences`, `File Globals`, `File Properties`, `Types`, `File`). Toggle **`+` / `−` / `~` / `↕`** filter pills or use the search box to focus on limits, variables, parameters, or steps.
- **Interactive Merge Directly in the Editor:**
  - Click **`← Copy to A`** or **`Copy to B →`** on any single card/row (or **`← Copy All to A` / `Copy All to B →`** in the toolbar) to apply changes immediately into the open sequence with full **Undo/Redo** support.
  - Switch to **Table** view for compact scanning, or click **Merge Three Files...** for base/ours/theirs conflict resolution.

---

## 6. Live MCP Server & Inline `+` / `−` / `~` AI Agent Review

STAF Sequencer ships a built-in localhost **Model Context Protocol (MCP)** server (`http://127.0.0.1:50490/mcp`) so **Antigravity**, **GitHub Copilot**, **Cursor**, or **Claude Code** can inspect and edit open sequences in real time.

### Starting the Bridge
1. Click **`MCP OFF`** in the bottom-right status bar (or **Tools > MCP Server (AI Agent Bridge)...**).
2. Configure the port (default `50490`), optional **Bearer Token**, and whether `staf_run_sequence` is allowed (**off by default**).
3. Click **Start MCP Server** and copy the client snippet for your agent:

**Antigravity / Cursor:**
```json
{
  "mcpServers": {
    "staf-sequencer": {
      "url": "http://127.0.0.1:50490/mcp"
    }
  }
}
```

**VS Code / GitHub Copilot (`.vscode/mcp.json`):**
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

**Claude Code CLI:**
```bash
claude mcp add --transport http staf-sequencer http://127.0.0.1:50490/mcp
```

### Reviewing Changes (`+` / `−` / `~`)
Every edit made via MCP appears immediately inside the Steps Grid with VS Code-style controls:
- **Green `+` row:** newly added step — click **`✓`** to keep or **`✕`** to remove.
- **Amber `~` row:** modified step with inline delta summary (e.g. `Limits.Low: 4.5 → 4.8`) — click **`✓`** to keep or **`✕`** to revert to the exact original state.
- **Red `−` ghost row:** deleted step shown at its original position with strikethrough — click **`✓`** to confirm deletion or **`✕`** to restore.
- **Top Review Bar:** shows `+N ~M −K` counts, variable chips with **`✓`/`✕`**, and bulk **`✓ Accept All` / `✕ Reject All`**.

### Available MCP Tools (10)
`staf_list_open_files` · `staf_read_sequence` · `staf_get_step` · `staf_list_step_types` · `staf_add_step` · `staf_update_step` · `staf_delete_step` · `staf_set_variable` · `staf_list_pending_changes` · `staf_run_sequence`

---

## 7. Plug-Ins, Feature Calls & Reference Framework

- **Feature Calls (`Tools > Feature Calls...`):** Reusable HAL, Automotive, and MES calls exposed directly in the Insertion Palette, persisted in `<userData>/feature-calls.json`, and shareable as `.featurecalls.json` packs.
- **Plug-In Creator (`Tools > Create Plug-In...`):** Scaffolds Result / MES `.seq` plug-ins, `.NET 8` HAL drivers, typed Python HAL drivers, and Feature Call Packs in seconds.
- **Reference Test Framework (`File > New > Framework Project...`):** Creates a 2-tier `01_Library/` + `02_Projects/<Project>/` layout with `Station.tsenv`, HAL drivers, MES plug-in, and runnable `MainTest.seq`.

---

## 8. Production Floor & Updates

- **Production Operator UI** (`--oi=production`): Live FPY, Final Yield, Pass/Fail/Error, configurable shift schedules, barcode scan-to-test, station task recipes, and progress bar.
- **Visual UI Builder** (`Tools > Operator Interface Builder...`): Build custom operator screens (`--oi=custom`).
- **Portable Test Distribution** (`Tools > Build Portable Test Distribution...`): Package sequences, models, data folder, SHA-256 manifest, and launchers into one folder.
- **SPC & Yield Analytics**, **Time-Travel Trace Replay**, and **Web Station Monitor** (`127.0.0.1:50480`).
- **In-App GitHub Update Center** (`Help > Check for Updates...`): Opt-in updates straight from `cophitho/staf-sequencer/releases/latest` (never downloads or installs without your click).

---

## Keyboard Shortcuts

| Action | Shortcut |
|---|---|
| Expression IntelliSense | `Ctrl+Space` (auto on `.` or 2+ chars) |
| Quick Drop | `Ctrl+K` / `Cmd+K` |
| Open File | `Ctrl+O` / `Cmd+O` |
| Save | `Ctrl+S` / `Cmd+S` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` |
| Rename Step | `F2` |
