// DAQ hardware abstraction: stateful SIM::DAQ simulator + dynamic Windows NI-DAQmx (nicaiu.dll via koffi).
import { createRequire } from 'node:module';

export const isSimDaq = (channelOrDevice: string): boolean => /^SIM::/i.test(channelOrDevice.trim());

function channelIndex(spec: string, prefix: string): string {
  const m = new RegExp(`${prefix}(\\d+)`, 'i').exec(spec);
  return m ? `${prefix.toLowerCase()}${m[1]}` : `${prefix.toLowerCase()}0`;
}

export class SimDaqDevice {
  private analogOut = new Map<string, number>();
  private digitalPorts = new Map<string, number>();
  private edgeCounts = new Map<string, number>();

  writeAnalog(channel: string, voltage: number): void {
    const idx = channelIndex(channel, 'ao').replace(/^ao/, '');
    this.analogOut.set(`ai${idx}`, voltage);
    this.analogOut.set(`ao${idx}`, voltage);
  }

  readAnalog(channel: string, sampleCount = 1): number[] {
    const key = channelIndex(channel, 'ai');
    const base = this.analogOut.get(key) ?? 0;
    const n = Math.max(1, Math.floor(sampleCount));
    return Array.from({ length: n }, () => base);
  }

  writeDigital(channel: string, value: number): void {
    const key = channelIndex(channel, 'port');
    this.digitalPorts.set(key, (Math.floor(value) >>> 0));
  }

  readDigital(channel: string): number {
    const key = channelIndex(channel, 'port');
    return this.digitalPorts.get(key) ?? 0;
  }

  readCounter(channel: string, mode: string): number {
    const key = channelIndex(channel, 'ctr');
    const m = mode.toLowerCase();
    if (m === 'edgecount') {
      const next = (this.edgeCounts.get(key) ?? 0) + 100;
      this.edgeCounts.set(key, next);
      return next;
    }
    if (m === 'pulsewidth') return 0.0005;
    return 1000.0;
  }

  taskOp(device: string, op: string): string {
    const lower = op.toLowerCase();
    if (lower === 'resetdevice' || lower === 'clearall') {
      this.analogOut.clear();
      this.digitalPorts.clear();
      this.edgeCounts.clear();
      return `${device}: ${op} OK (simulated)`;
    }
    if (lower === 'getdeviceinfo') return `${device}: STAF Virtual DAQ 16-bit (Simulated)`;
    return `${device}: SelfTest PASS (simulated)`;
  }
}

export const simDaq = new SimDaqDevice();

interface DaqmxApi {
  createTask(name: string, taskOut: [unknown]): number;
  createAIVoltage(task: unknown, ch: string, name: string, cfg: number, min: number, max: number, units: number, custom: string | null): number;
  createAOVoltage(task: unknown, ch: string, name: string, min: number, max: number, units: number, custom: string | null): number;
  startTask(task: unknown): number;
  readAnalogF64(task: unknown, n: number, timeout: number, fillMode: number, buf: Float64Array, len: number, readOut: Int32Array, reserved: null): number;
  writeAnalogF64(task: unknown, n: number, autoStart: number, timeout: number, layout: number, buf: Float64Array, writtenOut: Int32Array, reserved: null): number;
  createDIChan(task: unknown, lines: string, name: string, grouping: number): number;
  createDOChan(task: unknown, lines: string, name: string, grouping: number): number;
  readDigitalU32(task: unknown, n: number, timeout: number, fillMode: number, buf: Uint32Array, len: number, readOut: Int32Array, reserved: null): number;
  writeDigitalU32(task: unknown, n: number, autoStart: number, timeout: number, layout: number, buf: Uint32Array, writtenOut: Int32Array, reserved: null): number;
  stopTask(task: unknown): number;
  clearTask(task: unknown): number;
  resetDevice(deviceName: string): number;
  selfTestDevice(deviceName: string): number;
}

let cachedApi: DaqmxApi | null | undefined;

