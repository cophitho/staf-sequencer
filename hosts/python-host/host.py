#!/usr/bin/env python3
"""Test Sequencer Python adapter host (Task 33). Standard library only.

One process is one interpreter session (Global, Per Execution, Per Thread or an Object Reference session).
It speaks length-prefixed JSON over stdio: 4-byte little-endian length, then UTF-8 JSON. Values use the tagged
encoding in src/adapters/wire.ts. The protocol owns the real stdout; user prints go to stderr.

Requests (engine -> host): ping, call, release, unload, sessionInfo.
Requests (host -> engine), only while serving a call: ctx (the API shim, Task 39).
"""
import importlib
import importlib.util
import json
import os
import queue
import struct
import sys
import threading
import traceback
import types

# ---- stdio: keep fd 1 for frames, send everything user code prints to stderr ----------------------
_proto_out = os.fdopen(os.dup(1), "wb", buffering=0)
os.dup2(2, 1)
sys.stdout = sys.stderr
_proto_in = sys.stdin.buffer
_write_lock = threading.Lock()


def _send(msg):
    body = json.dumps(msg, ensure_ascii=False, allow_nan=False).encode("utf-8")
    with _write_lock:
        _proto_out.write(struct.pack("<I", len(body)) + body)


def _read_exact(n):
    buf = b""
    while len(buf) < n:
        chunk = _proto_in.read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf


def _read_frame():
    head = _read_exact(4)
    if head is None:
        return None
    (n,) = struct.unpack("<I", head)
    body = _read_exact(n)
    if body is None:
        return None
    return json.loads(body.decode("utf-8"))


# ---- object handles -----------------------------------------------------------------------------
SESSION = os.environ.get("SQ_PY_SESSION", "s0")
_handles = {}
_next_handle = [1]


def _store(obj):
    for hid, o in _handles.items():
        if o is obj:
            return hid
    hid = "pyobj:%s:%d" % (SESSION, _next_handle[0])
    _next_handle[0] += 1
    _handles[hid] = obj
    return hid


def _lookup(hid):
    if hid in _handles:
        return _handles[hid]
    parts = hid.split(":")
    if len(parts) >= 3 and parts[0] == "pyobj" and parts[1] != SESSION:
        raise RuntimeError(
            "This Python object was created in another interpreter session (%s). "
            "Use a Python object only in the session that created it." % parts[1])
    raise RuntimeError("The object reference %s no longer holds a Python object." % hid)


# ---- value conversion ---------------------------------------------------------------------------
_MAX_SAFE = 2 ** 53


def _numpy():
    try:
        import numpy  # noqa: optional, only when a step asks for NumPy arrays
        return numpy
    except ImportError:
        raise RuntimeError("This step passes an array as a NumPy array, but NumPy is not installed in this Python.")


def from_wire(w, hint=None, ctx_factory=None):
    """Wire value -> Python. hint is the step's Parameter Type: Dict, Tuple, List, NumPyArray, Dynamic."""
    h = (hint or "").lower()
    if w is None or isinstance(w, (bool, str)):
        return w
    if isinstance(w, (int, float)):
        if h in ("int", "int64", "uint64", "integer") and isinstance(w, float) and w.is_integer():
            return int(w)
        return w
    if isinstance(w, list):
        items = [from_wire(x, None, ctx_factory) for x in w]
        if h in ("numpyarray", "numpy", "ndarray"):
            return _numpy().array(items)
        if h == "tuple":
            return tuple(items)
        return items
    if isinstance(w, dict):
        if "$i64" in w:
            return int(w["$i64"])
        if "$u64" in w:
            return int(w["$u64"])
        if "$f" in w:
            return float(w["$f"].replace("Infinity", "inf"))
        if "$ref" in w:
            ref = w["$ref"]
            if ref.startswith("pysession:"):
                return None
            return _lookup(ref)
        if "$ctx" in w:
            if ctx_factory is None:
                raise RuntimeError("The sequence context cannot be passed to this module.")
            return ctx_factory(w["$ctx"])
        if "$b64" in w:
            import base64
            return base64.b64decode(w["$b64"])
        if "$tuple" in w:
            return tuple(from_wire(x, None, ctx_factory) for x in w["$tuple"])
        fields = w.get("$c", w)
        if h == "tuple":
            return tuple(from_wire(v, None, ctx_factory) for v in fields.values())
        return {k: from_wire(v, None, ctx_factory) for k, v in fields.items()}
    raise RuntimeError("Unsupported value from the engine: %r" % (w,))


