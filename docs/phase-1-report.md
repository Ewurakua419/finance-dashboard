# Phase 1 report: encrypted workspace

**Date:** 26/12/2026 · **Version:** 0.0.1 · **Release status:** TEST ONLY (synthetic data only)
**Build fingerprint (macOS dev build):** `9fb1cc1ef95dc3311ea5bf5a3593730dd21e7a32f3568b397960fd70aa92d48e` (29 files, about 800 KB). Builds are now reproducible: `npm run build:repro` builds twice and gets this fingerprint both times. The Windows build gets its own.

## Scope

Phase 1 adds the one place the household's data will live: a single encrypted workspace file that the owner creates, saves, opens, locks and unlocks. It still adds **no financial features**. The workspace holds only the household name, settings and an audit trail. Accounts and transactions start in Phase 2.

Decisions the owner made on 26/12/2026:

| Question | Decision |
|---|---|
| How to save | **Browser file API first** (File System Access in Edge, Chrome and WebView2), with a download fallback. Native Tauri file plugins only if Windows testing shows WebView2 can't write directly |
| Auto-lock | **10 minutes** of inactivity by default, adjustable from 1 to 120 minutes |
| Passphrase | **12+ characters with a strength meter**; weak and common passphrases refused |

## What the owner can do now

- **Create a workspace:** household name, passphrase entered twice, strength meter, and a required tick confirming that a forgotten passphrase can't be recovered.
- **Save workspace:** the first save asks where to save. Later saves are one click to the same file. The status shows "Saved at HH:MM" only once the file is written **and read back byte for byte**.
- **Save to a new file** and **Save a backup copy** (a second file that doesn't change which file Save uses).
- **Open workspace:** choose a file, then enter its passphrase. The current workspace stays untouched until the new one has fully decrypted and validated.
- **Lock / auto-lock:** the lock screen replaces every page. The decrypted data and key are dropped from the session. Unsaved changes are kept in encrypted form and come back after unlocking.
- **Security page:** change the auto-lock period, change the passphrase, and read plain-English notes on saving, locking, synced folders and recovery.
- **Warnings:** closing with unsaved changes asks for confirmation, and so does opening or creating another workspace over unsaved work.

## How it works (details in `docs/architecture.md` D10–D15)

- **File format v1:** a 77-byte authenticated header followed by AES-256-GCM ciphertext of gzip-compressed JSON.
- **Keys:** PBKDF2-SHA256 with 600,000 iterations gives a non-extractable master key. Each save derives a **fresh key and nonce**, and the passphrase is never stored.
- **Every save is checked twice:** an encrypt→decrypt self-check before writing, then a byte-for-byte read-back after writing. The app also refuses to overwrite a file that another program has changed.
- **One file boundary (`FileGateway`):** the Tauri-native option can be added later without touching the rest of the app.
- **Strict loading:** unknown fields are refused, newer data versions are refused, and older versions are migrated and must be saved to a new file.

## Evidence (run on macOS 15.8.3 / Node 24.21.0)

| Check | Result |
|---|---|
| TypeScript strict typecheck | PASS |
| ESLint with security rules | PASS (0 errors, 0 warnings) |
| Unit tests | **273 / 273 PASS** (1 skipped by design: the fixture regenerator) |
| Unit tests in 4 time zones (UTC−11, UTC−8, UK, UTC+14) | 4 × 273 PASS |
| Unit coverage of `src/lib` (thresholds: 95 / 90 / 95 / 95) | 98.1% statements, 95.7% branches, 100% functions, 99.3% lines |
| Static export build, CSP on every page | PASS (5 pages, hash-based, no `unsafe-inline`/`unsafe-eval`) |
| Offline static scan | PASS: 29 files, 24 inert URL strings, no remote resources |
| Reproducible build (`npm run build:repro`) | PASS: identical fingerprint twice |
| Browser tests against the exact build (bundled Chromium) | **36 / 36 PASS** (15 shell + 21 workspace) |
| `npm audit` | 0 vulnerabilities. No new dependencies in Phase 1 |
| Bundle contains no synthetic fixtures or test doubles | PASS |

New unit tests by area:

| Area | Tests | What they prove |
|---|---|---|
| `crypto/workspace-cipher` | 16 | Round trip including a real 600,000-iteration key; exact header layout; new salt and nonce every save; NFC passphrases; non-extractable key; wrong passphrase, tampering with any authenticated byte, truncation at every length, oversize, foreign key and gzip bomb all refused |
| `passphrase/strength` | 10 | 12-character minimum; common passwords, repeats, sequences and keyboard runs refused; word-based passphrases accepted |
| `workspace` | 29 | Schema creation and edits; strict validator (unknown keys, types, ranges, prototype safety); migration engine; newer versions refused |
| `storage/browser-gateway` | 31 | Picker options; permission request and refusal; stale-file refusal; stream abort on failure; read-back mismatch; DOMException → plain reason mapping; input-file and download fallbacks |
| `session/controller` (3 files) | 66 | Every save outcome; download "requested" vs "confirmed"; open is all-or-nothing; lock/unlock; auto-lock (never mid-save); passphrase change; closing mid-save writes nothing; **migrated workspace must be saved to a new file, original byte-identical** |
| `session/status-text` | 4 | Status wording for every save state |
| `tests/unit/workspace-fixture` | 3 | A committed **synthetic v1 file** still opens with production settings, so format changes can't strand existing workspaces |
| `tests/unit/security-config` | +1 | Deterministic build ID (reproducible fingerprint) |

Browser tests (`tests/e2e/workspace.spec.ts`, 21) cover the owner's journeys through the real UI against the built bundle: create; save; save again in one click; cancelled, permission-refused, disk-full, file-in-use and corrupt-read-back saves, each with its plain message; retry; the leave-page and replace-workspace warnings; reopen after a restart; damaged and non-workspace files; lock and unlock; auto-lock with a controlled clock; changing the auto-lock period; a **real browser download re-opened and confirmed**; and browser storage, IndexedDB and cookies staying empty throughout.

## Requirement traceability (Phase 1 scope)

| PRD ref | Requirement | Status | Evidence |
|---|---|---|---|
| §3.4 | One encrypted workspace file chosen by the owner | Met (Chromium) | Cipher + controller tests; e2e save/reopen |
| §3.4 | AES-256-GCM, PBKDF2-SHA256, 600,000 iterations, random salt/nonce | Met | `workspace-cipher.test.ts`, incl. real-iteration test; header layout test |
| §3.4 | "Saved" only after a verified write; failures explained, changes kept | Met (simulated pickers) | Controller fault-injection tests; e2e fault injection |
| §3.4 | Download fallback not reported as saved | Met | Controller + e2e real download → re-open → confirmed |
| §3.4 | Open never damages the current workspace; damaged files explained | Met | Controller + e2e damaged/non-workspace/wrong-passphrase tests |
| §3.4 | Inactivity lock, configurable | Met | Controller clock tests; e2e `page.clock` auto-lock |
| §3.4 | No plaintext in browser storage | Met | e2e storage/IndexedDB/cookies empty after every journey; lint bans storage APIs |
| §3.4 | Warn before closing with unsaved changes | Met in Edge/Chrome; **Tauri to confirm** | `beforeunload` handler; Windows check 4 |
| §2.3 | Versioned schema; safe migration; original preserved | Met (engine) | `controller.migration.test.ts`; committed v1 fixture |
| §3.2, A04/A07/A08/A10 | OWASP controls for crypto, passphrase, integrity, error handling | Met (see threat model) | `docs/security/threat-model.md` updated |
| §3.2, §17.2 | Exact-build fingerprint that can be reproduced | Met (macOS) | `npm run build:repro` |
| §3.3, S-02/S-03 | Real Windows 11 Edge **and** Chrome, real dialogs, exact build | **Not tested** | Needs the Windows machine: `docs/windows-validation.md` Phase 1 checks 1–17 |

## Limits and open points (stated plainly)

1. **No native Windows evidence yet.** All file-dialog tests use simulated pickers (in-memory in unit tests, a scripted fake in Playwright). They prove the app's logic, not that real Windows dialogs behave the same. That evidence comes from the Windows checklist.
2. **WebView2 direct write is unconfirmed.** If the Tauri app falls back to downloads (Windows check 16), add the Tauri dialog/file implementation of `FileGateway`, as the owner decided. Nothing above that boundary changes.
3. **Closing the Tauri window** may not show the browser's "leave page?" warning. Windows check 4 records what happens; if needed, the shell gets a close-request handler.
4. **Compatibility with the PRD's prior workspace format can't be verified** without that format's specification or a synthetic sample file. Format v1 is this app's own and is fixed by a committed fixture from now on.
5. **Sync-folder detection isn't possible in a web view:** the app can't see folder paths. The Security page explains that saving into OneDrive or iCloud syncs the encrypted file. Detection becomes possible if the Tauri file plugins are added.
6. **Backups are manual** ("Save a backup copy"). Automatic rotating backups need folder access, which a single-file picker doesn't give. Revisit together with point 2.
7. **The passphrase is set when the workspace is created**, not at first save. This is deliberate, so auto-lock protects a workspace that has never been saved.
8. **Memory:** while unlocked, the decrypted document and the key are in memory. Lock drops the references, but JavaScript can't force memory to be overwritten immediately.
9. **Migration with a real version 2** will get its own fixture test when version 2 exists. The engine and the "save to a new file" rule are tested now against a simulated version 2.

## Housekeeping done in this phase

- **iCloud duplicates.** The project folder is in iCloud Drive, and iCloud had created duplicate build files such as `out/index 2.html`. The offline check now **fails the build** if any file in `out/` has a space in its name, so such copies can never be fingerprinted or shipped. The generated folders were deleted and rebuilt. No source files were affected.
- **`node_modules` kept out of iCloud.** `npm ci` deletes the `node_modules` → `node_modules.nosync` symlink and installs into a real, synced folder (confirmed by test). `scripts/icloud-nosync.mjs` restores the link and does nothing outside iCloud Drive or on Windows. Install with **`npm run setup`** (`npm ci` followed by the script), or run `npm run icloud:nosync` after any other install. Note: Next.js embeds one project-relative helper path in the bundle (`/ROOT/node_modules.nosync/next/...`), so builds made through the link have their own, still reproducible, fingerprint.
- **Reproducible builds.** Next.js used a random build ID, so every build had a different fingerprint. It is now fixed to `hf-<version>`, with a unit test and `npm run build:repro`.

## Notes for Phase 2 (accounts, ledger, CSV import)

- New records go into the workspace document with data version 2, and a real migration from v1 (tested against `tests/fixtures/workspace-v1.hfw`).
- Audit entries for imports and edits extend the existing encrypted audit trail.
- CSV exports must escape cells starting with `=`, `+`, `-`, `@`, tab or CR (threat model A05).
