# Threat model and data inventory

**Status:** living document, updated for Phase 1 (encrypted workspace), 26/12/2026. Update it in every phase and review it at every release (PRD §3.2, S-01).
**Scope:** the Household Finance desktop app (Next.js static export hosted in a Tauri/WebView2 shell on Windows 11) and its developer build pipeline.

This model adapts the **OWASP Top 10:2025** and relevant **OWASP ASVS** controls to a private, offline, single-household app, as the PRD asks (§3.2). It is not a claim of ASVS compliance or independent certification.

---

## 1. What we are protecting

| Asset | Sensitivity | Where it lives | Phase |
|---|---|---|---|
| Bank, card, loan and investment statements (PDF/CSV/XLSX) | Very high | Owner's own folders; read locally, never copied into a hidden archive | 2–4 |
| Transactions, balances, valuations, goals, scenarios, rules | Very high | One encrypted workspace file (`.hfw`) chosen by the owner | 1+ |
| Workspace passphrase | Critical | Owner's memory only; never stored | 1 |
| Derived encryption key | Critical | Process memory while unlocked; discarded on lock | 1 |
| Account numbers | High | Read locally to fingerprint accounts; shown masked; never stored, logged or exported in full | 2–3 |
| PDF passwords | High | Typed for one read, held only in the password field's state, never stored | 3 |
| Exports (XLSX/PDF/CSV) and backups | High | Wherever the owner saves them; exports are plaintext unless stated | 9 |
| Build artifact and dependencies | Integrity-critical | Developer machine, release package | 0+ |

**Data we never hold:** bank login credentials, telemetry, analytics, crash reports, cloud copies.

## 2. Architecture and trust boundaries

```
 Owner ──► Tauri window (WebView2, Windows 11)
             │  static HTML/JS/CSS from the app bundle (tauri://, http://tauri.localhost)
             │  CSP: default-src 'none'; no network; no inline code except hashed bootstrap
             │
             ├─► Local files the owner picks (statements, workspace, exports)   ◄── untrusted input
             └─► Phase 1: browser file pickers only (File System Access API, or a download
                 plus file input). Still no native permissions; see architecture D13

 Developer machine ──► npm / crates.io registries ──► build ──► out/ + fingerprint ──► Windows validation
```

Trust boundaries:

1. **Imported files → app.** Every statement, spreadsheet, assumption pack and workspace file is untrusted. It may be malformed, oversized or deliberately malicious.
2. **App → disk.** Workspace writes must be atomic, encrypted and read back. Exports leave the encrypted boundary.
3. **Web content → native shell.** The web view gets no native permissions unless a capability grants them.
4. **Supply chain → build.** Third-party packages run on the developer machine and can end up in the shipped bundle.
5. **Device.** Anyone with access to an unlocked session can see data. This is explained to the owner, not solved by the app.

## 3. OWASP Top 10:2025 mapped to this app

Status key: ✅ done and tested (phase shown when not Phase 0) · 🟡 partly done · ⏳ planned (phase shown) · ➖ not applicable, with the reason.

### A01:2025 Broken Access Control (includes SSRF)
| Threat here | Control | Status |
|---|---|---|
| Someone at the computer opens the app and sees data | Nothing to see until a workspace is created or unlocked; the workspace is encrypted at rest; manual **Lock** and inactivity auto-lock (default 10 min, 1–120) remove the decrypted document and key from the session; the lock screen replaces every page | ✅ Phase 1 (`controller.test.ts` locking, e2e lock/auto-lock) |
| Web content gains native file access beyond what is needed | Tauri capability still grants **no** permissions. File access only through pickers the owner opens; the app can write only to the file the owner chose, and asks again if permission lapses | ✅ tested (`security-config.test.ts`, `browser-gateway.test.ts`) |
| App sends data to a remote host (SSRF/exfiltration) | CSP `connect-src 'self'`, `default-src 'none'`; lint bans `fetch`/XHR/WebSocket/`sendBeacon` in app code | ✅ tested (e2e: external fetch and image blocked) |

### A02:2025 Security Misconfiguration
| Threat here | Control | Status |
|---|---|---|
| Permissive content policy allows script injection | Strict CSP: no `unsafe-inline`/`unsafe-eval`; inline bootstrap scripts allowed by SHA-256 hash only; build fails on inline styles or handlers. Phase 3 adds only `'wasm-unsafe-eval'` (WebAssembly compilation for local text recognition; JavaScript string eval stays blocked) and narrows `worker-src` to `'self'` (no blob: workers) | ✅ tested (e2e compares whole CSP tokens; eval-style test still passes) |
| Devtools or global Tauri API exposed in release | `devtools: false`, `withGlobalTauri: false`, `freezePrototype: true` | ✅ tested |
| Installer downloads components from the internet | `webviewInstallMode: skip` (WebView2 is built into Windows 11) | ✅ tested |
| Framework telemetry during build | `NEXT_TELEMETRY_DISABLED=1` on every Next.js command | ✅ |
| Source maps leak code | `productionBrowserSourceMaps: false`; offline check fails on `.map` files | ✅ |

