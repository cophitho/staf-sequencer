// A small FTP client over node:net for the FTP Files step: login, binary mode, passive data connections,
// RETR, STOR and SIZE. Enough for LabVIEW RT targets and ordinary FTP servers; no TLS.
import net from 'node:net';

export interface FtpReply { code: number; text: string }

export class FtpError extends Error {
  constructor(message: string, public reply?: FtpReply) { super(message); }
}

export class FtpClient {
  private buf = '';
  private replies: FtpReply[] = [];
  private waiters: { resolve(r: FtpReply): void; reject(e: Error): void }[] = [];
  private failure: Error | null = null;

  private constructor(private sock: net.Socket, private host: string, private timeoutMs: number) {
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => this.onData(d));
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => this.fail(new FtpError('The FTP server closed the connection.')));
  }

  /** Connects and logs in. `host` may carry a port ("host:2121"). */
  static async connect(hostSpec: string, user: string, password: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<FtpClient> {
    const { host, port } = splitHost(hostSpec);
    const timeoutMs = o.timeoutMs ?? 15000;
    const sock = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect({ host, port });
      const t = setTimeout(() => { s.destroy(); reject(new FtpError(`No answer from FTP server ${hostSpec} within ${timeoutMs} ms.`)); }, timeoutMs);
      s.once('connect', () => { clearTimeout(t); resolve(s); });
      s.once('error', (e) => { clearTimeout(t); reject(new FtpError(`Cannot connect to FTP server ${hostSpec}: ${e.message}`)); });
    });
    const c = new FtpClient(sock, host, timeoutMs);
    o.signal?.addEventListener('abort', () => sock.destroy(), { once: true });
    await c.expect(await c.reply(), [220]);
    let r = await c.cmd(`USER ${user || 'anonymous'}`);
    if (r.code === 331) r = await c.cmd(`PASS ${password}`);
    await c.expect(r, [230, 202]);
    await c.expect(await c.cmd('TYPE I'), [200]);
    return c;
  }

  /** Remote file size, or undefined when the file does not exist. */
  async size(remote: string): Promise<number | undefined> {
    const r = await this.cmd(`SIZE ${remote}`);
    if (r.code === 213) return Number(r.text.trim());
    return undefined;
  }

  async get(remote: string): Promise<Buffer> {
    const data = await this.openData();
    const chunks: Buffer[] = [];
    const done = new Promise<void>((resolve, reject) => {
      data.on('data', (b: Buffer) => chunks.push(b));
      data.on('end', resolve);
      data.on('error', reject);
    });
    const r = await this.cmd(`RETR ${remote}`);
    if (r.code !== 150 && r.code !== 125) { data.destroy(); throw new FtpError(`Cannot download ${remote}: ${r.code} ${r.text}`, r); }
    await done;
    await this.expect(await this.reply(), [226, 250]);
    return Buffer.concat(chunks);
  }

  async put(remote: string, content: Buffer): Promise<void> {
    const data = await this.openData();
    const r = await this.cmd(`STOR ${remote}`);
    if (r.code !== 150 && r.code !== 125) { data.destroy(); throw new FtpError(`Cannot upload ${remote}: ${r.code} ${r.text}`, r); }
    await new Promise<void>((resolve, reject) => { data.end(content, () => resolve()); data.on('error', reject); });
    await this.expect(await this.reply(), [226, 250]);
  }

  async quit(): Promise<void> {
    try { await this.cmd('QUIT'); } catch { /* closing anyway */ }
    this.sock.end();
  }

  private async openData(): Promise<net.Socket> {
    const r = await this.cmd('PASV');
    if (r.code !== 227) throw new FtpError(`Passive mode refused: ${r.code} ${r.text}`, r);
    const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(r.text);
    if (!m) throw new FtpError(`Cannot read the passive address in "${r.text}"`);
    let host = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    if (host === '0.0.0.0') host = this.host;
    const port = Number(m[5]) * 256 + Number(m[6]);
    return new Promise((resolve, reject) => {
      const s = net.connect({ host, port });
      s.once('connect', () => resolve(s));
      s.once('error', (e) => reject(new FtpError(`Cannot open the FTP data connection: ${e.message}`)));
    });
  }

  private cmd(line: string): Promise<FtpReply> {
    this.sock.write(line + '\r\n');
    return this.reply();
  }

  private reply(): Promise<FtpReply> {
    const ready = this.replies.shift();
    if (ready) return Promise.resolve(ready);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { reject(new FtpError(`No reply from the FTP server within ${this.timeoutMs} ms.`)); }, this.timeoutMs);
      this.waiters.push({ resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
    });
  }

  private async expect(r: FtpReply, codes: number[]): Promise<FtpReply> {
    if (!codes.includes(r.code)) throw new FtpError(`FTP error ${r.code}: ${r.text}`, r);
    return r;
  }

  private onData(d: string): void {
    this.buf += d;
    // A reply ends with a line "ddd text"; multi-line replies start with "ddd-" and end with "ddd ".
    for (;;) {
      const lines = this.buf.split('\r\n');
      if (lines.length < 2) return;
      const first = /^(\d{3})([ -])/.exec(lines[0]);
      if (!first) { this.buf = lines.slice(1).join('\r\n'); continue; }
      let end = 0;
      if (first[2] === '-') {
        end = lines.findIndex((l, i) => i > 0 && l.startsWith(first[1] + ' '));
        if (end < 0 || end === lines.length - 1) return;
      }
      const text = lines.slice(0, end + 1).map((l, i) => (i === 0 || i === end ? l.slice(4) : l)).join('\n');
      this.buf = lines.slice(end + 1).join('\r\n');
      const r = { code: Number(first[1]), text };
      const w = this.waiters.shift();
      if (w) w.resolve(r); else this.replies.push(r);
    }
  }

  private fail(e: Error): void {
    if (!this.failure) this.failure = e;
    for (const w of this.waiters.splice(0)) w.reject(e);
  }
}

function splitHost(spec: string): { host: string; port: number } {
  const s = spec.replace(/^ftp:\/\//i, '').replace(/\/.*$/, '');
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(s);
  return { host: m?.[1] ?? s, port: m?.[2] ? Number(m[2]) : 21 };
}