def to_wire(v):
    """Python -> wire value. Anything without a TestStand equivalent is kept here and passed back as a handle."""
    import enum
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, enum.Enum):
        return to_wire(v.value)
    if isinstance(v, int):
        if -_MAX_SAFE <= v <= _MAX_SAFE:
            return v
        if v < 0:
            if v < -(2 ** 63):
                raise OverflowError("The integer %d does not fit in a signed 64-bit number." % v)
            return {"$i64": str(v)}
        if v >= 2 ** 64:
            raise OverflowError("The integer %d does not fit in a 64-bit number." % v)
        return {"$u64": str(v)} if v >= 2 ** 63 else {"$i64": str(v)}
    if isinstance(v, float):
        if v != v:
            return {"$f": "NaN"}
        if v in (float("inf"), float("-inf")):
            return {"$f": "Infinity" if v > 0 else "-Infinity"}
        return v
    if isinstance(v, (bytes, bytearray)):
        import base64
        return {"$b64": base64.b64encode(bytes(v)).decode("ascii")}
    if isinstance(v, tuple):
        return {"$tuple": [to_wire(x) for x in v]}
    if isinstance(v, list):
        return [to_wire(x) for x in v]
    if isinstance(v, dict) and all(isinstance(k, str) for k in v.keys()):
        return {"$c": {k: to_wire(x) for k, x in v.items()}}
    mod = type(v).__module__
    if mod == "numpy":
        if hasattr(v, "tolist"):
            return to_wire(v.tolist())
    return {"$ref": _store(v)}


# ---- modules ------------------------------------------------------------------------------------
_modules = {}   # abs path -> (module, mtime)


def _namespace_for(path):
    """NI Python Namespaces: a module under a package is named from the top-most package; otherwise its stem."""
    path = os.path.abspath(path)
    if os.path.isdir(path):
        pkg_dir, stem = path, None
    else:
        pkg_dir, stem = os.path.dirname(path), os.path.splitext(os.path.basename(path))[0]
    parts = [] if stem is None or stem == "__init__" else [stem]
    root = pkg_dir
    while os.path.isfile(os.path.join(root, "__init__.py")):
        parts.insert(0, os.path.basename(root))
        root = os.path.dirname(root)
    if stem is not None and len(parts) == 1 and root == pkg_dir:
        return parts[0], root, False
    return ".".join(parts), root, True


def load_module(path, reload_modified=False):
    path = os.path.abspath(path)
    mtime = os.path.getmtime(path) if os.path.exists(path) else 0
    hit = _modules.get(path)
    if hit is not None:
        if not reload_modified or hit[1] == mtime:
            return hit[0]
        mod = importlib.reload(hit[0])
        _modules[path] = (mod, mtime)
        return mod
    if not os.path.exists(path):
        raise FileNotFoundError("Python module not found: %s" % path)
    name, root, in_package = _namespace_for(path)
    if root not in sys.path:
        sys.path.insert(0, root)
    if in_package:
        mod = importlib.import_module(name)
    else:
        # Two modules with one name from different folders: give the second its own key (NI namespaces).
        key = name
        existing = sys.modules.get(key)
        if existing is not None and os.path.abspath(getattr(existing, "__file__", "") or "") != path:
            key = "%s__%x" % (name, abs(hash(path)))
        spec = importlib.util.spec_from_file_location(key, path)
        mod = importlib.util.module_from_spec(spec)
        sys.modules[key] = mod
        try:
            spec.loader.exec_module(mod)
        except BaseException:
            sys.modules.pop(key, None)
            raise
    _modules[path] = (mod, mtime)
    return mod


def unload_module(path):
    path = os.path.abspath(path)
    hit = _modules.pop(path, None)
    if hit is None:
        return False
    for k, m in list(sys.modules.items()):
        if m is hit[0]:
            del sys.modules[k]
    return True


# ---- calls --------------------------------------------------------------------------------------
class _Ctx:
    """Serves the API shim's requests for one call."""

    def __init__(self, call_id):
        self.call_id = call_id

    def make(self, token):
        shim = _shim()
        return shim.SequenceContext(lambda op, **kw: _rpc(self.call_id, token, op, kw))


def _shim():
    if os.environ.get("SQ_ENABLE_API_SHIM") not in ("1", "true", "yes"):
        raise RuntimeError("The TestStand API shim is off. Set SQ_ENABLE_API_SHIM=1 to pass ThisContext to Python.")
    shim_dir = os.environ.get("SQ_API_SHIM_PY")
    if shim_dir and shim_dir not in sys.path:
        sys.path.insert(0, shim_dir)
    import teststand_shim
    return teststand_shim


