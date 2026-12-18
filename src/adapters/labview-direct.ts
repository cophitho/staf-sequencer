// Direct NI LabVIEW execution routes (zero LabFlow dependency):
//   1. Windows ActiveX VI Server (LabVIEW.Application COM interface via PowerShell)
//   2. Direct TCP LVBRIDGE::host::port Runtime Bridge client (length-prefixed JSON over node:net)
//   3. LabVIEWCLI.exe (-OperationName RunVI)
// LabVIEW is a trademark of National Instruments.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { FrameDecoder, encodeFrame } from './host-client';
import type { Wire } from './wire';

export interface LabviewInstallInfo {
  found: boolean;
  labviewExe?: string;
  cliExe?: string;
  versionDir?: string;
}

export interface ParsedBridgeResource {
  host: string;
  port: number;
}

export function parseBridgeResource(resource: string): ParsedBridgeResource | null {
  const m = /^LVBRIDGE::([^:\s]+)::(\d+)$/i.exec(resource.trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: m[1], port };
}

export function detectLabviewInstall(
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): LabviewInstallInfo {
  if (platform === 'win32') {
    const roots = [
      env['ProgramFiles'] ?? 'C:\\Program Files',
      env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    ];
    for (const pf of roots) {
      const ni = join(pf, 'National Instruments');
      if (!existsSync(ni)) continue;
      let dirs: string[] = [];
      try { dirs = readdirSync(ni).filter((d) => /^LabVIEW/i.test(d)).sort().reverse(); } catch { continue; }
      for (const d of dirs) {
        const lvExe = join(ni, d, 'LabVIEW.exe');
        const cliExe = join(ni, 'Shared', 'LabVIEW CLI', 'LabVIEWCLI.exe');
        if (existsSync(lvExe) || existsSync(cliExe)) {
          return {
            found: true,
            ...(existsSync(lvExe) ? { labviewExe: lvExe } : {}),
            ...(existsSync(cliExe) ? { cliExe } : {}),
            versionDir: d,
          };
        }
      }
    }
    return { found: false };
  }
  if (platform === 'darwin') {
    const apps = '/Applications/National Instruments';
    if (existsSync(apps)) {
      try {
        const dirs = readdirSync(apps).filter((d) => /^LabVIEW/i.test(d)).sort().reverse();
        for (const d of dirs) {
          const appPath = join(apps, d, `${d}.app`);
          if (existsSync(appPath)) return { found: true, labviewExe: appPath, versionDir: d };
        }
      } catch { /* ignore */ }
    }
  }
  return { found: false };
}

export interface BridgeCallOptions {
  resource: string;
  token?: string;
  viPath: string;
  inputs: Record<string, Wire>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface BridgeCallReply {
  outputs: Record<string, Wire>;
  error?: { status?: boolean; code?: number; source?: string } | Wire | null;
  ms: number;
}

/** Direct Node TCP client for LVBRIDGE::host::port (no labflow-host required). */
export function callViaDirectTcpBridge(opts: BridgeCallOptions): Promise<BridgeCallReply> {
  const parsed = parseBridgeResource(opts.resource);
  if (!parsed) {
    return Promise.reject(new Error(`Invalid LabVIEW bridge resource "${opts.resource}". Expected LVBRIDGE::host::port.`));
  }
  const t0 = performance.now();
  const timeoutMs = opts.timeoutMs ?? 30_000;

  return new Promise<BridgeCallReply>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      fn();
    };

    const socket = connect({ host: parsed.host, port: parsed.port });
    const decoder = new FrameDecoder();

    const timer = setTimeout(() => {
      finish(() => reject(new Error(`LabVIEW bridge call timed out after ${timeoutMs} ms (${parsed.host}:${parsed.port}).`)));
    }, timeoutMs);

    const onAbort = () => {
      finish(() => reject(new Error('LabVIEW bridge call aborted.')));
    };
    if (opts.signal?.aborted) { onAbort(); return; }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    socket.on('error', (err) => {
      finish(() => reject(new Error(`LabVIEW bridge connection failed (${parsed.host}:${parsed.port}): ${err.message}`)));
    });

    socket.on('connect', () => {
      const payload = {
        id: 1,
        method: 'callVI',
        params: {
          token: opts.token ?? '',
          vi: opts.viPath,
          inputs: opts.inputs,
        },
      };
      socket.write(encodeFrame(payload));
    });