### A03:2025 Software Supply Chain Failures
| Threat here | Control | Status |
|---|---|---|
| Compromised or vulnerable package | Exact version pins (npm and Cargo), lock file with integrity hashes, `npm audit` in inventory, few dependencies | ✅ tested |
| Malicious install script | `.npmrc ignore-scripts=true` | ✅ tested |
| Packages from unexpected sources | Inventory fails if anything is not from registry.npmjs.org or lacks an integrity hash | ✅ |
| Known-vulnerable PDF.js (5.6.205 flagged by the PRD) | pdfjs-dist 6.5.438, newer than 6.2.108, which fixed CVE-2026-16633 (script execution from a malicious PDF, the issue affecting 5.6.x). The app uses pdf.js only to extract text and render scanned pages: no viewer, no annotations, no scripting, no XFA, no font-face injection. Re-check advisories at each release | ✅ Phase 3 |
| Vendored PDF and recognition files altered | Copied from the locked, integrity-checked packages by `scripts/vendor-assets.mjs`, with source and output SHA-256 in `out/vendor/manifest.json`; covered by the build fingerprint and the reproducible-build check; CDN defaults replaced, so nothing can load from the internet | ✅ Phase 3 |
| Unverified build shipped | Exact-build fingerprint (`artifacts/build-manifest.json`, `SHA256SUMS`) | ✅ |
| Rust crate advisories | `cargo audit` on the Windows build machine; commit `Cargo.lock` | ⏳ first Windows build |

### A04:2025 Cryptographic Failures
| Threat here | Control | Status |
|---|---|---|
| Workspace readable if the file is copied | AES-256-GCM; PBKDF2-SHA256 with 600,000 iterations → non-extractable HKDF master key → fresh per-save key (new 32-byte HKDF salt) and fresh 12-byte nonce on every save (architecture D10–D11) | ✅ Phase 1 (`workspace-cipher.test.ts`, including a real 600,000-iteration round trip) |
| Attacker lowers the work factor or flips flags in the header | Whole header authenticated as GCM additional data; opening refuses < 600,000 or > 10,000,000 iterations and unknown algorithm ids or flags | ✅ Phase 1 |
| Key bytes readable by script | WebCrypto `extractable: false`; PBKDF2 output wiped after import | ✅ Phase 1 (tested) |
| Compatibility with the PRD's prior workspace format | Format v1 is this app's own. **Prior-format compatibility can't be verified without that format's specification or a sample file**; owner to supply a synthetic sample if needed | ⚠️ open |
| Plaintext left in browser storage | Lint bans `localStorage`/`sessionStorage`/`indexedDB`; e2e asserts storage and cookies stay empty. The light or dark choice is kept in the encrypted workspace too (D92) | ✅ tested |
| Weak randomness | IDs use `crypto.randomUUID`; lint bans `Math.random` in app code | ✅ |
| Tampered or truncated workspace accepted | GCM tag verification; 256 MiB file limit; 512 MiB decompression limit (zip-bomb test); refused with a plain message, current workspace untouched | ✅ Phase 1 (unit + e2e damaged-file tests) |

### A05:2025 Injection
| Threat here | Control | Status |
|---|---|---|
| Statement text containing HTML or script | React escapes all text; `dangerouslySetInnerHTML` banned by lint; CSP blocks injected scripts | ✅ tested |
| Dynamic code execution | `eval`/`new Function`/string timers blocked by CSP and lint | ✅ tested |
| Spreadsheet formula injection in exports (`=HYPERLINK(...)`) | `src/lib/csv/write.ts` prefixes text cells beginning `=`, `+`, `-`, `@`, tab or CR with `'`; numbers are written as plain decimals. Used by the blank template now and by every export later | ✅ tested (CSV writer); Excel exports Phase 9 |
| Malicious or malformed statement CSV | Bounded parser (20 MB, 200,000 rows, 200 columns, 10,000 characters a cell); strict quoting with row-numbered errors; binary refused; cell text never evaluated, only displayed through React; one bad file never blocks the others | ✅ tested |
| Unbounded regex in user rules (ReDoS) | Rules use bounded token matching; no arbitrary user regex (§6.3) | ⏳ Phase 5 |

