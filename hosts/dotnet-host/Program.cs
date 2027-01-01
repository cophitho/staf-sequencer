// STAF Sequencer .NET adapter host (Task 34). One process; .NET objects live here and steps hold them as handles in
// Reference variables. Speaks length-prefixed JSON over stdio (4-byte little-endian length, UTF-8 JSON) with the
// tagged value encoding of src/adapters/wire.ts. The protocol owns the real stdout; Console output goes to stderr.
//
// Requests: ping, call, release, describe, enumInfo, com.create, com.invoke (Windows).
// Host -> engine (API shim, Task 39): {"id":"h1","method":"ctx","params":{...},"for":<call id>}.
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using ComTypes = System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;

namespace TestSequencer.DotNetHost
{
    public static class Program
    {
        private static Stream protoOut = Stream.Null;
        private static Stream protoIn = Stream.Null;
        private static readonly object WriteLock = new object();
        internal static readonly ConcurrentDictionary<string, RpcSlot> Waiting = new ConcurrentDictionary<string, RpcSlot>();
        private static int rpcSeq;

        internal static bool NativeMode { get; private set; }

        public static int Main(string[] args)
        {
            NativeMode = args.Any(a => a == "--native");
            protoOut = Console.OpenStandardOutput();
            protoIn = Console.OpenStandardInput();
            Console.SetOut(Console.Error);   // a module's Console.WriteLine must not corrupt the protocol
            AppDomain.CurrentDomain.AssemblyResolve += Assemblies.Resolve;

            var calls = new BlockingCollection<JsonObject?>();
            var reader = new Thread(() => Reader(calls)) { IsBackground = true, Name = "protocol reader" };
            reader.Start();
            foreach (var msg in calls.GetConsumingEnumerable())
            {
                if (msg == null) break;
                var id = msg["id"]?.DeepClone();
                try
                {
                    var result = Dispatcher.Handle(msg);
                    Send(new JsonObject { ["id"] = id, ["result"] = result });
                }
                catch (Exception e)
                {
                    var inner = Unwrap(e);
                    Send(new JsonObject
                    {
                        ["id"] = id,
                        ["error"] = new JsonObject
                        {
                            ["message"] = inner.GetType().FullName + ": " + inner.Message,
                            ["traceback"] = inner.ToString(),
                            ["code"] = -17000,
                        },
                    });
                }
            }
            return 0;
        }

        internal static Exception Unwrap(Exception e)
        {
            while (e is TargetInvocationException && e.InnerException != null) e = e.InnerException;
            return e;
        }

        internal static void Send(JsonNode msg)
        {
            var body = Encoding.UTF8.GetBytes(msg.ToJsonString());
            var head = BitConverter.GetBytes((uint)body.Length);
            if (!BitConverter.IsLittleEndian) Array.Reverse(head);
            lock (WriteLock)
            {
                protoOut.Write(head, 0, 4);
                protoOut.Write(body, 0, body.Length);
                protoOut.Flush();
            }
        }

        private static bool ReadExact(byte[] buf, int n)
        {
            int got = 0;
            while (got < n)
            {
                int r = protoIn.Read(buf, got, n - got);
                if (r <= 0) return false;
                got += r;
            }
            return true;
        }

        private static void Reader(BlockingCollection<JsonObject?> calls)
        {
            var head = new byte[4];
            while (true)
            {
                if (!ReadExact(head, 4)) { calls.Add(null); return; }
                if (!BitConverter.IsLittleEndian) Array.Reverse(head);
                int n = (int)BitConverter.ToUInt32(head, 0);
                var body = new byte[n];
                if (!ReadExact(body, n)) { calls.Add(null); return; }
                var msg = JsonNode.Parse(Encoding.UTF8.GetString(body)) as JsonObject;
                if (msg == null) continue;
                if (msg["method"] == null)
                {
                    var rid = msg["id"]?.ToString() ?? "";
                    if (Waiting.TryRemove(rid, out var slot)) { slot.Reply = msg; slot.Done.Set(); }
                    continue;
                }
                if (msg["method"]!.GetValue<string>() == "ping")
                {
                    // Answered on the reader thread: a busy module does not make the process look dead.
                    Send(new JsonObject
                    {
                        ["id"] = msg["id"]?.DeepClone(),
                        ["result"] = new JsonObject
                        {
                            ["pong"] = true,
                            ["runtime"] = RuntimeInformation.FrameworkDescription,
                            ["arch"] = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant(),
                            ["pointerSize"] = IntPtr.Size,
                            ["nativeMode"] = NativeMode,
                        },
                    });
                    continue;
                }
                calls.Add(msg);
            }
        }

        /// <summary>Host -> engine request on behalf of the call `forId` (API shim). Blocks until the engine answers.</summary>
        internal static JsonNode? Rpc(JsonNode? forId, JsonObject parameters)
        {
            var rid = "h" + Interlocked.Increment(ref rpcSeq).ToString(CultureInfo.InvariantCulture);
            var slot = new RpcSlot();
            Waiting[rid] = slot;
            Send(new JsonObject { ["id"] = rid, ["method"] = "ctx", ["params"] = parameters, ["for"] = forId?.DeepClone() });
            slot.Done.Wait();
            var reply = slot.Reply!;
            if (reply["error"] is JsonObject err) throw new InvalidOperationException(err["message"]?.ToString() ?? "The engine refused the request.");
            return reply["result"];
        }
    }

    internal sealed class RpcSlot
    {
        public readonly ManualResetEventSlim Done = new ManualResetEventSlim(false);
        public JsonObject? Reply;
    }

    /// <summary>Objects kept for steps, by handle id.</summary>
    internal static class Handles
    {
        private static readonly Dictionary<string, object> ById = new Dictionary<string, object>();
        private static readonly List<KeyValuePair<object, string>> ByObject = new List<KeyValuePair<object, string>>();
        private static int next = 1;

        public static string Store(object o)
        {
            foreach (var kv in ByObject) if (ReferenceEquals(kv.Key, o)) return kv.Value;
            var id = "netobj:" + (next++).ToString(CultureInfo.InvariantCulture);
            ById[id] = o;
            ByObject.Add(new KeyValuePair<object, string>(o, id));
            return id;
        }

        public static object Get(string id)
        {
            if (ById.TryGetValue(id, out var o)) return o;
            throw new InvalidOperationException("The object reference " + id + " no longer holds a .NET object.");
        }

        public static void Release(string id)
        {
            if (!ById.TryGetValue(id, out var o)) return;
            ById.Remove(id);
            ByObject.RemoveAll(kv => ReferenceEquals(kv.Key, o));
            if (o is IDisposable d && !(o is Stream)) { try { d.Dispose(); } catch { } }
            if (o != null && RuntimeInformation.IsOSPlatform(OSPlatform.Windows) && Marshal.IsComObject(o)) { try { Marshal.ReleaseComObject(o); } catch { } }
        }

        public static int Count => ById.Count;
    }

    internal static class Assemblies
    {
        private static readonly Dictionary<string, Assembly> ByPath = new Dictionary<string, Assembly>(StringComparer.OrdinalIgnoreCase);
        private static readonly List<string> Dirs = new List<string>();

        public static Assembly Load(string? path, string? name)
        {
            if (!string.IsNullOrEmpty(path))
            {
                var full = Path.GetFullPath(path!);
                if (ByPath.TryGetValue(full, out var a)) return a;
                if (!File.Exists(full)) throw new FileNotFoundException("Assembly not found: " + full);
                var dir = Path.GetDirectoryName(full);
                if (dir != null && !Dirs.Contains(dir)) Dirs.Add(dir);
                a = Assembly.LoadFrom(full);
                ByPath[full] = a;
                return a;
            }
            if (!string.IsNullOrEmpty(name)) return Assembly.Load(new AssemblyName(name!));
            throw new ArgumentException("The step names no assembly.");
        }

