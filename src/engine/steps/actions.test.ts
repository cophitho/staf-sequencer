import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { array, num, resolve, setValue, str } from '../../shared/model/property';
import { CALL_EXECUTABLE, CALL_EXE, FTP_FILES, MESSAGE_POPUP, ADDITIONAL_RESULTS, ftpFileEntry } from '../../shared/steps/builtins/actions';
import { actionBehaviors, evaluateAdditionalResults, exitCodeMatches, splitArgs, type MessagePopupPayload } from './actions';
import { fakeExec, runBehavior } from './testing';

/** An expression string literal for `s`. Windows paths have backslashes, which the expression language reads as escapes. */
const lit = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const B = (t: string) => actionBehaviors.find((b) => b.type === t)!;
const node = process.execPath;

describe('Message Popup', () => {
  it('popup auto-dismiss: the timer button fires after the timeout', async () => {
    const step = MESSAGE_POPUP.create('UUT Detected');
    setValue(step.props, 'MessageExpr', '"Waiting for UUT"');
    setValue(step.props, 'Button2Label', '"Cancel"');
    setValue(step.props, 'TimerButton', 1);
    setValue(step.props, 'TimeToWait', '0.05');
    const never = new Promise<unknown>(() => {});
    const sx = fakeExec(step, { dialog: () => never });
    const t0 = Date.now();
    await runBehavior(B('MessagePopup'), sx);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40);
    expect(resolve(step.props, 'Result.ButtonHit')!.value).toBe(1);
    expect(sx.status).toBe('Done');
    const p = sx.dialogs[0].payload as MessagePopupPayload;
    expect(p).toMatchObject({ message: 'Waiting for UUT', timerButton: 1, timeoutSec: 0.05 });
    expect(p.buttons.slice(0, 2)).toEqual(['OK', 'Cancel']);
  });

  it('popup input: buttons and a response text box', async () => {
    const step = MESSAGE_POPUP.create('Select Board');
    setValue(step.props, 'TitleExpr', '"Board " + Str(Locals.N)');
    setValue(step.props, 'ShowResponse', true);
    setValue(step.props, 'DefaultResponseExpr', '"1"');
    setValue(step.props, 'Button2Label', '"Skip"');
    const sx = fakeExec(step, { locals: [num('N', 3)], dialog: async () => ({ button: 2, response: '42' }) });
    await runBehavior(B('MessagePopup'), sx);
    expect(resolve(step.props, 'Result.ButtonHit')!.value).toBe(2);
    expect(resolve(step.props, 'Result.Response')!.value).toBe('42');
    expect((sx.dialogs[0].payload as MessagePopupPayload).title).toBe('Board 3');
    expect((sx.dialogs[0].payload as MessagePopupPayload).defaultResponse).toBe('1');
  });

  it('abort ends a waiting popup', async () => {
    const step = MESSAGE_POPUP.create();
    const ac = new AbortController();
    const sx = fakeExec(step, { dialog: () => new Promise(() => {}), signal: ac.signal });
    const p = runBehavior(B('MessagePopup'), sx);
    ac.abort();
    await expect(p).rejects.toThrow();
  });
});

