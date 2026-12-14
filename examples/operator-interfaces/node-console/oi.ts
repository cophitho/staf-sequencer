// Example operator interface: a console OI that uses only the public engine API (@testsequencer/client).
// It logs in, opens a sequence file, runs Test UUTs, answers each serial-number prompt from a list,
// prints every UUT verdict, and stops when the list runs out. Verdicts come from the UUT results.
import { TestSequencerClient, type Execution, type UIMessage } from '../../../sdk/ts/src/index';

export interface RunOptions {
  loginName: string;
  password: string;
  file: string;
  /** Serial numbers to test, in order; when they run out the OI answers Stop. */
  serials: string[];
  entryPoint?: string;
  log?: (line: string) => void;
  timeoutMs?: number;
}

export interface RunOutcome { executionId: string; result: string; verdicts: { serialNumber: string; status: string }[]; uiSeq: number[] }

export async function runOperatorInterface(client: TestSequencerClient, o: RunOptions): Promise<RunOutcome> {
  const log = o.log ?? ((s: string) => console.log(s));
  const user = await client.login(o.loginName, o.password);
  log(`Logged in as ${user.loginName}.`);
  const file = await client.openFile(o.file);
  log(`Opened ${file.name} (${file.model || 'no'} model).`);
  const entryPoint = o.entryPoint ?? 'Test UUTs';
  if (!file.entryPoints.includes(entryPoint)) throw new Error(`${file.name} has no ${entryPoint} entry point.`);

  const serials = [...o.serials];
  const answered = new Set<string>();
  const seen = new Set<string>();
  const uiSeq: number[] = [];
  let executionId = '';

  const done = new Promise<Execution>((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(new Error('The execution did not finish in time.')); }, o.timeoutMs ?? 30_000);
    const stop = client.subscribe((m: UIMessage) => {
      uiSeq.push(m.seq);
      const x = m.execution;
      if (m.kind !== 'executionChanged' || !x || (executionId && x.executionId !== executionId)) return;
      for (const u of x.uuts) {
        const key = `${u.serialNumber}#${u.startedAtMs}`;
        if (!seen.has(key)) { seen.add(key); log(`UUT ${u.serialNumber}: ${u.status}`); }
      }
      const w = x.waiting;
      if (w?.kind === 'uutInfo' && !answered.has(w.dialogId)) {
        answered.add(w.dialogId);
        const next = serials.shift();
        if (next === undefined) { log('No more serial numbers. Stopping.'); void client.answer(w.dialogId, '', true); }
        else { log(`Serial number: ${next}`); void client.answer(w.dialogId, next); }
      } else if (w?.kind === 'runtimeError' && !answered.has(w.dialogId)) {
        answered.add(w.dialogId);
        log(`Run-time error: ${x.errors.at(-1)?.msg ?? ''}`);
        void client.answer(w.dialogId, 'continue');
      }
      if (x.state === 'Completed') { clearTimeout(timer); stop(); resolve(x); }
    }, { onError: reject });
  });

  executionId = (await client.start({ fileId: file.fileId, entryPoint })).executionId;
  const final = await done;
  // Final verdicts are read back from the result records, not from what the console printed.
  const results = await client.getResults(executionId);
  log(`Execution ${final.result}.`);
  return { executionId, result: final.result, verdicts: results.uuts.map((u) => ({ serialNumber: u.serialNumber, status: u.status })), uiSeq };
}
