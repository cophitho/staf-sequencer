# STAF Reference Test Framework — SampleECU

A clean-room, open-source 2-tier manufacturing test framework built for **STAF Sequencer**.

## Folder Architecture
```text
01_Library/
  01_HAL/         Reusable hardware abstraction drivers (PSU, DMM) + DeviceConfig.json
  02_Plugins/     Custom Result / MES .seq plug-in (STAF_MES_TestRun_Plugin.seq)
  03_Public/      Shared FeatureCalls.json pack for the Insertion Palette
  04_OperatorUI/  Production OI profile & starter StationTasks.json
02_Projects/SampleECU/
  Station.tsenv   Isolated station environment referencing 01_Library
  Config/         SearchDirectories.json
  Sequences/      MainTest.seq (runs out of the box on SIM:: hardware)
```

## Quick Start
1. Open `02_Projects/SampleECU/Sequences/MainTest.seq` in **STAF Sequencer**.
2. Click **Single Pass** or **Run Sequence** — all steps run cleanly on `SIM::` simulation.
3. To connect real hardware, edit `01_Library/01_HAL/DeviceConfig.json` (e.g. `NIXNET::CAN1`, `PCAN::USBBUS1`, `VectorXL::0`, or VISA addresses).
4. To add a new product project, clone `02_Projects/SampleECU` or run **File > New > Framework Project...**.
