// Bundles hosts/labflow-host/entry.ts with LabFlow's engine and VI importer into bin/host.mjs (Tasks 37 and 38).
// `labflow/...` imports resolve to <labflowRoot>/src. labflowRoot: SQ_LABFLOW_ROOT, else ../OpenLabview/app next to
// the TestSequencer folder. Native modules (serialport, pg, koffi, usb, bonjour-service) stay external and load from
// this app's node_modules; usb and bonjour-service are dynamic imports, needed only when a program uses them.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..', '..');

export function labflowRoot() {
  const candidates = [process.env.SQ_LABFLOW_ROOT, resolve(appRoot, '..', '..', 'OpenLabview', 'app')].filter(Boolean);
  return candidates.find((c) => existsSync(join(c, 'src', 'engine', 'server.ts'))) ?? null;
}

// Under bin/publish like the .NET host, so packaging picks every built host up from hosts/<name>/**/publish/.
export const hostFile = join(here, 'bin', 'publish', 'host.mjs');

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(p));
    else if (/\.(ts|json|mjs)$/.test(e.name)) t = Math.max(t, statSync(p).mtimeMs);
  }
  return t;
}

/** Builds the host. Returns its path, or throws when LabFlow is not on this machine. */
export async function buildLabflowHost({ ifMissing = false, root = labflowRoot() } = {}) {
  if (!root) throw new Error('LabFlow is not on this machine. Set SQ_LABFLOW_ROOT to the LabFlow app folder.');
  if (ifMissing && existsSync(hostFile)) {
    const out = statSync(hostFile).mtimeMs;
    if (newest(here) <= out && newest(join(root, 'src')) <= out) return hostFile;
  }
  const require = createRequire(join(appRoot, 'package.json'));
  const { build } = await import(pathToFileURL(require.resolve('rolldown')).href);
  mkdirSync(dirname(hostFile), { recursive: true });
  await build({
    input: join(here, 'entry.ts'),
    cwd: root,
    platform: 'node',
    logLevel: 'silent',
    resolve: { alias: { labflow: join(root, 'src') } },
    external: [/^(serialport|@serialport\/.*|usb|bonjour-service|pg|koffi|electron)$/],
    output: { file: hostFile, format: 'esm', codeSplitting: false },
  });
  return hostFile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await buildLabflowHost({ ifMissing: process.argv.includes('--if-missing') }));
}
