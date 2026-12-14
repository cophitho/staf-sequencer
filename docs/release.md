# Release: clean-room guard, packaging, signing

Every command below starts with `export PATH=/opt/homebrew/opt/node@24/bin:$PATH` (Homebrew's default
`node` is broken on this Mac).

## 1. Clean-room guard (Task 69)

```sh
node scripts/clean-room-guard.mjs
```

What it checks:
- **Hash check.** It hashes (sha256) every file in the NI extraction next to `app/`
  (`Program Files/`, `Program Files (x86)/`, `ProgramData/`, `Users/`, `Windows/`,
  `Global Assembly Cache Folder/`, `_package-payloads/`, `_inventory/`, `_runtime/`, `_unresolved/`, and the
  loose NI `.dll`/`.config` files at the top), plus `_published/` and `NI docs: `. It fails if any repo
  file (tracked, or untracked and not ignored), any file in `out/` or `dist/`, or any file packed inside an
  `.asar` there has one of those hashes. Renaming a file does not get it past the guard. NI logos are
  covered by the same check: they are files in the extraction.
- **What is not protected,** because it is public and not NI's work, and would otherwise match our own
  npm dependencies (the first packaged build hit 60 such matches):
  - anything under a `node_modules/` folder in the extraction (npm packages inside NI's Electron help
    viewer, e.g. yargs locale files);
  - standard licence texts (`LICENSE*`, `COPYING*`, `NOTICE*`, third-party notices);
  - files under 64 bytes (`"use strict"` stubs and the like);
  - hashes listed in `scripts/clean-room-allow.json`, each with a reason. Add one only after checking the
    file came to us from its public source (for example a Microsoft runtime DLL in a self-contained .NET
    host), never from the extraction.
- **Trademark check.** `src/renderer/**` (the shipped UI) may contain the string `TestStand` only on a
  line that also says `trademark of National Instruments`. Test files (`*.test.*`, `*.spec.*`) are not
  shipped and are skipped. `src/files/` and `docs/` are exempt when a wider root is passed with
  `--grep-root`.

Options: `--repo <dir>`, `--ni-root <dir>` (default: the folder that holds `app/`), `--target <dir>`
(check this build folder instead of `out/` and `dist/`; repeatable), `--grep-root <dir>` (repeatable),
`--rebuild-cache`, `--no-cache`, `--skip-hash`, `--skip-grep`.

Exit codes: `0` pass, `1` fail (the list is printed), `2` the guard itself errored.

Cost: the first run hashes about 27,800 files (6.7 GB) in about 10 s on this Mac. The hash set is cached in
`node_modules/.cache/clean-room-guard/hashes.json` (gitignored), keyed by path, size and mtime, so a re-run
takes about 2 s. On a machine without the extraction (CI) the protected set is empty and only the
trademark check has teeth; run the release build on a machine that has the extraction.

Wiring: `package.json` is shared, so there is no `npm run guard`. `electron-builder.config.cjs` runs the
guard on the repo plus `out/` in `beforeBuild` (electron-builder calls that hook only when it rebuilds
native modules, i.e. `SQ_REBUILD_NATIVE=1`) or else in `beforePack`, once per build either way, and runs
the hash check again in `afterPack` on the packed app folder, `app.asar` members included. A failing
guard stops the build.

## 2. Packaging (Task 68)

Config: `electron-builder.config.cjs`. Icons: `node scripts/build-icons.mjs` writes `build/icon.png`
(1024), `build/icon.icns` and `build/icon.ico` from the shell lane's SVG mark (`build/icons/app.svg`,
`mark.svg` or `logo.svg`, first found) or, until that lands, from `build/icon-source.svg` (a simple mark
drawn for this repo). It needs `rsvg-convert` (or `qlmanage`), `sips` and `iconutil`, so run it on macOS
and commit the outputs.

```sh
npx electron-vite build
# macOS arm64, unsigned (the build verified on 2026-12-14):
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config electron-builder.config.cjs --mac dmg --arm64
# the other targets in the config:
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --config electron-builder.config.cjs --mac dmg --x64
npx electron-builder --config electron-builder.config.cjs --win nsis --x64          # on Windows, or a Mac with Wine for NSIS
npx electron-builder --config electron-builder.config.cjs --linux AppImage deb rpm  # rpm needs rpmbuild
# runtime-only installer for operator stations (dist/runtime/):
SQ_VARIANT=runtime npx electron-builder --config electron-builder.config.cjs --win nsis --x64
# then the packaged smoke test:
npx playwright test e2e/packaged.spec.ts
```

