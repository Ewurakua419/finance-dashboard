# Windows 11 validation

The PRD requires every release to be tested on the exact build in real Windows 11 Edge **and** Chrome (§3.3, S-02). Tests on a Mac don't count for this. This page is the checklist for the Windows machine.

Use made-up data only. Never use real statements for these checks.

## One-time setup (developer tools, not needed by the owner)

1. Install **Node.js 24 LTS** from nodejs.org.
2. Install **Git**.
3. For the Windows app build only: install **Microsoft C++ Build Tools** (the "Desktop development with C++" workload), then **Rust** from rustup.rs (choose the default MSVC toolchain).
4. Install `cargo-audit`: `cargo install cargo-audit --locked`.
5. Make sure **Microsoft Edge** and **Google Chrome** are both installed and up to date.

## Phase 0 checks

Run in PowerShell from the project folder:

```powershell
npm ci
npm run verify                          # typecheck, lint, unit tests, build, browser tests (bundled Chromium)
$env:PW_TARGET_BROWSERS = "1"
npm run test:e2e                        # the same browser tests in installed Edge and Chrome
Remove-Item Env:PW_TARGET_BROWSERS
npm run tauri build                     # builds the Windows app
cd src-tauri; cargo audit; cd ..        # Rust dependency advisories
```

Then by hand:

- [ ] Open `src-tauri\target\release\household-finance.exe` directly (no install). The app opens, shows "Your workspace is empty" and the test-only warning.
- [ ] Turn off Wi-Fi or unplug the network. Restart the app and check it behaves the same.
- [ ] Optional network evidence: run Windows Resource Monitor (Network tab) while the app is open and confirm `household-finance.exe` has no remote connections.
- [ ] Install with the NSIS installer from `src-tauri\target\release\bundle\nsis\`. It installs for the current user without admin and without downloading anything. Uninstall it the same way.
- [ ] Commit the newly created `src-tauri/Cargo.lock`.

## Record the results

| Item | Value |
|---|---|
| Date | |
| Windows version (Settings → System → About) | |
| Edge version | |
| Chrome version | |
| Build fingerprint (`artifacts/build-manifest.json`) | |
| `npm run verify` | PASS / FAIL |
| e2e in Edge | PASS / FAIL (n/n) |
| e2e in Chrome | PASS / FAIL (n/n) |
| `tauri build` | PASS / FAIL |
| `cargo audit` | findings |
| Portable exe opens, empty, test-only warning shown | PASS / FAIL |
| Works with network off | PASS / FAIL |
| No remote connections observed | PASS / FAIL / NOT RUN |
| Installer: current user, no download | PASS / FAIL |
| Notes | |

Record a FAIL as a FAIL, then fix it and rerun. A release stays TEST ONLY until every mandatory gate passes (§3.2).
