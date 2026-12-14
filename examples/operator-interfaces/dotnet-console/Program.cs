// Console operator interface: log in, open a sequence file, run Test UUTs, answer each serial-number
// prompt from the command line (or stdin), print each UUT verdict from the UUT results, stop at the end.
// Usage: dotnet run -- <file.seq> [serial ...]
// Environment: SQ_API (default http://127.0.0.1:50411), SQ_USER (default administrator), SQ_PASSWORD.
using TestSequencer.Client;

if (args.Length < 1) { Console.Error.WriteLine("Usage: DotnetConsoleOI <file.seq> [serial ...]"); return 2; }
var serials = new Queue<string>(args.Skip(1));
var interactive = serials.Count == 0;

using var client = new TestSequencerClient(Environment.GetEnvironmentVariable("SQ_API") ?? "http://127.0.0.1:50411");
var user = await client.LoginAsync(Environment.GetEnvironmentVariable("SQ_USER") ?? "administrator", Environment.GetEnvironmentVariable("SQ_PASSWORD") ?? "");
Console.WriteLine($"Logged in as {user.LoginName}.");
var file = await client.OpenFileAsync(args[0]);
Console.WriteLine($"Opened {file.Name}.");

using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(30));
var answered = new HashSet<string>();
var seen = new HashSet<string>();
string executionId = "";
var startSeq = 0UL;

// Subscribe before starting so no prompt is missed; replay covers the gap between the two calls.
executionId = await client.StartAsync(file.FileId, "Test UUTs");
var result = "";
await foreach (var m in client.SubscribeAsync(startSeq, cts.Token))
{
    var x = m.Execution;
    if (m.Kind != "executionChanged" || x is null || x.ExecutionId != executionId) continue;
    foreach (var u in x.Uuts)
        if (seen.Add($"{u.SerialNumber}#{u.StartedAtMs}")) Console.WriteLine($"UUT {u.SerialNumber}: {u.Status}");
    var w = x.Waiting;
    if (w is not null && w.Kind == "uutInfo" && answered.Add(w.DialogId))
    {
        string? next = serials.Count > 0 ? serials.Dequeue() : interactive ? Prompt() : null;
        if (string.IsNullOrWhiteSpace(next)) { Console.WriteLine("Stopping."); await client.AnswerAsync(w.DialogId, "", stop: true); }
        else { Console.WriteLine($"Serial number: {next}"); await client.AnswerAsync(w.DialogId, next); }
    }
    else if (w is not null && w.Kind == "runtimeError" && answered.Add(w.DialogId))
    {
        Console.WriteLine($"Run-time error: {x.Errors.LastOrDefault()?.Msg}");
        await client.AnswerAsync(w.DialogId, "continue");
    }
    if (x.State == "Completed") { result = x.Result; break; }
}

var results = await client.GetResultsAsync(executionId);
Console.WriteLine($"Execution {result}. {results.Uuts.Count} UUT(s).");
return results.Uuts.All(u => u.Status == "Passed") ? 0 : 1;

static string? Prompt()
{
    Console.Write("Serial number (empty to stop): ");
    return Console.ReadLine();
}