        /// <summary>Dependencies of a module assembly are looked for next to it.</summary>
        public static Assembly? Resolve(object? sender, ResolveEventArgs e)
        {
            var simple = new AssemblyName(e.Name).Name;
            foreach (var a in AppDomain.CurrentDomain.GetAssemblies())
                if (string.Equals(a.GetName().Name, simple, StringComparison.OrdinalIgnoreCase)) return a;
            foreach (var d in Dirs)
            {
                var p = Path.Combine(d, simple + ".dll");
                if (File.Exists(p)) return Assembly.LoadFrom(p);
            }
            return null;
        }

        public static IEnumerable<Assembly> AllLoaded() => ByPath.Values.ToList();
        public static IEnumerable<string> SearchDirs() => Dirs.ToList();

        public static Type FindType(Assembly asm, string className)
        {
            var t = asm.GetType(className, false, false) ?? asm.GetType(className, false, true);
            if (t != null) return t;
            // TestStand writes nested classes with dots; reflection uses '+'.
            var parts = className.Split('.');
            for (int i = parts.Length - 1; i > 0 && t == null; i--)
            {
                var candidate = string.Join(".", parts, 0, i) + "+" + string.Join("+", parts, i, parts.Length - i);
                t = asm.GetType(candidate, false, true);
            }
            if (t != null) return t;
            t = asm.GetTypes().FirstOrDefault(x => string.Equals(x.Name, className, StringComparison.Ordinal));
            if (t != null) return t;
            throw new TypeLoadException("Class " + className + " not found in " + asm.GetName().Name + ".");
        }
    }

    internal static class Dispatcher
    {
        public static JsonNode? Handle(JsonObject msg)
        {
            var method = msg["method"]!.GetValue<string>();
            var p = msg["params"] as JsonObject ?? new JsonObject();
            if (Program.NativeMode)
            {
                return NativeBridge.Handle(method, p);
            }
            switch (method)
            {
                case "call": return Call(p, msg["id"]);
                case "release":
                    foreach (var h in p["handles"] as JsonArray ?? new JsonArray()) Handles.Release(h!.ToString());
                    return null;
                case "describe": return Describe(p);
                case "describeType": return DescribeType(p);
                case "enumInfo": return EnumInfo(p);
                case "com.create": return Com.Create(p);
                case "com.invoke": return Com.Invoke(p, msg["id"]);
                case "com.describe": return Com.Describe(p);
                case "info":
                    return new JsonObject
                    {
                        ["runtime"] = RuntimeInformation.FrameworkDescription,
                        ["arch"] = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant(),
                        ["pointerSize"] = IntPtr.Size,
                        ["handles"] = Handles.Count,
                        ["os"] = RuntimeInformation.OSDescription,
                    };
                default: throw new InvalidOperationException("Unknown request " + method + ".");
            }
        }

        private static string? Str(JsonObject p, string k) => p[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
        private static bool Bool(JsonObject p, string k) => p[k] is JsonValue v && v.TryGetValue<bool>(out var b) && b;
        private static string ExpandModeOf(JsonObject p)
        {
            var s = Str(p, "expandResult");
            return s == "container" || s == "both" ? s : "none";
        }
        private static List<string> ExpandArgsOf(JsonObject p)
        {
            if (p["expandArgs"] is not JsonArray arr) return new List<string>();
            return arr.Select(n =>
            {
                var s = n?.ToString();
                return s == "container" || s == "both" ? s : "none";
            }).ToList();
        }

        private static JsonNode? Call(JsonObject p, JsonNode? callId)
        {
            var asm = Assemblies.Load(Str(p, "assembly"), Str(p, "assemblyName"));
            var type = Assemblies.FindType(asm, Str(p, "className") ?? "");
            if (p["chain"] is JsonArray chainArr && chainArr.Count > 0)
            {
                return CallChain(type, p, chainArr, callId);
            }
            var kind = Str(p, "kind") ?? "method";
            var member = Str(p, "member") ?? "";
            var isStatic = Bool(p, "isStatic");
            var args = (p["args"] as JsonArray ?? new JsonArray()).ToList();
            var hints = (p["argTypes"] as JsonArray ?? new JsonArray()).Select(n => n?.ToString()).ToList();
            var expandResult = ExpandModeOf(p);
            var expandArgs = ExpandArgsOf(p);
            var conv = new Converter(callId);

            object? target = null;
            if (!isStatic && kind != "ctor")
            {
                var inst = Str(p, "instance");
                if (string.IsNullOrEmpty(inst)) throw new InvalidOperationException("The Class Object reference is empty. Create the object first.");
                target = Handles.Get(inst!);
                if (!type.IsInstanceOfType(target)) throw new InvalidCastException("The object in the reference is a " + target.GetType().FullName + ", not a " + type.FullName + ".");
            }
            var (retWire, byRefs, _) = InvokeSegment(type, target, kind, member, isStatic, args, hints, conv, keepHandle: kind == "ctor", expandMode: expandResult, expandArgs: expandArgs);
            if (kind == "get" || kind == "set")
            {
                return retWire;
            }
            return new JsonObject { ["$result"] = retWire, ["$args"] = byRefs };
        }

        private static (JsonNode? WireResult, JsonArray ByRefs, object? RawObject) InvokeSegment(
            Type type,
            object? target,
            string kind,
            string member,
            bool isStatic,
            List<JsonNode?> args,
            List<string?> hints,
            Converter conv,
            bool keepHandle,
            string expandMode = "none",
            List<string>? expandArgs = null)
        {
            var flags = BindingFlags.Public | (isStatic ? BindingFlags.Static : BindingFlags.Instance);
            switch (kind)
            {
                case "ctor":
                {
                    var ctors = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance).Cast<MethodBase>().ToList();
                    if (type.IsValueType && args.Count == 0)
                    {
                        var valObj = Activator.CreateInstance(type);
                        return (conv.FromClr(valObj, true, expandMode), new JsonArray(), valObj);
                    }
                    var (mb, values) = Pick(ctors, args, hints, conv, type.FullName + " constructor");
                    var obj = ((ConstructorInfo)mb).Invoke(values);
                    return (conv.FromClr(obj, true, expandMode), ByRefs(mb, values, conv, expandArgs), obj);
                }
                case "get":
                {
                    var prop = type.GetProperty(member, flags);
                    if (prop != null)
                    {
                        var pv = prop.GetValue(target, null);
                        return (conv.FromClr(pv, keepHandle, expandMode), new JsonArray(), pv);
                    }
                    var fld = type.GetField(member, flags) ?? throw new MissingMemberException(type.FullName, member);
                    var fv = fld.GetValue(target);
                    return (conv.FromClr(fv, keepHandle, expandMode), new JsonArray(), fv);
                }
                case "set":
                {
                    if (args.Count != 1) throw new ArgumentException("Setting a property takes exactly one value.");
                    var prop = type.GetProperty(member, flags);
                    if (prop != null) { prop.SetValue(target, conv.ToClr(args[0], prop.PropertyType), null); return (null, new JsonArray(), null); }
                    var fld = type.GetField(member, flags) ?? throw new MissingMemberException(type.FullName, member);
                    fld.SetValue(target, conv.ToClr(args[0], fld.FieldType));
                    return (null, new JsonArray(), null);
                }
                default:
                {
                    var methods = type.GetMethods(flags).Where(m => m.Name == member).Cast<MethodBase>().ToList();
                    if (methods.Count == 0) throw new MissingMethodException(type.FullName, member);
                    var (mb, values) = Pick(methods, args, hints, conv, type.FullName + "." + member);
                    var result = mb.Invoke(target, values);
                    var isVoid = ((MethodInfo)mb).ReturnType == typeof(void);
                    return (isVoid ? null : conv.FromClr(result, keepHandle, expandMode), ByRefs(mb, values, conv, expandArgs), isVoid ? null : result);
                }
            }
        }

