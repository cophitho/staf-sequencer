#!/usr/bin/env node
// Builds the adapter hosts that need a build step (Task 34/35/37):
//   dotnet   hosts/dotnet-host -> hosts/dotnet-host/bin/publish (net8.0; on Windows also bin-fx/publish for .NET Framework 4.8)
//   labflow  hosts/labflow-host/entry.ts bundled with LabFlow's engine and VI reader -> hosts/labflow-host/bin/publish/host.mjs
// The Python host (stdlib only) and the native host (koffi, plain .mjs) run from source.
// Usage: node scripts/build-hosts.mjs [--only dotnet|labflow] [--if-missing]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const ifMissing = args.includes('--if-missing');

function newest(dir, exts) {
  let t = 0;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.name === 'bin' || name.name === 'obj' || name.name === 'node_modules') continue;
    const p = join(dir, name.name);
    if (name.isDirectory()) t = Math.max(t, newest(p, exts));
    else if (exts.some((e) => name.name.endsWith(e))) t = Math.max(t, statSync(p).mtimeMs);
  }
  return t;
}

function upToDate(output, sources, exts) {
  if (!existsSync(output)) return false;
  const out = statSync(output).mtimeMs;
  return sources.every((s) => newest(s, exts) <= out);
}

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} failed (${r.status ?? r.error?.message})`);
}

export function buildDotnet() {
  // Published (framework-dependent) to hosts/dotnet-host/bin/publish so packaging picks it up as-is.
  const proj = join(root, 'hosts', 'dotnet-host');
  const out = join(proj, 'bin', 'publish');
  const dll = join(out, 'TestSequencer.DotNetHost.dll');
  const fx64Out = join(proj, 'bin-fx', 'publish');
  const fx86Out = join(proj, 'bin-fx-x86', 'publish');
  const fx64Exe = join(fx64Out, 'TestSequencer.DotNetHost.exe');
  const fx86Exe = join(fx86Out, 'TestSequencer.DotNetHost.exe');
  const srcs = [proj, join(root, 'hosts', 'api-shim', 'dotnet')];
  const exts = ['.cs', '.csproj'];
  if (ifMissing && upToDate(dll, srcs, exts) && (process.platform !== 'win32' || (upToDate(fx64Exe, srcs, exts) && upToDate(fx86Exe, srcs, exts)))) {
    return dll;
  }
  const fw = process.platform === 'win32' ? ['-f', 'net8.0'] : [];
  run('dotnet', ['publish', join(proj, 'DotNetHost.csproj'), '-c', 'Release', '-o', out, '--nologo', '-v', 'quiet', ...fw]);
  if (process.platform === 'win32') {
    // Explicit x64 and x86 .NET Framework 4.8 hosts so one 64-bit STAF Sequencer runs BOTH 64-bit and 32-bit
    // .NET Framework assemblies AND 32-bit native C/C++ DLLs (--native bridge).
    // Clear the shared net48 obj/ folder between architectures so MSBuild never reuses the wrong PE bitness.
    const net48Obj = join(proj, 'obj', 'Release', 'net48');
    rmSync(net48Obj, { recursive: true, force: true });
    run('dotnet', ['publish', join(proj, 'DotNetHost.csproj'), '-c', 'Release', '-f', 'net48', '-p:HostArch=x64', '-o', fx64Out, '--nologo', '-v', 'quiet']);
    rmSync(net48Obj, { recursive: true, force: true });
    run('dotnet', ['publish', join(proj, 'DotNetHost.csproj'), '-c', 'Release', '-f', 'net48', '-p:HostArch=x86', '-o', fx86Out, '--nologo', '-v', 'quiet']);
  }
  return dll;
}

export async function buildLabflow() {
  const { buildLabflowHost } = await import(join(root, 'hosts', 'labflow-host', 'build.mjs'));
  return buildLabflowHost({ ifMissing });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(join(root, 'hosts'), { recursive: true });
  if (!only || only === 'dotnet') console.log(`dotnet host: ${buildDotnet()}`);
  if (!only || only === 'labflow') console.log(`labflow host: ${await buildLabflow()}`);
}
