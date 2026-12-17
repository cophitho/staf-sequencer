// electron-builder configuration (plan Task 68). Two variants from one file:
//   full editor (default)            -> dist/        appId com.stafautomations.sequencer
//   runtime-only, operator stations  -> dist/runtime appId com.stafautomations.sequencer.runtime
//     select it with SQ_VARIANT=runtime. The packaged package.json carries "sqVariant": "runtime" so main
//     can open the Operator Station instead of the Sequence Editor.
//
// Build (macOS arm64, unsigned):
//   npx electron-vite build
//   CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config electron-builder.config.cjs --mac dmg --arm64
//
// Upstream TestFlow release builds run a clean-room check before packing (repo plus out/) and after packing (the packed
// app, including app.asar); a failing check stops the build. The check is not part of the public checkout, so a
// build from the public repo skips it.
//
// Native modules: better-sqlite3 13, koffi and @serialport/bindings-cpp all ship N-API prebuilds for every
// target, so no rebuild is needed and none runs by default (a rebuild would rewrite the shared
// node_modules other lanes test against). SQ_REBUILD_NATIVE=1 turns electron-builder's rebuild on for a
// clean release checkout; beforeBuild then runs too.

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const runtime = process.env.SQ_VARIANT === 'runtime';
const rebuildNative = process.env.SQ_REBUILD_NATIVE === '1';

// SQ_DEV_BUILD=1: a local test build while UI lanes are mid-flight. Trademark findings print as warnings
// instead of stopping the build. The hash check always blocks. Never set it for a release.
const devBuild = process.env.SQ_DEV_BUILD === '1';

// Installer file names: no spaces, so the names in latest.yml match the release assets exactly.
const fileBase = runtime ? 'STAF-Sequencer-Runtime' : 'STAF-Sequencer';

let repoGuardDone = false;

async function guard(targets, label, { grep = true } = {}) {
  const script = path.join(__dirname, 'scripts', 'clean-room-guard.mjs');
  if (!require('node:fs').existsSync(script)) {
    console.log(`  • clean-room check (${label}): not in this checkout, skipped`);
    return;
  }
  const mod = await import(pathToFileURL(path.join(__dirname, 'scripts', 'clean-room-guard.mjs')).href);
  const args = ['--repo', __dirname];
  if (!grep) args.push('--skip-grep');
  for (const t of targets) args.push('--target', t);
  const opts = mod.parseArgs(args);
  const r = await mod.runGuard(opts, (m) => console.log(`  • ${m}`));
  const report = mod.formatReport(r, __dirname);
  if (!r.ok && devBuild && r.matches.length === 0) {
    console.warn(`  • clean-room guard (${label}): trademark findings ignored for SQ_DEV_BUILD=1:\n${report}`);
    return;
  }
  if (!r.ok) throw new Error(`clean-room guard failed (${label}):\n${report}`);
  console.log(`  • clean-room guard (${label}): PASS`);
}

/** Repo plus electron-vite output. Runs once per build, from whichever hook fires first. */
async function guardRepo() {
  // Fork hardening: refuse to pack a build with a PostHog key baked in (see the script).
  const telemetry = await import(pathToFileURL(path.join(__dirname, 'scripts', 'check-telemetry-config.mjs')).href);
  telemetry.checkTelemetryConfig(JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'build', 'agent-config.json'), 'utf8')));
  if (repoGuardDone) return;
  await guard([path.join(__dirname, 'out')], 'repo and out/');
  repoGuardDone = true;
}

