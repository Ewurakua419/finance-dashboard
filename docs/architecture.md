# Architecture

How the app is put together and why. Decisions are recorded so later phases don't undo them by accident.

## Shape of the system

```
src-tauri/          Native shell (Rust, Tauri 2). Opens one WebView2 window and serves the static bundle.
                    No custom commands, no plugins, no permissions in Phase 0.
out/                Static export produced by `next build` (+ CSP and fingerprint post-steps). This is the app.
src/app/            Next.js App Router pages (static only: no server, no API routes).
src/components/     React components.
  session/          Workspace UI: provider, workspace bar, dialogs, lock screen, settings.
src/lib/            Pure TypeScript domain code: no React. The single calculation engine grows here.
  money/            Exact money in integer minor units.
  dates/            Calendar dates and inclusive ranges without time zones.
  ids.ts            Stable, typed record IDs.
  bytes.ts          Byte helpers (constant-time compare, strict UTF-8, SHA-256, wipe).
  crypto/           Workspace file format: header, key derivation, AES-256-GCM, bounded gzip.
  passphrase/       Passphrase strength rules (12+ characters, common-password and pattern checks).
  workspace/        Workspace document schema, strict validator, migrations, pure edit functions.
  storage/          FileGateway boundary and its browser implementation (the only file I/O).
  session/          Session controller: create, save, open, lock, unlock; status text; messages.
  release.ts        Release status (TEST ONLY until security gates pass).
tests/e2e/          Playwright tests against the exact built bundle (fake file pickers in support/).
tests/unit/         Configuration, security-setting and format-compatibility tests.
tests/fixtures/     Committed SYNTHETIC workspace files that every future build must still open.
tests/support/      Test doubles (in-memory FileGateway with fault injection, manual clock).
tests/synthetic/    Synthetic fixture generators (never shipped).
scripts/            Build steps (CSP, offline check, fingerprint, inventory) and dev-only tools.
docs/               Architecture, threat model, inventory, validation, phase reports.
```

## Decisions

### D1. Next.js static export inside Tauri (no server, no cloud)
The PRD forbids cloud processing, hosted sites, servers and owner-installed runtimes (§1.2, §3.1). The front end is Next.js as requested, built with `output: "export"` so it is plain files. Tauri wraps those files in a small Windows app that uses WebView2. WebView2 is built into Windows 11, so the owner installs nothing else. The installer is configured never to download WebView2.

Java and Convex were considered and rejected: Convex stores data in the cloud, and Java needs a runtime (see the conversation record of 26/12/2026).

### D2. One calculation engine in `src/lib`
Every screen, report and export will call the same pure functions (§2.1). `src/lib` has no React and no I/O, so it is testable on its own and can't drift between views.

### D3. Money is an integer count of minor units
`{ minor: number, currency }`, with checks for safe integers. Multiplication and division use BigInt with a named rounding mode. Different currencies can't be combined without an explicit dated rate. Display formats from an exact decimal string, never a float. Verified against the PRD's mortgage (R9-D) and inflation (R9-E) fixtures to the penny.

### D4. Dates are `YYYY-MM-DD` strings, not `Date` objects
Statement and transaction dates are calendar days. Arithmetic uses an integer day number, so time zones and daylight saving cannot shift a transaction into another month. Tests run in UTC−11, UTC−8, UK time and UTC+14. Display uses dd/mm/yyyy and mmm-yy (§16.1).

### D5. Strict Content Security Policy by hash
Next.js emits a few inline bootstrap scripts. Rather than allowing `unsafe-inline`, `scripts/apply-csp.mjs` hashes each one and writes a per-page `<meta>` policy. The build fails if a page gains inline styles, `style=""` attributes or inline event handlers. The Tauri shell enforces the same directives, plus its IPC channel, and a unit test keeps the two in sync.