### A06:2025 Insecure Design
| Threat here | Control | Status |
|---|---|---|
| Money rounding errors that hide discrepancies | Integer minor units, BigInt arithmetic, named rounding modes, no implicit currency mixing | ✅ tested (65 money tests, PRD fixtures to the penny) |
| Unknown shown as zero | Coverage-gap primitives return gaps, never zeros; rule carried into every later phase | 🟡 primitives done |
| Credit and debit errors cancelling out | Money in, money out, closing balance and running balance checked separately and never netted, for CSV and PDF statements; cards in the amount-owed convention | ✅ Phase 2–3 (full reconciliation view Phase 4) |
| Real data in tests | Synthetic generator marks every record `SYNTHETIC`; no realistic identifiers | ✅ tested |

### A07:2025 Authentication Failures
| Threat here | Control | Status |
|---|---|---|
| Guessable passphrase | Set when the workspace is created: 12+ characters, strength meter, refusal of common passwords, repeats, sequences and keyboard runs, estimated ≥ 40 bits; slow key derivation | ✅ Phase 1 (`strength.test.ts`, e2e) |
| Brute force of a stolen file | 600,000 PBKDF2 iterations per guess, per file salt; no online oracle | ✅ by design |
| Passphrase persisted | Never stored; fields use `autocomplete="off"`; only a non-extractable key in memory while unlocked, discarded on lock and close | ✅ Phase 1 (e2e: storage and cookies empty after use) |
| Session left open | Configurable inactivity lock, never mid-save; unlock needs the passphrase; wrong passphrase leaves it locked | ✅ Phase 1 |
| ➖ Online login, password reset, MFA | No accounts or server, so nothing to attack remotely | ➖ |

### A08:2025 Software or Data Integrity Failures
| Threat here | Control | Status |
|---|---|---|
| Interrupted save corrupts the only copy | Encrypt→decrypt self-check before writing; Chromium writes to a swap file and replaces the target only on completion; read back exact bytes; refuse to overwrite a file changed by another program (architecture D12) | ✅ Phase 1 (fault-injection unit + e2e) · native Windows evidence pending |
| Only one copy exists | **Save a backup copy** writes a second encrypted file without changing the main one. Automatic rotating backups need folder access, which a single-file picker doesn't give; to be revisited with the Tauri file plugins if Windows testing calls for them | 🟡 manual backup done |
| Untrusted workspace or backup file | Authenticated decryption, then a strict validator: unknown keys refused, every field checked, values copied into fresh objects; newer data versions refused; older ones migrated, audited and saved to a **new** file | ✅ Phase 1 (`workspace.test.ts`, `controller.migration.test.ts`, committed v1 fixture) |
| Unreviewed update | Manual updates from reviewed files; fingerprint comparison; no auto-update service | ✅ by design (no updater) |

### A09:2025 Logging and Alerting Failures
| Threat here | Control | Status |
|---|---|---|
| Financial data or secrets in logs | `no-console` lint rule in app code; no telemetry; error screens show no stack traces or data | ✅ |
| Owner unaware of security-relevant events | Encrypted local audit trail inside the workspace: created, renamed, settings changed, passphrase changed, saved, copy saved, migrated. Imports, exports and rule changes join it in their phases | 🟡 Phase 1 events done |

### A10:2025 Mishandling of Exceptional Conditions
| Threat here | Control | Status |
|---|---|---|
| Crash shows internals or data | `global-error.tsx` shows a plain message only | ✅ |
| Failure that claims success (e.g. "Saved" after a failed write) | "Saved" only after self-check and byte-for-byte read-back; a download is "not yet confirmed" until reopened and its SHA-256 matches; cancel, permission, disk-full, file-missing, file-changed, file-in-use and mismatch each have a plain message and keep the unsaved changes | ✅ Phase 1 (unit + e2e fault injection) |
| Closing the app loses unsaved work | Browser/WebView "leave page?" warning while changes are unsaved; locked workspaces keep unsaved changes encrypted in memory | ✅ Chromium · Tauri behaviour to confirm on Windows |
| Partial import commits half a file | Imports are transactional; a bad file never blocks other files | ✅ Phase 2–3 |
| Invalid values accepted silently | Typed errors for bad amounts, dates, currencies and IDs; precision loss refused unless rounding is explicit | ✅ tested |