        private static JsonNode CallChain(Type rootType, JsonObject p, JsonArray chainArr, JsonNode? callId)
        {
            var conv = new Converter(callId);
            var segmentsOut = new JsonArray();
            object? currentObj = null;
            Type currentType = rootType;
            JsonNode? lastWire = null;
            JsonArray lastArgs = new JsonArray();

            for (int i = 0; i < chainArr.Count; i++)
            {
                var seg = chainArr[i]!.AsObject();
                var kind = Str(seg, "kind") ?? "method";
                var member = Str(seg, "member") ?? "";
                var isStatic = Bool(seg, "isStatic");
                var args = (seg["args"] as JsonArray ?? new JsonArray()).ToList();
                var hints = (seg["argTypes"] as JsonArray ?? new JsonArray()).Select(n => n?.ToString()).ToList();
                var expandResult = ExpandModeOf(seg);
                var expandArgs = ExpandArgsOf(seg);
                bool hasNext = i < chainArr.Count - 1;

                object? target = null;
                if (i == 0)
                {
                    if (!isStatic && kind != "ctor")
                    {
                        var inst = Str(p, "instance");
                        if (string.IsNullOrEmpty(inst)) throw new InvalidOperationException("The Class Object reference is empty. Create the object first.");
                        target = Handles.Get(inst!);
                        if (!currentType.IsInstanceOfType(target)) throw new InvalidCastException("The object in the reference is a " + target.GetType().FullName + ", not a " + currentType.FullName + ".");
                    }
                }
                else
                {
                    if (currentObj == null)
                    {
                        var prevName = Str(chainArr[i - 1]!.AsObject(), "member") ?? "previous segment";
                        throw new NullReferenceException($"Cannot invoke \"{member}\" because \"{prevName}\" returned null.");
                    }
                    target = currentObj;
                    currentType = currentObj.GetType();
                }

                var (wireRes, byRefs, rawObj) = InvokeSegment(currentType, target, kind, member, isStatic, args, hints, conv, keepHandle: kind == "ctor" || hasNext, expandMode: expandResult, expandArgs: expandArgs);
                segmentsOut.Add(new JsonObject { ["$result"] = wireRes?.DeepClone(), ["$args"] = byRefs.DeepClone() });
                lastWire = wireRes;
                lastArgs = byRefs;
                currentObj = rawObj;
            }

            return new JsonObject { ["$result"] = lastWire, ["$args"] = lastArgs, ["$segments"] = segmentsOut };
        }

        private static JsonArray ByRefs(MethodBase mb, object?[] values, Converter conv, List<string>? expandArgs = null)
        {
            var ps = mb.GetParameters();
            var arr = new JsonArray();
            for (int i = 0; i < ps.Length; i++)
            {
                var mode = expandArgs != null && i < expandArgs.Count ? expandArgs[i] : "none";
                arr.Add(ps[i].ParameterType.IsByRef ? conv.FromClr(values[i], false, mode) : null);
            }
            return arr;
        }

        /// <summary>Overload resolution: same parameter count, declared type names when the step gives them, then convertibility.</summary>
        private static (MethodBase, object?[]) Pick(List<MethodBase> candidates, List<JsonNode?> args, List<string?> hints, Converter conv, string what)
        {
            var byCount = candidates.Where(m => m.GetParameters().Length == args.Count).ToList();
            if (byCount.Count == 0) throw new MissingMethodException(what + " has no overload with " + args.Count + " parameter(s).");
            if (hints.Count == args.Count && hints.All(h => !string.IsNullOrEmpty(h)))
            {
                var exact = byCount.FirstOrDefault(m => m.GetParameters().Select((pi, i) => TypeMatches(pi.ParameterType, hints[i]!)).All(x => x));
                if (exact != null) byCount = new List<MethodBase> { exact };
            }
            Exception? last = null;
            foreach (var m in byCount)
            {
                try
                {
                    var ps = m.GetParameters();
                    var values = new object?[ps.Length];
                    for (int i = 0; i < ps.Length; i++)
                        values[i] = ps[i].IsOut && args[i] == null ? Converter.DefaultOf(ps[i].ParameterType.GetElementType()!) : conv.ToClr(args[i], ps[i].ParameterType);
                    return (m, values);
                }
                catch (Exception e) { last = e; }
            }
            throw new ArgumentException("No overload of " + what + " accepts these arguments. " + (last?.Message ?? ""));
        }

        private static bool TypeMatches(Type t, string hint)
        {
            if (t.IsByRef) t = t.GetElementType()!;
            var h = hint.Trim().TrimEnd('&');
            return string.Equals(t.FullName, h, StringComparison.OrdinalIgnoreCase) || string.Equals(t.Name, h, StringComparison.OrdinalIgnoreCase)
                || string.Equals(Alias(t), h, StringComparison.OrdinalIgnoreCase);
        }

        private static string Alias(Type t)
        {
            if (t == typeof(int)) return "int";
            if (t == typeof(double)) return "double";
            if (t == typeof(string)) return "string";
            if (t == typeof(bool)) return "bool";
            if (t == typeof(long)) return "long";
            if (t == typeof(float)) return "float";
            if (t == typeof(short)) return "short";
            if (t == typeof(byte)) return "byte";
            if (t == typeof(object)) return "object";
            return t.Name;
        }

        private static string CleanTypeName(string raw)
        {
            var t = raw.Trim();
            if (t.StartsWith("Enum (", StringComparison.Ordinal) && t.EndsWith(")", StringComparison.Ordinal))
                t = t.Substring("Enum (".Length, t.Length - "Enum (".Length - 1).Trim();
            else if (t.StartsWith("Object Reference (", StringComparison.Ordinal) && t.EndsWith(")", StringComparison.Ordinal))
                t = t.Substring("Object Reference (".Length, t.Length - "Object Reference (".Length - 1).Trim();
            return t.TrimEnd('&').Trim();
        }

        private static JsonArray EnumValuesJson(Type t)
        {
            var eff = Nullable.GetUnderlyingType(t) ?? t;
            var vals = new JsonArray();
            if (!eff.IsEnum) return vals;
            try
            {
                foreach (var n in Enum.GetNames(eff))
                    vals.Add(new JsonObject { ["name"] = n, ["value"] = Convert.ToInt64(Enum.Parse(eff, n), CultureInfo.InvariantCulture) });
            }
            catch { }
            return vals;
        }

        private static Type? ResolveTypeAcrossAssemblies(Assembly? primary, string typeName)
        {
            typeName = CleanTypeName(typeName);
            if (string.IsNullOrWhiteSpace(typeName)) return null;
            if (primary != null)
            {
                try { return Assemblies.FindType(primary, typeName); } catch { }
            }
            var direct = Type.GetType(typeName, false, true);
            if (direct != null) return direct;
            foreach (var loaded in Assemblies.AllLoaded())
            {
                try { return Assemblies.FindType(loaded, typeName); } catch { }
            }
            foreach (var loaded in AppDomain.CurrentDomain.GetAssemblies())
            {
                try
                {
                    var hit = loaded.GetType(typeName, false, true);
                    if (hit != null) return hit;
                }
                catch { }
            }
            if (primary != null)
            {
                var dirs = new List<string>();
                try
                {
                    var locDir = !string.IsNullOrEmpty(primary.Location) ? Path.GetDirectoryName(primary.Location) : null;
                    if (locDir != null) dirs.Add(locDir);
                }
                catch { }
                dirs.AddRange(Assemblies.SearchDirs());
                foreach (var an in primary.GetReferencedAssemblies())
                {
                    Assembly? refAsm = null;
                    try { refAsm = Assembly.Load(an); } catch { }
                    if (refAsm == null && !string.IsNullOrEmpty(an.Name))
                    {
                        foreach (var d in dirs)
                        {
                            var cand = Path.Combine(d, an.Name + ".dll");
                            if (File.Exists(cand))
                            {
                                try { refAsm = Assembly.LoadFrom(cand); break; } catch { }
                            }
                        }
                    }
                    if (refAsm != null)
                    {
                        try
                        {
                            var hit = Assemblies.FindType(refAsm, typeName);
                            if (hit != null) return hit;
                        }
                        catch { }
                    }
                }
            }
            return null;
        }