describe('Call Executable', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sq-callexe-'));
  const script = path.join(dir, 'exit.js');
  writeFileSync(script, 'process.stdout.write("out:" + process.argv.slice(2).join("|")); if (process.argv[3]) process.stderr.write("warn"); const d=[]; process.stdin.on("data",c=>d.push(c)); process.stdin.on("end",()=>{ if (d.length) process.stdout.write(" in:" + Buffer.concat(d)); setTimeout(()=>process.exit(Number(process.argv[2]||0)), Number(process.env.SQ_DELAY||0)); });');

  function exeStep(args: string, over: (s: ReturnType<typeof CALL_EXECUTABLE.create>) => void = () => {}) {
    const step = CALL_EXECUTABLE.create();
    setValue(step.props, 'Executable', node);
    setValue(step.props, 'Arguments', args);
    over(step);
    return step;
  }

  it('splits arguments like a command line', () => {
    expect(splitArgs('a "b c" d\\"e')).toEqual(['a', 'b c', 'd"e']);
    expect(splitArgs('  ')).toEqual([]);
  });

  it('exit code status and error actions', () => {
    expect(exitCodeMatches(CALL_EXE.exitAction.NotEqualZero, 3)).toBe(true);
    expect(exitCodeMatches(CALL_EXE.exitAction.LessThanZero, 3)).toBe(false);
    expect(exitCodeMatches(CALL_EXE.exitAction.EqualZero, 0)).toBe(true);
    expect(exitCodeMatches(CALL_EXE.exitAction.GreaterThanZero, 1)).toBe(true);
  });

  it('call executable exit code and wait modes: wait for exit records the exit code; status action fails', async () => {
    const step = exeStep(lit(`${script} 3`), (s) => setValue(s.props, 'ExitCodeStatusAction', CALL_EXE.exitAction.NotEqualZero));
    const sx = fakeExec(step);
    await runBehavior(B('CallExecutable'), sx);
    expect(resolve(step.props, 'Result.ExitCode')!.value).toBe(3);
    expect(sx.status).toBe('Failed');

    const ok = exeStep(lit(`${script} 0`));
    const sx2 = fakeExec(ok);
    await runBehavior(B('CallExecutable'), sx2);
    expect(sx2.status).toBe('Done');
  });

  it('error action raises a run-time error with the exit code', async () => {
    const step = exeStep(lit(`${script} 4`), (s) => {
      setValue(s.props, 'ExitCodeErrorAction', CALL_EXE.exitAction.GreaterThanZero);
      setValue(s.props, 'SetErrorCodeToExitCode', true);
    });
    await expect(runBehavior(B('CallExecutable'), fakeExec(step))).rejects.toMatchObject({ code: 4 });
  });

  it('no wait returns at once with Done; wait for specified time times out', async () => {
    const step = exeStep(lit(`${script} 0`), (s) => setValue(s.props, 'WaitCondition', CALL_EXE.wait.NoWait));
    const sx = fakeExec(step);
    await runBehavior(B('CallExecutable'), sx);
    expect(sx.status).toBe('Done');

    const slow = exeStep(`"-e setTimeout(()=>{},5000)"`, (s) => {
      setValue(s.props, 'WaitCondition', CALL_EXE.wait.WaitForTime);
      setValue(s.props, 'TimeToWait', '0.2');
    });
    await expect(runBehavior(B('CallExecutable'), fakeExec(slow))).rejects.toThrow(/did not exit within 0.2 s/);
  });

  it('standard input, output to a variable, error to a file, stderr action', async () => {
    const errFile = path.join(dir, 'err.txt');
    const step = exeStep(lit(`${script} 0 x`), (s) => {
      setValue(s.props, 'StdInput.Type', CALL_EXE.stdin.Expression);
      setValue(s.props, 'StdInput.Source', '"hello " + Locals.Who');
      setValue(s.props, 'StdOutput.Dest', CALL_EXE.stdout.Store);
      setValue(s.props, 'StdOutput.Expr', 'Locals.Out');
      setValue(s.props, 'StdError.Dest', CALL_EXE.stdout.LocalFile);
      setValue(s.props, 'StdError.Expr', errFile);
      setValue(s.props, 'Action', CALL_EXE.stderrAction.Fail);
    });
    const sx = fakeExec(step, { locals: [str('Who', 'bench'), str('Out')] });
    await runBehavior(B('CallExecutable'), sx);
    expect(resolve(sx.ctx, 'Locals.Out')!.value).toBe('out:0|x in:hello bench');
    expect(readFileSync(errFile, 'utf8')).toBe('warn');
    expect(sx.status).toBe('Failed');
  });

  it('abort terminates the process when Terminate On Abort is set', async () => {
    const step = exeStep(`"-e setTimeout(()=>{},10000)"`);
    const ac = new AbortController();
    const sx = fakeExec(step, { signal: ac.signal });
    const p = runBehavior(B('CallExecutable'), sx);
    setTimeout(() => ac.abort(), 100);
    await expect(p).rejects.toThrow();
  });
});

describe('Additional Results', () => {
  it('evaluates names, values and conditions; the step type itself is Done', async () => {
    const step = ADDITIONAL_RESULTS.create();
    step.settings.additionalResults = [
      { name: 'Temperature', valueExpr: 'Locals.T' },
      { name: '"Skipped"', valueExpr: '1', condition: 'False' },
      { name: '"Serial"', valueExpr: '"SN" + Locals.S' },
    ];
    const sx = fakeExec(step, { locals: [num('T', 25.5), str('S', '42')] });
    expect(evaluateAdditionalResults(sx)).toEqual([{ name: 'Temperature', value: 25.5 }, { name: 'Serial', value: 'SN42' }]);
    await runBehavior(B('NI_AdditionalResults'), sx);
    expect(sx.status).toBe('Done');
  });
});

// ---- a tiny FTP server for the FTP Files test ----------------------------------------------------

