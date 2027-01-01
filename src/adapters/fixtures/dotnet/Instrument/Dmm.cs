using System;
using System.Collections.Generic;
using TestSequencer.ApiShim;

namespace Fixtures
{
    public struct Point
    {
        public double X;
        public double Y;
        public string Label;
    }

    public class UdsRequest
    {
        public int ServiceId { get; set; }
        public string Name { get; set; } = "";
        public byte[] Data { get; set; } = Array.Empty<byte>();
    }

    public class UdsResponse
    {
        public int StatusCode { get; set; }
        public string Message { get; set; } = "";
        public byte[] Payload { get; set; } = Array.Empty<byte>();
        public string[] Tags { get; set; } = Array.Empty<string>();
        public Point Meta;
    }

    public enum Range { Low = 1, Mid = 10, High = 100 }

    [Flags]
    public enum Channels { None = 0, A = 1, B = 2, C = 4 }

    public class Dmm
    {
        public string Serial { get; set; }
        public int Reads;
        public static string Vendor = "TestFlow";
        public Range CurrentRange { get; set; } = Range.Mid;

        public Dmm(string serial) { Serial = serial; }
        public Dmm() : this("none") { }

        public double Read() { Reads++; return 1.25 * Reads; }

        public void Measure(out double value, ref int count) { count++; value = 3.5 * count; }

        public static double Scale(double x, double gain) => x * gain;
        public static int Scale(int x, int gain) => x * gain + 1000;

        public static string Join(string[] parts) => string.Join(",", parts);
        public static int[] Squares(int n) { var r = new int[n]; for (int i = 0; i < n; i++) r[i] = i * i; return r; }
        public static double[,] Grid() => new double[,] { { 1, 2, 3 }, { 4, 5, 6 } };
        public static double Sum2D(double[,] g) { double s = 0; foreach (var v in g) s += v; return s; }
        public static long Big() => (1L << 62) + 1;

        public static Point Mid(Point a, Point b) => new Point { X = (a.X + b.X) / 2, Y = (a.Y + b.Y) / 2, Label = a.Label + "|" + b.Label };
        public static void Nudge(ref Point p) { p.X += 1; p.Y += 1; }
        public static int RangeValue(Range r) => (int)r;

        public static double Total(Dictionary<string, double> d) { double s = 0; foreach (var v in d.Values) s += v; return s; }

        public static UdsResponse ExecuteUds(UdsRequest req) => new UdsResponse
        {
            StatusCode = req.ServiceId + 0x40,
            Message = "OK:" + req.Name,
            Payload = req.Data.Length > 0 ? req.Data : new byte[] { 0x62, 0xF1, 0x90 },
            Tags = new[] { "uds", "ok" },
            Meta = new Point { X = req.ServiceId, Y = req.Data.Length, Label = req.Name }
        };

        public static Dictionary<string, string> GetDtcMap() => new Dictionary<string, string>
        {
            ["P0100"] = "MAF Sensor",
            ["U0100"] = "Lost Comm ECM",
        };

        public static string LookupCode(Dictionary<string, string> map, string code)
            => map.TryGetValue(code, out var v) ? v : "UNKNOWN";

        public static Dictionary<int, string> EchoIntDict(Dictionary<int, string> map) => map;

        public void Fail() => throw new InvalidOperationException("relay stuck");

        public static void Hang() { while (true) System.Threading.Thread.Sleep(50); }

        public static string Chatty() { Console.WriteLine("this goes to stderr"); return "ok"; }

        /// <summary>Task 39: a module that uses the TestStand API through the sequence context.</summary>
        public static bool UseContext(SequenceContext seqContext, double gain)
        {
            var po = seqContext.AsPropertyObject();
            var v = po.GetValNumber("Locals.Input", 0);
            po.SetValNumber("Locals.Output", 0, v * gain);
            seqContext.SetValString("Locals.Label", 0, "gain " + gain);
            seqContext.SetValBoolean("Locals.Created", PropertyOptions.PropOption_InsertIfMissing, true);
            return po.Exists("Locals.Output", 0) && !po.Exists("Locals.Nope", 0);
        }
    }
}
