# STAF Sequencer release checklist (0.2.0-rc.2)

What "release candidate" means here: a build we believe is ready to smoke-test on a real
Windows machine, not a production release. It is alpha, unsigned, and has not yet run a
real bench. The goal of the RC is to find install/first-run problems before anyone trusts
it with customer sequences.

## One-time setup (Alejandro, in the GitHub web UI)

The Muse GitHub app cannot push workflow files, so add the release workflow by hand:

1. In the fork (`cophitho/test-sequencer`), create `.github/workflows/release.yml`
   (Add file > Create new file) with the contents of that path in this repo, commit to `main`.
2. Optional: rename the repository to `staf-sequencer` (Settings > General > Repository
   name). GitHub redirects the old name, but afterwards update the fork URLs in
   `package.json`, `src/main/updater.ts` and `electron-builder.config.cjs` (publish repo).

## Cut the RC

1. Make sure `main` is green in CI (macOS, Ubuntu, Windows).
2. Tag and push:
   ```powershell
   git tag v0.2.0-rc.1
   git push origin v0.2.0-rc.1
   ```
   (Or create the tag in the GitHub UI: Releases > Draft a new release > choose tag
   `v0.2.0-rc.1` — but let the workflow create the prerelease; do not publish manually.)
3. Watch Actions > "Release (Windows)": typecheck, full test suite, empty-`posthogKey`
   check, .NET host build, electron-vite build, NSIS installer, artifact upload, then the
   prerelease with `STAF-Sequencer-0.2.0-rc.1-win-x64-setup.exe` and `latest.yml`.
   A manual "Run workflow" (workflow_dispatch) builds the artifact without a prerelease —
   use that for a dry run first if you prefer.
4. If a step fails, send Alice the failing step log; do not re-tag until fixed
   (use `v0.2.0-rc.2` for the next attempt).

## Smoke test on Windows

1. Download the installer from the prerelease. SmartScreen will warn because the build is
   unsigned: **More info > Run anyway**.
2. Install (per-user, no admin needed). Confirm Start-menu shortcut "STAF Sequencer".
3. First launch: Graphite Dark theme, menus/toolbars readable, no white flash.
   View > Theme can switch to Classic Light and back; choice persists after restart.
   Note: user data lives in a fresh `STAF Sequencer` folder; old settings are not migrated.
4. Open an example sequence from the Start screen (simulated instruments), run
   Single Pass, confirm statuses and report render.
5. Open the AI Agent pane: it should ask for a TestFlow sign-in and send nothing before
   that. Do not sign in on a machine with customer sequences (see Safe station mode).
6. Help > Check for Updates: should report against the fork's releases and never
   download without asking.
7. Uninstall from Windows Settings; confirm shortcut and program are removed.

## Optional: Code Signing & Multi-OS Installers

`electron-builder.config.cjs` automatically signs (and notarizes on macOS) when GitHub Actions Secrets are configured in **Settings > Secrets and variables > Actions**:
- **Windows (Authenticode `.pfx`):** `WIN_CSC_LINK` (or `CSC_LINK` base64 `.pfx`) and `WIN_CSC_KEY_PASSWORD` (or `CSC_KEY_PASSWORD`). Until configured, Windows installers are unsigned and SmartScreen will warn.
- **macOS (Developer ID + Notarization):** `MAC_CERTS` (`CSC_LINK`), `MAC_CERTS_PASSWORD` (`CSC_KEY_PASSWORD`), `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- **Linux + macOS CI Builds:** Add the multi-OS matrix to `.github/workflows/release.yml` (documented in `CHANGELOG.md` / `PROJECT_MEMORY.md`) once your GitHub token has `workflow` scope (`gh auth refresh -h github.com -s workflow`).

## Known limits of this RC

- Unsigned installer (SmartScreen), alpha quality, no real-bench validation yet.
- Binary `.seq` files need TestStand's converter (or the TestFlow add-on) once.
- .NET Framework host, 32-bit DLLs and LabVIEW Runtime route not proven on real hardware.
- App icon is still the upstream steps mark (no text); a STAF icon is future work.
- Internal identifiers (`SQ_*`, `sq-*` CLI, SDK package names) intentionally unchanged.
