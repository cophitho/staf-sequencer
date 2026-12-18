# gRPC Engine API (`testsequencer.v1`)

The authoritative machine-readable contract lives in [`proto/testsequencer.v1.proto`](../../proto/testsequencer.v1.proto).

- **Default local endpoint:** `127.0.0.1:50411` (plain HTTP/2, loopback only)
- **Remote endpoint:** Opt-in via `<Config>/api.json` with mandatory mutual TLS (mTLS)
- **Auth header:** `authorization: Bearer <session_token>` (returned by `Users.Login`)
- **API version:** `testsequencer.v1`

---

## Configuration (`<Config>/api.json`)

```json
{
  "enabled": true,
  "host": "127.0.0.1",
  "port": 50411,
  "remote": {
    "enabled": true,
    "host": "0.0.0.0",
    "port": 50412,
    "caCert": "C:\\ProgramData\\STAF\\certs\\ca.crt",
    "serverCert": "C:\\ProgramData\\STAF\\certs\\station.crt",
    "serverKey": "C:\\ProgramData\\STAF\\certs\\station.key"
  }
}
```

When `remote.enabled` is `true`, all three certificate files (`caCert`, `serverCert`, `serverKey`) are required and client certificates are verified by the server.

---

## Services & RPC Reference

### 1. `Engine`

| RPC | Request | Response | Description |
|---|---|---|---|
| `GetInfo` | `Empty` | `EngineInfo` | Returns `product` (`"STAF Sequencer"`), `version`, `api_version`, `engine_name`, `simulated`, and `station_id`. |

### 2. `Users`

| RPC | Request | Response | Description |
|---|---|---|---|
| `Login` | `LoginRequest { login_name, password }` | `LoginResponse { ok, error, session_token, user }` | Authenticates a user and returns a Bearer token for subsequent calls. |
| `Logout` | `Empty` | `Empty` | Ends the current session token. |
| `CurrentUser` | `Empty` | `UserInfo { login_name, full_name, logged_in }` | Returns the user bound to the call's Bearer token. |
| `HasPrivilege` | `PrivilegeRequest { privilege }` | `PrivilegeResponse { granted }` | Checks a privilege (e.g. `"Operate.Execute"`, `"Configure.ConfigEngine"`, `"*"`). |
| `ListLoginNames` | `Empty` | `LoginNames { repeated login_names }` | Lists available login names. |

### 3. `SequenceFiles`

| RPC | Request | Response | Description |
|---|---|---|---|
| `Open` | `OpenFileRequest { path }` | `SequenceFile` | Opens a `.seq` file on the station and returns `file_id`, `model`, `entry_points`, and `sequences`. |
| `Close` | `FileRef { file_id }` | `Empty` | Closes an open file handle. |
| `List` | `Empty` | `SequenceFileList { repeated files }` | Lists all currently open sequence files. |
| `GetSteps` | `GetStepsRequest { file_id, sequence }` | `StepList { file_id, sequence, repeated steps }` | Returns ordered `StepRow` entries (`Setup`, `Main`, `Cleanup`). |

### 4. `Executions`

| RPC | Request | Response | Description |
|---|---|---|---|
| `Start` | `StartRequest { file_id, sequence, entry_point }` | `StartResponse { execution_id }` | Starts an execution using `"Test UUTs"`, `"Single Pass"`, a custom entry point, or `""` (direct sequence call). |
| `Break` / `Resume` / `Terminate` / `Abort` / `Restart` / `Close` | `ExecutionRef { execution_id }` | `Empty` | Controls a single execution. |
| `BreakAll` / `ResumeAll` / `TerminateAll` / `AbortAll` | `Empty` | `Empty` | Controls all active executions. |
| `Step` | `StepRequest { execution_id, kind }` | `Empty` | `kind`: `STEP_INTO (1)`, `STEP_OVER (2)`, `STEP_OUT (3)`. |
| `List` | `Empty` | `ExecutionList { repeated executions }` | Returns snapshots of all open executions. |
| `Get` | `ExecutionRef { execution_id }` | `Execution` | Returns full execution state including `steps`, `errors`, `uuts`, `waiting` prompt, and `progress`. |
| `Answer` | `AnswerRequest { dialog_id, value, stop }` | `Empty` | Answers a waiting prompt (`uutInfo`, `messagePopup`, `input`, `runtimeError`). Set `stop=true` to exit `Test UUTs`. |
| `RunSequence` | `RunSequenceRequest { path, sequence, parameters_json, timeout_ms }` | `RunSequenceResponse { status, results, execution_id }` | Synchronous run-to-completion RPC for inter-station remote sequence calls. |

### 5. `UIMessages`

