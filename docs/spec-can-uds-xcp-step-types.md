# Spec: CAN / UDS / XCP Step Types for STAF Sequencer

Status: Approved for publication by Alejandro on 2026-12-30 — design spec, implementation pending.
Date: 2026-12-30. Differentiator: automotive diagnostics inside the sequencer, reusing STAF ComLIB/X-Core concepts, not cloning TestStand.

## 1. Goal / MVP scope

First-class step types so an automotive sequence needs no custom DLL for the 80% case:
connect a CAN interface, wait/check signals (DBC), read/write DTCs and DIDs (UDS),
measure/calibrate variables (XCP), and flash (UDS, simulated first).

MVP (v1, simulated + one real backend):
1. `STAF_CanConnect` / session step (open/close, channel, bitrate, CAN FD toggle)
2. `STAF_CanSignalCheck` — wait for DBC signal ==/in-range with timeout, numeric limit test result
3. `STAF_UdsReadDtc` / `STAF_UdsClearDtc` (0x19 / 0x14), DTC list to result + variable
4. `STAF_UdsReadDid` / `STAF_UdsWriteDid` (0x22 / 0x2E), hex + decoded value
5. `STAF_XcpMeasure` — read A2L variable(s), limit check; `STAF_XcpCalibrate` write (guarded)
6. Simulated ECU backend (deterministic, CI-testable) + PEAK PCAN backend via existing host
   process model. Vector/Kvaser = v2 behind same interface.
Out of MVP: flashing real ECU (v2, after safety review), SOME/IP, DoIP (interface reserved).

## 2. Architecture

```
Renderer Step Settings (guided editors, like ScpiModuleEditor)
        |  extra.* config (JSON in step)
Engine step action (src/engine/steps/can-uds-xcp.ts)
        |  CanSessionManager (per-execution, keyed by session name)
Adapter host process (src/adapters/can.ts -> hosts/can-host, .NET)
        |  ICanBackend: Simulated | Peak | (Vector|Kvaser v2)
STAF ComLIB concepts reused: CommunicationManager session lifecycle,
DualKey security access, ISO-TP transport, UDS service layer, XCP DAQ/polling.
```
Rules: no vendor DLLs redistributed (client supplies drivers/licenses, same as X-Core NOTICE);
no telemetry; all traffic local; simulated backend is default in examples/CI.

## 3. Interfaces (TypeScript, engine side)

```ts
interface CanSessionConfig { name: string; backend: 'simulated'|'peak';
  channel: string; bitrate: number; fd: boolean; dataBitrate?: number;
  dbcPath?: string; a2lPath?: string; }
interface UdsTarget { txId: number; rxId: number; extended?: boolean;
  securityLevel?: number; } // DualKey seed/key via ComLIB concept, key never in .seq
type StepResult = { status: 'Passed'|'Failed'|'Error'; value?: number|string;
  dtcs?: string[]; rawHex?: string; elapsedMs: number; }
```
Step `extra` fields mirror Step Settings UI 1:1 (guided picker pattern from 0.3.2):
signal picker from parsed DBC, DID/DTC presets, A2L variable picker, timeout, limits.

## 4. Safety / station rules
- Write/flash/calibrate steps require privilege check + explicit `allowWrite` station option.
- Security access keys never stored in sequence files; loaded from station config/env.
- Every step has timeout + abort; Abort closes session, no orphan host process (taskkill tree).
- Result records raw hex + decoded value for traceability (report + database).

## 5. Tests
- Unit: DBC/A2L parsers (synthetic demo.dbc/demo.a2l from clean X-Core), ISO-TP segmentation,
  UDS negative responses (NRC), DTC decode, limit evaluation.
- Integration: simulated ECU end-to-end sequence (connect → signal check → read DTC →
  clear → read DID → XCP measure) in CI on windows-latest + ubuntu.
- Hardware smoke (manual, Alejandro bench): PEAK channel, real ECU, documented checklist.

## 6. Milestones
M1 simulated backend + 6 step types + editors (2-3 wks part-time) -> demo sequence + video.
M2 PEAK backend + bench validation. M3 Vector/Kvaser + UDS flashing (safety review first).
Ship as headline feature for SignPath visibility (automotive angle for LinkedIn/dev.to).
