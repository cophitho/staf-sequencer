// The sequence context for .NET code modules (Task 39). GATED: the host hands one of these to a module only when
// the engine runs with SQ_ENABLE_API_SHIM=1. Every call goes back to the engine through the host's stdio.
// Member names follow the TestStand API that customer modules already call (plan D5).
using System;
using System.Collections.Generic;

namespace TestSequencer.ApiShim
{
    /// <summary>PropertyOptions bits the shim honours.</summary>
    public static class PropertyOptions
    {
        public const int PropOption_NoOptions = 0x0;
        public const int PropOption_InsertIfMissing = 0x1;
    }

    /// <summary>Sends one request to the engine: operation name and arguments; returns the engine's answer.</summary>
    public delegate object? ContextRpc(string op, IDictionary<string, object?> args);

    public class PropertyObject
    {
        protected readonly ContextRpc Rpc;
        protected readonly string Root;

        public PropertyObject(ContextRpc rpc, string root = "")
        {
            Rpc = rpc;
            Root = root ?? "";
        }

        protected string PathOf(string lookup)
        {
            lookup ??= "";
            if (Root.Length == 0) return lookup;
            if (lookup.Length == 0) return Root;
            return Root + (lookup.StartsWith("[") ? "" : ".") + lookup;
        }

        private object? Call(string op, string lookup, int options, object? value = null, bool hasValue = false)
        {
            var args = new Dictionary<string, object?> { ["lookup"] = PathOf(lookup), ["options"] = options };
            if (hasValue) args["value"] = value;
            return Rpc(op, args);
        }

        public double GetValNumber(string lookupString, int options) => Convert.ToDouble(Call("GetValNumber", lookupString, options));
        public void SetValNumber(string lookupString, int options, double newValue) => Call("SetValNumber", lookupString, options, newValue, true);
        public string GetValString(string lookupString, int options) => Convert.ToString(Call("GetValString", lookupString, options)) ?? "";
        public void SetValString(string lookupString, int options, string newValue) => Call("SetValString", lookupString, options, newValue, true);
        public bool GetValBoolean(string lookupString, int options) => Convert.ToBoolean(Call("GetValBoolean", lookupString, options));
        public void SetValBoolean(string lookupString, int options, bool newValue) => Call("SetValBoolean", lookupString, options, newValue, true);
        public object? GetValVariant(string lookupString, int options) => Call("GetVal", lookupString, options);
        public void SetValVariant(string lookupString, int options, object? newValue) => Call("SetVal", lookupString, options, newValue, true);
        public bool Exists(string lookupString, int options) => Convert.ToBoolean(Call("Exists", lookupString, options));

        public PropertyObject GetPropertyObject(string lookupString, int options)
        {
            if (!Exists(lookupString, options)) throw new KeyNotFoundException($"Unknown variable or property name '{PathOf(lookupString)}'.");
            return new PropertyObject(Rpc, PathOf(lookupString));
        }

        public object? Evaluate(string expression) => Rpc("Evaluate", new Dictionary<string, object?> { ["expr"] = expression });
    }

    /// <summary>ThisContext. Also usable through AsPropertyObject(), as TestStand modules often do.</summary>
    public class SequenceContext : PropertyObject
    {
        public SequenceContext(ContextRpc rpc) : base(rpc, "") { }
        public PropertyObject AsPropertyObject() => new PropertyObject(Rpc, "");
        public PropertyObject Locals => new PropertyObject(Rpc, "Locals");
        public PropertyObject Parameters => new PropertyObject(Rpc, "Parameters");
        public PropertyObject FileGlobals => new PropertyObject(Rpc, "FileGlobals");
        public PropertyObject StationGlobals => new PropertyObject(Rpc, "StationGlobals");
        public PropertyObject Step => new PropertyObject(Rpc, "Step");
        public void OutputMessage(string message) => Rpc("OutputMessage", new Dictionary<string, object?> { ["expr"] = message });
    }
}
