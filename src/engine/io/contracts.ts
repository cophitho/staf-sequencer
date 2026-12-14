// Cross-lane instrument I/O contract types, copied from the plan's Interfaces block (Task 25).
// Types only. resource.ts, transport.ts and session-pool.ts re-export these.

export type ResourceAddress =
  | { kind: 'socket'; host: string; port: number }                      // TCPIP[n]::host::port::SOCKET
  | { kind: 'usbtmc'; vid: number; pid: number; serial: string }        // USB[n]::0xVID::0xPID::SERIAL[::INSTR]
  | { kind: 'serial'; path: string; baud: number }                       // ASRL/dev/cu.x::INSTR  (baud via opts, default 9600)
  | { kind: 'sim'; model: 'DMM' | 'PSU' | 'SCOPE' | 'FGEN' | 'SWITCH' }                    // SIM::DMM
  | { kind: 'vxi11'; board: number; host: string; device: string }       // TCPIP[n]::host[::inst0]::INSTR (Task 49)
  | { kind: 'hislip'; board: number; host: string; subAddress: string; port: number }   // TCPIP[n]::host::hislip0[,port]::INSTR (Task 50)
  | { kind: 'modbus-tcp'; host: string; port: number; unit: number }    // MODBUS-TCP::host[::port]::unit (Task 52, opened by mb.open)
  | { kind: 'modbus-rtu'; path: string; baud: number; unit: number; parity: 'none' | 'even' | 'odd' };   // MODBUS-RTU::path::baud::unit
export interface Transport { write(data: string): Promise<void>; read(opts: { timeoutMs: number; termination: string }): Promise<string>;
  clear(): Promise<void>; close(): Promise<void> }
export interface SessionOpts { timeoutMs: number /*5000*/; termination: string /*'\n'*/; baud?: number }
