# Phase 3 report: PDF statements, scanned pages and card summaries

**Status:** test build, made-up data only. Not committed: the owner reviews and commits.
**Date:** 27/12/2026

## What Phase 3 delivers

PDF statements now import through the same pipeline as CSV: the same account matching, duplicate protection, checks and ledger.

- **Reading PDFs on this computer.** The app uses pdf.js 6.5.438 and loads it from its own files only when a PDF is chosen. Nothing is sent anywhere, including to any AI service. Up to 30 MB and 100 pages a file.
- **Scanned statements.** Pages without a text layer are read with local text recognition (tesseract.js, English, WebAssembly in a worker loaded from the app). You see "Recognising text on scanned page 1 of 3 (on this computer)", a **Scanned** badge and the average confidence. Amounts recognised with low confidence are refused with a reason, never guessed. Up to 30 scanned pages a file; the engine stops after a minute idle.
- **Password-protected PDFs.** The app asks for the password, says plainly when it is wrong, and uses it for that one read. It is never stored.
- **Reading by meaning, not by bank.** The transaction table is found from its column headings, in any order and over one or two lines. Wrapped descriptions are joined, whether the amount is on the first or the last line. Dates carried down from the row above are filled in. Brought/carried-forward and total rows are kept as evidence, never as transactions. Lloyds-, HSBC- and Nationwide-style layouts, other banks, decimal commas and euros all read automatically.
- **All summary fields, with their printed labels** (as you chose). For bank accounts: period, opening and closing balance (including "Balance on <date>"), and money in and out. For cards: statement date, previous balance, debits, credits, new balance, transaction balance, minimum payment, due date, credit limit, available credit and each APR. Two different values for one field are shown as a conflict, not picked between. **Details** lists them all with the page they came from.
- **Card repayment notices.** "We will collect your Direct Debit of £x (full balance / minimum / fixed amount) from your account ending 9911 on …" is kept as an **expected repayment** on the statement. It is never a transaction. Matching it to the actual debit is Phase 4.
- **Years are never guessed.** Dates without a year are placed only from the statement's own period or statement date, so December/January cross correctly and "Cardholder since 2011" is ignored. A statement with no year evidence at all is explained plainly.
- **Credit cards** become credit-card accounts in the amount-owed convention: purchases are money out, payments money in, and a CR balance is a credit.
- **Generic reader plus correction screen** (as you chose). If the headings aren't recognised, **Match columns** shows the column bands with suggested roles and the suggested heading row, with a live trial ("8 transactions read"). The layout is saved in the workspace and recognised next time, whether by its heading or, for statements without one, by its bank. **Statements & accounts → Saved statement layouts** lists and removes them. In review mode, **Change column matching** re-reads a PDF waiting in the upload list with corrected columns.
- **Redacted layout report** (as you chose). For any PDF, **Layout report** shows exactly what would be shared: positions and the reader's findings, with every digit turned into 9 and every uncommon word into X's. The file name is left out. You read it and save it to your computer; you decide whether to send it.
- **Remembered account numbers.** When you file a statement under an account, by choosing it at import or moving it later, its number is remembered for that account ("also recognises ••7777"). The next statement with that number goes straight there ("Matched by an account number you confirmed for this account earlier."). A number that belongs to another account is never taken over, and the product name is never used to match.
- **Data version 3.** Phase 2 files upgrade automatically and must then be saved to a new file, as with every upgrade.

## Evidence

| Check | Result |
|---|---|
| `npm run verify`: typecheck, lint, unit tests, 4 time zones, build, browser tests | PASS |
| Unit tests | 573 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer); 217 new for Phase 3 |
| Coverage (`src/lib`) | 96.8% statements, 90.3% branches, 98.5% functions, 98.5% lines (thresholds 95/90/95/95) |
| Browser tests against the exact build | 49 passed, 6 new for Phase 3. Each new test checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `474928f2823db220f0c36fd4c5a8e1bdf3bb474b631e38ef601f56ce2580e299` (243 files, the vendored PDF reader included) |
| Offline check | Passed: 52 files scanned; 45 inert URL strings (licence text, XML namespaces, disabled CDN defaults), no remote resources |
| `npm audit` | 0 findings |

### Acceptance tests covered (PRD Appendix B)

| Test | Where |
|---|---|
| I-2: 32 mixed PDFs, 6 accounts, 16 months back to March 2025, two accounts at the same bank, another bank, an unknown bank (EUR), a card; no duplicates or misassignment; bulk move and delete | `pdf-import.test.ts` "I-2…" (two tests) |
| I-2A: Lloyds-style summaries; a printed closing balance that disagrees (difference shown, both figures kept, no balancing row); overdrafts; missing summary; other labels and layouts; saved mapping; other files unaffected | `statement.test.ts`, `pdf-import.test.ts` "I-2A…", `pdf-statements.spec.ts` |
| I-3: (a) the full card summary without running balances, (b) a missing summary, (c) totals that disagree, (d) a CR credit balance and another issuer's wording and signs; multi-page; December/January years and the 2011 trap; statement date vs due date; repayment notice as an expectation; scanned, password, damaged and unsupported files; duplicate and overlapping PDF/CSV | `statement.test.ts` "credit-card statements (I-3)", `pdf-import.test.ts`, `engine.test.ts`, `reader-edges.test.ts`, `pdf-statements.spec.ts` |

