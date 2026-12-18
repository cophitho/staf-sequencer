# Example sequences

All examples run as-is without bench hardware (simulated instruments or deterministic simulated checks).
Open them from the Start screen ("Open an example"), via **Help > Find Examples...**, or with **File > Open**.
The app copies an example (plus companion model/plug-in `.seq` files) to `Documents/STAF Sequencer/Examples` the first time, so your edits never touch the original.

| File | Process Model | What it shows |
|---|---|---|
| `Sequential_Model_Demo.seq` | `SequentialModel.seq` | Modular 4-stage test (`Power Rail Check`, `ADC Calibration` For-loop, `Comms Loopback`, `Final Verdict`) with `SequenceFileLoad`, `PreMainSequence`, and `PostMainSequence` callbacks. |
| `Parallel_Model_Demo.seq` | `ParallelModel.seq` | Multi-socket parallel demo (`NumTestSockets = 2` via `ModelOptions` callback) running per-socket Setup/Main/Cleanup modules, voltage sweep loops, and `RunState.TestSockets.MyIndex` isolation. |
| `Batch_Model_Demo.seq` | `BatchModel.seq` | Synchronized multi-socket batch test demo (`NumTestSockets = 2` via `ModelOptions`), `PreBatchLoop`/`PostBatchLoop` callbacks, and 3 modular batch stages. |
| `Result_Processing_Demo.seq` | `SequentialModel.seq` | Rich Numeric/String/Pass-Fail/For-loop results with Engine & Model callbacks (`SequenceFilePreStep`, `SequenceFilePostStep`, `ModelPluginOptions`, `ModelPluginConfiguration`). |
| `Custom_Result_Plugin_Demo.seq` | Plug-in (`.seq`) | Working custom Result Processing plug-in implementing `Model Plugin - Begin / UUT Start / OnTheFly Step Results / UUT Done / Post UUT / End`. |
| `Custom_ProcessModel_Demo.seq` | Process Model | Custom process model defining `Burn-In Qualification`, `Calibration Pass`, `Single Pass`, and `Configure Burn-In Limits` entry points plus `PreBurnIn`/`PostBurnIn` callbacks. |
| `Custom_Model_Client_Demo.seq` | `Custom_ProcessModel_Demo.seq` | Client sequence overriding `PreBurnIn`/`PostBurnIn` callbacks — run via **Execute > Burn-In Qualification**. |
| `PowerBoard_Test.seq` | Station model | A board bring-up test on simulated instruments (`SIM::PSU`, `SIM::DMM`): power on, rail checks with Numeric Limit Tests, a subsequence call, instrument error checks, power off. Input Current fails on purpose (no load). |
| `LDO_Characterization.seq` | Station model | Nested For loops sweeping Vin and load current, a MeasureVout sequence call, Statements logging each point, and limit tests for quiescent current, Vout, line and load regulation. |
| `Mixed_32bit_64bit_DLL_Demo.seq` | `SequentialModel.seq` | Executes **32-bit (x86) and 64-bit (x64)** native C/C++ DLLs and **32-bit/64-bit .NET 8 + 32-bit .NET Framework 4.8** assemblies (`examples/dlls/staf-sim-dut/prebuilt/`) side-by-side inside a single 64-bit STAF Sequencer instance. |

Simulated instrument values are labelled Simulated in the Execution window and the report. The load current in the LDO
example is swept and logged but not applied: the simulator has no electronic load.