function loadNiDaqmx(): DaqmxApi {
  if (cachedApi) return cachedApi;
  if (process.platform !== 'win32') {
    throw new Error('NI-DAQmx hardware channels require Windows with NI-DAQmx (nicaiu.dll) installed. Use SIM::DAQ/... for simulation.');
  }
  try {
    const req = createRequire(import.meta.url);
    const koffi = req('koffi') as { load(lib: string): { func(sig: string): (...a: unknown[]) => number } };
    const lib = koffi.load('nicaiu.dll');
    cachedApi = {
      createTask: lib.func('int32 DAQmxCreateTask(const char *name, _Out_ void **taskHandle)'),
      createAIVoltage: lib.func('int32 DAQmxCreateAIVoltageChan(void *t, const char *ch, const char *n, int32 cfg, double min, double max, int32 units, const char *custom)'),
      createAOVoltage: lib.func('int32 DAQmxCreateAOVoltageChan(void *t, const char *ch, const char *n, double min, double max, int32 units, const char *custom)'),
      startTask: lib.func('int32 DAQmxStartTask(void *t)'),
      readAnalogF64: lib.func('int32 DAQmxReadAnalogF64(void *t, int32 n, double timeout, uint32 fill, _Out_ double *buf, uint32 len, _Out_ int32 *read, void *res)'),
      writeAnalogF64: lib.func('int32 DAQmxWriteAnalogF64(void *t, int32 n, uint32 autoStart, double timeout, uint32 layout, double *buf, _Out_ int32 *written, void *res)'),
      createDIChan: lib.func('int32 DAQmxCreateDIChan(void *t, const char *lines, const char *name, int32 grouping)'),
      createDOChan: lib.func('int32 DAQmxCreateDOChan(void *t, const char *lines, const char *name, int32 grouping)'),
      readDigitalU32: lib.func('int32 DAQmxReadDigitalU32(void *t, int32 n, double timeout, uint32 fill, _Out_ uint32 *buf, uint32 len, _Out_ int32 *read, void *res)'),
      writeDigitalU32: lib.func('int32 DAQmxWriteDigitalU32(void *t, int32 n, uint32 autoStart, double timeout, uint32 layout, uint32 *buf, _Out_ int32 *written, void *res)'),
      stopTask: lib.func('int32 DAQmxStopTask(void *t)'),
      clearTask: lib.func('int32 DAQmxClearTask(void *t)'),
      resetDevice: lib.func('int32 DAQmxResetDevice(const char *deviceName)'),
      selfTestDevice: lib.func('int32 DAQmxSelfTestDevice(const char *deviceName)'),
    } as DaqmxApi;
    return cachedApi;
  } catch (e) {
    throw new Error(`NI-DAQmx driver (nicaiu.dll) is not available on this Windows machine: ${(e as Error).message}. Use SIM::DAQ/... for simulation.`);
  }
}

function check(code: number, op: string): void {
  if (code !== 0) throw new Error(`NI-DAQmx ${op} failed with status code ${code}.`);
}

export const niDaqmx = {
  readAnalog(channel: string, minVal: number, maxVal: number, sampleCount: number): number[] {
    const api = loadNiDaqmx();
    const out: [unknown] = [null];
    check(api.createTask('', out), 'CreateTask');
    const task = out[0];
    try {
      const n = Math.max(1, Math.floor(sampleCount));
      check(api.createAIVoltage(task, channel, '', -1, minVal, maxVal, 10348, null), 'CreateAIVoltageChan');
      check(api.startTask(task), 'StartTask');
      const buf = new Float64Array(n);
      const read = new Int32Array(1);
      check(api.readAnalogF64(task, n, 10, 0, buf, n, read, null), 'ReadAnalogF64');
      return Array.from(buf.subarray(0, Math.max(1, read[0])));
    } finally {
      try { api.stopTask(task); } catch { /* ignore */ }
      try { api.clearTask(task); } catch { /* ignore */ }
    }
  },
  writeAnalog(channel: string, voltage: number, minVal: number, maxVal: number): void {
    const api = loadNiDaqmx();
    const out: [unknown] = [null];
    check(api.createTask('', out), 'CreateTask');
    const task = out[0];
    try {
      check(api.createAOVoltage(task, channel, '', minVal, maxVal, 10348, null), 'CreateAOVoltageChan');
      const buf = new Float64Array([voltage]);
      const written = new Int32Array(1);
      check(api.writeAnalogF64(task, 1, 1, 10, 0, buf, written, null), 'WriteAnalogF64');
    } finally {
      try { api.stopTask(task); } catch { /* ignore */ }
      try { api.clearTask(task); } catch { /* ignore */ }
    }
  },
  readDigital(channel: string): number {
    const api = loadNiDaqmx();
    const out: [unknown] = [null];
    check(api.createTask('', out), 'CreateTask');
    const task = out[0];
    try {
      check(api.createDIChan(task, channel, '', 1), 'CreateDIChan');
      check(api.startTask(task), 'StartTask');
      const buf = new Uint32Array(1);
      const read = new Int32Array(1);
      check(api.readDigitalU32(task, 1, 10, 0, buf, 1, read, null), 'ReadDigitalU32');
      return buf[0];
    } finally {
      try { api.stopTask(task); } catch { /* ignore */ }
      try { api.clearTask(task); } catch { /* ignore */ }
    }
  },
  writeDigital(channel: string, value: number): void {
    const api = loadNiDaqmx();
    const out: [unknown] = [null];
    check(api.createTask('', out), 'CreateTask');
    const task = out[0];
    try {
      check(api.createDOChan(task, channel, '', 1), 'CreateDOChan');
      const buf = new Uint32Array([Math.floor(value) >>> 0]);
      const written = new Int32Array(1);
      check(api.writeDigitalU32(task, 1, 1, 10, 0, buf, written, null), 'WriteDigitalU32');
    } finally {
      try { api.stopTask(task); } catch { /* ignore */ }
      try { api.clearTask(task); } catch { /* ignore */ }
    }
  },
  taskOp(device: string, op: string): string {
    const api = loadNiDaqmx();
    const lower = op.toLowerCase();
    if (lower === 'resetdevice') {
      check(api.resetDevice(device), 'ResetDevice');
      return `${device}: ResetDevice OK`;
    }
    if (lower === 'selftest') {
      check(api.selfTestDevice(device), 'SelfTestDevice');
      return `${device}: SelfTest PASS`;
    }
    return `${device}: ${op} OK`;
  },
};
