// STAF Sequencer built-in Windows native DLL bridge (--native mode).
// Enables a 64-bit STAF Sequencer process to execute 32-bit (x86) native C/C++ DLLs
// out-of-process with zero extra Node.js installation, using the exact same JSON-RPC
// protocol and tagged wire encoding as hosts/native-host/host.mjs.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection.Emit;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TestSequencer.DotNetHost
{
    internal static class NativeBridge
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryW(string lpLibFileName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FreeLibrary(IntPtr hLibModule);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi, ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr GetProcAddress(IntPtr hModule, string lpProcName);

        private static readonly Dictionary<string, IntPtr> Libs = new Dictionary<string, IntPtr>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, Delegate> CachedInvokers = new Dictionary<string, Delegate>(StringComparer.Ordinal);
        private static readonly Dictionary<string, IntPtr> Handles = new Dictionary<string, IntPtr>(StringComparer.Ordinal);
        private static readonly Dictionary<IntPtr, string> HandleIds = new Dictionary<IntPtr, string>();
        private static int nextHandle = 1;

        public static JsonNode? Handle(string method, JsonObject p)
        {
            switch (method)
            {
                case "call": return Call(p);
                case "unload": return Unload(p["library"]?.ToString() ?? "");
                case "release":
                    foreach (var h in p["handles"] as JsonArray ?? new JsonArray())
                    {
                        var id = h?.ToString() ?? "";
                        if (Handles.TryGetValue(id, out var ptr))
                        {
                            Handles.Remove(id);
                            HandleIds.Remove(ptr);
                        }
                    }
                    return null;
                case "info":
                {
                    var libs = new JsonArray();
                    foreach (var k in Libs.Keys) libs.Add(k);
                    return new JsonObject
                    {
                        ["arch"] = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant(),
                        ["pointerSize"] = IntPtr.Size,
                        ["libraries"] = libs,
                        ["runtime"] = RuntimeInformation.FrameworkDescription,
                    };
                }
                default:
                    throw new InvalidOperationException("Unknown native bridge request: " + method);
            }
        }

        private static string StoreHandle(IntPtr ptr)
        {
            if (HandleIds.TryGetValue(ptr, out var existing)) return existing;
            var id = "ptr:" + (nextHandle++).ToString(CultureInfo.InvariantCulture);
            Handles[id] = ptr;
            HandleIds[ptr] = id;
            return id;
        }

        private static IntPtr LookupHandle(string id)
        {
            if (Handles.TryGetValue(id, out var ptr)) return ptr;
            throw new InvalidOperationException("The object reference " + id + " no longer holds a pointer.");
        }

        private static IntPtr LoadLib(string path)
        {
            if (Libs.TryGetValue(path, out var h)) return h;
            h = LoadLibraryW(path);
            if (h == IntPtr.Zero)
            {
                int err = Marshal.GetLastWin32Error();
                string hint = err == 193 ? " (ERROR_BAD_EXE_FORMAT: DLL bitness mismatch)" : "";
                throw new InvalidOperationException($"LoadLibraryW failed for \"{path}\" with Win32 error {err}{hint}.");
            }
            Libs[path] = h;
            return h;
        }

        private static bool Unload(string path)
        {
            if (!Libs.TryGetValue(path, out var h)) return false;
            Libs.Remove(path);
            var prefix = path + "|";
            foreach (var k in CachedInvokers.Keys.Where(x => x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)).ToList())
                CachedInvokers.Remove(k);
            return FreeLibrary(h);
        }

        private static CallingConvention ParseConvention(string? name) => (name ?? "cdecl").ToLowerInvariant() switch
        {
            "stdcall" => CallingConvention.StdCall,
            "fastcall" => CallingConvention.FastCall,
            "thiscall" => CallingConvention.ThisCall,
            _ => CallingConvention.Cdecl,
        };

        private static Type ClrTypeForAbi(JsonObject t)
        {
            var k = t["k"]?.ToString();
            switch (k)
            {
                case "void": return typeof(void);
                case "string":
                case "ptr":
                case "array":
                    return typeof(IntPtr);
                case "prim":
                    return (t["t"]?.ToString() ?? "") switch
                    {
                        "bool" => typeof(byte),
                        "int8" => typeof(sbyte),
                        "char" => typeof(sbyte),
                        "uint8" => typeof(byte),
                        "int16" => typeof(short),
                        "uint16" => typeof(ushort),
                        "int32" => typeof(int),
                        "uint32" => typeof(uint),
                        "long" => typeof(int),    // Windows LLP64: C long is 32-bit on both x86 and x64
                        "ulong" => typeof(uint),
                        "int64" => typeof(long),
                        "uint64" => typeof(ulong),
                        "float" => typeof(float),
                        "double" => typeof(double),
                        "intptr" => typeof(IntPtr),
                        "uintptr" => typeof(UIntPtr),
                        "size_t" => typeof(UIntPtr),
                        var other => throw new NotSupportedException("Unsupported primitive C type: " + other),
                    };
                default:
                    throw new NotSupportedException($"Unsupported C ABI type in native bridge: {t.ToJsonString()}");
            }
        }

        private static int PrimSize(string p) => p switch
        {
            "bool" or "int8" or "char" or "uint8" => 1,
            "int16" or "uint16" => 2,
            "int32" or "uint32" or "long" or "ulong" or "float" => 4,
            "int64" or "uint64" or "double" => 8,
            "intptr" or "uintptr" or "size_t" => IntPtr.Size,
            _ => throw new NotSupportedException("Unknown primitive C type: " + p),
        };

        private static (int Size, int Align) TypeLayout(JsonObject t, int defaultPack)
        {
            var k = t["k"]?.ToString();
            switch (k)
            {
                case "prim":
                {
                    var sz = PrimSize(t["t"]?.ToString() ?? "");
                    return (sz, sz);
                }
                case "ptr":
                case "string":
                    return (IntPtr.Size, IntPtr.Size);
                case "array":
                {
                    var of = t["of"] as JsonObject ?? throw new InvalidOperationException("Array missing element type.");
                    var len = t["len"]?.GetValue<int>() ?? 0;
                    var (esz, eal) = TypeLayout(of, defaultPack);
                    return (esz * len, eal);
                }
                case "struct":
                {
                    var pack = t["pack"] != null ? t["pack"]!.GetValue<int>() : defaultPack;
                    if (pack <= 0) pack = 8;
                    int offset = 0, maxAlign = 1;
                    foreach (var fn in t["fields"] as JsonArray ?? new JsonArray())
                    {
                        var f = fn!.AsObject();
                        var (fsz, fal) = TypeLayout(f["type"]!.AsObject(), defaultPack);
                        int a = Math.Min(pack, fal);
                        if (a > 1)
                        {
                            int rem = offset % a;
                            if (rem != 0) offset += a - rem;
                        }
                        offset += fsz;
                        if (a > maxAlign) maxAlign = a;
                    }
                    if (maxAlign > 1)
                    {
                        int rem = offset % maxAlign;
                        if (rem != 0) offset += maxAlign - rem;
                    }
                    return (offset, maxAlign);
                }
                default:
                    throw new NotSupportedException("Cannot compute layout for C type: " + k);
            }
        }

        private static object? FromWireVal(JsonNode? node)
        {
            if (node == null) return null;
            if (node is JsonValue jv)
            {
                if (jv.TryGetValue<bool>(out var b)) return b;
                if (jv.TryGetValue<string>(out var s)) return s;
                if (jv.TryGetValue<double>(out var d)) return d;
                return jv.ToString();
            }
            if (node is JsonArray ja)
            {
                var list = new List<object?>();
                foreach (var item in ja) list.Add(FromWireVal(item));
                return list;
            }
            if (node is JsonObject jo)
            {
                if (jo["$i64"] != null) return long.Parse(jo["$i64"]!.ToString(), CultureInfo.InvariantCulture);
                if (jo["$u64"] != null) return ulong.Parse(jo["$u64"]!.ToString(), CultureInfo.InvariantCulture);
                if (jo["$f"] != null)
                {
                    return jo["$f"]!.ToString() switch
                    {
                        "NaN" => double.NaN,
                        "Infinity" => double.PositiveInfinity,
                        "-Infinity" => double.NegativeInfinity,
                        _ => 0.0,
                    };
                }
                if (jo["$ref"] != null) return LookupHandle(jo["$ref"]!.ToString());
                if (jo["$c"] is JsonObject c)
                {
                    var dict = new Dictionary<string, object?>(StringComparer.Ordinal);
                    foreach (var kv in c) dict[kv.Key] = FromWireVal(kv.Value);
                    return dict;
                }
            }
            return null;
        }

        private static JsonNode? ToWirePrim(string p, object? v)
        {
            if (v == null) return null;
            if (p == "bool") return JsonValue.Create(Convert.ToByte(v, CultureInfo.InvariantCulture) != 0);
            if (p == "int64")
            {
                long l = Convert.ToInt64(v, CultureInfo.InvariantCulture);
                return Math.Abs((double)l) <= 9007199254740991.0 ? JsonValue.Create(l) : new JsonObject { ["$i64"] = l.ToString(CultureInfo.InvariantCulture) };
            }
            if (p == "uint64" || p == "uintptr" || p == "size_t")
            {
                ulong ul = v is UIntPtr up ? up.ToUInt64() : Convert.ToUInt64(v, CultureInfo.InvariantCulture);
                return ul <= 9007199254740991UL ? JsonValue.Create(ul) : new JsonObject { ["$u64"] = ul.ToString(CultureInfo.InvariantCulture) };
            }
            if (p == "intptr")
            {
                long l = v is IntPtr ip ? ip.ToInt64() : Convert.ToInt64(v, CultureInfo.InvariantCulture);
                return Math.Abs((double)l) <= 9007199254740991.0 ? JsonValue.Create(l) : new JsonObject { ["$i64"] = l.ToString(CultureInfo.InvariantCulture) };
            }
            if (p == "float" || p == "double")
            {
                double d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
                if (double.IsNaN(d)) return new JsonObject { ["$f"] = "NaN" };
                if (double.IsInfinity(d)) return new JsonObject { ["$f"] = d > 0 ? "Infinity" : "-Infinity" };
                return JsonValue.Create(d);
            }
            return JsonValue.Create(Convert.ToDouble(v, CultureInfo.InvariantCulture));
        }

        private static object PrimToAbi(string p, object? v)
        {
            if (v == null) v = 0;
            if (v is bool b) v = b ? 1 : 0;
            if (v is string s)
            {
                if (!double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed)) parsed = 0;
                v = parsed;
            }
            return p switch
            {
                "bool" => (byte)(Convert.ToDouble(v, CultureInfo.InvariantCulture) != 0 ? 1 : 0),
                "int8" or "char" => (sbyte)Convert.ToInt64(v, CultureInfo.InvariantCulture),
                "uint8" => (byte)Convert.ToUInt64(v, CultureInfo.InvariantCulture),
                "int16" => (short)Convert.ToInt64(v, CultureInfo.InvariantCulture),
                "uint16" => (ushort)Convert.ToUInt64(v, CultureInfo.InvariantCulture),
                "int32" or "long" => (int)Convert.ToInt64(v, CultureInfo.InvariantCulture),
                "uint32" or "ulong" => (uint)Convert.ToUInt64(v, CultureInfo.InvariantCulture),
                "int64" => v is long lv ? lv : (long)Convert.ToDouble(v, CultureInfo.InvariantCulture),
                "uint64" => v is ulong uv ? uv : (ulong)Math.Max(0, Convert.ToDouble(v, CultureInfo.InvariantCulture)),
                "float" => Convert.ToSingle(v, CultureInfo.InvariantCulture),
                "double" => Convert.ToDouble(v, CultureInfo.InvariantCulture),
                "intptr" => v is IntPtr ip ? ip : new IntPtr(Convert.ToInt64(v, CultureInfo.InvariantCulture)),
                "uintptr" or "size_t" => v is UIntPtr up ? up : new UIntPtr(Convert.ToUInt64(v, CultureInfo.InvariantCulture)),
                _ => throw new NotSupportedException("Unknown primitive C type: " + p),
            };
        }

        private static void WritePrimAt(IntPtr ptr, int offset, string p, object? v)
        {
            switch (p)
            {
                case "bool": Marshal.WriteByte(ptr, offset, (byte)PrimToAbi(p, v)); break;
                case "int8": case "char": Marshal.WriteByte(ptr, offset, unchecked((byte)(sbyte)PrimToAbi(p, v))); break;
                case "uint8": Marshal.WriteByte(ptr, offset, (byte)PrimToAbi(p, v)); break;
                case "int16": Marshal.WriteInt16(ptr, offset, (short)PrimToAbi(p, v)); break;
                case "uint16": Marshal.WriteInt16(ptr, offset, unchecked((short)(ushort)PrimToAbi(p, v))); break;
                case "int32": case "long": Marshal.WriteInt32(ptr, offset, (int)PrimToAbi(p, v)); break;
                case "uint32": case "ulong": Marshal.WriteInt32(ptr, offset, unchecked((int)(uint)PrimToAbi(p, v))); break;
                case "int64": Marshal.WriteInt64(ptr, offset, (long)PrimToAbi(p, v)); break;
                case "uint64": Marshal.WriteInt64(ptr, offset, unchecked((long)(ulong)PrimToAbi(p, v))); break;
                case "float":
                {
                    var bytes = BitConverter.GetBytes((float)PrimToAbi(p, v));
                    Marshal.Copy(bytes, 0, IntPtr.Add(ptr, offset), 4);
                    break;
                }
                case "double":
                    Marshal.WriteInt64(ptr, offset, BitConverter.DoubleToInt64Bits((double)PrimToAbi(p, v)));
                    break;
                case "intptr": Marshal.WriteIntPtr(ptr, offset, (IntPtr)PrimToAbi(p, v)); break;
                case "uintptr": case "size_t":
                    if (IntPtr.Size == 8) Marshal.WriteInt64(ptr, offset, unchecked((long)((UIntPtr)PrimToAbi(p, v)).ToUInt64()));
                    else Marshal.WriteInt32(ptr, offset, unchecked((int)((UIntPtr)PrimToAbi(p, v)).ToUInt32()));
                    break;
            }
        }

        private static object ReadPrimAt(IntPtr ptr, int offset, string p) => p switch
        {
            "bool" => Marshal.ReadByte(ptr, offset),
            "int8" or "char" => unchecked((sbyte)Marshal.ReadByte(ptr, offset)),
            "uint8" => Marshal.ReadByte(ptr, offset),
            "int16" => Marshal.ReadInt16(ptr, offset),
            "uint16" => unchecked((ushort)Marshal.ReadInt16(ptr, offset)),
            "int32" or "long" => Marshal.ReadInt32(ptr, offset),
            "uint32" or "ulong" => unchecked((uint)Marshal.ReadInt32(ptr, offset)),
            "int64" => Marshal.ReadInt64(ptr, offset),
            "uint64" => unchecked((ulong)Marshal.ReadInt64(ptr, offset)),
            "float" => BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(ptr, offset)), 0),
            "double" => BitConverter.Int64BitsToDouble(Marshal.ReadInt64(ptr, offset)),
            "intptr" => Marshal.ReadIntPtr(ptr, offset),
            "uintptr" or "size_t" => IntPtr.Size == 8
                ? new UIntPtr(unchecked((ulong)Marshal.ReadInt64(ptr, offset)))
                : new UIntPtr(unchecked((uint)Marshal.ReadInt32(ptr, offset))),
            _ => throw new NotSupportedException("Unknown primitive C type: " + p),
        };

        private static IntPtr AllocZeroed(int size, List<IntPtr> toFree)
        {
            var buf = Marshal.AllocHGlobal(Math.Max(size, 1));
            for (int i = 0; i < Math.Max(size, 1); i++) Marshal.WriteByte(buf, i, 0);
            toFree.Add(buf);
            return buf;
        }

        private static string DecodeCString(IntPtr ptr, int maxLen, bool wide)
        {
            if (ptr == IntPtr.Zero) return "";
            if (wide)
            {
                var bytes = new List<byte>();
                for (int i = 0; i + 1 < maxLen; i += 2)
                {
                    byte lo = Marshal.ReadByte(ptr, i);
                    byte hi = Marshal.ReadByte(ptr, i + 1);
                    if (lo == 0 && hi == 0) break;
                    bytes.Add(lo);
                    bytes.Add(hi);
                }
                return Encoding.Unicode.GetString(bytes.ToArray());
            }
            var utf8 = new List<byte>();
            for (int i = 0; i < maxLen; i++)
            {
                byte b = Marshal.ReadByte(ptr, i);
                if (b == 0) break;
                utf8.Add(b);
            }
            return Encoding.UTF8.GetString(utf8.ToArray());
        }

        private static void WriteStructAt(IntPtr ptr, int baseOff, JsonObject st, object? value)
        {
            var src = value as Dictionary<string, object?> ?? new Dictionary<string, object?>();
            var srcKeys = src.Keys.ToList();
            var pack = st["pack"] != null ? st["pack"]!.GetValue<int>() : 8;
            if (pack <= 0) pack = 8;
            int offset = 0;
            var fields = st["fields"] as JsonArray ?? new JsonArray();
            for (int idx = 0; idx < fields.Count; idx++)
            {
                var f = fields[idx]!.AsObject();
                var fname = f["name"]!.ToString();
                var ftype = f["type"]!.AsObject();
                var (fsz, fal) = TypeLayout(ftype, 8);
                int a = Math.Min(pack, fal);
                if (a > 1)
                {
                    int rem = offset % a;
                    if (rem != 0) offset += a - rem;
                }
                object? fval = null;
                if (src.TryGetValue(fname, out var exact)) fval = exact;
                else
                {
                    var match = srcKeys.FirstOrDefault(k => string.Equals(k, fname, StringComparison.OrdinalIgnoreCase));
                    if (match != null) fval = src[match];
                    else if (idx < srcKeys.Count) fval = src[srcKeys[idx]];
                }
                WriteFieldAt(ptr, baseOff + offset, ftype, fval);
                offset += fsz;
            }
        }

        private static void WriteFieldAt(IntPtr ptr, int off, JsonObject t, object? val)
        {
            var k = t["k"]?.ToString();
            if (k == "prim") WritePrimAt(ptr, off, t["t"]!.ToString(), val);
            else if (k == "struct") WriteStructAt(ptr, off, t, val);
            else if (k == "array")
            {
                var of = t["of"]!.AsObject();
                var len = t["len"]!.GetValue<int>();
                if (of["k"]?.ToString() == "prim" && of["t"]?.ToString() == "char")
                {
                    var bytes = Encoding.UTF8.GetBytes(val?.ToString() ?? "");
                    int copy = Math.Min(bytes.Length, Math.Max(0, len - 1));
                    for (int i = 0; i < copy; i++) Marshal.WriteByte(ptr, off + i, bytes[i]);
                }
                else
                {
                    var (esz, _) = TypeLayout(of, 8);
                    var list = val as List<object?> ?? new List<object?>();
                    for (int i = 0; i < len; i++) WriteFieldAt(ptr, off + i * esz, of, i < list.Count ? list[i] : null);
                }
            }
            else if (k == "ptr")
            {
                Marshal.WriteIntPtr(ptr, off, val is IntPtr ip ? ip : IntPtr.Zero);
            }
        }

        private static JsonNode? ReadStructAt(IntPtr ptr, int baseOff, JsonObject st)
        {
            var outObj = new JsonObject();
            var pack = st["pack"] != null ? st["pack"]!.GetValue<int>() : 8;
            if (pack <= 0) pack = 8;
            int offset = 0;
            foreach (var fn in st["fields"] as JsonArray ?? new JsonArray())
            {
                var f = fn!.AsObject();
                var fname = f["name"]!.ToString();
                var ftype = f["type"]!.AsObject();
                var (fsz, fal) = TypeLayout(ftype, 8);
                int a = Math.Min(pack, fal);
                if (a > 1)
                {
                    int rem = offset % a;
                    if (rem != 0) offset += a - rem;
                }
                outObj[fname] = ReadFieldAt(ptr, baseOff + offset, ftype);
                offset += fsz;
            }
            return new JsonObject { ["$c"] = outObj };
        }

        private static JsonNode? ReadFieldAt(IntPtr ptr, int off, JsonObject t)
        {
            var k = t["k"]?.ToString();
            if (k == "prim")
            {
                var pn = t["t"]!.ToString();
                return ToWirePrim(pn, ReadPrimAt(ptr, off, pn));
            }
            if (k == "struct") return ReadStructAt(ptr, off, t);
            if (k == "array")
            {
                var of = t["of"]!.AsObject();
                var len = t["len"]!.GetValue<int>();
                if (of["k"]?.ToString() == "prim" && of["t"]?.ToString() == "char")
                    return JsonValue.Create(DecodeCString(IntPtr.Add(ptr, off), len, false));
                var (esz, _) = TypeLayout(of, 8);
                var ja = new JsonArray();
                for (int i = 0; i < len; i++) ja.Add(ReadFieldAt(ptr, off + i * esz, of));
                return ja;
            }
            if (k == "ptr")
            {
                var p = Marshal.ReadIntPtr(ptr, off);
                return p == IntPtr.Zero ? null : new JsonObject { ["$ref"] = StoreHandle(p) };
            }
            return null;
        }

        private static Delegate BuildInvoker(string key, CallingConvention conv, Type retType, Type[] abiParamTypes)
        {
            if (CachedInvokers.TryGetValue(key, out var existing)) return existing;
            var dmParams = new Type[abiParamTypes.Length + 1];
            dmParams[0] = typeof(IntPtr);
            Array.Copy(abiParamTypes, 0, dmParams, 1, abiParamTypes.Length);

            var dm = new DynamicMethod("staf_calli_" + CachedInvokers.Count, retType, dmParams, typeof(NativeBridge).Module, true);
            var il = dm.GetILGenerator();
            // Push native arguments first, then function pointer on top of stack for calli.
            for (int i = 0; i < abiParamTypes.Length; i++) il.Emit(OpCodes.Ldarg, i + 1);
            il.Emit(OpCodes.Ldarg_0);
            il.EmitCalli(OpCodes.Calli, conv, retType, abiParamTypes);
            il.Emit(OpCodes.Ret);

            var delegateType = BuildDelegateType(retType, dmParams);
            var del = dm.CreateDelegate(delegateType);
            CachedInvokers[key] = del;
            return del;
        }

        private static Type BuildDelegateType(Type retType, Type[] paramTypes)
        {
            // Support arbitrary arity using Func/Action up to 16 args.
            if (retType == typeof(void))
            {
                return paramTypes.Length switch
                {
                    1 => typeof(Action<>).MakeGenericType(paramTypes),
                    2 => typeof(Action<,>).MakeGenericType(paramTypes),
                    3 => typeof(Action<,,>).MakeGenericType(paramTypes),
                    4 => typeof(Action<,,,>).MakeGenericType(paramTypes),
                    5 => typeof(Action<,,,,>).MakeGenericType(paramTypes),
                    6 => typeof(Action<,,,,,>).MakeGenericType(paramTypes),
                    7 => typeof(Action<,,,,,,>).MakeGenericType(paramTypes),
                    8 => typeof(Action<,,,,,,,>).MakeGenericType(paramTypes),
                    9 => typeof(Action<,,,,,,,,>).MakeGenericType(paramTypes),
                    10 => typeof(Action<,,,,,,,,,>).MakeGenericType(paramTypes),
                    11 => typeof(Action<,,,,,,,,,,>).MakeGenericType(paramTypes),
                    12 => typeof(Action<,,,,,,,,,,,>).MakeGenericType(paramTypes),
                    _ => throw new NotSupportedException($"Too many parameters ({paramTypes.Length - 1}) for native void call."),
                };
            }
            var args = paramTypes.Concat(new[] { retType }).ToArray();
            return args.Length switch
            {
                2 => typeof(Func<,>).MakeGenericType(args),
                3 => typeof(Func<,,>).MakeGenericType(args),
                4 => typeof(Func<,,,>).MakeGenericType(args),
                5 => typeof(Func<,,,,>).MakeGenericType(args),
                6 => typeof(Func<,,,,,>).MakeGenericType(args),
                7 => typeof(Func<,,,,,,>).MakeGenericType(args),
                8 => typeof(Func<,,,,,,,>).MakeGenericType(args),
                9 => typeof(Func<,,,,,,,,>).MakeGenericType(args),
                10 => typeof(Func<,,,,,,,,,>).MakeGenericType(args),
                11 => typeof(Func<,,,,,,,,,,>).MakeGenericType(args),
                12 => typeof(Func<,,,,,,,,,,,>).MakeGenericType(args),
                13 => typeof(Func<,,,,,,,,,,,,>).MakeGenericType(args),
                _ => throw new NotSupportedException($"Too many parameters ({paramTypes.Length - 1}) for native call."),
            };
        }

        private static JsonNode Call(JsonObject p)
        {
            var libPath = p["library"]?.ToString() ?? "";
            var fn = p["fn"] as JsonObject ?? throw new InvalidOperationException("Missing function prototype.");
            var fnName = fn["name"]?.ToString() ?? "";
            var retType = fn["ret"] as JsonObject ?? new JsonObject { ["k"] = "void" };
            var fnParams = fn["params"] as JsonArray ?? new JsonArray();
            var args = p["args"] as JsonArray ?? new JsonArray();
            var dirs = p["dirs"] as JsonArray ?? new JsonArray();
            var arrayLens = p["arrayLens"] as JsonArray ?? new JsonArray();
            var bufferSizes = p["bufferSizes"] as JsonArray ?? new JsonArray();
            var conv = ParseConvention(fn["convention"]?.ToString());

            var hLib = LoadLib(libPath);
            var proc = GetProcAddress(hLib, fnName);
            if (proc == IntPtr.Zero)
            {
                throw new EntryPointNotFoundException($"Function \"{fnName}\" not found in \"{libPath}\" (Win32 error {Marshal.GetLastWin32Error()}).");
            }

            var toFree = new List<IntPtr>();
            var abiParamTypes = new Type[fnParams.Count];
            var callArgs = new object[fnParams.Count + 1];
            callArgs[0] = proc;
            var readBacks = new Func<JsonNode?>?[fnParams.Count];

            try
            {
                for (int i = 0; i < fnParams.Count; i++)
                {
                    var paramObj = fnParams[i]!.AsObject();
                    var ptype = paramObj["type"]!.AsObject();
                    var pk = ptype["k"]?.ToString();
                    var dir = i < dirs.Count ? (dirs[i]?.ToString() ?? "in") : "in";
                    var val = i < args.Count ? FromWireVal(args[i]) : null;
                    int? arrayLen = i < arrayLens.Count && arrayLens[i] != null ? arrayLens[i]!.GetValue<int>() : (int?)null;
                    int? bufSize = i < bufferSizes.Count && bufferSizes[i] != null ? bufferSizes[i]!.GetValue<int>() : (int?)null;

                    abiParamTypes[i] = ClrTypeForAbi(ptype);

                    if (pk == "string")
                    {
                        bool wide = ptype["wide"]?.GetValue<bool>() == true;
                        if (val == null)
                        {
                            callArgs[i + 1] = IntPtr.Zero;
                        }
                        else if (wide)
                        {
                            var bytes = Encoding.Unicode.GetBytes(val.ToString() + "\0");
                            var buf = AllocZeroed(bytes.Length, toFree);
                            Marshal.Copy(bytes, 0, buf, bytes.Length);
                            callArgs[i + 1] = buf;
                        }
                        else
                        {
                            var bytes = Encoding.UTF8.GetBytes(val.ToString() + "\0");
                            var buf = AllocZeroed(bytes.Length, toFree);
                            Marshal.Copy(bytes, 0, buf, bytes.Length);
                            callArgs[i + 1] = buf;
                        }
                    }
                    else if (pk == "prim")
                    {
                        callArgs[i + 1] = PrimToAbi(ptype["t"]!.ToString(), val);
                    }
                    else if (pk == "ptr" || pk == "array")
                    {
                        var to = (pk == "ptr" ? ptype["to"] : ptype["of"])!.AsObject();
                        bool isConst = pk == "ptr" && ptype["isConst"]?.GetValue<bool>() == true;
                        bool writable = !isConst && dir != "in";
                        var tk = to["k"]?.ToString();

                        if (tk == "prim" && (to["t"]?.ToString() == "char" || to["t"]?.ToString() == "uint16") && !(val is List<object?>))
                        {
                            bool wide = to["t"]?.ToString() == "uint16";
                            int unit = wide ? 2 : 1;
                            var text = val?.ToString() ?? "";
                            int byteSize = Math.Max(bufSize ?? 1024, (text.Length + 1) * unit) * (bufSize.HasValue ? unit : 1);
                            var buf = AllocZeroed(byteSize, toFree);
                            var encoded = wide ? Encoding.Unicode.GetBytes(text) : Encoding.UTF8.GetBytes(text);
                            Marshal.Copy(encoded, 0, buf, Math.Min(encoded.Length, Math.Max(0, byteSize - unit)));
                            callArgs[i + 1] = buf;
                            if (writable) readBacks[i] = () => JsonValue.Create(DecodeCString(buf, byteSize, wide));
                        }
                        else if (tk == "void")
                        {
                            callArgs[i + 1] = val is IntPtr ip ? ip : IntPtr.Zero;
                        }
                        else if (tk == "ptr")
                        {
                            var buf = AllocZeroed(IntPtr.Size, toFree);
                            callArgs[i + 1] = buf;
                            readBacks[i] = () =>
                            {
                                var outPtr = Marshal.ReadIntPtr(buf, 0);
                                return outPtr == IntPtr.Zero ? null : new JsonObject { ["$ref"] = StoreHandle(outPtr) };
                            };
                        }
                        else if (tk == "prim")
                        {
                            var pn = to["t"]!.ToString();
                            int esz = PrimSize(pn);
                            if (val is List<object?> list || arrayLen.HasValue || pk == "array")
                            {
                                var items = val as List<object?> ?? new List<object?>();
                                int n = Math.Max(items.Count, arrayLen ?? (pk == "array" ? ptype["len"]!.GetValue<int>() : 0));
                                var buf = AllocZeroed(n * esz, toFree);
                                for (int j = 0; j < items.Count && j < n; j++) WritePrimAt(buf, j * esz, pn, items[j]);
                                callArgs[i + 1] = buf;
                                if (writable)
                                {
                                    int count = n;
                                    readBacks[i] = () =>
                                    {
                                        var ja = new JsonArray();
                                        for (int j = 0; j < count; j++) ja.Add(ToWirePrim(pn, ReadPrimAt(buf, j * esz, pn)));
                                        return ja;
                                    };
                                }
                            }
                            else
                            {
                                var buf = AllocZeroed(esz, toFree);
                                if (dir != "out") WritePrimAt(buf, 0, pn, val);
                                callArgs[i + 1] = buf;
                                if (writable) readBacks[i] = () => ToWirePrim(pn, ReadPrimAt(buf, 0, pn));
                            }
                        }
                        else if (tk == "struct")
                        {
                            var (ssz, _) = TypeLayout(to, 8);
                            var buf = AllocZeroed(ssz, toFree);
                            if (dir != "out") WriteStructAt(buf, 0, to, val);
                            callArgs[i + 1] = buf;
                            if (writable) readBacks[i] = () => ReadStructAt(buf, 0, to);
                        }
                        else
                        {
                            throw new NotSupportedException($"Unsupported pointer target type \"{tk}\" in native bridge.");
                        }
                    }
                    else
                    {
                        throw new NotSupportedException($"Unsupported parameter type \"{pk}\" in native bridge.");
                    }
                }

                var retClr = ClrTypeForAbi(retType);
                var cacheKey = $"{libPath}|{fn.ToJsonString()}";
                var invoker = BuildInvoker(cacheKey, conv, retClr, abiParamTypes);
                var rawResult = invoker.DynamicInvoke(callArgs);

                JsonNode? wireResult = null;
                var rk = retType["k"]?.ToString();
                if (rk == "prim") wireResult = ToWirePrim(retType["t"]!.ToString(), rawResult);
                else if (rk == "string")
                {
                    var rp = rawResult is IntPtr rip ? rip : IntPtr.Zero;
                    wireResult = rp == IntPtr.Zero ? null : JsonValue.Create(DecodeCString(rp, 65536, retType["wide"]?.GetValue<bool>() == true));
                }
                else if (rk == "ptr")
                {
                    var rp = rawResult is IntPtr rip ? rip : IntPtr.Zero;
                    wireResult = rp == IntPtr.Zero ? null : new JsonObject { ["$ref"] = StoreHandle(rp) };
                }

                var outArgs = new JsonArray();
                for (int i = 0; i < fnParams.Count; i++)
                {
                    outArgs.Add(readBacks[i] != null ? readBacks[i]!() : null);
                }
                return new JsonObject { ["$result"] = wireResult, ["$args"] = outArgs };
            }
            finally
            {
                foreach (var ptr in toFree) Marshal.FreeHGlobal(ptr);
            }
        }
    }
}
