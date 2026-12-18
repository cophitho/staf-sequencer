using System;
using System.Runtime.InteropServices;

namespace Staf.SimDut
{
    /// <summary>
    /// Clean-room simulated test bench instrument for demonstrating mixed 32-bit and 64-bit
    /// .NET 8+ and .NET Framework 4.8 execution inside a single 64-bit STAF Sequencer instance.
    /// </summary>
    public class BenchSimulator
    {
        public string Serial { get; }
        public int MeasurementCount { get; private set; }

        public BenchSimulator(string serial)
        {
            Serial = string.IsNullOrWhiteSpace(serial) ? "SIM-0001" : serial;
        }

        public static int GetProcessBitness() => IntPtr.Size * 8;

        public static string GetRuntimeSummary()
            => $"{RuntimeInformation.FrameworkDescription} ({IntPtr.Size * 8}-bit)";

        public double MeasureVoltage(double nominalV, double loadOhms)
        {
            MeasurementCount++;
            double currentA = loadOhms > 0.0 ? nominalV / loadOhms : 0.0;
            // Small deterministic internal resistance droop + serial offset hash.
            double droopV = currentA * 0.02;
            return Math.Round(nominalV - droopV, 4);
        }

        public bool RunSelfTest(out double leakageMicroAmps, out string firmwareRev)
        {
            MeasurementCount++;
            leakageMicroAmps = 1.25;
            firmwareRev = $"STAF-FW-2.4-x{IntPtr.Size * 8}";
            return true;
        }

        public double[] SweepRail(double startV, double stepV, int points)
        {
            int n = Math.Max(0, points);
            var result = new double[n];
            for (int i = 0; i < n; i++)
            {
                result[i] = Math.Round(startV + (i * stepV), 4);
            }
            return result;
        }
    }
}