### D6. No browser storage for financial data
`localStorage`, `sessionStorage` and IndexedDB are banned by lint and checked empty by e2e tests. The encrypted workspace file (Phase 1) is the only persistent store (§3.4).

### D7. Stable typed IDs
`acct_<uuid>`, `txn_<uuid>`, and so on, generated with `crypto.randomUUID`. The prefix makes audit logs readable, and the TypeScript brand stops an account ID being passed where a transaction ID is expected.

### D8. Supply-chain minimalism
Runtime dependencies are `next`, `react` and `react-dom` only. Every version is pinned exactly, install scripts are disabled, and every release regenerates the inventory and audit (`npm run deps:inventory`). New dependencies need a reason recorded here.

### D9. Synthetic data only
`tests/synthetic` generates reproducible fixtures, all labelled `SYNTHETIC`, with no realistic account numbers. Real statements are validated only by the owner on their own machine (§1.2).

### D10. Workspace file format v1 (Phase 1)
One file, extension `.hfw`, chosen by the owner. A fixed 77-byte header is followed by the ciphertext:

| Bytes | Field |
|---|---|
| 0–7 | Magic `HFINWKSP` |
| 8–9 | Format version (u16, big-endian) = 1 |
| 10 | Key-derivation id: 1 = PBKDF2-HMAC-SHA256 |
| 11–14 | Iterations (u32). New files use 600,000. Opening refuses fewer than 600,000 or more than 10,000,000 |
| 15–30 | PBKDF2 salt (16 random bytes, new for each key) |
| 31–62 | HKDF salt (32 random bytes, new on **every** save) |
| 63 | Cipher id: 1 = AES-256-GCM |
| 64–75 | GCM nonce (12 random bytes, new on every save) |
| 76 | Flags: bit 0 = gzip before encryption. Other bits must be 0 |

The whole header is the GCM additional data, so changing any header byte (iterations, flags, salts) makes decryption fail rather than being silently reinterpreted. The plaintext is UTF-8 JSON (`household-finance/workspace`, data version 1), optionally gzip-compressed. Decompression stops at 512 MiB (a defence against zip bombs) and files over 256 MiB are refused before reading. A synthetic v1 file is committed in `tests/fixtures/workspace-v1.hfw` and opened by every test run, so a format change can't strand existing workspaces.

The file format version (header) and the data version (`schemaVersion` inside the JSON) are separate. The first changes only if the container changes; the second changes as records are added in later phases.

### D11. Key hierarchy: passphrase → master key → per-save key
`PBKDF2-SHA256(passphrase NFC-normalised, salt, 600,000)` produces 32 bytes. They are imported straight away as a **non-extractable** HKDF key (the "master key") and the raw bytes are wiped. Each save derives a fresh AES-256-GCM key with HKDF using a new random 32-byte salt, and encrypts with a new random nonce. The benefits:

- the slow 600,000-iteration derivation runs once per unlock, not on every save, so Save stays one click and fast;
- no key or nonce is ever reused across saves, so nonce reuse can't happen even after many saves;
- JavaScript can never read the key bytes (WebCrypto `extractable: false`).

The passphrase is never stored. Changing it derives a new master key with a new PBKDF2 salt; the next save re-encrypts everything.

### D12. Every save is verified twice before "Saved" is shown
1. **Self-check:** the encrypted bytes are decrypted and parsed in memory with the same key, and must equal the document being saved. Only then are they written.
2. **Read-back:** after writing, the file is read from disk and compared byte for byte with what was written.

Only then does the status change to "Saved at HH:MM". A cancelled, refused, failed or mismatched save keeps the unsaved changes and says why in plain English. Chromium's File System Access writer saves into a temporary file and only replaces the target when the write completes, so a failure part-way through leaves the previous file intact. Before overwriting, the app checks the file's size and modification time against the last save or open. If another program changed it, the app refuses to overwrite and asks for a new file.

