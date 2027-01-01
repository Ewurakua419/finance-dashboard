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
  ledger/           Accounts, people, statement import pipeline, duplicates, checks, ledger (Phase 2+).
  csv/              Bounded CSV decoding, parsing and safe writing (Phase 2).
  pdf/              PDF statements (Phase 3): text extraction (engine), lines and cells, table and
                    summary reading, saved PDF layouts, the redacted layout report, the browser loader.
  planning/         Goals and plans (Phase 8): household inflation, savings projections, children,
                    goals, milestones and allocations, goal funding, and the forward cash flow.
  storage/          FileGateway boundary and its browser implementation (the only file I/O).
  session/          Session controller: create, save, open, lock, unlock; status text; messages.
  release.ts        Release status (TEST ONLY until security gates pass).
tests/e2e/          Playwright tests against the exact built bundle (fake file pickers in support/).
tests/unit/         Configuration, security-setting and format-compatibility tests.
tests/fixtures/     Committed SYNTHETIC workspace files that every future build must still open.
tests/support/      Test doubles (in-memory FileGateway with fault injection, manual clock).
tests/synthetic/    Synthetic fixture generators (never shipped).
scripts/            Build steps (vendor copy, CSP, offline check, fingerprint, inventory) and dev-only tools.
public/vendor/      Generated (gitignored): pdf.js and the text-recognition engine copied from node_modules.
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
Imported transactions are never edited and can't be deleted one by one. Removing them means deleting the whole statement, which keeps the statement checks honest (§4.6). Manual transactions can be added, with a warning when the same account already has one on that date for that amount, and deleted. Statement checks (`src/lib/ledger/checks.ts`) compare money in, money out, the closing balance and the running balance separately. A check whose inputs the file didn't give is "not available", never a pass. Credit cards, loans and mortgages use the amount-owed convention. The full reconciliation view is Phase 4; Phase 3 is PDF import (order changed by the owner on 26/12/2026). The running-balance check follows the printed balances in date order, carrying rows that print none (HSBC prints one a day) and starting from the opening balance.

### D22. Undo
`SessionController.apply(label, change)` applies a pure document change and keeps up to 20 earlier versions in memory. `undo()` puts back the records and settings, but keeps the audit trail append-only (it adds "Undid: …") and keeps the save details, so undoing after a save never rewinds the save history. Locking drops the undo history, because undo copies are decrypted data.

### D23. iCloud development folders
The project folder is in iCloud Drive. iCloud skips names ending in `.nosync`, so `node_modules` and `.next` are symlinks to `node_modules.nosync` and `.next.nosync` (`scripts/icloud-nosync.mjs`, run by `npm run setup`). Without this, iCloud created `routes.d 2.ts` duplicates inside `.next` and the typecheck hung on one that iCloud had evicted from the disk. Next.js's `distDir` option is not a fix: with static export it moves the exported app, not the build cache. On Windows and outside iCloud the script does nothing.

### D24. PDF engine: pdf.js and local text recognition, loaded from the app's own files
PDFs are read with Mozilla pdf.js (`pdfjs-dist` 6.5.438, newer than the 6.2.108 fix for CVE-2026-16633 and well past the 5.6.205 the PRD flagged). Scanned pages are read with tesseract.js 7 (WebAssembly) and the bundled English model (`@tesseract.js-data/eng`, best-int). Neither is bundled by Next.js. `scripts/vendor-assets.mjs` runs before every `dev` and `build` and copies the needed files into `public/vendor/` (gitignored), so they end up in `out/vendor/`. It renames `.mjs` to `.js` (some servers send the wrong type for `.mjs`), strips source maps, and replaces every built-in CDN default with the inert `/vendor/not-configured/`. It also writes `manifest.json` with each file's source and output SHA-256. The app imports them at run time with `import(/* webpackIgnore */ url)` from `/vendor/...` only, and only when a PDF is chosen (`src/lib/pdf/browser.ts`). The recognition engine starts on the first scanned page and stops after a minute idle. Its worker comes from the app's own file (`workerBlobURL: false`), and its language data is never cached elsewhere (`cacheMethod: "none"`). Statements are never sent to Claude or any other service: the owner's request to "read the text of images" is met entirely on the computer.

### D25. CSP for WebAssembly
`script-src` gains `'wasm-unsafe-eval'`. It allows compiling WebAssembly, which text recognition needs, and does not allow `eval`, `new Function` or string timers (still blocked and tested). `worker-src` is now `'self'` only (blob: workers removed), so every worker is a fingerprinted file from the bundle. `tauri.conf.json` carries the same policy (unit-tested).

### D26. Extraction is bounded and hostile-file safe
`extractPdf` (`src/lib/pdf/engine.ts`) takes a copy of the bytes. Limits: 30 MB, 100 pages, 20,000 text items a page, 2,000 characters an item, 30 recognised pages, and 3 minutes per file. It sets `disableFontFace`, no system fonts and no XFA, and drops control and direction-override characters. Sideways text (margin codes) is skipped. Every failure becomes a plain "unreadable" result. Passwords are asked for when needed, used for that one read, held only in the dialog's state, and never stored. The engine is pure apart from pdf.js, so tests run it with the Node build and with a fake for limits.

### D27. Reading statements by meaning, not by bank
`readPdfStatement` (`src/lib/pdf/statement.ts`) works on positioned text only. Lines come from vertical overlap; cells come from gaps wider than 0.8× the text height. The transaction table is found from heading words (`vocabulary.ts`; headings over two lines are joined, merged heading cells are split). Values go to columns by alignment: numbers by right edge, text by left edge. Wrapped rows are joined, with "amount on the first line" or "amount on the last line" decided by evidence across the whole statement. Carried-forward dates are filled in. Brought/carried-forward and total rows are kept as evidence, never transactions. Summary fields come only from lines outside the table, keep their printed label and page, and become a "conflict" when the statement prints two different values. Years come only from the statement's own period or statement date (window: 62 days before to 31 days after); otherwise the row is refused with a reason, never guessed. A statement with no year evidence at all is reported as unreadable, not sent to column matching that can't help. The sign of a single Amount column is confirmed by the running balances. Cards use the amount-owed convention (CR is a credit). A leading CR/DR is a type code only when the row's direction agrees. Recognised words below 45% confidence are not trusted for amounts. Stored labels can never carry a run of six or more digits, so an account number on the same line can't leak into the workspace.

