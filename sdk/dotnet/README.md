# TestSequencer.Client (.NET)

Client for the Test Sequencer engine API. Stubs come from `../../proto/testsequencer.v1.proto` through Grpc.Tools.

```
dotnet build sdk/dotnet/TestSequencer.Client
```

```csharp
using var c = new TestSequencerClient();          // http://127.0.0.1:50411
await c.LoginAsync("operator", "secret");
var file = await c.OpenFileAsync(@"C:\Line1\Power.seq");
var id = await c.StartAsync(file.FileId, "Test UUTs");
await foreach (var m in c.SubscribeAsync()) { /* m.Execution.Waiting, m.EventType ... */ }
```

The local listener is plain HTTP/2 on 127.0.0.1 only. Remote stations use mutual TLS: pass a
`GrpcChannelOptions { HttpHandler = new SocketsHttpHandler { SslOptions = { ClientCertificates = ... } } }`.