### D13. One file-access boundary (`FileGateway`)
The session never touches files directly; it uses `FileGateway` (`src/lib/storage/file-gateway.ts`). The browser implementation uses the File System Access API (`showSaveFilePicker`/`showOpenFilePicker`) in Edge, Chrome and WebView2. Where that API is missing, saving falls back to a **download**, which is reported as "Copy downloaded, not yet confirmed" until the owner picks the downloaded file again and its SHA-256 matches. The owner decided on 26/12/2026: "browser API first". If Windows testing shows WebView2 can't write directly, a Tauri implementation of the same interface is added with narrowly scoped dialog and file permissions, and nothing above the interface changes. Tests use an in-memory gateway with fault injection (`tests/support/fake-gateway.ts`).

### D14. Session controller as a framework-free state machine
`SessionController` (`src/lib/session/controller.ts`) owns the decrypted document, the master key and the file handle. React reads it through `useSyncExternalStore`. States are `no-workspace`, `open` and `locked`, plus a separate pending-open step, so the current workspace is untouched until a new file has fully decrypted and validated. One action runs at a time: edits and a second action are refused while a save, open or lock is in progress.

**Lock** encrypts the document into an in-memory blob with the current key, then drops the document, the key and any pending download check. Unsaved changes survive only in encrypted form, and unlocking needs the passphrase. **Auto-lock** fires after the workspace's own inactivity limit (default 10 minutes, range 1–120, decided by the owner on 26/12/2026). It never fires mid-save; it waits for the save to finish. The passphrase is set when the workspace is **created**, not at first save, so auto-lock protects a workspace that has never been saved.

The controller is created only after hydration, so the pre-rendered static HTML and the first browser render match.

### D15. Strict loading of untrusted workspace content
After authenticated decryption, the JSON must pass a strict validator (`src/lib/workspace/validate.ts`). Unknown keys are refused, every field's type and range is checked, and values are copied into fresh objects, so no extra properties or prototypes reach the app. A newer data version is refused with an explanation, never half-opened. An older data version is upgraded by pure, tested migration steps, recorded in the audit trail, and must then be saved to a **new** file so the original is preserved (§2.3).

### D16. Data version 2 (Phase 2)
The workspace document gains `accounts`, `statements`, `transactions`, `csvLayouts`, an `accountKey` and the `importMode` setting. Version 1 files open through `migrateV1ToV2` (`src/lib/workspace/migrate.ts`), which adds empty collections and a fresh random account key. Like every migration, it is recorded in the audit trail and must then be saved to a new file. `tests/fixtures/workspace-v1.hfw` is frozen and must keep opening this way; `workspace-v2.hfw` is the new current-format fixture. The validator also checks relations: owners exist, account fingerprints and file hashes are unique, a statement's account has the same currency, imported rows point at their statement and account, and a duplicate link points at a counted row in the same account.

### D17. Account identity without storing account numbers
An account or card number from a file, or typed by the owner, becomes `{ fingerprint: HMAC-SHA256(accountKey, "account-number:v1:" + digits), last4 }` (`src/lib/ledger/identity.ts`). Only the account or card number is used, not the sort code, so a typed number matches the same number in an export. The full number exists in memory while one file is read, and is never stored, shown, logged or exported. Screens show "••1234".

### D18. One import pipeline, format-neutral
Reading a file (`readStatementFile`, async: hash, decode, parse) is separate from applying it (`importStatements`, pure and synchronous). Every reader produces the same `ParsedStatement`, so the Phase 3 PDF reader plugs into the same account matching, duplicate handling, checks and ledger. The account is decided in this order: the owner's choice, then the account-number fingerprint, then a unique nickname plus provider, then a new account from the number, then a new account from the template nickname. Otherwise the statement is "unassigned" with a reason. New accounts start with status "unknown" and no owner ("Owner not set yet"), so nothing about ownership is guessed. A batch is one undoable change. Files are applied in order, so a later file can match an account an earlier file created. A failing file is reported and skipped.

