#!/usr/bin/env node
// Builds clean-room 32-bit (x86) and 64-bit (x64) simulation DLLs (Native C + .NET 8 + .NET Framework 4.8)
// into examples/dlls/staf-sim-dut/prebuilt/ so STAF Sequencer can run and test mixed-bitness sequences out of the box.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)));
const prebuilt = join(here, 'prebuilt');
const x86Dir = join(prebuilt, 'x86');
const x64Dir = join(prebuilt, 'x64');
const fx86Dir = join(prebuilt, 'net48-x86');
for (const d of [x86Dir, x64Dir, fx86Dir]) mkdirSync(d, { recursive: true });

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`Command failed (${r.status ?? r.error?.message}): ${cmd}`);
}

function findVcVarsAll() {
  const roots = [
    'C:\\Program Files\\Microsoft Visual Studio',
    'C:\\Program Files (x86)\\Microsoft Visual Studio',
  ];
  for (const r of roots) {
    if (!existsSync(r)) continue;
    for (const ver of readdirSync(r)) {
      for (const ed of ['Community', 'Professional', 'Enterprise', 'BuildTools']) {
        const candidate = join(r, ver, ed, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

function buildNative(vcvars, arch, outDir, dllName) {
  const cFile = join(here, 'staf_sim_native.c');
  const outDll = join(outDir, dllName);
  const outLib = join(outDir, dllName.replace(/\.dll$/i, '.lib'));
  const outExp = join(outDir, dllName.replace(/\.dll$/i, '.exp'));
  const outObj = join(outDir, dllName.replace(/\.dll$/i, '.obj'));
  const tmpBat = join(outDir, `_build_${arch}.cmd`);
  const bat = [
    '@echo off',
    `call "${vcvars}" ${arch} >nul`,
    'if errorlevel 1 exit /b %errorlevel%',
    `cl /nologo /LD /O2 /MD "${cFile}" /Fe:"${outDll}" /Fo:"${outObj}" /link /IMPLIB:"${outLib}"`,
    'exit /b %errorlevel%',
    '',
  ].join('\r\n');
  writeFileSync(tmpBat, bat, 'utf8');
  try {
    run('cmd.exe', ['/d', '/c', tmpBat], { cwd: outDir });
  } finally {
    rmSync(tmpBat, { force: true });
  }
  // Keep only the DLL and header in prebuilt/.
  copyFileSync(join(here, 'staf_sim_native.h'), join(outDir, 'staf_sim_native.h'));
  for (const junk of [outLib, outExp, outObj]) {
    rmSync(junk, { force: true });
  }
}

function inspectPe(path) {
  const b = readFileSync(path);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const pe = dv.getUint32(0x3c, true);
  const machine = dv.getUint16(pe + 4, true);
  const optStart = pe + 24;
  const numSections = dv.getUint16(pe + 6, true);
  const optSize = dv.getUint16(pe + 20, true);
  const magic = dv.getUint16(optStart, true);
  const dataDirOff = magic === 0x010b ? optStart + 96 + 14 * 8 : optStart + 112 + 14 * 8;
  const clrRva = dv.getUint32(dataDirOff, true);
  let corFlags = 0;
  if (clrRva !== 0) {
    const secTable = optStart + optSize;
    for (let i = 0; i < numSections; i++) {
      const s = secTable + i * 40;
      const va = dv.getUint32(s + 12, true);
      const sz = Math.max(dv.getUint32(s + 8, true), dv.getUint32(s + 16, true));
      const rp = dv.getUint32(s + 20, true);
      if (clrRva >= va && clrRva < va + sz) {
        corFlags = dv.getUint32(rp + (clrRva - va) + 16, true);
        break;
      }
    }
  }
  const mName = machine === 0x014c ? 'x86' : machine === 0x8664 ? 'x64' : `0x${machine.toString(16)}`;
  console.log(`  PE ${path.replace(here + '\\', '')}: machine=${mName} managed=${clrRva !== 0} corFlags=0x${corFlags.toString(16)}`);
}

if (process.platform === 'win32') {
  const vcvars = findVcVarsAll();
  if (!vcvars) throw new Error('Visual Studio vcvarsall.bat not found. Install MSVC x86/x64 C++ Build Tools.');
  buildNative(vcvars, 'x86', x86Dir, 'StafSimNative_x86.dll');
  buildNative(vcvars, 'x64', x64Dir, 'StafSimNative_x64.dll');

  const proj = join(here, 'StafSimDotNet.csproj');
  const objDir = join(here, 'obj', 'Release');
  rmSync(objDir, { recursive: true, force: true });
  run('dotnet', ['build', proj, '-c', 'Release', '-f', 'net8.0', '-p:TargetArch=x86', '-p:CustomAssemblyName=StafSimDotNet_x86', '-o', x86Dir, '--nologo', '-v', 'quiet']);
  rmSync(objDir, { recursive: true, force: true });
  run('dotnet', ['build', proj, '-c', 'Release', '-f', 'net8.0', '-p:TargetArch=x64', '-p:CustomAssemblyName=StafSimDotNet_x64', '-o', x64Dir, '--nologo', '-v', 'quiet']);
  rmSync(objDir, { recursive: true, force: true });
  run('dotnet', ['build', proj, '-c', 'Release', '-f', 'net48', '-p:TargetArch=x86', '-p:CustomAssemblyName=StafSimDotNetFx_x86', '-o', fx86Dir, '--nologo', '-v', 'quiet']);

  console.log('\nBuilt simulation DLLs:');
  for (const p of [
    join(x86Dir, 'StafSimNative_x86.dll'),
    join(x64Dir, 'StafSimNative_x64.dll'),
    join(x86Dir, 'StafSimDotNet_x86.dll'),
    join(x64Dir, 'StafSimDotNet_x64.dll'),
    join(fx86Dir, 'StafSimDotNetFx_x86.dll'),
  ]) inspectPe(p);
} else {
  const out = join(prebuilt, process.platform);
  mkdirSync(out, { recursive: true });
  const ext = process.platform === 'darwin' ? 'dylib' : 'so';
  run('cc', ['-shared', '-fPIC', '-O2', '-o', join(out, `libStafSimNative.${ext}`), join(here, 'staf_sim_native.c')]);
  copyFileSync(join(here, 'staf_sim_native.h'), join(out, 'staf_sim_native.h'));
}