### D28. Account identity on PDFs; remembered identities
The statement's own number is read only from short header-label cells ("Account number", "Card number", "Card ending"), so a sentence about the nominated account ("…from your account ending 9911") is never taken as the statement's own. Two different own numbers mean none is used. When the owner files a statement under an account, by choosing it at import or moving it later, its number is remembered as an alias of that account (`identityAliases`, max 50), so the next statement matches as "remembered". Another account's own number is never taken over. The owner's latest choice moves an alias, and an alias that becomes the account's own number is dropped. The product name is used only to name a new account, never to match one (PRD §4.2).

### D29. Saved PDF layouts and the correction screen
When no heading is recognised, the owner matches the columns once on the correction screen (`PdfLayoutDialog`). It shows column bands with suggested roles, a heading row (by default the line above the first transaction when its words are unknown), the statement kind, the sign and the date order, plus a live trial read. The layout is saved in the workspace (`pdfLayouts`, in page-width units 0–10,000) and recognised next time by its heading, or by the bank for headerless layouts.

### D30. Redacted layout report
For tuning the reader on real statements without sharing them: every digit becomes 9 and every word outside a fixed statement vocabulary becomes X's of the same length. Positions and the reader's conclusions are kept; the file name is left out. The owner sees the whole report before saving it to their own computer, and decides whether to send it (`src/lib/pdf/layout-report.ts`).

