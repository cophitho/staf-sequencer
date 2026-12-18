# STAF Sequencer Mixed 32-bit / 64-bit Simulation DLLs

Clean-room sample libraries demonstrating that a **single 64-bit STAF Sequencer** instance can load and execute both **32-bit (x86)** and **64-bit (x64)** native C/C++ DLLs and .NET assemblies side-by-side in the same sequence — without maintaining separate 32-bit and 64-bit sequencer installations.

## Prebuilt Artifacts (`prebuilt/`)

| File | Kind | Target | Runtime Host |
|---|---|---|---|
| `prebuilt/x86/StafSimNative_x86.dll` | Native C/C++ (`__cdecl`) | **x86 (32-bit)** | Out-of-process x86 native bridge (`bin-fx-x86 --native` or x86 Node) |
| `prebuilt/x64/StafSimNative_x64.dll` | Native C/C++ (`__cdecl`) | **x64 (64-bit)** | Out-of-process x64 native host (`koffi`) |
| `prebuilt/x86/StafSimDotNet_x86.dll` | .NET 8 Class Library | **x86 (32-bit)** | `dotnet.exe` (x86) running `TestSequencer.DotNetHost.dll` |
| `prebuilt/x64/StafSimDotNet_x64.dll` | .NET 8 Class Library | **x64 (64-bit)** | `dotnet.exe` (x64) running `TestSequencer.DotNetHost.dll` |
| `prebuilt/net48-x86/StafSimDotNetFx_x86.dll` | .NET Framework 4.8 | **x86 (32-bit)** | `bin-fx-x86\publish\TestSequencer.DotNetHost.exe` |

## Exported Native C Functions (`staf_sim_native.h`)

- `int32_t SimDut_GetBitness(void)` — returns `32` in the x86 DLL and `64` in the x64 DLL.
- `double SimDut_MeasureRailVoltage(int32_t railIndex, double loadAmps)` — rail 0 = `3.3 V`, rail 1 = `5.0 V`, rail 2 = `12.0 V`, droop = `0.015 V/A`.
- `double SimDut_CalculateEfficiency(double vIn, double iIn, double vOut, double iOut)` — efficiency percentage.
- `int32_t SimDut_MeasureTempAndStatus(double ambientC, double powerW, double *tempOutC, int32_t *overTempOut)` — `out` double + `out` int flag (`> 85 °C`).
- `int32_t SimDut_FormatCalibrationTag(const char *serial, int32_t bitness, char *outBuf, int32_t bufLen)` — fills output string buffer with `CAL-<serial>-x<bitness>`.
- `int32_t SimDut_AnalyzeWaveform(const double *samples, int32_t count, double *meanOut, double *peakToPeakOut)` — input array + `out` statistics.

## .NET Class (`Staf.SimDut.BenchSimulator`)

- `static int GetProcessBitness()` — returns `32` or `64` (`IntPtr.Size * 8`).
- `static string GetRuntimeSummary()` — framework description + bitness.
- `BenchSimulator(string serial)` — stateful object kept in a `Reference` handle.
- `double MeasureVoltage(double nominalV, double loadOhms)`
- `bool RunSelfTest(out double leakageMicroAmps, out string firmwareRev)`
- `double[] SweepRail(double startV, double stepV, int points)`

## Rebuilding

On Windows (requires Visual Studio C++ Build Tools and .NET 8+ SDK):

```powershell
node examples/dlls/staf-sim-dut/build.mjs
```

Try it immediately with `examples/sequences/Mixed_32bit_64bit_DLL_Demo.seq`.