function startFtpServer(files: Map<string, Buffer>): Promise<{ port: number; close(): void; logins: string[] }> {
  const logins: string[] = [];
  const server = net.createServer((ctl) => {
    let pasv: net.Server | null = null;
    let dataSock: Promise<net.Socket> | null = null;
    const reply = (s: string) => ctl.write(s + '\r\n');
    reply('220-Test FTP\r\n220 ready');
    let buf = '';
    let user = '';
    ctl.on('data', async (d) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const [cmd, ...rest] = line.split(' ');
        const arg = rest.join(' ');
        switch (cmd.toUpperCase()) {
          case 'USER': user = arg; reply('331 password please'); break;
          case 'PASS': logins.push(`${user}:${arg}`); reply(arg === 'secret' ? '230 ok' : '530 no'); break;
          case 'TYPE': reply('200 binary'); break;
          case 'PASV': {
            pasv = net.createServer();
            dataSock = new Promise((res) => pasv!.once('connection', res));
            await new Promise<void>((r) => pasv!.listen(0, '127.0.0.1', r));
            const p = (pasv.address() as net.AddressInfo).port;
            reply(`227 Entering Passive Mode (127,0,0,1,${p >> 8},${p & 255})`);
            break;
          }
          case 'SIZE': files.has(arg) ? reply(`213 ${files.get(arg)!.length}`) : reply('550 no such file'); break;
          case 'RETR': {
            const f = files.get(arg);
            if (!f) { reply('550 no such file'); break; }
            reply('150 sending');
            const s = await dataSock!; s.end(f, () => { reply('226 done'); pasv?.close(); });
            break;
          }
          case 'STOR': {
            reply('150 receiving');
            const s = await dataSock!; const chunks: Buffer[] = [];
            s.on('data', (c) => chunks.push(c));
            s.on('end', () => { files.set(arg, Buffer.concat(chunks)); reply('226 stored'); pasv?.close(); });
            break;
          }
          case 'QUIT': reply('221 bye'); ctl.end(); break;
          default: reply('502 not implemented');
        }
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: (server.address() as net.AddressInfo).port, close: () => server.close(), logins })));
}

describe('FTP Files', () => {
  const files = new Map<string, Buffer>([['/rt/config.ini', Buffer.from('[a]\nb=1\n')]]);
  let srv: Awaited<ReturnType<typeof startFtpServer>>;
  beforeAll(async () => { srv = await startFtpServer(files); });
  afterAll(() => srv.close());

  it('ftp put and get against a local test server', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sq-ftp-'));
    const local = path.join(dir, 'limits.csv');
    writeFileSync(local, 'a,b\n1,2\n');
    const step = FTP_FILES.create();
    setValue(step.props, 'RemoteHost', '"127.0.0.1:" + Str(Locals.Port)');
    setValue(step.props, 'RemoteHostByExpr', true);
    setValue(step.props, 'FTPUsername', 'lv');
    setValue(step.props, 'FTPPassword', 'secret');
    const list = resolve(step.props, 'FilesToFTP')!;
    Object.assign(list, array('FilesToFTP', { kind: 'Container' }, [
      ftpFileEntry(0, local, '/rt/'),
      ftpFileEntry(1, dir, '/rt/config.ini'),
    ]));
    const sx = fakeExec(step, { locals: [num('Port', srv.port)] });
    await runBehavior(B('NI_FTPFiles'), sx);
    expect(sx.status).toBe('Done');
    expect(files.get('/rt/limits.csv')!.toString()).toBe('a,b\n1,2\n');
    expect(readFileSync(path.join(dir, 'config.ini'), 'utf8')).toBe('[a]\nb=1\n');
    expect(srv.logins).toContain('lv:secret');
  });

  it('overwrite off refuses an existing file; bad login fails', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sq-ftp-'));
    writeFileSync(path.join(dir, 'config.ini'), 'mine');
    const step = FTP_FILES.create();
    setValue(step.props, 'RemoteHost', `127.0.0.1:${srv.port}`);
    setValue(step.props, 'FTPPassword', 'secret');
    Object.assign(resolve(step.props, 'FilesToFTP')!, array('FilesToFTP', { kind: 'Container' }, [ftpFileEntry(1, dir, '/rt/config.ini', false)]));
    await expect(runBehavior(B('NI_FTPFiles'), fakeExec(step))).rejects.toThrow(/already exists/);
    expect(readFileSync(path.join(dir, 'config.ini'), 'utf8')).toBe('mine');

    setValue(step.props, 'FTPPassword', 'wrong');
    await expect(runBehavior(B('NI_FTPFiles'), fakeExec(step))).rejects.toThrow(/530/);
    expect(existsSync(dir)).toBe(true);
  });
});
