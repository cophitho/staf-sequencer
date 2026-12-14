// Serial transport over the `serialport` package, 8N1.
import { SerialPort } from 'serialport';
import { ClosedError, ReadBuffer, type Transport } from './transport';

export interface SerialPortCtorOptions {
  path: string; baudRate: number; dataBits: 8; parity: 'none'; stopBits: 1; autoOpen: false;
}

/** The slice of serialport's SerialPort that this transport uses, so tests can inject a fake. */
export interface SerialPortLike {
  readonly isOpen: boolean;
  open(cb: (err: Error | null) => void): void;
  write(data: Buffer, cb: (err: Error | null | undefined) => void): boolean;
  drain(cb: (err: Error | null) => void): void;
  flush(cb: (err: Error | null) => void): void;
  close(cb: (err: Error | null) => void): void;
  on(event: 'data', fn: (d: Buffer) => void): unknown;
  on(event: 'error', fn: (e: Error) => void): unknown;
  on(event: 'close', fn: () => void): unknown;
}

export type SerialPortFactory = (opts: SerialPortCtorOptions) => SerialPortLike;

const realFactory: SerialPortFactory = (opts) => new SerialPort(opts) as unknown as SerialPortLike;

export class SerialTransport implements Transport {
  private reader = new ReadBuffer();

  constructor(private port: SerialPortLike, private path: string) {
    port.on('data', (d) => this.reader.push(d));
    port.on('error', (e) => this.reader.fail(new ClosedError(`Lost connection to ${path}: ${e.message}`)));
    port.on('close', () => this.reader.fail(new ClosedError(`The serial port ${path} closed.`)));
  }

  write(data: string): Promise<void> {
    if (this.reader.failed) return Promise.reject(new ClosedError());
    return new Promise((resolve, reject) => {
      this.port.write(Buffer.from(data, 'latin1'), (err) => {
        if (err) return reject(new ClosedError(`Could not write to ${this.path}: ${err.message}`));
        this.port.drain((e) => (e ? reject(new ClosedError(`Could not write to ${this.path}: ${e.message}`)) : resolve()));
      });
    });
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    return this.reader.read(opts);
  }

  /** Drops buffered input on both sides. */
  clear(): Promise<void> {
    this.reader.clear();
    return new Promise((resolve, reject) => this.port.flush((e) => (e ? reject(e) : resolve())));
  }

  /** Rejects a pending read at once, then closes the port. */
  close(): Promise<void> {
    this.reader.fail(new ClosedError());
    if (!this.port.isOpen) return Promise.resolve();
    return new Promise((resolve) => this.port.close(() => resolve()));
  }
}

/** Opens a serial port at `baud`, 8 data bits, no parity, 1 stop bit. */
export function openSerial(path: string, baud: number, opts: { timeoutMs: number },
  factory: SerialPortFactory = realFactory): Promise<SerialTransport> {
  const port = factory({ path, baudRate: baud, dataBits: 8, parity: 'none', stopBits: 1, autoOpen: false });
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(`Could not open ${path} within ${opts.timeoutMs} ms.`));
    }, opts.timeoutMs);
    port.open((err) => {
      clearTimeout(timer);
      if (timedOut) {
        if (!err && port.isOpen) port.close(() => {});
        return;
      }
      if (err) reject(new Error(`Could not open ${path}: ${err.message}`));
      else resolve(new SerialTransport(port, path));
    });
  });
}