| RPC | Request | Response | Description |
|---|---|---|---|
| `Subscribe` | `SubscribeRequest { since_seq, replay }` | `stream UIMessage` | Server-streaming feed of all station events in strict monotonic `seq` order. |

`UIMessage.kind` values: `executionChanged`, `executionClosed`, `fileOpened`, `fileClosed`, `output`, `loginChanged`.
`UIMessage.event_type` carries the underlying engine event name (e.g. `stepStarted`, `stepFinished`, `uutDone`).

### 6. `Station`

| RPC | Request | Response | Description |
|---|---|---|---|
| `GetStatus` | `Empty` | `StationStatus { user, environment, model, language }` | Current station summary. |
| `GetEnvironment` | `Empty` | `EnvironmentInfo { path, name, common_app_data, local_app_data, public, config }` | Active environment paths. |
| `GetString` | `ResStrRequest { category, tag, default_string }` | `ResStrResponse { value, found }` | Looks up a localized station resource string. |
| `ListTools` | `Empty` | `ToolList { repeated items }` | Lists configured Tools menu items. |
| `InvokeTool` | `ToolRef { id }` | `Empty` | Runs a Tools menu item on the station. |

### 7. `Reports`

| RPC | Request | Response | Description |
|---|---|---|---|
| `GetResults` | `ExecutionRef { execution_id }` | `ExecutionResults { execution_id, status, uuts, results }` | Returns structured UUT and step results from engine result records. |
| `GetReport` | `ReportRequest { execution_id, format }` | `Report { format, content, paths }` | Returns `"text"` report built from result records or file paths generated by result plug-ins. |

---

## Key Message Shapes

### `ExecutionProgress`
```protobuf
message ExecutionProgress {
  int32 completed_steps = 1;
  int32 total_steps = 2;
  int32 percent = 3;
  string current_step_name = 4;
  string current_group = 5;
  int64 elapsed_ms = 6;
  int64 estimated_remaining_ms = 7;
}
```

### `Measurement`
```protobuf
message Measurement {
  string name = 1;
  oneof value { double number = 2; string text = 3; bool boolean = 4; }
  string units = 5;
  string comp = 6;
  string low = 7;
  string high = 8;
  string status = 9;
}
```

---

## SDK Quickstart Examples

### TypeScript / Node.js (`sdk/ts`)

```ts
import { TestSequencerClient } from './sdk/ts/src/index';

const client = new TestSequencerClient('127.0.0.1:50411');
const info = await client.getInfo();
console.log(`${info.product} ${info.version} (${info.apiVersion})`);

await client.login('operator', 'secret');
const file = await client.openFile('C:\\Line1\\Mixed_32bit_64bit_DLL_Demo.seq');
const { executionId } = await client.start({ fileId: file.fileId, entryPoint: 'Single Pass' });

const stop = client.subscribe((msg) => {
  if (msg.executionId !== executionId || !msg.execution) return;
  if (msg.execution.waiting?.kind === 'uutInfo') {
    void client.answer(msg.execution.waiting.dialogId, 'SN-10001', false);
  }
  if (msg.execution.state === 'Completed') {
    console.log('Result:', msg.execution.result);
    stop();
    client.close();
  }
});
```

### C# / .NET 8+ (`sdk/dotnet`)

```csharp
using var client = new TestSequencerClient(); // http://127.0.0.1:50411
await client.LoginAsync("operator", "secret");
var file = await client.OpenFileAsync(@"C:\Line1\Mixed_32bit_64bit_DLL_Demo.seq");
var executionId = await client.StartAsync(file.FileId, "Test UUTs");

await foreach (var msg in client.SubscribeAsync())
{
    if (msg.Execution?.Waiting?.Kind == "uutInfo")
    {
        await client.AnswerAsync(msg.Execution.Waiting.DialogId, "SN-10001", stop: false);
    }
    if (msg.Execution?.State == "Completed")
    {
        Console.WriteLine($"Finished: {msg.Execution.Result}");
        break;
    }
}
```

### Python 3 (`sdk/python`)

```python
from testsequencer_client import TestSequencerClient

client = TestSequencerClient("127.0.0.1:50411")
client.login("operator", "secret")
seq_file = client.open_file(r"C:\Line1\Mixed_32bit_64bit_DLL_Demo.seq")
exec_id = client.start(seq_file.file_id, entry_point="Single Pass")

for msg in client.subscribe():
    ex = msg.execution
    if ex and ex.execution_id == exec_id and ex.state == "Completed":
        print("Result:", ex.result)
        break
```

> Rebuild the Python protobuf descriptor after any change to `proto/testsequencer.v1.proto`:
> `node sdk/python/build_descriptor.cjs`
