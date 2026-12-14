# Building Test Sequencer

Requirements: Node.js 24. The .NET 8 SDK only for the .NET adapter host. Python 3 only for the Python adapter.

```bash
npm ci
npm run dev              # the app, with hot reload
npm run typecheck
npm test                 # unit and integration tests
npm run e2e              # end-to-end tests (Playwright, launches the app)
```

## Adapter hosts

```bash
node scripts/build-hosts.mjs --only dotnet
```

The LabFlow host (LabVIEW VIs) needs a LabFlow checkout: set `SQ_LABFLOW_ROOT` to it, then run
`node scripts/build-hosts.mjs --only labflow`.

## Installers

```bash
npx electron-vite build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config electron-builder.config.cjs --mac dmg --arm64
```

Other targets: `--mac dmg --x64`, `--win nsis --x64`, `--linux AppImage --x64`. `SQ_VARIANT=runtime` builds the
runtime-only operator station. Builds are unsigned unless you set up signing for your platform.

## Command line tools

After `npm run build`:

```bash
npm run sq-analyze -- path/to/file.seq
npm run sq-convert -- --recursive path/to/folder
npm run sq-diff -- a.seq b.seq
npm run sq-deploy -- spec.tsqd
```