### Phase 2 additions: statement files and account numbers
| Threat here | Control | Status |
|---|---|---|
| Full account or card numbers leaking from the workspace, logs or exports | Numbers are read in memory only. The workspace keeps an HMAC-SHA256 fingerprint keyed with a random per-workspace 32-byte key, plus the last four digits (architecture D17). Tests assert the full synthetic number never appears in the saved JSON or the page | ✅ tested |
| Guessing an account number from its fingerprint | The key lives only inside the encrypted file, so the fingerprint can't be checked against a list of candidate numbers without it | ✅ by design |
| Import silently double counting or dropping money | Same-file detection by SHA-256; overlap detection by account, date, amount and description, counted per statement; every row kept as evidence; money in and money out checked separately and never netted (D18, D20) | ✅ tested |
| A starter bank layout misreading a real export | The Lloyds and HSBC layouts are marked "unverified" in the UI until the owner checks them against real files locally; per-row reasons are shown; totals and balance checks flag mismatches | ⚠ owner validation pending |
| Huge or hostile batch of files | At most 100 files a batch, 20 MB each; files are read one at a time | ✅ |

### Phase 3 additions: PDF statements and scanned pages
| Threat here | Control | Status |
|---|---|---|
| Malicious or malformed PDF (parser exploit, script, huge or endless file) | Patched pdf.js with no viewer or scripting; 30 MB, 100 pages, 20,000 items a page, 2,000 characters an item, 30 recognised pages, 3 minutes a file; pdf.js gets its own copy of the bytes; every failure is a plain "unreadable" result and other files continue (architecture D26) | ✅ tested (`engine.test.ts` limits, hang, damage; e2e damaged PDF) |
| Hidden or deceptive text (control or direction-override characters, sideways margin text) | Control and bidi-override characters removed; rotated text skipped; text only ever shown through React | ✅ tested |
| Statement content sent off the computer for text recognition | Recognition runs in a local WebAssembly worker loaded from the app's own files; CSP `connect-src 'self'`; e2e records every request during PDF and scanned imports and requires none to leave the computer | ✅ tested (`pdf-statements.spec.ts`) |
| Misread figures entering the ledger silently | Years never guessed; low-confidence recognised amounts refused with a reason; balance and total rows never become transactions; printed figures kept separately from calculated ones; mismatches shown, no balancing entry invented (D27) | ✅ tested (I-2A, I-3 unit and e2e) |
| Statement misassigned to the wrong account | Own number read only from header labels; conflicting numbers ignored; product name never used to match; remembered identities only from the owner's own choices; another account's own number never taken over (D28) | ✅ tested (I-2 with 32 PDFs) |
| Account numbers leaking through stored summary labels | Any run of six or more digits is removed from stored labels; tests assert no full synthetic number reaches the workspace | ✅ tested |
| PDF password retained | Asked only when needed, used for one read, kept only in the dialog, cleared on submit, never stored, logged or put in the workspace | ✅ tested (e2e) |
| Sharing statement details to get a layout fixed | Redacted layout report: digits → 9, unknown words → X's, no file name; the owner reviews it before saving (D30) | ✅ tested (`layout-report.test.ts`, e2e) |
| Scanned page holds more than text recognition can read reliably | Mean confidence is recorded and shown; the statement checks flag mismatches | 🟡 owner validation on real scans pending |

