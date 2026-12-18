/* Clean-room simulation DUT native library for STAF Sequencer (x86 and x64).
 * Demonstrates mixed 32-bit and 64-bit DLL execution from a single 64-bit host. */
#ifndef STAF_SIM_NATIVE_H
#define STAF_SIM_NATIVE_H

#include <stdint.h>

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#define __cdecl
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Returns 32 when compiled for x86, 64 when compiled for x64. */
EXPORT int32_t __cdecl SimDut_GetBitness(void);

/* Returns simulated rail voltage under load (rail 0 = 3.3V, 1 = 5.0V, 2 = 12.0V). */
EXPORT double __cdecl SimDut_MeasureRailVoltage(int32_t railIndex, double loadAmps);

/* Returns efficiency percentage (0..100) from input/output voltage and current. */
EXPORT double __cdecl SimDut_CalculateEfficiency(double vIn, double iIn, double vOut, double iOut);

/* Computes simulated board temperature and over-temperature flag (> 85.0 C). */
EXPORT int32_t __cdecl SimDut_MeasureTempAndStatus(double ambientC, double powerW, double *tempOutC, int32_t *overTempOut);

/* Formats a calibration tag "CAL-<serial>-x<bitness>" into outBuf. Returns string length. */
EXPORT int32_t __cdecl SimDut_FormatCalibrationTag(const char *serial, int32_t bitness, char *outBuf, int32_t bufLen);

/* Computes mean and peak-to-peak amplitude of a double waveform array. */
EXPORT int32_t __cdecl SimDut_AnalyzeWaveform(const double *samples, int32_t count, double *meanOut, double *peakToPeakOut);

#ifdef __cplusplus
}
#endif

#endif
