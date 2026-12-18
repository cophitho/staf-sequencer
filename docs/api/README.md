# STAF Sequencer Developer API Documentation

Welcome to the developer documentation for **STAF Sequencer** (`testsequencer.v1`).
Use these guides to build custom Operator Interfaces, automate test stations remotely over gRPC, write 32-bit and 64-bit code modules in C/C++, .NET, Python, or LabVIEW, monitor stations over HTTP/SSE, and author process models or result-processing plug-ins.

## Architecture Overview

```mermaid
flowchart LR
  subgraph Clients["External Clients & UIs"]
    TS["TypeScript SDK (sdk/ts)"]
    CS[".NET SDK (sdk/dotnet)"]
    PY["Python SDK (sdk/python)"]
    Web["Web Browser / MES (HTTP + SSE)"]
    OIs["Custom Operator UI (window.sq / ui-profiles.json)"]
  end

  subgraph Core["STAF Sequencer (64-bit Main Process)"]
    GRPC["gRPC Server (testsequencer.v1 :50411)"]
    MON["Web Station Monitor (:50480)"]
    ENG["StationCore & Sequence Engine"]
    PRE["Electron Preload IPC (window.sq.*)"]
  end

  subgraph Hosts["Isolated Out-of-Process Adapter Hosts"]
    NAT64["native-host (x64 koffi)"]
    NAT86["native-host (x86 bridge: bin-fx-x86 --native)"]
    NET64[".NET Host (net8 / net48 x64)"]
    NET86[".NET Host (net8 / net48 x86)"]
    PYH["python-host (stdio JSON-RPC)"]
    LV["LabVIEW Direct (ActiveX / LVBRIDGE TCP / CLI)"]
    DAQ["DAQ / SCPI (SIM::* / nicaiu.dll)"]
  end

  TS & CS & PY --> GRPC
  Web --> MON
  OIs --> PRE
  GRPC & MON & PRE --> ENG
  ENG --> NAT64 & NAT86 & NET64 & NET86 & PYH & LV & DAQ
```

## Documentation Guides

| Guide | What it covers |
|---|---|
| [gRPC Engine API (`testsequencer.v1`)](./grpc-engine-api.md) | All 7 gRPC services, RPC methods, message schemas, Bearer session auth, mutual TLS (`api.json`), and TypeScript / C# / Python SDK examples |
| [Adapters, Mixed 32/64-bit DLLs & Host Protocol](./adapters-and-code-modules.md) | Calling **32-bit (x86) and 64-bit (x64)** C/C++ DLLs and .NET assemblies from one 64-bit station, C headers, structs, `TestSequencer.ApiShim`, Python, Direct NI LabVIEW, DAQ, and the stdio wire protocol |
| [Custom Operator UI, Web Monitor & Extensions](./custom-operator-ui-and-web-api.md) | Preload IPC (`window.sq.*`), Visual UI Builder profiles (`ui-profiles.json`), station tasks & metrics, Web Station Monitor REST + SSE API, Portable Test Distribution (`staf-dist.json`), and Process Model / Plug-in `.seq` contracts |

## Related Reference Docs

- [Step Types Reference](../step-types.md)
- [Expression Functions Reference](../expression-functions.md)
- [XML Sequence Format Grammar](../format/xml-grammar.md)
- [Coming from NI TestStand](../coming-from-teststand.md)
- [What's Built (Dialog & Feature Matrix)](../whats-built.md)
- [Protobuf Contract (`proto/testsequencer.v1.proto`)](../../proto/testsequencer.v1.proto)

## Official SDKs

| Language | Path | Status | Transport |
|---|---|---|---|
| **TypeScript / Node.js** | [`sdk/ts`](../../sdk/ts/src/index.ts) | Ready (live-tested) | gRPC over HTTP/2 (`@grpc/grpc-js`) |
| **C# / .NET 8+** | [`sdk/dotnet`](../../sdk/dotnet/README.md) | Ready (live-tested) | gRPC over HTTP/2 (`Grpc.Net.Client`) |
| **Python 3** | [`sdk/python`](../../sdk/python/README.md) | Syntax-checked (`py_compile`) | gRPC over HTTP/2 (`grpcio` + `testsequencer_v1.desc`) |

## Quick Security & Provenance Model

- **Local-first defaults:** gRPC listens on `127.0.0.1:50411` (plain HTTP/2, loopback only). The Web Station Monitor binds to `127.0.0.1:50480` by default unless LAN access is explicitly enabled.
- **Mutual TLS for remote gRPC:** Remote gRPC listeners require CA, server certificate, and server key in `<Config>/api.json`.
- **RBAC parity:** Every gRPC call runs as the authenticated session user (`authorization: Bearer <session_token>`), enforcing the exact same `User Manager` privileges as the desktop app.
- **Result provenance:** Every status, verdict, and measurement returned by the API comes strictly from engine result records; simulated hardware/steps carry `simulated: true`.
