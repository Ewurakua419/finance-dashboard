# Phase 4 report: reconciliation, matching between accounts, and the reconciliation report

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. Most of Phase 4 is in commit `70512e0`; the later fixes, tests and these documents are not committed yet.
**Date:** 28/12/2026

## What Phase 4 delivers

Money is counted once. When you pay a card from your bank, or move money between your own accounts, the app recognises both sides and counts them as one movement, not as spending or income.

- **How each row counts (treatments).** Every transaction is now one of:
  - spending, fees and interest, card cash withdrawal, refund, income, or other money in/out (categories come in Phase 5);
  - a movement between your accounts: transfer, card repayment, loan repayment, savings contribution or savings withdrawal.

  Card credits are payments or refunds, never income. On **Transactions**, a new **Counts as** column shows each row's treatment and why ("Automatic", "Matched between your accounts", "Set by you", "Other side not found yet"). You can change it for one row or for all selected rows, and filter by it.
- **Matching between your accounts (as you chose).** A payment is linked automatically only when the evidence is strong:
  - the exact amount, within 3 days before to 7 days after the debit;
  - the paying row names the other account or card;
  - the receiving row says it is a payment, or both carry the same reference, or it is the scheduled card repayment;
  - and it is the only such candidate for both rows.

  Equal-amount candidates are never chosen for you: they become **suggestions**. You are told about every automatic match ("1 payment matched automatically… counted once, as card repayment") and can **keep it**, undo it (**Not a match**) or **Choose a different match**. "Not a match" is remembered. You can also link rows yourself, including a payment in parts, from **Transactions → Link as one payment between my accounts**.
- **One side only.** A card payment whose bank side isn't imported yet (or the reverse) is held apart as "Other side not found yet". It is counted neither as spending nor as income, and the Overview says how many there are.
- **Different currencies (as you chose).** On **Reconciliation → Exchange rates** you enter your own rates. A pair in two currencies within 3% at your rate is suggested, never linked automatically.
- **Statement reconciliation (PRD §7).** **Reconciliation → Statement reconciliation** lists, by default, the statements that need attention. For each statement it shows:
  - credits and debits checked separately (extracted − reported) and never netted;
  - the closing balance check in its own column;
  - running balances, with each point where they stop following;
  - the gap or overlap with the previous statement;
  - **where the difference is**: the rows that explain it (a missing row, a row read with the wrong sign, a repeated line, a decimal slip, unreadable rows), or "not identified".

  Filters: account, status, issue, currency and dates. A statement that changed can be swapped for a **corrected file**, keeping your choices and matches.
- **Comments.** The Accounts and Statements tables gain a Comments column:
  - "All statements available from 1 March 2025 to 28 February 2026";
  - "No statement for 1–31 January 2026";
  - "No statement since 1 March 2026";
  - "Statement available; extracted credits differ by £50.00 (less read than reported)";
  - "2 statements need reconciliation — View details".
- **The report (as you chose: screen, CSV, Excel and PDF).** **Export XLSX / PDF / CSV** writes `StatementReconciliation_YYYY-MM-DD`:
  - one row per statement, 33 columns, the same in every format;
  - the Excel file has three sheets (statements, counts, where the differences are), with a frozen header, filters, real numbers and dates, and no formulas;
  - the PDF has a summary, the statement table and the details, with page numbers.

  Account numbers are cut to their last four digits. Every export first warns that the file is not encrypted, and is recorded in the audit log.
- **Card repayments (I-3, the rest).** **Reconciliation → Card repayments** shows each scheduled repayment as pending, paid, paid a different amount (and by how much), not found (saying which statement is missing) or repeated. Pending repayments appear on the Overview as a commitment, without adding the minimum payment.
- **Overview: Household money.** By period, per currency:
  - spending, refunds, fees and interest, income, other money in and out;
  - money moved between your accounts (with card repayments shown separately);
  - rows whose other side is missing;
  - statement gaps for the period;
  - repayments still to come;
  - each account's money in and out, by transaction date or posting date.
- **Data version 4.** Phase 3 files upgrade automatically, with nothing matched during the upgrade. Then save them to a new file, as with every upgrade.

## Evidence

| Check | Result |
|---|---|
| `npm run verify`: typecheck, lint, unit tests, 4 time zones, build, browser tests | PASS |
| Unit tests | 701 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer), in each of 4 time zones; 128 new for Phase 4 |
| Coverage (`src/lib`) | 97.1% statements, 90.1% branches, 98.3% functions, 98.7% lines (thresholds 95/90/95/95) |
| Browser tests against the exact build | 53 passed. Each new test checks that no request left the computer, exports included, 4 new for Phase 4 |
| Reproducible build | Two builds, same fingerprint `bbf306a14b253fdc33aed4c4885c42a5b34aa2ba6877493453d6b7b1226ffb11` (248 files) |
| Offline check | Passed: 57 files scanned; 59 inert URL strings, no remote resources |
| `npm audit` | 0 findings. No new dependencies: the Excel, zip and PDF writers are part of the app |
| Excel file read by an independent reader | openpyxl and Python's zip/XML parsers (in a scratch folder, not part of the app) read all 3 sheets, the numbers and dates, the frozen pane and the filter |