        private static int InheritanceDepth(Type? dt)
        {
            int d = 0;
            while (dt != null) { d++; dt = dt.BaseType; }
            return d;
        }

        private static JsonObject DescribeSingleType(Type t, bool includeInherited)
        {
            var members = new JsonArray();
            var flags = BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance | (includeInherited ? BindingFlags.Default : BindingFlags.DeclaredOnly);
            try
            {
                foreach (var c in t.GetConstructors(BindingFlags.Public | BindingFlags.Instance))
                    members.Add(MemberJson("constructor", c.Name, false, c.GetParameters(), null));

                var propMap = new Dictionary<string, PropertyInfo>(StringComparer.Ordinal);
                foreach (var pr in t.GetProperties(flags).OrderByDescending(x => InheritanceDepth(x.DeclaringType)))
                {
                    if (!propMap.ContainsKey(pr.Name)) propMap[pr.Name] = pr;
                }
                foreach (var pr in propMap.Values
                    .OrderBy(x => x.DeclaringType == typeof(object) ? 1 : 0)
                    .ThenBy(x => x.Name, StringComparer.OrdinalIgnoreCase))
                {
                    var effType = Nullable.GetUnderlyingType(pr.PropertyType) ?? pr.PropertyType;
                    var pObj = new JsonObject
                    {
                        ["kind"] = "property",
                        ["name"] = pr.Name,
                        ["type"] = effType.FullName ?? effType.Name,
                        ["canRead"] = pr.CanRead,
                        ["canWrite"] = pr.CanWrite,
                        ["isStatic"] = (pr.GetGetMethod() ?? pr.GetSetMethod())?.IsStatic ?? false,
                    };
                    if (effType.IsEnum)
                    {
                        pObj["isEnum"] = true;
                        pObj["enumValues"] = EnumValuesJson(effType);
                    }
                    members.Add(pObj);
                }

                var methodMap = new Dictionary<string, MethodInfo>(StringComparer.Ordinal);
                foreach (var m in t.GetMethods(flags)
                    .Where(x => !x.IsSpecialName)
                    .OrderByDescending(x => InheritanceDepth(x.DeclaringType)))
                {
                    var sig = m.Name + "(" + string.Join(",", m.GetParameters().Select(pi => pi.ParameterType.FullName ?? pi.ParameterType.Name)) + ")";
                    if (!methodMap.ContainsKey(sig)) methodMap[sig] = m;
                }
                foreach (var m in methodMap.Values
                    .OrderBy(x => x.DeclaringType == typeof(object) ? 1 : 0)
                    .ThenBy(x => x.Name, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(x => x.GetParameters().Length))
                {
                    members.Add(MemberJson("method", m.Name, m.IsStatic, m.GetParameters(), m.ReturnType));
                }

                if (!t.IsEnum)
                {
                    var fieldMap = new Dictionary<string, FieldInfo>(StringComparer.Ordinal);
                    foreach (var f in t.GetFields(flags).OrderByDescending(x => InheritanceDepth(x.DeclaringType)))
                    {
                        if (!fieldMap.ContainsKey(f.Name)) fieldMap[f.Name] = f;
                    }
                    foreach (var f in fieldMap.Values
                        .OrderBy(x => x.DeclaringType == typeof(object) ? 1 : 0)
                        .ThenBy(x => x.Name, StringComparer.OrdinalIgnoreCase))
                    {
                        var effType = Nullable.GetUnderlyingType(f.FieldType) ?? f.FieldType;
                        var fObj = new JsonObject
                        {
                            ["kind"] = "field",
                            ["name"] = f.Name,
                            ["type"] = effType.FullName ?? effType.Name,
                            ["isStatic"] = f.IsStatic,
                        };
                        if (effType.IsEnum)
                        {
                            fObj["isEnum"] = true;
                            fObj["enumValues"] = EnumValuesJson(effType);
                        }
                        members.Add(fObj);
                    }
                }
            }
            catch
            {
                // Skip members whose dependencies are missing rather than failing the whole browse.
            }
            var typeObj = new JsonObject
            {
                ["name"] = t.FullName ?? t.Name,
                ["isEnum"] = t.IsEnum,
                ["isValueType"] = t.IsValueType,
                ["members"] = members,
            };
            if (t.IsEnum)
            {
                typeObj["isFlags"] = t.GetCustomAttributes(typeof(FlagsAttribute), false).Length > 0;
                typeObj["enumValues"] = EnumValuesJson(t);
            }
            return typeObj;
        }

        private static JsonNode DescribeType(JsonObject p)
        {
            var path = Str(p, "assembly");
            var name = Str(p, "assemblyName");
            Assembly? primary = (!string.IsNullOrEmpty(path) || !string.IsNullOrEmpty(name)) ? Assemblies.Load(path, name) : null;
            var typeName = Str(p, "typeName") ?? "";
            var includeInherited = p["includeInherited"] == null || Bool(p, "includeInherited");
            var resolved = ResolveTypeAcrossAssemblies(primary, typeName);
            if (resolved == null) throw new TypeLoadException($"Type \"{typeName}\" could not be resolved.");
            return DescribeSingleType(resolved, includeInherited);
        }

        private static JsonNode Describe(JsonObject p)
        {
            var asm = Assemblies.Load(Str(p, "assembly"), Str(p, "assemblyName"));
            var only = Str(p, "className");
            Type[] exported;
            try
            {
                exported = asm.GetExportedTypes();
            }
            catch (ReflectionTypeLoadException ex)
            {
                exported = ex.Types.Where(x => x != null && (x.IsPublic || x.IsNestedPublic)).ToArray()!;
            }
            Array.Sort(exported, (a, b) => string.Compare(a.FullName, b.FullName, StringComparison.Ordinal));

            var types = new JsonArray();
            foreach (var t in exported)
            {
                if (only != null && !string.Equals(t.FullName, only, StringComparison.Ordinal)) continue;
                types.Add(DescribeSingleType(t, includeInherited: true));
            }
            return new JsonObject
            {
                ["assembly"] = asm.GetName().Name,
                ["assemblyFullName"] = asm.FullName,
                ["arch"] = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant(),
                ["pointerSize"] = IntPtr.Size,
                ["types"] = types,
            };
        }

        private static JsonObject MemberJson(string kind, string name, bool isStatic, ParameterInfo[] ps, Type? ret)
        {
            var arr = new JsonArray();
            foreach (var pi in ps)
            {
                var pt = pi.ParameterType.IsByRef ? pi.ParameterType.GetElementType()! : pi.ParameterType;
                var eff = Nullable.GetUnderlyingType(pt) ?? pt;
                var po = new JsonObject
                {
                    ["name"] = pi.Name ?? "",
                    ["type"] = eff.FullName ?? eff.Name,
                    ["direction"] = pi.IsOut ? "out" : pi.ParameterType.IsByRef ? "inout" : "in",
                    ["hasDefault"] = pi.HasDefaultValue,
                    ["defaultValue"] = pi.HasDefaultValue && pi.DefaultValue != null ? pi.DefaultValue.ToString() : null,
                };
                if (eff.IsEnum)
                {
                    po["isEnum"] = true;
                    po["enumValues"] = EnumValuesJson(eff);
                }
                arr.Add(po);
            }
            var o = new JsonObject { ["kind"] = kind, ["name"] = name, ["isStatic"] = isStatic, ["params"] = arr };
            if (ret != null)
            {
                var effRet = Nullable.GetUnderlyingType(ret) ?? ret;
                o["returnType"] = effRet.FullName ?? effRet.Name;
                if (effRet.IsEnum) o["returnIsEnum"] = true;
            }
            return o;
        }

        /// <summary>Enum names and values for the Create/Update Custom Data Type from .NET Enum dialog box.</summary>
        private static JsonNode EnumInfo(JsonObject p)
        {
            var asm = Assemblies.Load(Str(p, "assembly"), Str(p, "assemblyName"));
            var t = Assemblies.FindType(asm, Str(p, "typeName") ?? "");
            if (!t.IsEnum) throw new ArgumentException(t.FullName + " is not an enum.");
            var vals = new JsonArray();
            foreach (var n in Enum.GetNames(t))
                vals.Add(new JsonObject { ["name"] = n, ["value"] = Convert.ToInt64(Enum.Parse(t, n), CultureInfo.InvariantCulture) });
            return new JsonObject { ["name"] = t.FullName, ["flags"] = t.GetCustomAttributes(typeof(FlagsAttribute), false).Length > 0, ["underlying"] = Enum.GetUnderlyingType(t).Name, ["values"] = vals };
        }
    }

