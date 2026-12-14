// Builds the .NET adapter host once, before any test file runs. Several test files need it, and vitest runs them in
// parallel: building it from each one raced on the same obj/ folder, which Windows locks. Skipped when the machine
// has no .NET SDK; those tests skip themselves.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export default function setup() {
  if (spawnSync('dotnet', ['--version']).status !== 0) return;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'build-hosts.mjs'), '--only', 'dotnet', '--if-missing'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('Building the .NET host failed; see the output above.');
  // The test fixtures reference the API shim and build with --no-dependencies, so its own Release output must exist
  // (publishing the host does not always leave it in the shim's bin/ folder).
  const shim = join(root, 'hosts', 'api-shim', 'dotnet', 'TestSequencer.ApiShim.csproj');
  const b = spawnSync('dotnet', ['build', shim, '-c', 'Release', '--nologo', '-v', 'quiet'], { stdio: 'inherit' });
  if (b.status !== 0) throw new Error('Building the API shim failed; see the output above.');
}
