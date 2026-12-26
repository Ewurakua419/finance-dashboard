# Phase 0 report: foundations

**Date:** 26/12/2026 · **Version:** 0.0.1 · **Release status:** TEST ONLY (synthetic data only)
**Build fingerprint (macOS dev build):** `9bc13356efb3405992391fcb326e8cfda1e38d239695b19eaedd8557be791d2e` (26 files, 784 KB). Any source change produces a new fingerprint. The Windows build gets its own.

## Scope

Phase 0 builds the base that every later phase depends on: project structure, the offline static build, the Windows shell configuration, strict security settings, exact money and date handling, stable IDs, the test setup, synthetic test data and the security documentation. It adds **no financial features**.

## Evidence (run on macOS 15 (Darwin 24.6) / Node 24.21.0)

| Check | Result |
|---|---|
| TypeScript strict typecheck | PASS |
| ESLint, including security rules (each confirmed to fire on a probe file) | PASS |
| Unit tests | **113 / 113 PASS** |
| Unit tests in 4 time zones (UTC−11, UTC−8, UK, UTC+14) | 4 × 113 PASS |
| Unit coverage of `src/lib` | 100% lines, 100% functions, 97.6% branches |
| Static export build | PASS |
| CSP applied to every page (hash-based, no `unsafe-inline`/`unsafe-eval`) | PASS (5 pages) |
| Offline static scan of the bundle | PASS: 26 files, 24 distinct URL strings, all inert text |
| Browser tests against the exact build (bundled Chromium 161) | **15 / 15 PASS** |
| `npm audit` | 0 vulnerabilities |
| Bundle contains no synthetic fixtures or build-only native code | PASS |

## Requirement traceability (Phase 0 scope)

| PRD ref | Requirement | Status | Evidence |
|---|---|---|---|
| §1.2, I-1 | App starts genuinely empty, no demo data | Met | e2e "overview starts empty"; no `£` rendered |
| §1.2 | No owner-installed runtime, server or paid service | Met by design, **not yet verified on Windows** | Next static export + Tauri; `webviewInstallMode: skip` |
| §3.1, T12 | No network access or telemetry | Met (Chromium) | e2e: every request local; external fetch and image blocked by CSP; offline scan; Next telemetry disabled |
| §3.2 | Restrictive content policy | Met | e2e: injected script, string-eval, fetch and image all blocked; build fails on inline styles or handlers |
| §3.4 | No plaintext browser persistence | Met (nothing stored yet) | e2e: storage, IndexedDB and cookies empty; lint bans storage APIs |
| §3.6 | Concise test-only warning on launch; release info tab | Met | e2e; `src/lib/release.ts` |
| §2.1, App. A | Exact minor-unit money, no float arithmetic | Met | 65 money tests; R9-D mortgage months 1–3 and R9-E inflation reproduced to the penny |
| §2.2 | Original currency kept; no implicit conversion | Met (primitives) | `CurrencyMismatchError`; explicit-rate `convert` |
| §4.3, §16.1 | Actual calendar dates; dd/mm/yyyy; mmm-yy; partial months flagged; coverage gaps not zero | Met (primitives) | 25 date tests incl. the PRD's 15 Nov–14 Dec example |
| §16.3, R9-F | `FinRpt_mmmyy.pdf` from generation month | Met (function) | `reportPdfFilename` tests. Real download filename tested in Phase 9 |
| §2.1 | Stable IDs, not names | Met (primitives) | `src/lib/ids.ts` tests |
| §1.2, §17 | Synthetic fixtures kept outside the app | Met | `tests/synthetic` (all `SYNTHETIC`, no realistic identifiers); bundle scan |
| §3.2, S-01 | Threat model and data inventory | Met (baseline) | `docs/security/threat-model.md` |
| §3.2, S-01 | Dependency inventory, versions, licences, audit | Met | `docs/security/dependency-inventory.md` |
| §3.2, §17.2 | Exact-build fingerprint | Met | `artifacts/build-manifest.json`, `SHA256SUMS` |
| §14.2 | Purpose note under each heading; keyboard access; no clipping | Met (2 pages) | e2e: skip link, keyboard nav, no overflow at 360/768/1366 px |
| §3.3, S-02 | Real Windows 11 Edge **and** Chrome on the exact artifact | **Not tested** | Needs the Windows machine: `docs/windows-validation.md` |
| T18 | Windows package builds and runs offline | **Not tested** | Rust is not installed on the Mac. Tauri is configured; build on Windows |

## Not done in Phase 0, and why

1. **Windows build and Edge/Chrome tests.** These must run on Windows 11 (PRD §3.3). The checklist and commands are in `docs/windows-validation.md`. Until they pass, the build stays TEST ONLY.
2. **`Cargo.lock` and `cargo audit`.** Created on the first Windows build.
3. **Encryption, save/open and lock.** Phase 1, by plan. The security page says so.
4. **Tauri isolation pattern.** Only useful once the shell exposes IPC commands. Review it in Phase 1 when file permissions are added.

## Notes for Phase 1

- Decide the native save path: the browser File System Access API inside WebView2, or narrowly scoped Tauri dialog/fs plugins. Either must meet §3.4: read back exact bytes, no false "Saved".
- Data model records (App. A) are validated with the existing `fromRecord`, `parseId` and `parseIsoDate` validators on load.
- Development note: `node_modules` is a symlink to `node_modules.nosync` so iCloud doesn't sync thousands of package files.