### Phase 4 additions: reconciliation, matching and exports
| Threat here | Control | Status |
|---|---|---|
| Money counted twice, or a card repayment counted as income (integrity of the household totals) | Internal treatments are counted on the paying side only; card credits are never income; one side of a probable transfer whose other side is missing is held apart as unresolved; I-4 checks £500 of card spending plus a £500 repayment gives exactly £500 spending and £0 income (D32) | ✅ tested (`matching.test.ts` I-4, e2e) |
| A wrong automatic match hides spending | Automatic links need strong evidence on both sides and must be the only candidate for both rows. Equal-amount candidates are never resolved automatically. Every automatic match is announced and can be undone or replaced, "Not a match" is remembered, and links that stop being true are removed on every change (D33) | ✅ tested |
| A tampered or damaged workspace links rows so that money disappears | Strict v4 validation: each leg exists, is counted, has an account and the right sign. A row can be in only one match, the two sides are on different accounts, and in one currency they total the same. Otherwise the whole file is refused (D39) | ✅ tested (`version4.test.ts`: 38 rejection cases plus the whole-file and cross-currency ones) |
| Exchange rates used to make a false match | Owner-entered rates only. Never fetched, never used to link automatically, exact arithmetic, 3% tolerance, and claimed as evidence only when they really bring the totals within it (D34) | ✅ tested |
| Discrepancies hidden by netting | Credit and debit checked independently, closing separately; never added across directions, statements or currencies; missing totals are "Not available", never zero (D35) | ✅ tested (`statements.test.ts` PRD £50 example) |
| Exports leak account numbers or open outside the encryption boundary | Any run of 6+ digits in file names and descriptions becomes ••last4. A privacy confirmation is shown before every export and the PDF and XLSX carry the same note. Each export is in the audit log | ✅ tested (report tests; e2e checks the warning) · 🟡 the exported file itself is not encrypted, by design |
| Formula or script injection through a statement description in an export | CSV cells starting with = + - @ tab or CR are prefixed with an apostrophe; XLSX uses inline strings and never writes a formula; the PDF writer escapes `( ) \` and writes no JavaScript, actions, links, URIs or embedded files (D37) | ✅ tested (report tests check for `<f>`, `/JS`, `/OpenAction`, `/URI`, `/Launch`, `/EmbeddedFile`) |
| A new third-party library for spreadsheets or PDFs (supply chain) | None added: the zip, XLSX and PDF writers are written in the app; the offline check allows only the Office Open XML namespace identifiers they need (D37, D8) | ✅ |
| A corrected file replaces the wrong account's statement | `replaceStatement` refuses a file whose account number belongs to another account or isn't this account's; it imports before deleting, so a failure changes nothing; one undo restores all (D38) | ✅ tested (`replace.test.ts`) |

### Phase 5 additions: categories, rules, splits and giving
| Threat here | Control | Status |
|---|---|---|
| A wrong automatic category distorts spending or giving | Automatic only when certain (single dictionary match or the owner's consistent history); otherwise a suggestion that counts as nothing until accepted; transfer services, mobile money and banks never imply a purpose; versioned classifier with preview before re-run (D42) | ✅ tested (`corpus.test.ts`: precision 100% on training and held-out sets; `classifier.test.ts`) |
| Income inferred from a deposit | Money in is income only when the owner, a rule or a certain payroll match says so; suggestions leave it "Income not confirmed" (D41) | ✅ tested (`giving.test.ts`, e2e) |
| A rule silently rewrites the owner's choices, or a crafted rule causes a slow match (ReDoS) | Rules never override owner choices, splits or matches; preview and conflicts before saving; phrase matching on normalised words, never regular expressions; generic-only payees refused; at most 10,000 rules (D43) | ✅ tested (`rules.test.ts`, `version5.test.ts`) |
| Giving or family support revealing identities | Beneficiaries are nicknames only; six or more digits refused; country optional; no account or phone numbers stored (D45) | ✅ tested (`manage.test.ts`) |
| A split or tampered file makes money appear or vanish | Parts must add to the row exactly with the same sign; strict v5 validation of every reference, direction and total; whole file refused otherwise (D44, D46) | ✅ tested (`version5.test.ts`: 44 cases) |
| Migration produces a file that won't open | v4→v5 maps any direction-invalid choice to Unclassified with an explanation; v1–v4 fixtures open through migration (D46) | ✅ tested (`version4.test.ts`, `workspace-fixture.test.ts`) |
| Formula injection or account numbers in category exports | Category names, descriptions and notes written as text with the formula prefix; 6+ digit runs become ••last4; privacy confirmation and audit entry before each download | ✅ tested (`export.test.ts`) |
| Classifier or exports contacting the network | The dictionary ships in the app; no new dependencies; offline check and every browser test record requests and require none off the computer | ✅ tested (`categories.spec.ts`) |

### Phase 6 additions: cash flow and resilience
| Threat here | Control | Status |
|---|---|---|
| Money counted twice, or a transfer or card repayment shown as spending, distorting cash left | One flow role per row or split part from its category group and treatment; card repayments and own-account moves are never spending; the bridge reconciles cash left to the bank change exactly (D47, D48) | ✅ tested (`use-of-income.test.ts`: PRD worked example and exactness across ranges and views) |
| Monthly averages from partial data mislead the owner | Only months with statements for every open account count; every monthly figure uses the same months; months are labelled partial or missing; figures are marked provisional while decisions are open (D49) | ✅ tested (`use-of-income.test.ts`, e2e) |
| A regular payment is wrongly treated as missed, or an estimate is presented as fact | A date after the last statement is "not covered yet", never missed; upcoming dates are labelled estimates; nothing is ever added to the ledger; the owner confirms, merges or stops each series (D50) | ✅ tested (`resilience.test.ts`, `cashflow.spec.ts`) |
| A planning figure is mistaken for what happened | No default method: normal figures only after the owner chooses months and method; normalised capacity is labelled for planning; fewer than 3 complete months gives "Not available" (D51) | ✅ tested (`resilience.test.ts`, e2e) |
| Essential cover overstated (borrowing, investments, unconfirmed balances or reserved money counted as cash) | Only reconciled current and savings balances; everything else listed with its reason; reserves deducted once; other currencies only at the owner's rate; "Not available — reason" instead of infinity or zero (D52) | ✅ tested (`resilience.test.ts`, e2e) |
| A tampered v6 file injects overlapping series, bad references or account numbers in reserve notes | Strict v6 validation: payee-key format, account references, overlapping series, duplicate tags, limits; reserve notes with six or more digits refused (D53) | ✅ tested (`version6.test.ts`: 32 tests) |
| Formula injection or account numbers in the cash-flow export | Formula-safe text cells, 6+ digit runs masked, privacy confirmation and audit entry before download | ✅ tested (`use-of-income.test.ts`) |
| Cash-flow figures contacting the network | All calculation on this device; no new dependencies; offline check and browser tests record requests and require none off the computer | ✅ tested (`cashflow.spec.ts`) |

### Phase 7 additions: assets, debts, mortgages and the valuation workbook
| Threat here | Control | Status |
|---|---|---|
| Net worth overstated by a missing value read as zero, or a debt assumed absent | Missing values are named exclusions and never zero; net worth is labelled partial; a property is mortgage-free only when the owner ticks it; equity says "can't confirm" otherwise (D56) | ✅ tested (`holdings.test.ts`, `edges.test.ts`) |
| History silently rewritten by a correction | Corrections add a new valuation pointing at the original, which stays visible as "Corrected"; v7 validation refuses self-references and loops (D55, D62) | ✅ tested (`holdings.test.ts`, `version7.test.ts`) |
| An estimated mortgage balance presented as the lender's figure, or a missed payment hidden | Estimates are labelled with their anchor; unknown rates stop the schedule; months without a payment within statement coverage are flagged; payments after coverage are projections (D58) | ✅ tested (`amortise.test.ts`: PRD R9-D to the penny; `edges.test.ts`) |
| Option comparisons read as advice, or a stress shortfall without help | Assumptions are labelled as the owner's; results are a comparison, not advice; a shortfall or missed payment shows the MoneyHelper / StepChange / Citizens Advice signpost (D59) | ✅ tested (`amortise.test.ts`, `holdings.spec.ts`) |
| Zip bomb, oversized or malformed workbook exhausting memory | 10 MB file, 40 MB per part, 80 MB total, 2,000 entries, 60,000 rows, 200 columns; inflation capped as it streams; CRC and size checked; ZIP64, encryption and unknown methods refused (D61) | ✅ tested (`workbook.test.ts`: tampered, encrypted, bad method, size, bomb, rows) |
| Formula injection through the workbook (in or out) | Formulas are never evaluated on import; a formula in an input cell is refused with its location; worked-out columns are dropped; exported text is always a string; the writer refuses any formula outside a strict allow-list (D60, D61) | ✅ tested (`workbook.test.ts`) |
| An import overwrites newer changes or merges another household's data | Records changed after the workbook was made, same-date different values, name clashes and duplicate earmarks need a decision; another household's file is refused whole; the preview comes first and the import is one undoable change with an audit entry (D60) | ✅ tested (`workbook.test.ts`, `edges.test.ts`, `holdings.spec.ts`) |
| Account numbers or private data in the exported workbook | Statement accounts appear by masked label (••last4); notes with six or more digits are refused at entry; privacy confirmation and audit entry before download; the file is described as not encrypted | ✅ tested (`workbook.test.ts`, `holdings.spec.ts`) |
| A tampered v7 file injects bad references, shared payment series or overlapping rates | Strict v7 validation of every reference, rate period, limit and note (D62) | ✅ tested (`version7.test.ts`: 40 tests) |
| Holdings or the workbook contacting the network | No new dependencies (the XLSX reader is in the app); offline check and browser tests record requests and require none off the computer | ✅ tested (`holdings.spec.ts`) |

### Phase 8 additions: goals, plans and the forward cash flow
| Threat here | Control | Status |
|---|---|---|
| A projection, inflation rate or return read as a prediction or advice | Nothing is filled in for the owner: a blank inflation rate is "not set" (not 0%), returns are labelled as the owner's assumption, and the forecast says it's an estimate built from their entries. Warnings name what's left out (D65–D68) | ✅ tested (`inflation.test.ts`, `goals.test.ts`, `forecast.test.ts`, `plans.spec.ts`) |
| A shared pot counted towards two children, hiding a funding gap | Only explicit allocations count, and an earmark's allocations can't exceed it: in the app, in `updateEarmark`, and in v8 validation (D64) | ✅ tested (`records.test.ts`, `goals.test.ts`, `version8.test.ts`) |
| Everyday spending counted twice in the forecast | Confirmed regular payments are taken out of the normal month before it is worked out; regular saving alongside goal saving gives a warning; transfers and card repayments are skipped; payments covered by money set aside aren't outflows (D67) | ✅ tested (`forecast.test.ts`) |
| Money missing from the forecast without a word | No exchange rate, no rhythm, unconfirmed payments, a stopped loan schedule and too little history are each a warning, never a silent zero | ✅ tested (`forecast.test.ts`) |
| Deleting a child or goal silently deletes other records or money set aside | Goals become household goals, milestones are kept unlinked, allocations end but earmarks stay; the confirmation says so, the audit entry records it, and Undo reverses it (D63) | ✅ tested (`records.test.ts`, `plans.spec.ts`) |
| A delete in an earlier phase leaves a dangling link that makes every later save fail | `removeBeneficiary`, `removePerson` and `removeEarmark` clean up planning links; `forgetSeries` refuses while a debt or planned item uses the payment (D69) | ✅ tested (`records.test.ts`) |
| A tampered v8 file injects bad references, over-allocated pots or odd assumptions | Strict v8 validation of every reference, allocation total, inflation choice, date order, limit and note (D70) | ✅ tested (`version8.test.ts`: 44 tests) |
| Children's personal data collected beyond need | A nickname is enough; the birth year is optional; no date of birth, school or health fields exist; names and notes with six or more digits in a row are refused. The file is encrypted like everything else | ✅ tested (`records.test.ts`, `version8.test.ts`) |
| Formula injection through the forecast CSV | Item names go through the formula-safe writer; amounts are written as plain numbers; privacy confirmation and audit entry before download | ✅ tested (`forecast.test.ts`, `plans.spec.ts`) |
| Planning screens contacting the network | No new dependencies; browser tests record every request and require none off the computer | ✅ tested (`plans.spec.ts`) |

### Phase 9 additions: scenarios, assumption packs and decisions
| Threat here | Control | Status |
|---|---|---|
| A hostile pack file (new upload path): macros, formulas, zip bombs, huge files | Only `.csv` and `.xlsx`; macro files refused by name; the existing bounded reader (D61); size and 2,000-row limits; any formula in a cell is refused and never run (D76) | ✅ tested (`packs.test.ts`) |
| Text in a pack runs as HTML or opens a link | Sources, links and notes are shown as plain text; links are never made clickable or opened | ✅ tested (`packs.test.ts`, `scenarios.spec.ts`) |
| An import quietly changes the plan or actual records | Packs have their own store, arrive switched off, and act only as the visible changes of a scenario the owner starts (D76) | ✅ tested (`packs.test.ts`, `scenarios.spec.ts`) |
| A changed file replaces figures already relied on | The same pack version with different figures is refused; earlier versions stay | ✅ tested (`packs.test.ts`) |
| An outside tool's figures taken as verified facts | Each row shows its kind of figure and its source, or "No source given"; measures the app can't use are labelled reference only | ✅ tested (`packs.test.ts`) |
| The owner gives private data to an outside tool to fill in a pack | The page and the guide say to use public or made-up figures only; account-like numbers in a pack's name or version are refused | ✅ page, guide and refusal; the owner's own use can't be checked |
| A scenario changes statements, balances or loan terms | Scenarios run on a copy; adoption writes only to planning records, after a review, as one undoable step with the old plan kept (D71, D75) | ✅ tested (`evaluate.test.ts`, `records.test.ts`, `scenarios.spec.ts`) |
| Unlike scenarios compared as if alike | Warnings for different days, horizons, currencies, starting cash, plans and packs (D74) | ✅ tested (`records.test.ts`, `scenarios.spec.ts`) |
| A tampered v9 file injects bad changes, versions or packs | Strict v9 validation (D78) | ✅ tested (`version9.test.ts`) |
| Formula injection or private data through the comparison exports | Names are always written as text; privacy confirmation and audit entry before download | ✅ tested (`records.test.ts`, `scenarios.spec.ts`) |
| Unsaved scenario edits stay on screen after locking | Locking removes the page's working copy | ✅ tested (`scenarios.spec.ts`) |
| The new page contacting the network | No new dependencies; browser tests record every request and require none off the computer | ✅ tested (`scenarios.spec.ts`) |

### Phase 10 additions: pay, tax, retirement and the check tools
| Threat here | Control | Status |
|---|---|---|
| A hostile tax-year file: macros, formulas, zip bombs, huge files | The existing bounded readers (D61), a size limit, formulas refused and never run, every figure checked and previewed | ✅ tested (`years.test.ts`, `refusals.test.ts`) |
| Out-of-date or made-up tax figures taken as official | Every year shows its source, date and status; a missing year uses the latest earlier one and says so; a blank figure is never guessed (D79) | ✅ tested (`years.test.ts`, `announced-tax-year.test.ts`) |
| Tax identifiers stored by mistake | No field asks for a National Insurance number or tax reference, and the form says never to enter one | ✅ form wording; free text can't be fully checked |
| Estimates taken as advice | Each page says it is an estimate, lists what is left out, ranks nothing and gives no odds | ✅ on screen |
| A tampered v10 file injects bad pay, pension or tax records | Strict v10 validation (D84) | ✅ tested (`version10.test.ts`) |
| The app contacts the network | Every browser test blocks and reports requests off the computer (D85) | ✅ tested (all browser tests) |
| Another website uses the guided checks page to open programs or change answers | 127.0.0.1 only; Host, Origin and one-time code checked; a fixed list of things to open; strict CSP (D86) | ✅ tested (`guide-server.test.ts`) |
| The results file reveals the tester | User folder, user name and computer name are removed; the page asks for no figures or names | ✅ tested for the folder; the tester's own notes can't be checked |
| The browser keeps a copy of the passphrase | No password boxes, so Edge and Chrome have nothing to offer to save; form memory and spelling services are off for that box (D90) | ✅ tested (`first-windows-run.spec.ts`); to be confirmed by hand on Windows |
| Unsaved work lost when the Windows app closes | The shell asks the page first, without giving it any native access (D89) | ✅ tested (`app-shell.spec.ts`) and in the real shell on a Mac; to be confirmed on Windows |
| A zip carries private files to another computer | The zip holds only files git would track, and stops if it finds a workspace outside the test fixtures | ✅ stated rule; the contents were looked at |

## 4. Residual risks explained to the owner

- An offline app cannot protect an unlocked session, a compromised Windows account or malware on the device.
- Decrypted data sits in process memory while the app is unlocked.
- Exports and printed reports are outside the encryption boundary.
- A forgotten passphrase cannot be recovered.
- If the workspace is saved in a cloud-synced folder (OneDrive, iCloud), the encrypted file is synced. A web view can't see the folder path, so the app can't detect this; the security page explains it instead. If the Tauri file plugins are added (architecture D13), path-based detection becomes possible.
- While unlocked, the decrypted workspace and the master key are in memory. Lock and auto-lock drop them, but JavaScript can't guarantee the memory is overwritten immediately.

## 5. Evidence and where it lives

| Evidence | Location |
|---|---|
| Unit tests (money, dates, IDs, release, config, synthetic data, crypto, passphrase, workspace, storage, session) | `src/**/*.test.ts`, `tests/unit`, `tests/synthetic` |
| Format-compatibility fixtures | `tests/fixtures/workspace-v1.hfw` and `workspace-v2.hfw` (frozen, open via migration), `workspace-v3.hfw`, `tests/unit/workspace-fixture.test.ts` |
| CSV, ledger, import, duplicate and check tests | `src/lib/csv/csv.test.ts`, `src/lib/ledger/*.test.ts`, synthetic files from `tests/synthetic/csv-statements.ts` |
| PDF reading, OCR, layouts, report and version 3 tests | `src/lib/pdf/*.test.ts`, `src/lib/ledger/pdf-import.test.ts`, `src/lib/workspace/version3.test.ts`, synthetic PDFs from `tests/synthetic/pdf-statements.ts` and `pdf-writer.ts` |
| Browser tests (CSP enforcement, offline, storage, accessibility, workspace create/save/open/lock, statements/accounts/transactions) | `tests/e2e/shell.spec.ts`, `tests/e2e/workspace.spec.ts`, `tests/e2e/statements.spec.ts`, `tests/e2e/pdf-statements.spec.ts` |
| Offline static scan | `artifacts/offline-check.json` (each build) |
| Build fingerprint | `artifacts/build-manifest.json`, `artifacts/SHA256SUMS` |
| Dependency inventory and audit | `docs/security/dependency-inventory.md` |
| Windows 11 Edge and Chrome evidence | `docs/windows-validation.md` (to be completed on the target machine) |