### D31. Data version 3 (Phase 3)
Accounts gain `identityAliases`. Statements gain `identity`, `fields` (labelled summary values), `pdf` (pages, recognised pages, mean confidence, kind, bank, masked number) and `expectedRepayment` (a card's scheduled debit, kept as an expectation only, never a transaction). The workspace gains `pdfLayouts`, and `StatementFormat` gains `pdf`. `migrateV2ToV3` adds empty values only. `workspace-v2.hfw` is now frozen; `workspace-v3.hfw` is the current fixture, with a PDF statement read through a saved layout and a remembered identity.

### D32. Treatments: how each row counts (Phase 4)
Every counted row has a **treatment** that decides where it goes in the household totals: spending, fees and interest, card cash withdrawal, refund, income, other money in/out (categories are Phase 5), or one of five **internal** treatments (transfer, card repayment, loan repayment, savings contribution, savings withdrawal) that move money between household accounts and are never spending or income. A treatment comes from one of four bases, in this order: the owner's choice (`Transaction.treatment`), a match between accounts, "probably internal, other side not found" (**unresolved**, held apart and counted nowhere), or the automatic rule from the account type and wording (`src/lib/reconcile/treatment.ts`). Card credits are refunds or repayments, never income. Transfer words alone ("transfer to J Smith") never make a row internal: only a row that names another household account by its last four digits, its specific nickname or its card does.

### D33. Matching between accounts: strong evidence only, unique on both sides
A match (`Link`) joins money out of one household account to money in to another: one to one, or a split (two parts to one). Automatic matching needs the exact amount in one currency, dates from 3 days before to 7 days after the debit, two different household accounts, and **strong evidence**: something on the paying row (names the other account, card-payment words, transfer words) and something on the receiving row or both (payment words on the card, the same reference, a scheduled card repayment it fulfils). A strong pair is linked only when it is the only strong candidate for both rows. Equal-amount candidates are never resolved automatically: they become suggestions, as do weak pairs, splits and pairs across currencies. As the owner chose, every automatic match is announced at import ("1 payment matched automatically… Looks right: keep it / Review or change") and can be kept, undone or swapped for another candidate on **Reconciliation → Matches**. "Not a match" is remembered (`dismissedMatches`), so it is never suggested or linked again. `refreshMatches` runs after every change that can create or break a match (import, delete, move, account edits, manual rows) and removes links that are no longer true (`src/lib/reconcile/match.ts`).

### D34. Exchange rates are for suggestions only
Rates the owner enters (`fxRates`: from, to, an exact decimal string, an optional date) let a pair across currencies be **suggested** when the converted amount is within 3%. The conversion is exact (`bigint`, half-even). The nearest dated rate wins, then an undated one, and a rate entered the other way round is inverted. A pair across currencies is never linked automatically, and a rate is claimed as evidence on the owner's own link only when it really brings the totals within the tolerance.

### D35. Statement reconciliation: independent checks, never netted
`reconcileStatements` gives each statement credit and debit checks (extracted − reported), the closing check (reported − calculated), the summary equation, running balances with each divergence located, and the gap or overlap with the previous statement. A missing figure is "Not available", never zero. Discrepancies are never added together across directions, statements or currencies. **Localisation** names the rows that explain a difference: located (from running-balance divergences, with sign-flip and decimal-slip hints), possible cause (a row read with the wrong sign, a repeated line, a decimal slip, skipped rows), or not identified. The period comes from the statement, then its statement date, then (only when the end is printed) the day after the previous statement, then the first and last rows; each source is labelled. Coverage Comments per account and per period come from the same results (`src/lib/reconcile/statements.ts`, `coverage.ts`).

### D36. Card repayments: a commitment, not new spending
A card statement's expected repayment (D31) is shown as **pending** until the bank debit or the card's payment line appears, then **paid**, **paid a different amount** (with the difference), **not found** (saying which statements are missing) or **repeated** (the same notice on two statements counts once). A newer notice for the same card replaces a pending older one. Pending repayments are listed as upcoming commitments; the minimum payment is never added to them (`src/lib/reconcile/repayments.ts`).

### D37. Exports written by the app, with no new dependencies
The reconciliation report has one canonical row set (`reportRows`, 33 columns) written three ways: CSV (UTF-8 BOM, formula-safe), XLSX and PDF. The XLSX writer (`src/lib/export/xlsx.ts`, `zip.ts`) writes a stored (uncompressed) zip with CRC-32, inline strings, exact decimal numbers, real dates, a frozen header and an auto-filter, and never a formula. The PDF writer (`src/lib/export/pdf.ts`) writes PDF 1.4 with the standard Helvetica fonts in WinAnsi, tables with repeated headers, and "Page n of N". It writes no JavaScript, actions, links or embedded files. A character WinAnsi lacks is written as its nearest look-alike (a minus sign as "-", "Ł" as "L"), then as "?". Writing them took about 600 lines and avoids adding a spreadsheet or PDF library to the supply chain (D8). Full account numbers in file names and descriptions are reduced to their last four digits, and every export first shows the privacy warning. Each export is recorded in the audit log.

### D38. Replacing a statement with a corrected file
`replaceStatement` imports the corrected file to the same account first, so a failure changes nothing. It then moves the owner's choices to the identical rows of the new file: treatments, owner matches and kept automatic matches, matched by date, amount and normalised description, in order. Next it remaps dismissed pairs and deletes the old statement. It is one change, so undo restores everything. A file whose account number belongs to another account, or isn't the account's number, is refused (PRD §7.3).

### D39. Data version 4 (Phase 4)
Transactions gain `treatment` (null = automatic). The workspace gains `links`, `dismissedMatches` and `fxRates`. Validation refuses a match with a missing, hidden or unassigned row, a row in two matches, money out on the money-in side, both sides on one account, or unequal totals in one currency. It also refuses a dismissed pair that isn't sorted or is recorded twice, and a rate that isn't a positive decimal between two different currencies. `migrateV3ToV4` adds empty values only and matches nothing. `workspace-v3.hfw` is now frozen; `workspace-v4.hfw` is the current fixture.

### D40. Categories replace treatments as the owner's choice (Phase 5)
About 70 built-in categories in nine **groups** (`src/lib/categories/taxonomy.ts`): income, other money received, living costs, giving and support, tax, debt costs, savings, investments, debt principal, plus **internal** (between your accounts) and **unclassified**. The group alone decides how a row counts (`treatmentFor`), so a category can be renamed, hidden or given subcategories (one level) without changing any total. Each group says which direction it accepts: a money-in row can't be put in a living-cost category, and refunds go back to the spending category they came from. Built-in categories have a stable `key`, which the classifier and migration rely on; they can be renamed or hidden, never deleted. Owner categories can be deleted only by moving their rows, split parts, rules and monthly amounts to a category in the same group, or to Unclassified.

### D41. One precedence for every row
`classify` (`src/lib/reconcile/treatment.ts`) gives every counted row a status, category, treatment and (for splits) parts, in this order: **split** → **match** between accounts → **the owner's or a rule's category** → **probably internal, other side not found** → **automatic category** → fallback by account type and wording. A suggestion never counts: the row stays "needs purpose" (money out) or "income not confirmed" (money in) and is listed under Needs attention until accepted. Income is therefore never inferred from a deposit (PRD §6.2). A category outside the linkable groups (internal, savings, investments, debt principal), or a split, makes a row unmatchable, and choosing such a category undoes the row's match in the same change.

### D42. The built-in classifier: offline, versioned, conservative
`src/lib/classify` recognises common UK, Ghanaian and remittance payees from a dictionary of whole-word aliases. There are no regular expressions over owner text and no network. The longest alias wins; two different categories in one description make it a suggestion. Money-transfer services, mobile money and banks or lenders give a **channel only**, never a category: "WorldRemit" or a person's name says how money moved, not what it was for. Payment intermediaries (PayPal and others) let the merchant decide. Risky single words (NEXT, GAP, SHELTER, MIND, TEMPLE…) are suggestions only. Money coming back from a payee you normally pay is only ever suggested as a refund. The owner's own consistent history for the same payee and direction beats the dictionary. `CLASSIFIER_VERSION` is stored with each automatic category, and **Re-run** previews before it changes anything; it never touches the owner's choices, rules, splits or matches. The labelled corpus (`tests/synthetic/classification-corpus.ts`) has a training set and a held-out set, and the test fails if any automatic category is wrong.

### D43. Rules: owner-written, previewed, never over the owner
A rule matches normalised payee words (a phrase, not a regex), a direction and optionally an account and a type code (`src/lib/categories/rule-match.ts`). Generic words alone ("PAYMENT", "TRANSFER", "CARD") are refused. The most specific rule wins (account, then type code, then longer payee), then the newest. Saving previews how many past rows would change and lists conflicts: rows you chose yourself, splits, matched rows and rows another rule claims. A rule never overrides any of those. Rules can be applied to history now and/or to future statements; switched off; edited (rows it no longer matches go back to automatic); or deleted, with the choice to keep or revert the rows it categorised.

### D44. Splits
A split divides one row into 2–20 parts that add up to it exactly, each part with its own category (or "decide later"), person and note. Parts are counted in the totals and reports as if they were rows. A split row is never matched, and a part with no category is listed under Needs attention.

### D45. Giving, support and people (I-4A)
Giving and support is a spending group, so it is counted once, inside spending. The **Giving & support** tab breaks it down by category, by person or organisation, and by month, and shows it as a share of *confirmed* income only ("No confirmed income in this period" otherwise). People and organisations (`beneficiaries`) are nickname-only, and a nickname with six or more digits in a row is refused. Transfers to people are never guessed as giving: they appear in "Might be giving or support?" for the owner to decide.

### D46. Monthly amounts and data version 5
Optional monthly amounts per spending category and currency, from a month onwards (the latest one at or before the month applies), are shown beside actual net spending in neutral words ("£10.00 less than your monthly amount"). Version 5 replaces `Transaction.treatment` with `category`, `suggestion` and `splits`, and adds `categories`, `rules`, `beneficiaries` and `budgets`. `migrateV4ToV5` seeds the built-in categories and maps each owner treatment to the matching category. If that category doesn't fit the row's direction, the row goes to Unclassified with evidence saying so, rather than producing a file that won't open. Validation refuses missing or hidden-only references, a category on the wrong side, splits that don't add up, rules with generic payees, duplicate monthly amounts and budgets on non-spending categories. `workspace-v4.hfw` is now frozen; `workspace-v5.hfw` is the current fixture.

### D47. Flow roles and the cash-flow equations (§8.1–8.2)
`src/lib/cashflow/roles.ts` gives every row, or every split part, exactly one **flow role** from its category group and treatment: income, spending, required principal, unsplit instalment, additional principal, saved, invested, pension, other allocation, receipt, withdrawal, cash, own-accounts, card repayment, or unclassified or unresolved (in or out). The cash-flow figures are built only from these roles, so a row is never counted twice and renaming a category never changes a total:

- capacity = income − (net spending + required principal + unsplit instalments)
- cash left = capacity − saved − invested (pension included) − additional principal − other allocations

Shares (for example the invested share) are ratios of totals and say "Not available" when income is zero or less, or when coverage is incomplete. A mortgage or loan payment with no split counts as a required "split unknown" instalment, as the owner chose (D44 splits separate interest from principal). Extra repayments use the new built-in category **Extra debt repayments (overpayments)**.

### D48. The bridge from cash left to the bank change
`cashBridge` explains, for any period and set of accounts, why the change in bank balances differs from cash left. Per row, the difference between its bank effect (on scope accounts, by posting date) and its cash-left effect (by transaction date) is labelled timing, cards, loans, outside the view, receipts, withdrawals, cash, unclassified, unresolved or own accounts. By construction, bank change = cash left + the sum of the lines, exactly; tests check this across ranges and account views.

### D49. Monthly figures only from complete months (§8.3)
A month counts for a monthly average only when every household account that was open has a statement covering the whole month and the month has transactions. Each month is marked included, partial month, missing statements or no transactions. Every monthly figure uses the same included months, averaged per currency. Figures are "provisional" while purposes, matches or splits in those months are still open. The cash in & out view (`cash-view.ts`) uses statement balances where recorded, reconstructs them from rows otherwise, and says when neither is possible. Moves between accounts in the chosen view are shown, then eliminated from the consolidated totals.

### D50. Regular payments: detected, confirmed by the owner (§8.4)
`recurring.ts` groups rows by normalised payee and direction, then finds a rhythm (weekly to yearly) from the gaps between dates. When one payee has two or more steady amount bands (for example two subscriptions), each band is its own series. A series is *detected* or *uncertain* until the owner confirms it, marks it one-off, or stops following it. Confirmed series (`doc.recurring`) can set the name, frequency, amount range and whether the payment is essential, and other payee wordings can be merged in. Flags: new, amount changed (beyond the owner's threshold, 10% by default), expected date passed, possibly ended. A next date after the last statement is shown as *not covered yet*, never as missed. The upcoming list is labelled as estimates. The rhythm never decides a category.

### D51. Spending patterns and a normal month (§8.5)
Each spending row is routine, predictable irregular or exceptional. Precedence: the owner's own tag on the row, then the owner's payee tag (`spendingTypeRules`), then a regular payment (monthly is routine; quarterly or yearly is irregular), then history (spent in at least 2 of 3 window months), otherwise "not typed yet". As the owner chose, **there is no default method**: nothing "normal" is worked out until the owner picks the months (3, 6 or 12 complete months) and the method (median or mean), each time. A normal month is routine plus untyped spending (with the untyped part shown separately). It needs at least 3 complete months. The irregular allowance spreads 12 months of irregular spending, or else the yearly and quarterly regular payments. Normalised capacity is labelled as a planning figure, never as actual.

### D52. Essential cover from statements (§8.6)
Cover = accessible cash ÷ a month of essentials, to 1 decimal place. Cash is the latest **reconciled** statement closing balance of each household current or savings account. Unreconciled balances, borrowing, investments, pensions, closed accounts and accounts the owner marks as not available are listed with their reason and left out. Other currencies use only the owner's own FX rate. Reserves the owner sets aside are deducted once. The monthly amount is either the owner's own figure or comes from history by the owner's chosen months and method: essential spending (excluding irregular and exceptional), plus essential irregular bills spread over 12 months, plus required debt payments, plus essential confirmed regular payments whose category isn't already essential. When a part is missing the answer is "Not available — reason", never infinity or an invented zero. A stress scenario changes only what it states (income lower by x%, essentials higher by y%).

### D53. Data version 6
Version 6 adds `Transaction.spendingType`, `recurring`, `spendingTypeRules`, `cashflow` settings (change threshold, accounts not available, reserves, own monthly amount) and the built-in category `debt-overpayment`. `migrateV5ToV6` adds any missing built-in categories, sets `spendingType` to null and adds the empty lists and default settings. Validation checks payee-key format, account references, overlapping series ("already in another regular payment"), duplicate payee tags, reserve amounts and notes (no account or phone numbers) and size limits. `workspace-v5.hfw` is now frozen and `workspace-v6.hfw` is the current fixture. Cash-flow CSV export (`CashFlow_YYYY-MM-DD.csv`) is formula-safe with account numbers masked, after the privacy warning.

### D54. Holdings: one record per asset or debt (§9.1–9.2, Phase 7)
`doc.assets` and `doc.liabilities` hold everything the owner owns or owes. Each has a type, its currency, owners, whether it counts in the household, open or closed status and dates. It may optionally link to one statement account (`accountId`). A statement account with no record still counts, because its balance comes from its statements. **Add details** (`holdingForAccount`) creates the record with the type mapped from the account type. An account can be linked to only one record. Assets carry access (can use now, notice, locked until a date, locked, not stated), an optional split by asset class, optional investment lines and optional savings rates. Debts carry an optional property link and optional loan terms. As the owner chose, investments default to an account value plus an asset-class split. Individual lines are optional: when entered, their total becomes the account's value on that date. A property records "no mortgage" only when the owner ticks it. A missing mortgage is never assumed.

### D55. Valuations are observations; corrections keep the original
Every value or balance is a dated `Valuation` with its source (you, the lender, the provider, a valuer, the workbook) and a note. Updating a value adds a new observation. Correcting one adds a new valuation that `corrects` the old one, so the original stays in the history marked "Corrected". `effectiveValuations` gives the values in use. A chain of corrections is followed to its end. Re-correcting with the same figures changes nothing.

### D56. The position on any date (§9.3–9.4)
`positionAt(doc, asOf, context)` values each holding on the date:
- **Statement accounts.** The printed closing balance on that date, or the balance worked out from the statement rows. When neither is available, the latest known statement balance, marked as such.
- **Other holdings.** The latest effective valuation on or before the date.
- **Debts with terms.** An estimate from the amortisation engine, anchored on the latest observation (D58), and marked as an estimate.

Each item says how it was verified and where the figure came from. It is marked "older than usual" past a per-group age (cash 45 days, pensions 400). A holding with no value is **missing**, never zero. It is left out of the totals and named in the exclusions, with the reason. A holding in another currency with no exchange rate is treated the same way. Net worth = recorded assets − recorded liabilities. It is labelled partial unless every holding has a value and a conversion. Property equity is value − the debts secured on it, with LTV. It reads "can't confirm" when a value is missing or no mortgage has been confirmed either way. `positionChange` compares two dates and gives the reason for the change. A first recorded value is reported separately; it is not a gain.

### D57. Three cash measures and earmarks
- **Accessible cash** is the "can use now" cash and savings holdings on the date.
- **Set aside** comes from `doc.earmarks`. An earmark is dated, with a purpose, a kind, an optional account and an optional release date. Only earmarks active on the date count, so past positions use their own earmarks. One held in an account that isn't counted is not deducted.
- **Uncommitted** = accessible − set aside. When more is set aside than is held, the result is a **shortfall** and is shown as such; it is never a negative uncommitted figure.

As the owner chose, this is one earmark record. The Phase 6 cover reserves became earmarks in the v7 migration. Essential cover (D52) deducts the same earmarks. Earmarks never change net worth. Released or fulfilled earmarks keep their status date.

### D58. Amortisation engine (§10.1–10.2)
`schedule(debt, observations, options)` runs month by month from an anchor, which is the latest observation on or before the given date:
- **Interest.** By default it is monthly (balance × rate ÷ 1200, rounded half away from zero). The daily method uses actual days ÷ 365.
- **Repayment types.** Repayment loans use the recorded instalment, or else a standard annuity over the months left. Interest-only and mixed (an interest-only part) loans are supported.
- **Loan changes.** Holidays, overpayments, fees paid or added, and instalment changes are dated events.
- **Rates.** These are dated periods, each from a supplier or marked as the owner's assumption. When the rate for a month is not known, the schedule **stops** and says why, rather than guess.
- **Payments seen in statements.** These come through the linked regular payment (`paymentSeriesId`, accepted from `instalmentSuggestions`; it is never inferred). Each period takes the payments dated within a 7-day grace window (`PAYMENT_GRACE_DAYS`), so a payment made on the 2nd still pays the 28th. Within the statements' coverage, a month with no payment is shown as such and flagged; it is not assumed to have been paid. After the coverage, payments are projections.
- **Re-anchoring.** A later observation re-anchors the schedule, and the difference is explained.
- **Rate changes.** When the rate changes and the instalment was recorded under the old rate, the payment is recalculated for the new rate and labelled as an estimate until the lender confirms it.
- **Final payment.** The final computed payment clears the rounding pennies.

The PRD R9-D fixture (£250k at 4%, £1,500 a month) is reproduced to the penny.

### D59. Options and stress tests (§10.3–10.4)
`compareOptions` puts the same money through five options: keep the current plan, pay extra each month, pay a lump sum, refinance or renew, and keep or invest the money instead. The investment return is the owner's assumption. Each result shows interest, fees, early repayment charges (above the yearly allowance while the charge applies), payoff date, balance and pot at the horizon, a comparable **net at the horizon**, and the cash buffer left today. An option that can't be worked out says why. `stressTest` adds a rate rise from the next rate change and, if the owner gives the figures, checks the budget with income lower by x% and extra costs added. A shortfall, or a payment that looks missed, shows the free-help signpost (MoneyHelper, StepChange, Citizens Advice). The app never advises on debt solutions.

### D60. The valuation workbook (§9.5)
**What's in it.** `exportWorkbook` writes an .xlsx whose formulas work in Excel 2016:
- **Instructions:** the format "Household valuations v1", when it was made, the household id, and help generated from the column schema.
- **Summary:** SUM, SUMIF, COUNTIF, INDEX/MATCH and the equity and LTV formulas, plus the app's own net position and the difference from it.
- **Data sheets:** Assets, Liabilities, Valuation history, Interest rates and Money set aside.
- **Mortgage schedule:** live interest and closing formulas next to the app's figures.
- **Lists:** this sheet backs the drop-downs.

Input cells are yellow. Worked-out cells are grey and italic, and they are never imported. Required headers end in " *". A blank value shows "MISSING – not counted". Foreign amounts use the app's conversion and show the basis. `blankTemplate` is the same layout with no rows.

**Reading it back.** `parseWorkbook` finds header rows by name, so the owner can move columns. Labels and keys are both accepted for drop-down values. Dates can be Excel serials, ISO or DD/MM/YYYY. Each bad cell is reported by sheet, row and column. `previewImport` lists every row as new, changed, unchanged, needing a decision, or can't import. These rows need a decision:
- a record changed in the app after the workbook was made;
- a different value already on that date;
- a name that clashes;
- a duplicate earmark.

These files are refused whole: one from another household, one of the wrong format, or one that isn't a workbook. `applyImport` applies only new and changed rows, as one undoable change with an audit entry. Re-importing an unchanged export changes nothing.

### D61. XLSX reader security
`xlsx-read.ts` is written for this app; no dependency was added. It reads only the parts it needs.
- **Size limits:** 10 MB file, 40 MB per part, 80 MB inflated in total, and 2,000 zip entries. Inflation goes through the browser's `DecompressionStream`, capped as it runs, so a zip bomb stops at the cap.
- **Refused files:** password-protected (encrypted) entries, ZIP64, and any compression other than stored or deflate.
- **Integrity checks:** CRC-32 and sizes are checked.
- **What is read:** only `xl/worksheets/*.xml` sheets, reached through the workbook relationships. Limits are 60,000 rows and 200 columns.
- **Formulas:** never evaluated. A formula in an input cell is refused with its location, and grey worked-out columns are dropped.
- **Writer safety:** the writer only writes formulas that pass a strict character allow-list. Text is always written as text, so an imported "=…" stays a string.

### D62. Data version 7
Version 7 adds `assets`, `liabilities`, `valuations` and `earmarks`. `migrateV6ToV7` turns each cover reserve into an active earmark ("Money set aside" when the reserve note was empty, from the date it was created) and removes `cashflow.reserves`. Validation is strict:
- every reference must resolve (owner, account, property, payment series, corrected valuation);
- a correction may not point to itself or loop;
- two debts may not share one payment series;
- account links must be unique, and currencies must match the linked account;
- rate periods must be ordered and may not overlap; percentages must be exact decimal strings;
- event, line and earmark limits apply;
- notes may not contain six or more digits in a row.

`workspace-v6.hfw` is now frozen, and `workspace-v7.hfw` (ISA with a split and a correction, a property with a mixed mortgage, rates, a holiday and a fee, and a fulfilled earmark) is the current fixture.

### D63. Children, goals and milestones are separate records (§11.6)
A **child** (a nickname, an optional birth year, optionally linked to the same person in Giving & support), a **goal** (an outcome, for a child or the household) and a **milestone** (a dated cost: once, monthly, quarterly, termly or yearly, with a last date) are three record types. A child can have many goals and a goal many milestones. Either can exist alone and be linked later. The owner can add each one separately, or use the guided flow: `createGuidedPlan` builds the child, the goal and its milestones as one change, so it applies whole or not at all, and the error names the milestone that's wrong.

Deletes never cascade silently:
- removing a child keeps their goals, as household goals;
- removing a goal keeps its milestones (unlinked) and ends its allocations, but the money set aside is kept.

The confirmation names what happens, and the audit entry records it. A goal's costs come from its milestones. An overall target (with a target date) is used only when the goal has none; if both are set, a note says the milestones are used.

### D64. Money set aside is allocated to goals explicitly (shared pots)
An `Allocation` is part of one earmark given to one goal, in the earmark's currency. Only allocated amounts count towards a goal, and an earmark's allocations can never add up to more than it, so a pot shared between two children is counted once.

`setAllocation` works as follows:
- it replaces that earmark–goal pair (0 removes it);
- it refuses money that was released or used;
- it checks the amount against what isn't already allocated to other goals.

Only active earmarks, set aside on or before today, count towards funding. Earlier phases follow the same rules:
- `updateEarmark` refuses an amount below what is allocated;
- `removeEarmark` ends its allocations and says so.

"Set money aside for this goal" creates the earmark (kind goal, from today) and its allocation in one undoable change. The money then comes off uncommitted cash in Assets & debts (D57), as any earmark does.

### D65. Household inflation (§11.2)
One household rate (`planning.inflationRate`) with optional later changes (`inflationPeriods`, each from a date). Each goal, milestone and planned item chooses how it grows:
- the household rate;
- its own rate;
- none (a fixed amount).

It also says whether its amount is in **today's prices** (priced at `priceDate`, grown with inflation) or **already in future money** (a quote, never grown).

Future cost = amount × ∏(1 + rate)^(elapsed years in each rate period). Elapsed years are calendar years plus day fractions of their own year, so 1 January to 1 January is exactly one year.

A blank household rate means **not set**. That is different from 0%, and the app never fills one in. Amounts that would use it stay at today's prices, with a note pointing to Assumptions. "Today's money" (closing balances, costs in today's money) divides by the household factor and is shown only when the rate is set. Inflation never touches history, balances, mortgage rates or property values.

### D66. Goal funding simulation
`goalFunding` runs month by month from the current month to the last payment:
1. From the second month on, the funds grow at the monthly equivalent of the assumed return, (1 + r)^(1/12) − 1.
2. Each payment due that month is taken from the funds, and `covered` and `uncovered` are recorded. The funds never go below zero.
3. The planned saving is added at the month end.

By default saving runs from next month and stops before the last payment. An end date the owner chooses keeps its whole month. Milestones in another currency are converted at the owner's rate nearest today; without a rate they are left out, with a note.

The outputs are:
- total cost, and cost in today's money;
- saved (allocated, active);
- planned saving;
- assumed growth;
- **still needed**, the sum of uncovered payments ("Education funds still needed" for education goals);
- still needed in today's money;
- unfunded today (cost in today's money less saved, ignoring future saving);
- the first payment that can't be covered.

`planOverview` totals active goals by child, by household and overall in the reporting currency. Goals with no exchange rate are counted in `missingFx`, not as zero. Milestones not linked to a goal are listed separately and count in full.

### D67. Forward cash flow (§11.1)
`forwardCashFlow` runs in the reporting currency, month by month for the owner's horizon (1–50 years). It starts from **uncommitted cash today**; a shortfall counts as negative. The first row is the rest of the current month. The owner chooses the basis (`planning.forecastBasis`):
- **normal-month:** planned items, confirmed regular payments on their dates, and the normal month of everyday spending (the owner's months and method, grown by household inflation and pro-rated in the first row). The rows of confirmed regular payments are taken out of each month *before* the median or mean is worked out. They are therefore never counted twice, a payment that started recently is still included, and ending or replacing one lowers the forecast. Regular payments are projected at their usual amount and don't grow with inflation.
- **entered:** only planned items, goals and confirmed regular payments of every frequency. There is no everyday spending, and a warning says so.

In both bases:
- **Regular payments.** Only confirmed series are used (detected ones are counted in a warning). Income series must have the income role; own-account transfers and card repayments are skipped.
- **Due since the last statement.** The starting balance stops at each account's last statement. Confirmed payments and income due after it, up to and including today, are therefore added to the first row and marked `due` ("due, not yet in your statements"). `SeriesView.statementsTo` gives the cut-off; it ignores rows typed by hand, because the balance does too. A payment typed by hand after the cut-off counts at its own date and amount instead of the expected one. A planned item that replaces a payment uses the same cut-off; any other planned item uses the latest current-account statement (then savings; with none, only today counts). Each line drops out once a statement covers its date. Statements more than 31 days old give a warning, because everyday spending since then isn't included.
- **Loans.** After today, a series linked to a loan uses the amortisation schedule's payments (D58); a payment already due uses its usual amount. Once the loan is paid off (a zero balance, or a schedule that ended by today), its payment stops after the payoff date and a warning says so. If the schedule stops (an unknown rate, for example), the regular payment is used and the reason is a warning.
- **Possible problems are named.** A payment that may have ended, a goal milestone with no exchange rate, and regular saving alongside planned goal saving (possibly the same money) each give a warning.
- **Replaced payments.** A planned item that replaces a series stops it from the item's start. An amount of 0 just ends it.
- **Goals.** Goal saving goes out at each month end. Goal payments the funds can't cover go out on their dates. Unlinked milestones go out in full. Payments covered by money set aside are not cash-flow items: that money is already outside the starting cash.

The outputs are:
- the monthly table (opening, in, out, closing, and closing in today's money);
- the line items;
- the first month below zero and the lowest point;
- each year's gap (the extra cash needed for the balance never to go below zero in that year);
- annual and quarterly bills with a monthly sinking-fund amount;
- average planned in and out against normal income and spending from history;
- warnings.

Every date is computed from its anchor (`datesFrom`), so a 31st doesn't drift. The CSV export goes through the formula-safe writer: text is neutralised, and amounts are plain numbers.

### D68. Savings projection (§11.5)
`futureValue` uses the PRD formula exactly: monthly return m = (1 + r)^(1/12) − 1, value = P(1 + m)^n + C((1 + m)^n − 1) / m, and P + C·n when m = 0. `projectSavings` separates contributions from growth and gives the real value (÷ (1 + inflation)^years) separately. Nominal and real values are never added together. The Projections tab is a calculator and saves nothing. A return is always labelled as the owner's assumption.

### D69. Links into earlier phases stay valid
Planning records point at beneficiaries, people, regular payments and earmarks. Every delete in those phases keeps the saved file valid:
- `removeBeneficiary` unlinks the child;
- `removePerson` clears the person on planned items;
- `removeEarmark` ends allocations;
- `forgetSeries` **refuses** while the series is the payment for a debt or is replaced by a planned item, and says which.

The last one also closes a latent Phase 7 fault: forgetting a series linked to a mortgage left a dangling `paymentSeriesId`, so every later save failed validation.

### D70. Data version 8
Version 8 adds `planning` (assumptions), `children`, `goals`, `milestones`, `allocations` and `plannedItems`. `migrateV7ToV8` adds empty arrays and the default assumptions: no inflation rate, the normal-month basis with no months or method chosen, and 24 months.

Validation is strict:
- every reference must resolve (beneficiary, child, goal, earmark, person, series);
- a beneficiary links to at most one child;
- each earmark–goal pair appears once, and allocations never exceed the earmark;
- an "own" inflation mode must carry a rate, and the others must not;
- saving dates need a monthly amount and may not end before they start;
- a one-off has no end date, a repeating milestone needs its last date, and neither may end before it starts;
- a planned item's amount is 0 only when it ends a regular payment;
- later inflation rates must be in date order and need a household rate;
- normal months are 3, 6 or 12 and are chosen together with the method;
- the horizon is 12–600 months;
- record limits apply (100 children, 500 goals, 2,000 milestones, 2,000 allocations, 1,000 planned items, 50 later rates);
- notes may not contain six or more digits in a row.

`workspace-v7.hfw` is now frozen and opens through the migration. `workspace-v8.hfw` is the current fixture. It holds inflation with a later change, a child linked to a beneficiary, a guided school plan with an own-rate termly milestone, a household goal, an unlinked GHS milestone, one pot shared between two goals, and planned items (one ending a regular payment).

### D71. A scenario is a list of changes laid over a copy of the plan (§12, Phase 9)
A scenario stores typed changes (13 kinds, `ScenarioChange`), never edited copies of records. `applyChanges` lays them over an in-memory copy of the plan, and the normal forecast, goal and loan engines run on that copy, so plan and scenario can't use different formulas. Changes start tomorrow: anything due up to today keeps the plan's figure. A change that can't be used (its record is gone, no exchange rate, it would move a payment into the past) is left out whole and reported.

### D72. One basis for the plan and every scenario
`scenarioContext` fixes the date, starting uncommitted cash, currency and horizon once, and both sides use it. Each change's own effect is worked out by adding the changes one at a time in the order listed, so the effects add up to the whole difference. The order matters, and the page says each effect is on top of the ones above.

Loans with a confirmed, linked payment flow through the forecast. For any other loan, only the difference between its two schedules is added, because its usual payment is already inside normal spending.

### D73. Forecast changes made for scenarios
`forwardCashFlow` takes optional `ForecastAdjustments`; without them its plan result is unchanged. Three Phase 8 faults were fixed on the way: a loan whose schedule stops part-way carries on at its regular payment with a warning; recorded future overpayments are counted; a balance still owed at the end of the term gives a warning.

### D74. Versions keep their results
Saving stores the changes, the basis, the plan's results and the scenario's results. Earlier versions are never recalculated. "Recalculate" adds a version only where something moved. `compareScenarios` reads the saved results, warns when dates, horizons, currencies, starting cash, plans or packs differ, and sets `recalculable` only when recalculating would remove a difference (packs wouldn't).

### D75. Adopting a scenario
`reviewAdoption` runs the same code as `adoptScenario`, so the preview is what will happen. It writes only to goals, milestones, allocations, earmarks, planned items and planning assumptions. Exchange rates, loan terms, everyday spending and temporary or all-income changes are refused with the reason. The plan before is kept as a `PlanSnapshot` in the same undoable step. Up to 50 are kept; beyond that the owner removes one, and none is dropped silently.

### D76. Assumption packs (§13)
One column list drives both templates, the exports, the guide and the reader. A pack is identified by its ID and version: the same version with different figures is refused, and earlier versions stay. An imported pack is off. Switching it on only makes it available; it acts only as the listed changes of a scenario started from it. Measures with no calculation behind them are labelled reference only. Excel files go through the existing reader (D61).

### D77. Decision records
A decision keeps the names of the options as they were, the outcome, and which option was chosen (`choice`, required when several were compared). `choice` must be one of the options, and is null when the decision was put off or went against.

### D78. Data version 9
Version 9 adds `scenarios`, `assumptionPacks`, `decisions` and `planSnapshots`. `migrateV8ToV9` adds empty arrays. Validation checks every change, version order, pack row, date order and limit (200 scenarios, 50 versions and 100 changes each, 100 packs of 2,000 rows, 1,000 decisions, 50 snapshots). A change may point to a record that has since been removed, because a saved scenario is history.

`workspace-v8.hfw` is now frozen and opens through the migration. `workspace-v9.hfw` is the current fixture.

### D79. Tax figures are data with a date and a source (§11.3, Phase 10)
One list, `TAX_PARAMETERS`, drives the built-in years, templates, exports, guide and reader. 2025/26 and 2026/27 are built in. Any other year comes from a file the owner imports, which is used ahead of a built-in one. A year without figures uses the latest earlier year and always says so. A figure left blank throws `MissingFigureError` only when it is needed. Nothing is looked up online. Tax files use the existing bounded readers (D61) and refuse formulas.

Rules already in law for later dates are applied by date: the State Pension age timetable, the minimum pension age of 57 from 06/04/2028, and the salary sacrifice limit from 06/04/2029.

### D80. One pay engine, each adult on their own
`personYear` works in pence. National Insurance and student loans are worked out pay day by pay day, as payroll does; income tax once on the whole year. People are added together only after their own tax. The pension method decides what is lowered: salary sacrifice before tax and National Insurance, net pay before tax only, relief at source after tax. `timeline.ts` handles pay that changes part-way through a year, and both scenarios and retirement use it.

### D81. Pension choices start from the same gross pay
`compareChoices` takes one slice of pay before tax and uses it five ways. Results are kept in separate columns (usable, debt paid off, in a pension after later tax), with a range for returns 2 points either way. Nothing is ranked.

### D82. Retirement runs on the existing forecast
`runRetirement` uses `forwardCashFlow` for bills, loans, goals and planned costs, and D80 for tax. It adds cash, investments and each pension pot. Money is drawn in the owner's order, never from a pension before its date, and with the tax on it found on that person's whole tax year. No balance goes below zero: what can't be paid is a shortfall with its year. Each test changes one thing. There are no random runs and no odds.

Values stay in holdings. A `PensionPot` adds only whose it is and when it can be used. A pension that pays an income is never also a pot.

### D83. Pay and retirement in scenarios
Four change kinds are added: `sacrifice`, `pay`, `retire` and `later-life`. Adopting writes only to the retirement plan. Recorded pay isn't changed, and the review says so.

### D84. Data version 10
Version 10 adds `jobs`, `taxProfiles`, `pensionIncomes`, `pensionPots`, `retirement` and `taxYears`. Saved scenario results gain `pay` and `retirement`, null for older versions, which are never recalculated (D74). `workspace-v9.hfw` is now frozen and opens through the migration. `workspace-v10.hfw` is the current fixture.

### D85. Every browser test stays on the computer
All browser tests use `tests/e2e/support/test.ts`. It blocks any request outside the computer and fails the test if one is tried. Only the security-policy tests, which try on purpose, opt out. This replaces repeating each phase by hand with the network off; one guided check still does that for the Windows app.

### D86. One place to run the Windows checks
`RUN-CHECKS.cmd` starts `scripts/windows-checks.mjs`, which runs everything in installed Edge and Chrome, then opens a guided page for what needs a person. `tests/manual/windows-checks.json` maps every numbered check to a test or a guided step, and a unit test fails if one is left out. Results go to one file, with the user's folder, user name and computer name removed.

The guided page is a small local server, used only for checking and never part of the app. It listens on 127.0.0.1 only, checks the Host, the Origin and a one-time code, and can open only a fixed list of things.

### D87. Generated folders stay out of iCloud
`node_modules`, `.next`, `out` and `public/vendor` are links to `.nosync` folders when the project is in iCloud Drive, because synced copies ("pdfjs 2") broke the build. `next.config.ts` follows the link for `out` only when it is one, so Windows and other folders are unaffected.

### D88. Page files have the same names on every system
On Windows, Next.js 16.5.3 writes `__next.accounts\__PAGE__.txt` where the app asks for `__next.accounts.__PAGE__.txt`. Browsers recovered with errors; the Windows app's menu did nothing, because Tauri answers a missing file with `index.html`. `scripts/segment-files.mjs` renames them after every build, and the offline check fails if any are left. Look at this again when Next.js is upgraded.

`tests/e2e/app-shell.spec.ts` runs the app on a server that answers as Tauri does (`serve-out.mjs --app-shell`), so this kind of fault shows up without Windows.

### D89. The Windows app asks before closing
WebView2 doesn't run `beforeunload` when its window closes. The shell runs one fixed line of script in the page and closes unless the answer is `false`. It still has no commands, no plugins and no permissions. The same check covers browsers, and now includes text typed in a form but not added yet.

### D90. Passphrases are text boxes drawn as dots
Edge and Chrome offer to save anything in a password box, even with `autocomplete="off"`. `SecretInput` uses a text box with `-webkit-text-security`, and refuses copying while hidden. Without that CSS it falls back to a password box. A screen reader may read the letters aloud as they are typed, which a password box would not do.

### D91. Shorter pages
The owner chose closed sections on Overview, Goals, Position, Forecast and Compare, four tabs on Statements & accounts, and "Show more" under long tables (25 transactions, 25 statements, 12 forecast months, 10 retirement years). Three rules go with it:

- A warning is never inside a closed section, and a table says so when rows it isn't showing have a shortfall.
- The four tabs stay mounted and are only hidden, so files waiting to be imported and half-typed forms survive a change of tab.
- Charts and exports always cover every row. "Select all" covers only the rows on screen, because deleting follows it.

`Fold.tsx` and `ShowMore.tsx` are the only two ways to do this. Boxes directly inside a tab have no border, which gives tables the width they need.

### D92. Light and dark display
Every colour is a `light-dark()` token at the top of `globals.css`; nothing else in the app names a colour. The page follows the computer with CSS alone, so it is right before any script runs. A choice of Light or Dark sets `data-display` on the page. Print is always light, and generated PDF reports never use screen colours.

The choice is kept in the workspace, because nothing may be stored outside it (§3.4). So the passphrase screen matches the computer after a restart, then the workspace's choice applies. While locked, the last choice stays in memory. Undo never changes it.

`display.spec.ts` measures the contrast of every word on every page and tab, in both, against WCAG AA.

### D93. Data version 11
Version 11 adds `settings.display` ("system", "light" or "dark"). Older files open as "system" and, like every upgrade, are saved to a new file. `workspace-v10.hfw` is now frozen, and `workspace-v11.hfw` is the current fixture and the Windows sample.

## Build pipeline

`npm run build` runs:

0. `scripts/vendor-assets.mjs`: copy pdf.js and the text-recognition engine into `public/vendor/` (D24)
1. `next build`: static export to `out/`, telemetry disabled
1a. `scripts/segment-files.mjs`: the same page file names on every system (D88)
2. `scripts/apply-csp.mjs`: per-page CSP; fails on inline styles or handlers
3. `scripts/check-offline.mjs`: fails on any non-inert URL, off-origin attribute or source map; writes `artifacts/offline-check.json`
4. `scripts/fingerprint.mjs`: SHA-256 of every file plus an overall fingerprint, written to `artifacts/build-manifest.json` and `artifacts/SHA256SUMS`

Builds are reproducible: the Next.js build ID is fixed to `hf-<version>` (it is random by default), so the same source in the same folder on the same machine gives the same fingerprint. A different folder changes the module numbers Turbopack assigns, and so the fingerprint, but not what the app does. `npm run build:repro` builds twice and fails if any file differs.

`npm run verify` runs the full chain: typecheck, lint, unit tests, build and browser tests.

The offline check also fails if any file in `out/` has a space in its name. Next.js never produces such names, so `index 2.html` or `_next 2/` would be duplicates created by a sync service (the development folder is in iCloud Drive) and must never be fingerprinted or shipped.

The Windows app: `npm run tauri build` on the Windows machine (it needs the Rust toolchain; developer-only). See `docs/windows-validation.md`.
