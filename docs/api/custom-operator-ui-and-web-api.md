# Custom Operator UI, Web Monitor & Extensions

This guide documents the desktop renderer IPC bridge (`window.sq.*`), Visual UI Builder profiles, the built-in Live Web Station Monitor REST/SSE API, Portable Test Distribution bundles, and Process Model / Result Plug-in contracts.

---

## 1. Electron Preload API (`window.sq.*`)

Custom React / Electron Operator Interfaces run inside STAF Sequencer with the typed bridge defined in [`src/preload/index.ts`](../../src/preload/index.ts):

| Namespace | Source | Capabilities |
|---|---|---|
| `window.sq.app` | `src/preload/index.ts` | `version()`, `checkForUpdates()`, `platform` |
| `window.sq.station` | `src/preload/station.ts` | Files, executions, prompts, metrics, tasks, UI profiles, SPC, time-travel traces, portable distributions, web monitor, `onEvent(cb)` |
| `window.sq.doc` | `src/preload/doc.ts` | Open sequence document inspection and editing operations |
| `window.sq.files` | `src/preload/files.ts` | Load/save/browse `.seq` files and workspace metadata |
| `window.sq.engine` | `src/preload/engine.ts` | Engine controls and settings |
| `window.sq.results` / `run` | `src/preload/results.ts` | Live execution results, reports, and database/report config |
| `window.sq.users` | `src/preload/users.ts` | Login, logout, privileges, User Manager configuration |
| `window.sq.tools` | `src/preload/tools.ts` | Analyzer, diff, deploy, converters, external tool triggers |
| `window.sq.editor` | `src/preload/editor.ts` | Step settings, callbacks, adapter configuration |
| `window.sq.shell` | `src/preload/shell.ts` | Window lifecycle, dialogs, shell helpers |

### Key `window.sq.station` methods
- **Execution lifecycle:** `openFile(path)`, `closeFile(fileId)`, `fileInfo(fileId, seq?)`, `start(req)`, `control(id, action)`, `answer(dialogId, value)`, `executions()`, `closeExecution(id)`
- **Production metrics:** `metricsGet(taskId?)`, `metricsReset(taskId?)`, `metricsExportCsv(taskId?)`
- **Station tasks:** `tasksList()`, `tasksSave(task)`, `tasksDelete(id)`, `taskActivate(id)`
- **Visual UI profiles:** `uiProfilesList()`, `uiProfileSave(profile)`, `uiProfileDelete(id)`, `uiProfileExportProject(id)`
- **SPC & Trace Diff:** `spcGet(filter?)`, `spcReset()`, `spcExportCsv(filter?)`, `tracesList()`, `traceGet(id)`, `traceSetGolden(id, golden)`, `traceDiff(goldenId, targetId)`, `traceExport(id)`, `traceImport()`
- **Portable Distribution:** `distBuild(req)`, `distVerify(distDir)`, `distLaunch(distDir, mode)`
- **Web Station Monitor:** `webMonitorStatus()`, `webMonitorStart(opts)`, `webMonitorStop()`
- **Events:** `const unsubscribe = window.sq.station.onEvent((msg) => { ... })`

---

## 2. Custom Operator UI Profiles (`ui-profiles.json`)

Launch any saved profile directly in production or kiosk mode:

```powershell
STAF-Sequencer.exe --oi=custom --ui-profile=<profile-id>
```

Profiles live in `<Config>/ui-profiles.json` and compose up to 12 live widget kinds bound directly to `StationCore` (KPI bar, FPY, Pass/Fail/Total/Lot, live progress bars per execution & per socket, station task selector, barcode scanner input, entry point buttons, recent UUT table, configuration summary, etc.).

---

## 3. Live Web Station Monitor API (HTTP + SSE)

Built into [`src/main/web-monitor.ts`](../../src/main/web-monitor.ts) with zero external dependencies.

- **Default bind:** `http://127.0.0.1:50480` (enable `allowLan: true` to bind `0.0.0.0` for shop-floor tablets/browsers).
- **Remote control:** Disabled by default. When `allowControl: true` is passed to `webMonitorStart()`, a random hex token is generated and required in the `X-STAF-Token` HTTP header.

### Endpoints

| Method & Path | Auth | Response | Description |
|---|---|---|---|
| `GET /` | None | `text/html` | Built-in live dashboard UI |
| `GET /api/snapshot` | None | `application/json` | Full station snapshot: KPIs, FPY, active executions, per-socket yield, SPC drift alerts, Pareto, recent UUTs |
| `GET /api/events` | None | `text/event-stream` | SSE stream: sends initial `{ type: "snapshot", data }` followed by `{ type: "event", kind, seq }` plus `: ping` keepalives every 15 s |
| `POST /api/control` | `X-STAF-Token` | `application/json` | Body: `{"executionId": "<id or null>", "action": "break" \| "resume" \| "terminate" \| "abort"}` |

### Example: Subscribe & Abort from `curl`

```bash
# Poll current station snapshot
curl http://127.0.0.1:50480/api/snapshot

# Stream live station events
curl -N http://127.0.0.1:50480/api/events

# Terminate an execution (when allowControl is enabled)
curl -X POST http://127.0.0.1:50480/api/control \
  -H "Content-Type: application/json" \
  -H "X-STAF-Token: <token>" \
  -d '{"executionId":"exec-1","action":"terminate"}'
```

---

## 4. Portable Test Distribution Bundles

`distBuild(req)` packages a self-contained station folder with:
- Main `.seq` file, dependencies, process model, and code modules (including 32-bit/64-bit DLLs)
- `staf-dist.json` manifest with SHA-256 checksums for every packaged artifact (verified via `distVerify(distDir)`)
- Launcher scripts (`launch.bat` on Windows, `launch.sh` on macOS/Linux) for running in editor or production operator mode from that folder.

---

## 5. Process Model & Result Plug-in `.seq` Contract

Process models live under `models/` and follow NI TestStand-compatible metadata:

- **`RTS.Type` values:** `0` = Normal, `1` = Model Entry Point (e.g. `Test UUTs`, `Single Pass`), `3` = Configuration Entry Point, `5` = Model Callback, `7` = Engine Callback.
- **`ModelOption` values:** `0` = No Model, `1` = Require Specific Model, `2` = Use Station Model.
- **Included clean-room models:** `SequentialModel.seq`, `ParallelModel.seq`, `BatchModel.seq`, and result-processing plug-in sequences (`models/ResultProcessing/`).
- **Custom result plug-ins:** Any `.seq` implementing result plug-in callbacks (`ModelPlugin - UUT Start`, `ModelPlugin - UUT Done`, `ModelPlugin - Batch Start`, `ModelPlugin - Batch Done`, etc.) runs inside the engine with full access to step results and measurements.