### D19. CSV formats: the template and remembered layouts
The app's own statement-data template (`src/lib/ledger/template.ts`, version 1) has 21 columns and a plain-text guide. Statement details may repeat on every row but must agree. Unknown columns are refused. Money in and Money out are mutually exclusive and positive. Any other bank CSV is matched to its columns once (the column-matching dialog), saved as a layout and recognised next time by its header row; headerless layouts are recognised by shape and a readable first row. Two **starter** layouts (Lloyds, HSBC) are built in and shown as *unverified* until the owner checks them against real exports locally. `.xlsx` import is Phase 9, as decided by the owner.

### D20. Overlaps are linked, not deleted
Every row of every file is stored. Within one account, rows are compared by date, amount and normalised description. A later statement's rows are linked (`duplicateOf`) to matching rows already shown, up to the number of matches, so two genuine identical payments in one statement both stay. Links are recomputed from scratch after every import, deletion or move, so deleting the earlier file brings its twins back. Statements are taken in import order (a stable sort on import time, then the order they were added); an earlier ID tiebreak made batch results depend on random IDs and was removed. Hidden rows are excluded from totals and can be shown on the Transactions screen.

### D21. Imported rows are evidence
Imported transactions are never edited and can't be deleted one by one. Removing them means deleting the whole statement, which keeps the statement checks honest (§4.6). Manual transactions can be added, with a warning when the same account already has one on that date for that amount, and deleted. Statement checks (`src/lib/ledger/checks.ts`) compare money in, money out, the closing balance and the running balance separately. A check whose inputs the file didn't give is "not available", never a pass. Credit cards, loans and mortgages use the amount-owed convention. The full reconciliation view is Phase 4; Phase 3 is PDF import (order changed by the owner on 26/12/2026).

### D22. Undo
`SessionController.apply(label, change)` applies a pure document change and keeps up to 20 earlier versions in memory. `undo()` puts back the records and settings, but keeps the audit trail append-only (it adds "Undid: …") and keeps the save details, so undoing after a save never rewinds the save history. Locking drops the undo history, because undo copies are decrypted data.

### D23. iCloud development folders
The project folder is in iCloud Drive. iCloud skips names ending in `.nosync`, so `node_modules` and `.next` are symlinks to `node_modules.nosync` and `.next.nosync` (`scripts/icloud-nosync.mjs`, run by `npm run setup`). Without this, iCloud created `routes.d 2.ts` duplicates inside `.next` and the typecheck hung on one that iCloud had evicted from the disk. Next.js's `distDir` option is not a fix: with static export it moves the exported app, not the build cache. On Windows and outside iCloud the script does nothing.

## Build pipeline

`npm run build` runs:

1. `next build`: static export to `out/`, telemetry disabled
2. `scripts/apply-csp.mjs`: per-page CSP; fails on inline styles or handlers
3. `scripts/check-offline.mjs`: fails on any non-inert URL, off-origin attribute or source map; writes `artifacts/offline-check.json`
4. `scripts/fingerprint.mjs`: SHA-256 of every file plus an overall fingerprint, written to `artifacts/build-manifest.json` and `artifacts/SHA256SUMS`

Builds are reproducible: the Next.js build ID is fixed to `hf-<version>` (it is random by default), so the same source on the same machine gives the same fingerprint. `npm run build:repro` builds twice and fails if any file differs.

`npm run verify` runs the full chain: typecheck, lint, unit tests, build and browser tests.

The offline check also fails if any file in `out/` has a space in its name. Next.js never produces such names, so `index 2.html` or `_next 2/` would be duplicates created by a sync service (the development folder is in iCloud Drive) and must never be fingerprinted or shipped.

The Windows app: `npm run tauri build` on the Windows machine (it needs the Rust toolchain; developer-only). See `docs/windows-validation.md`.
