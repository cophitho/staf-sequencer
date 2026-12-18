# Adapters, Mixed 32/64-bit DLLs & Host Protocol

STAF Sequencer executes all user code modules in **isolated out-of-process hosts** over stdio (4-byte little-endian length-prefixed UTF-8 JSON — never an open TCP port). A crash, segfault, or hang in a DLL costs a host restart, never the sequencer engine.

---

## Mixed 32-bit (x86) & 64-bit (x64) Execution on One 64-bit Station

Unlike NI TestStand — where a 64-bit installation cannot load 32-bit DLLs or 32-bit .NET assemblies — **a single 64-bit STAF Sequencer instance automatically detects each library's PE machine type and CLR COR20 flags** (`peImageInfo()` in `src/adapters/c-proto.ts`) and routes it to the matching isolated host process:

| Code Module | Detected Image Info | Host Process Launched |
|---|---|---|
| Native C/C++ DLL (`x64`) | `machine: 'x64'`, `isManaged: false` | `native-host/host.mjs` (`koffi`, 64-bit) |
| Native C/C++ DLL (`x86`) | `machine: 'x86'`, `isManaged: false` | Built-in `hosts/dotnet-host/bin-fx-x86/publish/TestSequencer.DotNetHost.exe --native` (or user `x86NodePath` / x86 `dotnet.exe --native`) |
| .NET 8+ / .NET Standard (`AnyCPU` / `x64`) | `kind: 'core' \| 'standard'`, `bitness: 'anycpu' \| 'x64'` | `dotnet` (x64) running `TestSequencer.DotNetHost.dll` |
| .NET 8+ (`x86` / `32BITREQUIRED`) | `kind: 'core'`, `bitness: 'x86'` | `C:\Program Files (x86)\dotnet\dotnet.exe` (or `x86DotnetPath`) running `TestSequencer.DotNetHost.dll` |
| .NET Framework 4.8 (`AnyCPU` / `x64`) | `kind: 'framework'`, `bitness: 'anycpu' \| 'x64'` | `hosts/dotnet-host/bin-fx/publish/TestSequencer.DotNetHost.exe` (x64) |
| .NET Framework 4.8 (`x86` / `32BITREQUIRED`) | `kind: 'framework'`, `bitness: 'x86'` | `hosts/dotnet-host/bin-fx-x86/publish/TestSequencer.DotNetHost.exe` (x86) |

Both 32-bit and 64-bit modules can be called **in the same sequence file, back-to-back**. Try the included runnable example:

- Source & build script: [`examples/dlls/staf-sim-dut/`](../../examples/dlls/staf-sim-dut/README.md)
- Demo sequence: [`examples/sequences/Mixed_32bit_64bit_DLL_Demo.seq`](../../examples/sequences/Mixed_32bit_64bit_DLL_Demo.seq)

### Building All Hosts Locally

```powershell
node scripts/build-hosts.mjs --only dotnet
```

This publishes all three Windows targets:
1. `hosts/dotnet-host/bin/publish/TestSequencer.DotNetHost.dll` (`net8.0` AnyCPU)
2. `hosts/dotnet-host/bin-fx/publish/TestSequencer.DotNetHost.exe` (`net48` **x64**)
3. `hosts/dotnet-host/bin-fx-x86/publish/TestSequencer.DotNetHost.exe` (`net48` **x86**, doubles as the zero-setup `--native` 32-bit C/C++ DLL bridge)

---

## C/C++ DLL & LabWindows/CVI Adapter

### `ModuleCall` fields
- `path`: DLL / `.so` / `.dylib` path (resolved via search directories; off Windows, `Foo.dll` automatically checks `Foo.dylib`, `libFoo.dylib`, `Foo.so`, `libFoo.so`).
- `member` (or `entry`): exported C function name.
- `extra.header`: optional C header file (`.h`) parsed by `src/adapters/c-proto.ts` (supports `typedef`, `struct`, `#pragma pack`, `enum`, `#define` integer constants, and `__cdecl` / `__stdcall` / `__fastcall` / `__thiscall` / `WINAPI` / `CVIFUNC` / `CVICALLBACK`).
- `extra.callingConvention`: `'cdecl' | 'stdcall' | 'fastcall' | 'thiscall'` (defaults to `'cdecl'`).
- `extra.returnType`: return C type when no header is supplied.
- `extra.structs`: inline struct map `{ Name: { fields: [{ name, type }], pack? } }`.
- `params[]`: `{ name, direction: 'in' | 'out' | 'inout' | 'return', type?, valueExpr, extra?: { arrayLength?, bufferSize? } }`.

