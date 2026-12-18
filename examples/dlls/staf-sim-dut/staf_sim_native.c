#include "staf_sim_native.h"
#include <stdio.h>
#include <string.h>

EXPORT int32_t __cdecl SimDut_GetBitness(void) {
    return (int32_t)(sizeof(void *) * 8);
}

EXPORT double __cdecl SimDut_MeasureRailVoltage(int32_t railIndex, double loadAmps) {
    double nominal = 0.0;
    switch (railIndex) {
        case 0: nominal = 3.3; break;
        case 1: nominal = 5.0; break;
        case 2: nominal = 12.0; break;
        default: nominal = 1.8; break;
    }
    return nominal - (loadAmps * 0.015);
}

EXPORT double __cdecl SimDut_CalculateEfficiency(double vIn, double iIn, double vOut, double iOut) {
    double pIn = vIn * iIn;
    double pOut = vOut * iOut;
    if (pIn <= 0.0) return 0.0;
    return (pOut / pIn) * 100.0;
}

EXPORT int32_t __cdecl SimDut_MeasureTempAndStatus(double ambientC, double powerW, double *tempOutC, int32_t *overTempOut) {
    double temp = ambientC + (powerW * 4.2);
    if (tempOutC != NULL) {
        *tempOutC = temp;
    }
    if (overTempOut != NULL) {
        *overTempOut = (temp > 85.0) ? 1 : 0;
    }
    return 0;
}

EXPORT int32_t __cdecl SimDut_FormatCalibrationTag(const char *serial, int32_t bitness, char *outBuf, int32_t bufLen) {
    if (outBuf == NULL || bufLen <= 0) return -1;
    const char *s = (serial != NULL && serial[0] != '\0') ? serial : "UNKNOWN";
    int n = snprintf(outBuf, (size_t)bufLen, "CAL-%s-x%d", s, (int)bitness);
    if (n < 0) return -1;
    if (n >= bufLen) {
        outBuf[bufLen - 1] = '\0';
        return bufLen - 1;
    }
    return n;
}

EXPORT int32_t __cdecl SimDut_AnalyzeWaveform(const double *samples, int32_t count, double *meanOut, double *peakToPeakOut) {
    if (samples == NULL || count <= 0) return -1;
    double sum = 0.0;
    double minV = samples[0];
    double maxV = samples[0];
    for (int32_t i = 0; i < count; i++) {
        double v = samples[i];
        sum += v;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
    }
    if (meanOut != NULL) *meanOut = sum / (double)count;
    if (peakToPeakOut != NULL) *peakToPeakOut = maxV - minV;
    return 0;
}