    /// <summary>net48-compatible reference equality comparer for cycle detection.</summary>
    internal sealed class RefEqComparer : IEqualityComparer<object>
    {
        public static readonly RefEqComparer Instance = new RefEqComparer();
        private RefEqComparer() { }
        public new bool Equals(object? x, object? y) => ReferenceEquals(x, y);
        public int GetHashCode(object obj) => RuntimeHelpers.GetHashCode(obj);
    }

    /// <summary>Wire values to and from CLR values.</summary>
    internal sealed class Converter
    {
        private const double MaxSafe = 9007199254740992d;
        private readonly JsonNode? callId;
        public Converter(JsonNode? callId) { this.callId = callId; }

        public static object? DefaultOf(Type t) => t.IsValueType ? Activator.CreateInstance(t) : null;

        public object? ToClr(JsonNode? node, Type t)
        {
            if (t.IsByRef) t = t.GetElementType()!;
            var under = Nullable.GetUnderlyingType(t);
            if (node == null) return under != null ? null : DefaultOf(t);
            if (under != null) t = under;

            if (node is JsonObject o)
            {
                if (o["$ref"] != null)
                {
                    var obj = Handles.Get(o["$ref"]!.ToString());
                    if (!t.IsInstanceOfType(obj)) throw new InvalidCastException("The object reference holds a " + obj.GetType().FullName + ", not a " + t.FullName + ".");
                    return obj;
                }
                if (o["$ctx"] != null) return MakeContext(o["$ctx"]!.ToString(), t);
                if (o["$i64"] != null || o["$u64"] != null)
                {
                    var s = (o["$i64"] ?? o["$u64"])!.ToString();
                    if (t == typeof(object)) return o["$u64"] != null ? (object)ulong.Parse(s, CultureInfo.InvariantCulture) : long.Parse(s, CultureInfo.InvariantCulture);
                    if (t.IsEnum) return s.StartsWith("-") ? Enum.ToObject(t, long.Parse(s, CultureInfo.InvariantCulture)) : Enum.ToObject(t, ulong.Parse(s, CultureInfo.InvariantCulture));
                    return Convert.ChangeType(decimal.Parse(s, CultureInfo.InvariantCulture), t, CultureInfo.InvariantCulture);
                }
                if (o["$f"] != null)
                {
                    var f = o["$f"]!.ToString() == "NaN" ? double.NaN : o["$f"]!.ToString() == "Infinity" ? double.PositiveInfinity : double.NegativeInfinity;
                    return t == typeof(float) ? (object)(float)f : f;
                }
                if (o["$b64"] != null) return Convert.FromBase64String(o["$b64"]!.ToString());
                var fields = (o["$c"] as JsonObject) ?? (o["$tuple"] != null ? null : o);
                if (o["$tuple"] is JsonArray tup) return ToClr(tup, t);
                return FromContainer(fields!, t);
            }
            if (node is JsonArray arr) return FromList(arr, t);

            var v = (JsonValue)node;
            if (t == typeof(object))
            {
                if (v.TryGetValue<bool>(out var bo)) return bo;
                if (v.TryGetValue<string>(out var so)) return so;
                return v.GetValue<double>();
            }
            if (t == typeof(string)) return v.TryGetValue<string>(out var s1) ? s1 : v.ToJsonString();
            if (t == typeof(bool)) return v.TryGetValue<bool>(out var b1) ? b1 : Convert.ToDouble(v.GetValue<double>()) != 0;
            if (t == typeof(char)) return v.TryGetValue<string>(out var c1) ? (c1.Length > 0 ? c1[0] : '\0') : (char)v.GetValue<double>();
            if (t.IsEnum)
            {
                if (v.TryGetValue<string>(out var en)) return Enum.Parse(t, en, true);
                return Enum.ToObject(t, Convert.ToInt64(v.GetValue<double>()));
            }
            if (t == typeof(DateTime) && v.TryGetValue<string>(out var ds)) return DateTime.Parse(ds, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
            if (t.IsPrimitive || t == typeof(decimal))
            {
                if (v.TryGetValue<bool>(out var bb)) return Convert.ChangeType(bb ? 1 : 0, t, CultureInfo.InvariantCulture);
                if (v.TryGetValue<string>(out var ns)) return Convert.ChangeType(double.Parse(ns, CultureInfo.InvariantCulture), t, CultureInfo.InvariantCulture);
                var d = v.GetValue<double>();
                if (t != typeof(double) && t != typeof(float) && t != typeof(decimal) && Math.Floor(d) != d)
                    throw new InvalidCastException(d.ToString(CultureInfo.InvariantCulture) + " is not a whole number, so it cannot be passed as " + t.Name + ".");
                return Convert.ChangeType(d, t, CultureInfo.InvariantCulture);
            }
            throw new InvalidCastException("Cannot pass " + v.ToJsonString() + " as " + t.FullName + ".");
        }

        private object MakeContext(string token, Type t)
        {
            var on = Environment.GetEnvironmentVariable("SQ_ENABLE_API_SHIM");
            if (on != "1" && on != "true" && on != "yes") throw new InvalidOperationException("The TestStand API shim is off. Set SQ_ENABLE_API_SHIM=1 to pass ThisContext to .NET.");
            var id = callId;
            var ctx = new ApiShim.SequenceContext((op, kw) =>
            {
                var ps = new JsonObject { ["token"] = token, ["op"] = op };
                foreach (var kv in kw) ps[kv.Key] = FromClr(kv.Value);
                var r = Program.Rpc(id, ps);
                return ToClr(r, typeof(object));
            });
            if (!t.IsInstanceOfType(ctx)) throw new InvalidCastException("The sequence context can only be passed to a parameter of type TestSequencer.ApiShim.SequenceContext or object.");
            return ctx;
        }

