// TestSequencer.Client: a thin, typed wrapper over the generated testsequencer.v1 stubs.
// Login stores the session token and every later call sends it as "authorization: Bearer <token>".
using Grpc.Core;
using Grpc.Net.Client;
using TestSequencer.V1;
using V1 = TestSequencer.V1;

namespace TestSequencer.Client;

public sealed class TestSequencerClient : IDisposable
{
    private readonly GrpcChannel _channel;
    private string _token = "";

    public V1.Engine.EngineClient Engine { get; }
    public V1.SequenceFiles.SequenceFilesClient Files { get; }
    public V1.Executions.ExecutionsClient Executions { get; }
    public V1.UIMessages.UIMessagesClient UIMessages { get; }
    public V1.Users.UsersClient Users { get; }
    public V1.Station.StationClient Station { get; }
    public V1.Reports.ReportsClient Reports { get; }

    /// <param name="address">Local: http://127.0.0.1:50411. Remote: https://host:50412 with a client certificate in <paramref name="options"/>.</param>
    public TestSequencerClient(string address = "http://127.0.0.1:50411", GrpcChannelOptions? options = null)
    {
        _channel = GrpcChannel.ForAddress(address, options ?? new GrpcChannelOptions());
        var invoker = _channel.Intercept(md => { if (_token.Length > 0) md.Add("authorization", $"Bearer {_token}"); return md; });
        Engine = new V1.Engine.EngineClient(invoker);
        Files = new V1.SequenceFiles.SequenceFilesClient(invoker);
        Executions = new V1.Executions.ExecutionsClient(invoker);
        UIMessages = new V1.UIMessages.UIMessagesClient(invoker);
        Users = new V1.Users.UsersClient(invoker);
        Station = new V1.Station.StationClient(invoker);
        Reports = new V1.Reports.ReportsClient(invoker);
    }

    public async Task<UserInfo> LoginAsync(string loginName, string password, CancellationToken ct = default)
    {
        var r = await Users.LoginAsync(new LoginRequest { LoginName = loginName, Password = password }, cancellationToken: ct);
        if (!r.Ok) throw new InvalidOperationException(string.IsNullOrEmpty(r.Error) ? "Login failed." : r.Error);
        _token = r.SessionToken;
        return r.User;
    }

    public async Task LogoutAsync(CancellationToken ct = default)
    {
        await Users.LogoutAsync(new Empty(), cancellationToken: ct);
        _token = "";
    }

    public Task<SequenceFile> OpenFileAsync(string path, CancellationToken ct = default) =>
        Files.OpenAsync(new OpenFileRequest { Path = path }, cancellationToken: ct).ResponseAsync;

    public async Task<string> StartAsync(string fileId, string entryPoint = "Test UUTs", string sequence = "", CancellationToken ct = default) =>
        (await Executions.StartAsync(new StartRequest { FileId = fileId, EntryPoint = entryPoint, Sequence = sequence }, cancellationToken: ct)).ExecutionId;

    /// <summary>Answers a prompt. For the serial-number prompt, stop = true ends Test UUTs.</summary>
    public Task AnswerAsync(string dialogId, string value, bool stop = false, CancellationToken ct = default) =>
        Executions.AnswerAsync(new AnswerRequest { DialogId = dialogId, Value = value, Stop = stop }, cancellationToken: ct).ResponseAsync;

    /// <summary>UI messages in seq order. Pass sinceSeq to replay kept messages after it first.</summary>
    public async IAsyncEnumerable<UIMessage> SubscribeAsync(ulong? sinceSeq = null, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        using var call = UIMessages.Subscribe(new SubscribeRequest { SinceSeq = sinceSeq ?? 0, Replay = sinceSeq.HasValue }, cancellationToken: ct);
        await foreach (var m in call.ResponseStream.ReadAllAsync(ct)) yield return m;
    }

    public Task<ExecutionResults> GetResultsAsync(string executionId, CancellationToken ct = default) =>
        Reports.GetResultsAsync(new ExecutionRef { ExecutionId = executionId }, cancellationToken: ct).ResponseAsync;

    public void Dispose() => _channel.Dispose();
}