_rpc_waiting = {}
_rpc_lock = threading.Lock()
_rpc_seq = [0]


def _rpc(call_id, token, op, kw):
    with _rpc_lock:
        _rpc_seq[0] += 1
        rid = "h%d" % _rpc_seq[0]
        slot = {"event": threading.Event()}
        _rpc_waiting[rid] = slot
    params = {"token": token, "op": op}
    for k, v in kw.items():
        params[k] = to_wire(v)
    _send({"id": rid, "method": "ctx", "params": params, "for": call_id})
    slot["event"].wait()
    if "error" in slot:
        raise RuntimeError(slot["error"].get("message", "The engine refused the request."))
    return from_wire(slot.get("result"))


def do_call(p, call_id):
    module = load_module(p["module"], bool(p.get("reloadModified")))
    scope = p.get("scope", "module")
    op = p.get("op", "call")
    name = p.get("name") or ""
    hints = p.get("hints") or []
    ctx = _Ctx(call_id)
    args = [from_wire(a, hints[i] if i < len(hints) else None, ctx.make) for i, a in enumerate(p.get("args") or [])]

    if scope == "module":
        target = module
    else:
        cls_name = p.get("className") or ""
        target = module
        for part in cls_name.split("."):
            if not hasattr(target, part):
                raise AttributeError("Class %s not found in module %s." % (cls_name, module.__name__))
            target = getattr(target, part)
        if scope == "instance":
            inst_ref = p.get("instance")
            if not inst_ref:
                raise RuntimeError("The Class Instance object reference is empty. Create the class instance first.")
            target = _lookup(inst_ref)

    if op == "create":
        if scope == "module":
            raise RuntimeError("Create Class Instance needs a class.")
        return to_wire(target(*args))
    if op == "get":
        return to_wire(getattr(target, name))
    if op == "set":
        if len(args) != 1:
            raise RuntimeError("Set Attribute takes exactly one value.")
        setattr(target, name, args[0])
        return None
    fn = getattr(target, name, None)
    if fn is None:
        raise AttributeError("%s has no function or method named %s." % (getattr(target, "__name__", type(target).__name__), name))
    if not callable(fn):
        raise TypeError("%s is not callable." % name)
    result = fn(*args)
    # Lists and dicts passed in may have been changed in place: return them so out/inout parameters see it.
    return {"$result": to_wire(result), "$args": [to_wire(a) if isinstance(a, (list, dict)) else None for a in args]}


def handle(msg):
    method = msg.get("method")
    p = msg.get("params") or {}
    if method == "call":
        return do_call(p, msg.get("id"))
    if method == "release":
        for hid in p.get("handles") or []:
            _handles.pop(hid, None)
        return None
    if method == "unload":
        return unload_module(p["module"])
    if method == "sessionInfo":
        return {"session": SESSION, "version": "%d.%d.%d" % sys.version_info[:3], "executable": sys.executable,
                "prefix": sys.prefix, "path": sys.path, "handles": len(_handles)}
    if method == "eval":   # tests and the console: evaluate an expression in a module's namespace
        mod = load_module(p["module"]) if p.get("module") else types.ModuleType("console")
        return to_wire(eval(p["expr"], vars(mod)))
    raise RuntimeError("Unknown request %s." % method)


def _reader(calls):
    while True:
        msg = _read_frame()
        if msg is None:
            calls.put(None)
            return
        if "method" not in msg:
            slot = _rpc_waiting.pop(msg.get("id"), None)
            if slot is not None:
                if "error" in msg:
                    slot["error"] = msg["error"]
                else:
                    slot["result"] = msg.get("result")
                slot["event"].set()
            continue
        if msg.get("method") == "ping":
            # Answered on the reader thread: a busy module does not make the process look dead.
            _send({"id": msg["id"], "result": {"pong": True, "session": SESSION}})
            continue
        calls.put(msg)


def main():
    calls = queue.Queue()
    threading.Thread(target=_reader, args=(calls,), daemon=True).start()
    while True:
        msg = calls.get()
        if msg is None:
            break
        try:
            result = handle(msg)
            _send({"id": msg["id"], "result": result})
        except BaseException as e:  # SystemExit and KeyboardInterrupt from a module are errors too
            tb = traceback.format_exc()
            _send({"id": msg["id"], "error": {"message": "%s: %s" % (type(e).__name__, e), "traceback": tb, "code": -17000}})
    os._exit(0)


if __name__ == "__main__":
    main()