        private object? FromList(JsonArray arr, Type t)
        {
            if (t == typeof(object))
            {
                var o = new object?[arr.Count];
                for (int i = 0; i < arr.Count; i++) o[i] = ToClr(arr[i], typeof(object));
                return o;
            }
            if (t.IsArray)
            {
                var et = t.GetElementType()!;
                int rank = t.GetArrayRank();
                if (rank == 1)
                {
                    var a = Array.CreateInstance(et, arr.Count);
                    for (int i = 0; i < arr.Count; i++) a.SetValue(ToClr(arr[i], et), i);
                    return a;
                }
                var dims = new int[rank];
                JsonNode? cur = arr;
                for (int d = 0; d < rank; d++) { var ca = cur as JsonArray; dims[d] = ca?.Count ?? 0; cur = ca != null && ca.Count > 0 ? ca[0] : null; }
                var md = Array.CreateInstance(et, dims);
                var idx = new int[rank];
                Fill(md, arr, 0, idx, et);
                return md;
            }
            var ilist = t.GetInterfaces().Concat(new[] { t }).FirstOrDefault(i =>
                i.IsGenericType && (
                    i.GetGenericTypeDefinition() == typeof(IList<>) ||
                    i.GetGenericTypeDefinition() == typeof(ICollection<>) ||
                    i.GetGenericTypeDefinition() == typeof(IReadOnlyList<>) ||
                    i.GetGenericTypeDefinition() == typeof(IReadOnlyCollection<>)
                ));
            if (ilist != null || (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(IEnumerable<>)))
            {
                var et = (ilist ?? t).GetGenericArguments()[0];
                var lt = typeof(List<>).MakeGenericType(et);
                var list = (IList)Activator.CreateInstance(t.IsInterface || t.IsAbstract ? lt : t)!;
                foreach (var n in arr) list.Add(ToClr(n, et));
                return list;
            }
            // A container passed positionally (tuple) into a struct or class.
            if (!t.IsPrimitive && t != typeof(string))
            {
                var obj = Activator.CreateInstance(t)!;
                var fs = t.GetFields(BindingFlags.Public | BindingFlags.Instance);
                for (int i = 0; i < arr.Count && i < fs.Length; i++) fs[i].SetValue(obj, ToClr(arr[i], fs[i].FieldType));
                return obj;
            }
            throw new InvalidCastException("Cannot pass a list as " + t.FullName + ".");
        }

        private void Fill(Array md, JsonArray level, int d, int[] idx, Type et)
        {
            for (int i = 0; i < level.Count; i++)
            {
                idx[d] = i;
                if (d == md.Rank - 1) md.SetValue(ToClr(level[i], et), idx);
                else Fill(md, level[i] as JsonArray ?? new JsonArray(), d + 1, idx, et);
            }
        }

        private object? FromContainer(JsonObject fields, Type t)
        {
            var gdict = t.GetInterfaces().Concat(new[] { t })
                .FirstOrDefault(i => i.IsGenericType && (
                    i.GetGenericTypeDefinition() == typeof(IDictionary<,>) ||
                    i.GetGenericTypeDefinition() == typeof(IReadOnlyDictionary<,>)
                ));
            if (t == typeof(object) || gdict != null)
            {
                var kt = gdict != null ? gdict.GetGenericArguments()[0] : typeof(string);
                var vt = gdict != null ? gdict.GetGenericArguments()[1] : typeof(object);
                var dt = typeof(Dictionary<,>).MakeGenericType(kt, vt);
                var dict = (IDictionary)Activator.CreateInstance(t.IsInterface || t.IsAbstract || t == typeof(object) ? dt : t)!;
                foreach (var kv in fields)
                {
                    object key = kt == typeof(string) ? kv.Key : ToClr(JsonValue.Create(kv.Key), kt)!;
                    dict[key] = ToClr(kv.Value, vt);
                }
                return dict;
            }
            if (typeof(IDictionary).IsAssignableFrom(t))
            {
                var dict = (IDictionary)Activator.CreateInstance(t.IsInterface || t.IsAbstract ? typeof(Hashtable) : t)!;
                foreach (var kv in fields) dict[kv.Key] = ToClr(kv.Value, typeof(object));
                return dict;
            }
            var obj = Activator.CreateInstance(t) ?? throw new InvalidCastException("Cannot create " + t.FullName + ".");
            foreach (var kv in fields)
            {
                var f = t.GetField(kv.Key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
                if (f != null) { f.SetValue(obj, ToClr(kv.Value, f.FieldType)); continue; }
                var pr = t.GetProperty(kv.Key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
                if (pr != null && pr.CanWrite) pr.SetValue(obj, ToClr(kv.Value, pr.PropertyType), null);
            }
            return obj;
        }

        private static bool IsNonExpandableRefType(Type t)
        {
            if (typeof(Delegate).IsAssignableFrom(t)) return true;
            if (typeof(Type).IsAssignableFrom(t)) return true;
            if (typeof(Assembly).IsAssignableFrom(t)) return true;
            if (typeof(Stream).IsAssignableFrom(t)) return true;
            return false;
        }

        public JsonNode? FromClr(object? v, bool keepObject = false, string expandMode = "none", int depth = 0, HashSet<object>? visited = null)
        {
            if (v == null) return null;
            bool expand = expandMode == "container" || expandMode == "both";
            string childMode = expand ? "container" : "none";
            switch (v)
            {
                case bool b: return JsonValue.Create(b);
                case string s: return JsonValue.Create(s);
                case char c: return JsonValue.Create(c.ToString());
                case DateTime dt: return JsonValue.Create(dt.ToString("o", CultureInfo.InvariantCulture));
                case byte[] bytes:
                    if (expand)
                    {
                        var ba = new JsonArray();
                        foreach (var by in bytes) ba.Add(JsonValue.Create((int)by));
                        return ba;
                    }
                    return new JsonObject { ["$b64"] = Convert.ToBase64String(bytes) };
            }
            var t = v.GetType();
            if (t.IsEnum) v = Convert.ChangeType(v, Enum.GetUnderlyingType(t), CultureInfo.InvariantCulture)!;
            switch (v)
            {
                case long l: return Math.Abs((double)l) <= MaxSafe ? JsonValue.Create(l) : new JsonObject { ["$i64"] = l.ToString(CultureInfo.InvariantCulture) };
                case ulong ul: return ul <= (ulong)MaxSafe ? JsonValue.Create(ul) : new JsonObject { ["$u64"] = ul.ToString(CultureInfo.InvariantCulture) };
                case double d: return Num(d);
                case float f: return Num(f);
                case decimal m: return Num((double)m);
                case int _: case uint _: case short _: case ushort _: case byte _: case sbyte _:
                    return JsonValue.Create(Convert.ToInt64(v, CultureInfo.InvariantCulture));
            }
            if (v is Array a)
            {
                if (a.Rank == 1) { var ja = new JsonArray(); foreach (var x in a) ja.Add(FromClr(x, false, childMode, depth + 1, visited)); return ja; }
                return Nested(a, 0, new int[a.Rank], childMode, depth + 1, visited);
            }
            if (v is IDictionary dict)
            {
                if (!keepObject || expand)
                {
                    var c = new JsonObject();
                    foreach (DictionaryEntry kv in dict)
                    {
                        var key = Convert.ToString(kv.Key, CultureInfo.InvariantCulture) ?? "";
                        c[key] = FromClr(kv.Value, false, childMode, depth + 1, visited);
                    }
                    if (expandMode == "both" || (keepObject && expand))
                        return new JsonObject { ["$ref"] = Handles.Store(v), ["$c"] = c };
                    return new JsonObject { ["$c"] = c };
                }
                return new JsonObject { ["$ref"] = Handles.Store(v) };
            }
            var roDictIface = t.GetInterfaces().FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IReadOnlyDictionary<,>));
            if (roDictIface != null && (!keepObject || expand))
            {
                var c = new JsonObject();
                foreach (var entry in (IEnumerable)v)
                {
                    if (entry == null) continue;
                    var et = entry.GetType();
                    var kVal = et.GetProperty("Key")?.GetValue(entry, null);
                    var vVal = et.GetProperty("Value")?.GetValue(entry, null);
                    var key = Convert.ToString(kVal, CultureInfo.InvariantCulture) ?? "";
                    c[key] = FromClr(vVal, false, childMode, depth + 1, visited);
                }
                if (expandMode == "both" || (keepObject && expand))
                    return new JsonObject { ["$ref"] = Handles.Store(v), ["$c"] = c };
                return new JsonObject { ["$c"] = c };
            }
            if (v is IList list && !keepObject && t.IsGenericType)
            {
                var ja = new JsonArray();
                foreach (var x in list) ja.Add(FromClr(x, false, childMode, depth + 1, visited));
                return ja;
            }
            if (t.IsValueType && !t.IsPrimitive)
            {
                // Structs map to containers, combining public fields and readable non-indexer properties.
                return new JsonObject { ["$c"] = SerializeMembers(v, t, childMode, depth + 1, visited) };
            }
            if (expand && depth < 8 && !IsNonExpandableRefType(t))
            {
                visited ??= new HashSet<object>(RefEqComparer.Instance);
                if (!visited.Add(v)) return null;
                try
                {
                    var c = SerializeMembers(v, t, "container", depth + 1, visited);
                    if (expandMode == "both" || keepObject)
                        return new JsonObject { ["$ref"] = Handles.Store(v), ["$c"] = c };
                    return new JsonObject { ["$c"] = c };
                }
                finally
                {
                    visited.Remove(v);
                }
            }
            return new JsonObject { ["$ref"] = Handles.Store(v) };
        }

