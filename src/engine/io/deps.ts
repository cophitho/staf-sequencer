// Small pieces of LabFlow's engine that the copied io layer depends on, kept local so src/engine/io stands
// alone inside Test Sequencer.

export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  return new DOMException('The run was aborted.', 'AbortError');
}

export interface DiscoveredResource { resource: string; via: 'usb' | 'serial' | 'mdns' | 'sim'; description: string }

export interface SessionPoolLike {
  open(resourceOrAlias: string, opts?: Record<string, unknown>): Promise<string>;
  query(id: string, cmd: string, signal: AbortSignal): Promise<string>;
  write(id: string, cmd: string, signal: AbortSignal): Promise<void>;
  read(id: string, signal: AbortSignal): Promise<string>;
  close(id: string): Promise<void>;
  closeAll(): Promise<void>;
  info(id: string): { resource: string; simulated: boolean; idn?: string };
  /** Device clear (USBTMC, VXI-11, HiSLIP) or a flush of unread input (socket, serial). */
  clear(id: string, signal?: AbortSignal): Promise<void>;
  discover(): Promise<DiscoveredResource[]>;
}