### Parameter & Pointer Rules
- **Output string buffer (`char *`, `wchar_t *`)**: pass `direction: 'out'` (or `'inout'`) and `extra.bufferSize` (defaults to `1024`).
- **Arrays (`double *`, `int32_t *`, `T[]`)**: pass an array expression or `extra.arrayLength`. Output arrays default to the target variable's length.
- **Structs**: mapped by field name (case-insensitive) or by position, honoring `#pragma pack(1|2|4|8)`.
- **Opaque pointers (`void *`, `void **`)**: returned as `ptr:<n>` handles stored in `Reference` variables across steps.

---

## .NET Adapter (`DotNet`)

In Step Settings, selecting a `.NET` assembly file (or picking one from the **GAC** button covering Windows `GAC_MSIL`/`GAC_32`/`GAC_64` and `.NET 8+` shared runtimes) automatically reflects the assembly via the matching x86/x64 host to populate the **Root Class** dropdown, **`.NET Invocation`** prototype dropdown (`<Use Existing Object>`, constructors `[Create Object]`, static methods `(static)`, instance methods, property/field `[get]`/`[set]`), and `ParamsTable` types/directions.

### `ModuleCall` fields
- `path`: assembly path (`.dll` / `.exe`), or `extra.assemblyName` for runtime assemblies (e.g. `"System.Runtime"`).
- `className`: full CLR type name (nested types accept `.` or `+`).
- `member`: method, property, or field name.
- `extra.memberKind`: `'method' | 'property' | 'field' | 'constructor'`.
- `extra.access`: `'get' | 'set'` (properties and fields).
- `extra.static`: `true` for static members.
- `extra.instance`: lookup expression for the `Reference` variable holding the object instance (`netobj:<n>`).
- `params[].type`: CLR type string for overload resolution (`"System.Double"`, `"System.Int32"`, etc.). `inout` = `ref`, `out` = `out`.

### Sequence Context API Shim (`TestSequencer.ApiShim`)
Enable by setting `SQ_ENABLE_API_SHIM=1`. When a parameter is marked as a sequence context reference, the host sends reverse RPC requests (`{"id":"h1","method":"ctx","params":{...},"for":<callId>}`) back to the engine so .NET code modules can read/write variables and inspect execution metadata safely.

---

## Direct NI LabVIEW Adapter (No LabFlow Required)

Configured under **Adapter Configuration → LabVIEW** (`src/adapters/labview-direct.ts`):

1. **Direct ActiveX / COM VI Server** (Windows default): invokes `LabVIEW.Application` via PowerShell COM automation.
2. **Direct TCP Runtime Bridge** (`LVBRIDGE::host::port`): native `node:net` client speaking 4-byte LE length-prefixed JSON to a VI Server gateway next to the LabVIEW Run-Time Engine.
3. **LabVIEW CLI**: launches `LabVIEWCLI.exe` headless operations.
4. **Shared Library (`.dll`/`.so`/`.dylib`)**: delegates directly to `NativeAdapter` (with automatic 32-bit / 64-bit routing on Windows).
5. **LabFlow (optional)**: retained as a fallback if installed.

---

## DAQ Class Steps & SCPI Instruments

- **Built-in DAQ steps** (`src/shared/steps/builtins/daq.ts`):
  - `STAF_DaqAnalogInput`
  - `STAF_DaqAnalogOutput`
  - `STAF_DaqDigitalIO`
  - `STAF_DaqCounter`
  - `STAF_DaqTask`
- **Simulated resource:** `SIM::DAQ` provides stateful AO→AI loopback, DIO, counter, and task state, and automatically sets `simulated: true` on result records (`sx.markSimulated()`).
- **Hardware driver:** On Windows, physical DAQmx resources dynamically load `nicaiu.dll` via `koffi`.

---

## Out-of-Process Host Wire Protocol

Every host (`native-host`, `dotnet-host`, `python-host`, `dotnet-host --native`) uses the exact same stdio framing:

- **Frame:** `uint32_le length` followed by `length` bytes of UTF-8 JSON (max `256 MiB`).
- **Engine → Host:** `{"id": 1, "method": "call", "params": {...}}`
- **Host → Engine:** `{"id": 1, "result": ...}` or `{"id": 1, "error": {"message": "...", "code": -17000, "traceback": "..."}}`
- **Reverse Callback (API shim):** `{"id": "h1", "method": "ctx", "params": {...}, "for": 1}`

### Tagged JSON Value Encoding (`src/adapters/wire.ts`)

| Wire Tag | Meaning |
|---|---|
| `{"$i64": "4611686018427387905"}` | Signed 64-bit integer outside JS safe integer range |
| `{"$u64": "..."}` | Unsigned 64-bit integer |
| `{"$f": "NaN" \| "Infinity" \| "-Infinity"}` | Non-finite IEEE-754 float |
| `{"$b64": "..."}` | Raw `byte[]` / `Buffer` payload |
| `{"$c": { ... }}` | Named container / struct / dictionary |
| `{"$ref": "netobj:1" \| "ptr:1"}` | Opaque object or native pointer handle |
| `{"$ctx": "<token>"}` | SequenceContext handle for the API shim |