    socket.on('data', (chunk: Buffer) => {
      const frames = decoder.push(chunk);
      for (const frame of frames) {
        const msg = frame as { result?: { outputs?: Record<string, Wire>; error?: Wire }; error?: { message?: string } };
        if (msg.error) {
          finish(() => reject(new Error(msg.error?.message || 'LabVIEW bridge error.')));
          return;
        }
        const r = msg.result ?? {};
        finish(() => resolve({
          outputs: r.outputs ?? {},
          error: r.error ?? null,
          ms: performance.now() - t0,
        }));
        return;
      }
    });

    socket.on('end', () => {
      finish(() => reject(new Error('LabVIEW bridge closed the connection before replying.')));
    });
  });
}

function psEscape(s: string): string {
  return s.replace(/'/g, "''");
}

export interface DirectActiveXOptions {
  viPath: string;
  inputs: Record<string, Wire>;
  outputNames: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Runs a VI directly through Windows LabVIEW.Application ActiveX VI Server (no LabFlow needed). */
export function callViaWindowsActiveX(opts: DirectActiveXOptions): Promise<{ outputs: Record<string, Wire>; ms: number }> {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('Direct LabVIEW ActiveX VI Server requires Windows with NI LabVIEW installed.'));
  }
  const t0 = performance.now();
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const inputsJson = JSON.stringify(opts.inputs);
  const outputsJson = JSON.stringify(opts.outputNames);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$lv = New-Object -ComObject 'LabVIEW.Application'",
    `$vi = $lv.GetVIReference('${psEscape(opts.viPath)}')`,
    `$inObj = '${psEscape(inputsJson)}' | ConvertFrom-Json`,
    'foreach ($p in $inObj.PSObject.Properties) { $vi.SetControlValue($p.Name, $p.Value) }',
    '$vi.Call()',
    `$outNames = '${psEscape(outputsJson)}' | ConvertFrom-Json`,
    '$outMap = @{}',
    'foreach ($n in $outNames) { $outMap[$n] = $vi.GetControlValue($n) }',
    '$outMap | ConvertTo-Json -Compress -Depth 8',
  ].join('; ');

  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const kill = () => { try { child.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(() => { kill(); done(() => reject(new Error(`LabVIEW ActiveX call timed out after ${timeoutMs} ms.`))); }, timeoutMs);
    const onAbort = () => { kill(); done(() => reject(new Error('LabVIEW ActiveX call aborted.'))); };
    if (opts.signal?.aborted) { onAbort(); return; }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => done(() => reject(e)));
    child.on('close', (code) => {
      if (code !== 0) {
        done(() => reject(new Error(stderr.trim() || `LabVIEW ActiveX exited with code ${code}.`)));
        return;
      }
      try {
        const parsed = JSON.parse(stdout.trim() || '{}') as Record<string, Wire>;
        done(() => resolve({ outputs: parsed, ms: performance.now() - t0 }));
      } catch (e) {
        done(() => reject(new Error(`Could not parse LabVIEW ActiveX output: ${(e as Error).message}`)));
      }
    });
  });
}

export interface LabviewCliOptions {
  cliPath: string;
  viPath: string;
  args?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Runs a VI via NI LabVIEWCLI.exe (no LabFlow needed). */
export function callViaLabviewCli(opts: LabviewCliOptions): Promise<{ outputs: Record<string, Wire>; ms: number }> {
  const t0 = performance.now();
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const cliArgs = ['-OperationName', 'RunVI', '-VIPath', opts.viPath, ...(opts.args ?? [])];
  return new Promise((resolve, reject) => {
    const child = spawn(opts.cliPath, cliArgs, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const kill = () => { try { child.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(() => { kill(); done(() => reject(new Error(`LabVIEWCLI timed out after ${timeoutMs} ms.`))); }, timeoutMs);
    const onAbort = () => { kill(); done(() => reject(new Error('LabVIEWCLI call aborted.'))); };
    if (opts.signal?.aborted) { onAbort(); return; }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => done(() => reject(e)));
    child.on('close', (code) => {
      if (code !== 0) {
        done(() => reject(new Error(stderr.trim() || stdout.trim() || `LabVIEWCLI exited with code ${code}.`)));
        return;
      }
      done(() => resolve({ outputs: {}, ms: performance.now() - t0 }));
    });
  });
}
