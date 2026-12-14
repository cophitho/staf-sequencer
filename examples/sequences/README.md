# Example sequences

Both run as-is on the simulated instruments (`SIM::PSU`, `SIM::DMM`), so no bench is needed.
Open them from the Start screen ("Open an example"), or with File > Open. The app copies an example
to `Documents/Test Sequencer/Examples` the first time, so your edits never touch the original.

| File | What it shows |
|---|---|
| `PowerBoard_Test.seq` | A board bring-up test: power on, rail checks with Numeric Limit Tests, a subsequence call, instrument error checks, power off. Input Current fails on purpose (the simulated supply has no load). |
| `LDO_Characterization.seq` | Built by the TestFlow Agent from one request: nested For loops sweeping Vin and load current, a MeasureVout sequence call, Statements logging each point, and limit tests for quiescent current, Vout, line and load regulation. |

Simulated values are labelled Simulated in the Execution window and the report. The load current in the LDO
example is swept and logged but not applied: the simulator has no electronic load.