Not yet covered, by design: I-3's forecasting, matching the scheduled debit to the actual payment, and historical card charts are Phase 4 and later. The expected repayment they need is now recorded.

All PDFs are SYNTHETIC. `tests/synthetic/pdf-writer.ts` writes real PDFs (fonts, right-aligned text, rotated margin text, image-only pages, AES-256 encryption). `pdf-statements.ts` composes Lloyds-, HSBC-, Nationwide-, euro-, card-, second-issuer- and unfamiliar-heading layouts with fake `9999xxxx` numbers. Scanned pages are drawn as images and read back through the real recognition engine.

## Bugs found and fixed while testing

1. **A full account number could be stored in a field label.** "Account no: 99990077 Statement period" was kept as the period's label. Labels now come from the date's own cell, and any run of six or more digits is removed from every stored label.
2. **Choosing an account at import didn't remember its number.** Only moving a statement later did. Both now count as your confirmation (PRD §4.1).
3. **Unknown headings made the correction screen fail to save.** It defaulted to "There is no heading row", and the bank wasn't recognised either, so saving was refused. The line above the first transaction is now suggested as the heading when its words are unknown.
4. **A card statement with no year anywhere offered "Match columns".** Matching columns can't supply a year, so the app now says why the file can't be placed.
5. **HSBC's "CR" type code stayed in descriptions.** It is now read as the type code when the row is money in (and DR when money out), so it never strips a name.
6. **Another issuer's card wording wasn't recognised as a card** ("Minimum to pay", "Card ending in", "Statement balance"). These were added to the vocabulary.
7. **The layout report redacted its own explanations** ("line", "year", "amount"). Those words are kept now, so the reasons stay readable.
8. Earlier in the phase:
   - Text recognition read "(£)" as "(8)" and lost a column.
   - Merged heading cells weren't split.
   - A direct-debit sentence's "account ending 9911" was taken as the card's own number.
   - Headerless saved layouts could loop.
   - The running-balance check broke on banks that print one balance a day; it now follows the printed balances in date order.

## Things you should know

- **Nothing is committed.** New binary file to commit: `tests/fixtures/workspace-v3.hfw`. `workspace-v2.hfw` is unchanged and now frozen.
- **Two Phase 2 browser tests changed on purpose.**
  - The CSP test now compares whole tokens: `'wasm-unsafe-eval'` contains the text "unsafe-eval", but it only allows WebAssembly, which text recognition needs. String `eval` is still blocked and tested.
  - "A PDF is explained, not imported" became "an unreadable PDF is explained…".
- **The CSP changed in two ways:** `'wasm-unsafe-eval'` was added to `script-src`, and `worker-src` is now `'self'` only (blob: workers removed). The same policy is in `tauri.conf.json`.
- **The app is about 21 MB bigger.** pdf.js and the recognition engine and English model are copied into `out/vendor/` at build time from the pinned packages, with a SHA-256 manifest. `public/vendor/` is generated and gitignored.
- **New dependencies**, all pinned exactly:
  - `pdfjs-dist` 6.5.438 (Apache-2.0), newer than the fix for CVE-2026-16633;
  - `tesseract.js` 7.0.0 and `tesseract.js-core` 7.0.0 (Apache-2.0);
  - `@tesseract.js-data/eng` 1.0.0 (MIT);
  - dev only: `@napi-rs/canvas` 1.2.1 (MIT), used to draw scanned pages in tests.
- **Unit test timeout raised to 30 s.** Tests that run real pdf.js went past Vitest's 5 s default when the machine was busy. A hang still fails.
- **`npm run synthetic:pdfs`** writes 12 synthetic PDFs for the Windows checks.

## Limitations

- **Not yet tried on your real statements.** Lloyds, HSBC current and HSBC card PDFs are read from the layouts described publicly and from the synthetic copies. Only you can confirm them (Windows checks 43–45). If something misreads, the layout report lets you show me the layout safely.
- **Text recognition is English only and needs a reasonable scan.** On this Mac it takes about 5 seconds a page. Faint, skewed or handwritten pages give low confidence, and those amounts are refused rather than guessed.
- **One currency per statement.** A foreign-currency line on a card ("USD 5.70 @ 1.2667") is kept in the description; the amount used is the one in pounds.
- **Overlap matching between a bank's PDF and its CSV** still compares date, amount and description, as in Phase 2. It works when they word descriptions the same way. If your real files word them differently, tell me (in words) and I'll add matching on posting date or reference.
- **No reconciliation view yet** (Phase 4): coverage, gaps, matching expected repayments to actual payments, and transfers between accounts.

## Windows steps for you

1. On Windows: `npm run setup`, `npm run build`, `npm run synthetic:pdfs`, then `npm run serve:out`. Open `http://127.0.0.1:4173` in **Edge** and in **Chrome**, and also build the Tauri app.
2. Run the **Phase 3 checks 29–42** in `docs/windows-validation.md` with the synthetic PDFs, including the network-off check.
3. Run **checks 43–45** with your real Lloyds and HSBC PDFs, locally only. Record outcomes, not figures. For anything that misreads, send me the layout report only if you are happy with what it shows; otherwise describe the problem in words.

## Next

Phase 4: reconciliation. It covers statement coverage and gaps, transfers between household accounts, card payments matched to their bank debits, and expected repayments cleared by the actual payment without double counting (I-3's remaining part and I-4). I'll wait for your review before starting.