### Acceptance tests covered (PRD Appendix B)

| Test | Where |
|---|---|
| I-4: £500 of card purchases and a £500 Lloyds repayment give exactly £500 spending and no extra income. Also: partial and multiple payments, refunds, the other side arriving later, an unrelated debit of the same amount, household transfers, savings, giving to family, and mixed currencies | `matching.test.ts` (24 tests), `treatment.test.ts`, `edges.test.ts`, `reconciliation.spec.ts` |
| I-3 (the rest): the scheduled repayment forecast without the minimum payment, matched to the actual payment, the expectation cleared or adjusted; every status worded | `repayments.test.ts` (8 tests) |
| §7.1 the PRD's £50 example: two failed checks even though the closing balance agrees, never netted | `statements.test.ts` |
| §7.2 report: one record per statement, the same data in CSV, XLSX and PDF, no full account numbers | `report.test.ts`, `exceptions.test.ts`, e2e downloads |
| §7.3 localisation and correction: rows located, possible causes, replace with a corrected file | `statements.test.ts`, `exceptions.test.ts`, `replace.test.ts` |
| §4.3 coverage and dates: gaps, staleness, overlaps, posting-date basis, accounts opened or closed during a period | `statements.test.ts`, `edges.test.ts` |
| Format compatibility: v1, v2 and v3 fixtures still open; the new v4 fixture holds a confirmed match, an owner's choice, a dismissed pair and a rate | `workspace-fixture.test.ts` |

## Bugs found and fixed while testing

1. **A corrected file for another account could replace a statement.** Choosing "Replace with a corrected file" with a file for a different account moved its rows into the first account. The account number in the new file now has to be this account's, or the replacement is refused with the reason.
2. **A statement with no printed dates could hide a gap.** Its start was taken from the end of the previous statement, so it appeared to cover a month it didn't. That inference is now used only when the statement prints its end (card statements); otherwise the dates of its own rows are used.
3. **Links you made across currencies said "close at an exchange rate you entered" even with no rate.** That reason is now given only when a rate you entered really brings the amounts within 3%.
4. **The PDF report printed "?" for the minus sign** in "extracted − reported", because the standard PDF fonts have no minus sign. Characters they lack are now printed as their nearest look-alike (− as -, Ł as L), and the missing Š, Œ, Ž and similar letters were added.
5. **"Linked as one payment…" was shown as a red error** on Transactions. Successes now show as a normal status message.
6. **Small wording:** "1 more gaps" → "1 more gap". "Account: no account yet: Choose the account.." no longer has two full stops.
7. Earlier in the phase:
   - Money from an account outside the household was being treated as unresolved; it is now ordinary money in.
   - A paid-different repayment wasn't noticed when the bank debit had a different amount; it now is.
   - The build's offline check now allows exactly the Office Open XML namespace names that the Excel file needs. They are identifiers, never fetched.

## Things you should know

- **New binary file:** `tests/fixtures/workspace-v4.hfw` (synthetic, already in `70512e0`). `workspace-v3.hfw` is unchanged and now frozen.
- **Two earlier browser tests changed on purpose.** The keyboard-navigation test now expects the new **Reconciliation** link in the menu. The Statements table keeps its Status column and gains Comments.
- **No new dependencies, no CSP change.** Exports download through a blob link, as the template download already did.
- **The offline check (`scripts/check-offline.mjs`)** allows three more inert patterns: the Office Open XML namespaces, Dublin Core and XML Schema-instance. Each pattern is exact.

## Limitations

- **Not yet tried on your real statements.** Whether your real Lloyds → HSBC card payments are matched automatically depends on their wording. If one isn't, it shows as a suggestion or as "Other side not found yet", never as spending. Windows check 56 records which.
- **Categories, giving rules and budgets are Phase 5** (as you chose). Until then, ordinary bank money in and out is shown as "other money in / out".
- **Exchange rates are your own.** The app never fetches rates and never links across currencies by itself.
- **Exports are not encrypted.** This is by design (PRD §2.3): the warning says so each time.

## Windows steps for you

1. On Windows: `npm run setup`, `npm run build`, then `npm run serve:out`. Open `http://127.0.0.1:4173` in **Edge** and **Chrome**, and also build the Tauri app.
2. Run the **Phase 4 checks 46–55** in `docs/windows-validation.md` with invented files, including the network-off check.
3. Run **check 56** with a month of your real Lloyds and HSBC statements, locally only. Record outcomes, not figures.

## Next

Phase 5: categories, giving rules and budgets (I-4A), building on the treatments added here. I'll wait for your review before starting.