        private JsonObject SerializeMembers(object v, Type t, string childMode, int depth, HashSet<object>? visited)
        {
            var c = new JsonObject();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var pr in t.GetProperties(BindingFlags.Public | BindingFlags.Instance))
            {
                if (!pr.CanRead || pr.GetIndexParameters().Length != 0) continue;
                if (!seen.Add(pr.Name)) continue;
                try { c[pr.Name] = FromClr(pr.GetValue(v, null), false, childMode, depth, visited); }
                catch { /* Skip properties whose getter throws so sibling DTO fields still serialize. */ }
            }
            foreach (var f in t.GetFields(BindingFlags.Public | BindingFlags.Instance))
            {
                if (!seen.Add(f.Name)) continue;
                try { c[f.Name] = FromClr(f.GetValue(v), false, childMode, depth, visited); }
                catch { /* Skip unreadable fields. */ }
            }
            return c;
        }

        private JsonNode Nested(Array a, int d, int[] idx, string childMode = "none", int depth = 0, HashSet<object>? visited = null)
        {
            var ja = new JsonArray();
            for (int i = 0; i < a.GetLength(d); i++)
            {
                idx[d] = i + a.GetLowerBound(d);
                ja.Add(d == a.Rank - 1 ? FromClr(a.GetValue(idx), false, childMode, depth, visited) : Nested(a, d + 1, idx, childMode, depth, visited));
            }
            return ja;
        }

        private static JsonNode Num(double d)
        {
            if (double.IsNaN(d)) return new JsonObject { ["$f"] = "NaN" };
            if (double.IsInfinity(d)) return new JsonObject { ["$f"] = d > 0 ? "Infinity" : "-Infinity" };
            return JsonValue.Create(d);
        }
    }

    /// <summary>ActiveX/COM through late binding (Task 36). Windows only; elsewhere every request is refused.</summary>
    internal static class Com
    {
        [DllImport("ole32.dll", CharSet = CharSet.Unicode)]
        private static extern int CLSIDFromProgID(string progId, out Guid clsid);

        [DllImport("oleaut32.dll")]
        private static extern int GetActiveObject(ref Guid clsid, IntPtr reserved, [MarshalAs(UnmanagedType.IUnknown)] out object obj);

        private static void RequireWindows()
        {
            if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) throw new PlatformNotSupportedException("Module not supported on this platform: ActiveX");
        }