/** Files and folders that only the full editor ships. */
const editorOnly = runtime ? ['!examples/**'] : [];

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: runtime ? 'com.stafautomations.sequencer.runtime' : 'com.stafautomations.sequencer',
  productName: runtime ? 'STAF Sequencer Runtime' : 'STAF Sequencer',
  copyright: '© 2026 STAF Automations. Based on Test Sequencer by TestFlow Technologies Inc., MIT licensed.',
  directories: {
    output: runtime ? 'dist/runtime' : 'dist',
    buildResources: 'build',
  },
  extraMetadata: runtime ? { name: 'staf-sequencer-runtime', sqVariant: 'runtime' } : { name: 'staf-sequencer', sqVariant: 'editor' },

  // Only the built app and package.json; production node_modules are added by electron-builder.
  files: [
    'out/**',
    'package.json',
    '!**/*.map',
    '!**/*.{md,markdown,ts,tsx}',
    // better-sqlite3 ships its SQLite sources next to the prebuilds; only the prebuilds load.
    '!**/node_modules/better-sqlite3/{deps,src}/**',
  ],
  extraResources: [
    // Adapter hosts: .NET hosts are published to hosts/<name>/**/publish/; the Python host is source.
    {
      from: 'hosts',
      to: 'hosts',
      filter: [
        '**/publish/**', 'python-host/**', 'native-host/**', 'common/**', 'api-shim/python/**',
        '!**/obj/**', '!**/*.pdb', '!**/__pycache__/**', '!**/*.test.*',
      ],
    },
    { from: 'models', to: 'models', filter: ['**/*'] },
    // The AI Agent's production endpoints (TestFlow account service) (public values), read by src/main/agent/config.ts.
    { from: 'build/agent-config.json', to: 'config.json' },
    // The engine API's proto, loaded at run time by @grpc/proto-loader (station lane, Task 55).
    { from: 'proto', to: 'proto', filter: ['**/*.proto'] },
    ...(runtime ? [] : [{ from: 'examples', to: 'examples', filter: ['**/*', '!**/bin/**', '!**/obj/**', '!**/node_modules/**'] }]),
  ],
  asar: true,
  // Native modules must live outside the asar so the OS loader can map them.
  asarUnpack: [
    '**/*.node',
    '**/node_modules/koffi/**',
    '**/node_modules/better-sqlite3/**',
    '**/node_modules/serialport/**',
    '**/node_modules/@serialport/**',
  ],
  npmRebuild: rebuildNative,
  nodeGypRebuild: false,

  beforeBuild: async () => {
    await guardRepo();
    return true; // only reached when SQ_REBUILD_NATIVE=1: let electron-builder rebuild
  },
  beforePack: async () => {
    await guardRepo();
  },
  afterPack: async (context) => {
    // Bytes only: the trademark check reads source, which beforePack already covered.
    await guard([context.appOutDir], `packed app ${path.relative(__dirname, context.appOutDir)}`, { grep: false });
  },

  mac: {
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    category: 'public.app-category.developer-tools',
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    minimumSystemVersion: '14.0',
    // Code signing & notarization activate automatically when Apple Developer ID + notarization secrets
    // (CSC_LINK, CSC_KEY_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID) are set in CI;
    // otherwise builds are unsigned (use CSC_IDENTITY_AUTO_DISCOVERY=false locally).
    notarize: Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID),
  },
  dmg: {
    artifactName: fileBase + '-${version}-mac-${arch}.${ext}',
    writeUpdateInfo: false,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.ico',
    // Windows Authenticode signing activates automatically when CSC_LINK & CSC_KEY_PASSWORD are set.
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: fileBase + '-${version}-win-${arch}-setup.${ext}',
    shortcutName: runtime ? 'STAF Sequencer Runtime' : 'STAF Sequencer',
  },
  linux: {
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
      { target: 'rpm', arch: ['x64'] },
    ],
    icon: 'build/icon.png',
    // Linux binaries are lower-case without spaces; macOS and Windows use productName.
    executableName: runtime ? 'staf-sequencer-runtime' : 'staf-sequencer',
    category: 'Development',
    maintainer: 'STAF Automations',
    vendor: 'STAF Automations',
    synopsis: runtime ? 'STAF Sequencer operator runtime' : 'Test executive and sequence editor by STAF Automations',
    artifactName: fileBase + '-${version}-linux-${arch}.${ext}',
  },
  // Auto-update (src/main/updater.ts) reads latest.yml / latest-linux.yml from the GitHub release. Building with a
  // publish target writes those files next to the installers; upload them with the installers. Nothing is uploaded
  // by the build itself (electron-builder publishes only with --publish). Operator runtimes do not self-update.
  publish: runtime ? null : [{ provider: 'github', owner: 'cophitho', repo: 'test-sequencer', releaseType: 'release' }],
};