| Target | Output | Notes |
|---|---|---|
| macOS arm64, x64 | `dist/Test Sequencer-<v>-mac-<arch>.dmg` | hardened runtime, `build/entitlements.mac.plist`, macOS 14+ |
| Windows x64 | `dist/Test Sequencer-<v>-win-x64-setup.exe` | NSIS, per-user, install folder can be changed |
| Linux x64 | `.AppImage`, `.deb`, `.rpm` | executable `test-sequencer`, category Development |
| Runtime-only | same targets under `dist/runtime/` | `SQ_VARIANT=runtime`: appId `com.testflowinc.testsequencer.runtime`, product `Test Sequencer Runtime`, no `examples/`, packaged `package.json` has `"sqVariant": "runtime"` |

What goes in:
- `out/**` (electron-vite output) and `package.json`; production `node_modules` are added by
  electron-builder. Source maps, `.ts` and `.md` files are left out.
- `extraResources`: `hosts/` build outputs (`**/publish/**` for the .NET hosts, `python-host/**`),
  `models/`, and `examples/` (full editor only). They land in `Resources/` (`process.resourcesPath`).
- `asar: true`. Native modules are unpacked (`*.node`, koffi, better-sqlite3, serialport,
  `@serialport/*`). electron-builder also unpacks the agent SDK's platform binary
  (`@anthropic-ai/claude-agent-sdk-<platform>`, about 305 MB of the 704 MB app on macOS arm64).

Native modules: better-sqlite3 13, koffi and `@serialport/bindings-cpp` ship N-API prebuilds for every
target, so the config does no rebuild (`npmRebuild: false`; a rebuild would rewrite the shared
`node_modules`). On a clean release checkout, `SQ_REBUILD_NATIVE=1` turns electron-builder's rebuild on.

Guard hooks: `beforePack` runs the full guard on the repo and `out/`; `afterPack` runs the hash check on
the packed app, `app.asar` members included. `SQ_DEV_BUILD=1` turns trademark findings into warnings for a
local test build while UI lanes are mid-flight; hash matches still stop the build. Never set it for a
release.

Verified 2026-12-14 on this Mac: `dist/Test Sequencer-0.1.0-mac-arm64.dmg` (288 MB, `hdiutil verify`
VALID), `Test Sequencer.app` ad-hoc signed (linker-signed Electron binary), and `e2e/packaged.spec.ts`
passes (window title, `app.isPackaged`, renderer loaded from `app.asar`). That build used
`SQ_DEV_BUILD=1` because `src/renderer/users/UserManagerWindow.tsx:135` says "TestStand Users.ini" in UI
text; the users lane must reword it before a release build passes.

## 3. Signing (not possible yet)

There is no Apple Developer ID and no Windows code-signing certificate (plan, Risks; the same gap as
desktop 6.x). Until they exist:
- **macOS:** builds are unsigned (ad-hoc). Gatekeeper blocks a downloaded copy; a tester must right-click
  Open, or run `xattr -dr com.apple.quarantine "/Applications/Test Sequencer.app"`. No notarization.
- **Windows:** the installer is unsigned; SmartScreen warns "Windows protected your PC".
- **Linux:** no signing needed for AppImage, deb or rpm.

When the certificates exist, no config change is needed beyond turning notarization on:
- **macOS:** join the Apple Developer Program as TestFlow Technologies Inc. (team ID), create a
  "Developer ID Application" certificate, and export it as a `.p12`. Build with `CSC_LINK=<path or base64
  of the .p12>` and `CSC_KEY_PASSWORD`, without `CSC_IDENTITY_AUTO_DISCOVERY=false`. For notarization set
  `notarize: true` in `mac` and provide `APPLE_API_KEY` (path to the `.p8`), `APPLE_API_KEY_ID` and
  `APPLE_API_ISSUER` (App Store Connect API key), or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
  `APPLE_TEAM_ID`.
- **Windows:** an OV or EV code-signing certificate in the company's legal name. EV and new OV
  certificates live on a hardware token or a cloud HSM, so sign either on the machine that holds the token
  (`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` do not apply to tokens) or with Azure Trusted Signing through
  `win.azureSignOptions`.
- Secrets go in the build machine's environment or keychain only. Never in the repo, this file, or a
  script.