        public static JsonNode Create(JsonObject p)
        {
            RequireWindows();
            var progId = p["progId"]?.ToString();
            var clsidText = p["clsid"]?.ToString();
            Guid clsid;
            if (!string.IsNullOrEmpty(clsidText)) clsid = new Guid(clsidText!);
            else if (CLSIDFromProgID(progId ?? "", out clsid) != 0) throw new InvalidOperationException("No ActiveX server is registered as " + progId + ".");
            object obj;
            var mode = p["mode"]?.ToString() ?? "create";
            if (mode == "attach" || mode == "attachOrCreate")
            {
                var hr = GetActiveObject(ref clsid, IntPtr.Zero, out obj);
                if (hr != 0)
                {
                    if (mode == "attach") throw new InvalidOperationException("No running instance of " + (progId ?? clsidText) + " to attach to.");
                    obj = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true)!)!;
                }
            }
            else obj = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true)!)!;
            return new JsonObject { ["$ref"] = Handles.Store(obj) };
        }

        [DllImport("oleaut32.dll", CharSet = CharSet.Unicode)]
        private static extern int LoadTypeLibEx(string szFile, int regKind, out ComTypes.ITypeLib pptlib);

        [ComImport]
        [Guid("00020400-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IDispatchInfo
        {
            [PreserveSig] int GetTypeInfoCount(out int pctinfo);
            [PreserveSig] int GetTypeInfo(int iTInfo, int lcid, out ComTypes.ITypeInfo ppTInfo);
        }

        private static string VtName(short vt) => ((VarEnum)(vt & 0x0fff)) switch
        {
            VarEnum.VT_EMPTY or VarEnum.VT_VOID => "Void",
            VarEnum.VT_I2 => "Int16",
            VarEnum.VT_I4 or VarEnum.VT_INT => "Int32",
            VarEnum.VT_I8 => "Int64",
            VarEnum.VT_UI1 => "Byte",
            VarEnum.VT_UI2 => "UInt16",
            VarEnum.VT_UI4 or VarEnum.VT_UINT => "UInt32",
            VarEnum.VT_UI8 => "UInt64",
            VarEnum.VT_R4 => "Single",
            VarEnum.VT_R8 => "Double",
            VarEnum.VT_CY => "Decimal",
            VarEnum.VT_DATE => "DateTime",
            VarEnum.VT_BSTR or VarEnum.VT_LPSTR or VarEnum.VT_LPWSTR => "String",
            VarEnum.VT_BOOL => "Boolean",
            VarEnum.VT_DISPATCH or VarEnum.VT_UNKNOWN => "Object",
            VarEnum.VT_VARIANT => "Variant",
            VarEnum.VT_SAFEARRAY => "Array",
            _ => "Variant",
        };

        private static string TypeDescName(ComTypes.TYPEDESC td)
        {
            if ((td.vt & 0x0fff) == (short)VarEnum.VT_PTR && td.lpValue != IntPtr.Zero)
            {
                var inner = Marshal.PtrToStructure<ComTypes.TYPEDESC>(td.lpValue);
                return TypeDescName(inner);
            }
            if ((td.vt & 0x2000) != 0) return "Array";
            return VtName(td.vt);
        }

        private static JsonObject? DescribeTypeInfo(ComTypes.ITypeInfo ti)
        {
            ti.GetDocumentation(-1, out var typeName, out var typeDoc, out _, out _);
            ti.GetTypeAttr(out var attrPtr);
            if (attrPtr == IntPtr.Zero) return null;
            try
            {
                var attr = Marshal.PtrToStructure<ComTypes.TYPEATTR>(attrPtr);
                if (attr.typekind != ComTypes.TYPEKIND.TKIND_DISPATCH
                    && attr.typekind != ComTypes.TYPEKIND.TKIND_INTERFACE
                    && attr.typekind != ComTypes.TYPEKIND.TKIND_COCLASS)
                {
                    return null;
                }

                // For coclasses, unwrap the default interface when available.
                if (attr.typekind == ComTypes.TYPEKIND.TKIND_COCLASS && attr.cImplTypes > 0)
                {
                    try
                    {
                        ti.GetRefTypeOfImplType(0, out var href);
                        ti.GetRefTypeInfo(href, out var implTi);
                        var inner = DescribeTypeInfo(implTi);
                        if (inner != null)
                        {
                            inner["name"] = typeName;
                            if (!string.IsNullOrEmpty(typeDoc)) inner["doc"] = typeDoc;
                            return inner;
                        }
                    }
                    catch { /* fall through */ }
                }

                var members = new JsonArray();
                var seen = new HashSet<string>(StringComparer.Ordinal);
                for (int i = 0; i < attr.cFuncs; i++)
                {
                    ti.GetFuncDesc(i, out var fdPtr);
                    if (fdPtr == IntPtr.Zero) continue;
                    try
                    {
                        var fd = Marshal.PtrToStructure<ComTypes.FUNCDESC>(fdPtr);
                        // Skip IUnknown / IDispatch internal methods.
                        if (fd.memid >= 0x60000000 && fd.memid < 0x60020000) continue;

                        var names = new string[fd.cParams + 1];
                        ti.GetNames(fd.memid, names, names.Length, out var got);
                        if (got == 0 || string.IsNullOrEmpty(names[0])) continue;
                        var mName = names[0];
                        if (mName.StartsWith("_", StringComparison.Ordinal)) continue;

                        ti.GetDocumentation(fd.memid, out _, out var mDoc, out _, out _);

                        string kind = "method";
                        string? access = null;
                        if ((fd.invkind & ComTypes.INVOKEKIND.INVOKE_PROPERTYGET) != 0) { kind = "property"; access = "get"; }
                        else if ((fd.invkind & ComTypes.INVOKEKIND.INVOKE_PROPERTYPUT) != 0 || (fd.invkind & ComTypes.INVOKEKIND.INVOKE_PROPERTYPUTREF) != 0) { kind = "property"; access = "set"; }

                        var key = $"{kind}:{access}:{mName}:{fd.cParams}";
                        if (!seen.Add(key)) continue;

                        var ps = new JsonArray();
                        int elemSize = Marshal.SizeOf<ComTypes.ELEMDESC>();
                        for (int pi = 0; pi < fd.cParams; pi++)
                        {
                            var ed = Marshal.PtrToStructure<ComTypes.ELEMDESC>(IntPtr.Add(fd.lprgelemdescParam, pi * elemSize));
                            var pFlags = ed.desc.paramdesc.wParamFlags;
                            string dir = (pFlags & ComTypes.PARAMFLAG.PARAMFLAG_FRETVAL) != 0
                                ? "return"
                                : ((pFlags & ComTypes.PARAMFLAG.PARAMFLAG_FIN) != 0 && (pFlags & ComTypes.PARAMFLAG.PARAMFLAG_FOUT) != 0)
                                    ? "inout"
                                    : (pFlags & ComTypes.PARAMFLAG.PARAMFLAG_FOUT) != 0
                                        ? "out"
                                        : "in";
                            var pName = (pi + 1 < got && !string.IsNullOrEmpty(names[pi + 1])) ? names[pi + 1] : $"arg{pi}";
                            ps.Add(new JsonObject { ["name"] = pName, ["type"] = TypeDescName(ed.tdesc), ["direction"] = dir });
                        }

                        var retName = TypeDescName(fd.elemdescFunc.tdesc);
                        if (kind == "method" && retName != "Void" && !ps.Any(x => x?["direction"]?.ToString() == "return"))
                        {
                            ps.Add(new JsonObject { ["name"] = "return", ["type"] = retName, ["direction"] = "return" });
                        }
                        if (kind == "property" && access == "get" && !ps.Any(x => x?["direction"]?.ToString() == "return"))
                        {
                            ps.Add(new JsonObject { ["name"] = "return", ["type"] = retName, ["direction"] = "return" });
                        }

                        var mo = new JsonObject
                        {
                            ["kind"] = kind,
                            ["name"] = mName,
                            ["returnType"] = retName,
                            ["params"] = ps,
                        };
                        if (access != null) mo["access"] = access;
                        if (!string.IsNullOrWhiteSpace(mDoc)) mo["doc"] = mDoc;
                        members.Add(mo);
                    }
                    finally
                    {
                        ti.ReleaseFuncDesc(fdPtr);
                    }
                }
                if (members.Count == 0 && attr.typekind != ComTypes.TYPEKIND.TKIND_COCLASS) return null;
                var to = new JsonObject { ["name"] = typeName, ["members"] = members };
                if (!string.IsNullOrWhiteSpace(typeDoc)) to["doc"] = typeDoc;
                return to;
            }
            finally
            {
                ti.ReleaseTypeAttr(attrPtr);
            }
        }

        public static JsonNode Describe(JsonObject p)
        {
            RequireWindows();
            var path = p["path"]?.ToString();
            var progId = p["progId"]?.ToString();
            var clsidText = p["clsid"]?.ToString();
            var types = new JsonArray();
            string serverLabel = path ?? progId ?? clsidText ?? "";

            if (!string.IsNullOrEmpty(path) && System.IO.File.Exists(path))
            {
                int hr = LoadTypeLibEx(path!, 2 /* REGKIND_NONE */, out var tlib);
                if (hr != 0 || tlib == null) throw new InvalidOperationException($"No COM type library found in \"{path}\" (HRESULT 0x{hr:X8}).");
                int count = tlib.GetTypeInfoCount();
                for (int i = 0; i < count; i++)
                {
                    try
                    {
                        tlib.GetTypeInfo(i, out var ti);
                        var info = DescribeTypeInfo(ti);
                        if (info != null) types.Add(info);
                    }
                    catch { /* skip broken entries */ }
                }
                return new JsonObject { ["ok"] = true, ["server"] = serverLabel, ["types"] = types };
            }

            Guid clsid;
            if (!string.IsNullOrEmpty(clsidText)) clsid = new Guid(clsidText!);
            else if (CLSIDFromProgID(progId ?? "", out clsid) != 0) throw new InvalidOperationException("No ActiveX server is registered as " + progId + ".");

            object? obj = null;
            try
            {
                obj = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true)!)!;
                if (obj is IDispatchInfo disp)
                {
                    if (disp.GetTypeInfoCount(out var tic) == 0 && tic > 0 && disp.GetTypeInfo(0, 0, out var ti) == 0 && ti != null)
                    {
                        var info = DescribeTypeInfo(ti);
                        if (info != null) types.Add(info);
                    }
                }
                return new JsonObject { ["ok"] = true, ["server"] = serverLabel, ["types"] = types };
            }
            finally
            {
                if (obj != null && Marshal.IsComObject(obj)) { try { Marshal.ReleaseComObject(obj); } catch { } }
            }
        }

        public static JsonNode? Invoke(JsonObject p, JsonNode? callId)
        {
            RequireWindows();
            var target = Handles.Get(p["instance"]!.ToString());
            var member = p["member"]!.ToString();
            var kind = p["kind"]?.ToString() ?? "method";
            var conv = new Converter(callId);
            var args = (p["args"] as JsonArray ?? new JsonArray()).Select(n => conv.ToClr(n, typeof(object))).ToArray();
            var flags = kind == "get" ? BindingFlags.GetProperty : kind == "set" ? BindingFlags.SetProperty : BindingFlags.InvokeMethod;
            var result = target.GetType().InvokeMember(member, flags, null, target, args, CultureInfo.InvariantCulture);
            return kind == "set" ? null : conv.FromClr(result);
        }
    }
}
