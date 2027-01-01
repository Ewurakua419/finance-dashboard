# Phase 7 report: assets, debts, net position and mortgages

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. Only the early library files of Phase 7 were committed with Phase 6 (`c08ea62`). The rest is uncommitted.
**Date:** 30/12/2026
**Scope (as you chose):**
- All of PRD §9 (holdings, values, net position, the three cash measures) and §10 (property, mortgages, amortisation, options and stress tests).
- The valuation workbook: export, blank template and re-import with a preview and undo.
- One "money set aside" record. The Phase 6 cover reserves became these records.
- Investments: account value plus a split by kind by default; individual lines are optional.

## What Phase 7 delivers

A new **Assets & debts** page (in the menu after Cash flow) with five tabs, each with its own address.

- **Position (`#position`, §9.3–9.4).** Choose any date.
  - **What you see:** each asset and debt with its value, the date of that value, how it was checked, and where it came from. Old values are marked "older than usual".
  - **Totals:** total assets, total liabilities and **net worth**.
  - **Missing values.** A holding with no value shows **Missing**. It is named under "left out", with the reason, and net worth is marked **partial**. It is never counted as zero. A holding in another currency with no exchange rate is treated the same way.
  - **Three cash measures:** accessible cash, set aside, and uncommitted. If more is set aside than you hold, you see a **shortfall**, never a negative figure.
  - **Property equity and loan-to-value.** These read "can't confirm" if a value is missing, or if you haven't said whether there is a mortgage.
  - **Change between two dates**, with the reason. A first recorded value is listed separately; it isn't counted as a gain.
- **Assets and debts (`#holdings`, §9.1–9.2).**
  - **Statement accounts** count automatically from their statements. **Add details** records owners, access, rates or loan terms.
  - **Add** an asset, a debt, or a property with one or more mortgages. A property is never assumed to be mortgage-free; you tick it.
  - **Update value** adds a new dated value with its source.
  - **History** keeps every value. **Correct** adds a correction; the original stays, marked "Corrected".
  - **Rates** for savings. **Investment lines** (optional): their total becomes the account's value on that date.
  - **Remove** asks first and can be undone.
- **Money set aside (`#set-aside`, §9.3).** Record the amount, what it's for, its kind (goal, bill or obligation, your own reserve, other), the account it's in (or any accessible account), the date from, and an optional release date. **Used**, **Release** and **Set aside again** keep their dates, so past positions stay right. Essential cover on the Cash flow page deducts the same records.
- **Mortgages and loans (`#mortgages`, §10).**
  - **Terms.** Instalment, payment day, end date, repayment type (including part and part), interest method, overpayment allowance and early repayment charge.
  - **Payment link.** Regular payments you confirmed that look like the instalment are suggested, with the evidence. Nothing is linked until you accept one. Linked bank payments pay the loan; they are never counted as a second expense.
  - **Interest rates.** Dated periods, marked as from the lender or as your assumption. An unknown future rate stays blank, and the schedule **stops** there rather than guess.
  - **Changes.** Overpayments, payment holidays, new monthly payments, and fees paid or added to the balance.
  - **Schedule.** By year or month by month, for the next two years or the whole term. Each payment is marked as seen in statements, assumed, a holiday or projected, and figures after today are estimates. It flags when the payment doesn't cover the interest, and what is still owed at the end on an interest-only part. A later balance from your lender re-anchors the schedule, and the difference is explained.
  - **Compare options.** The same money goes through keep the plan, pay extra each month, pay a lump sum, refinance or renew, and invest instead. For each you see interest, charges and fees, payoff date, **net at the end** and the cash left today. Returns are your assumption. This is a comparison, not advice.
  - **What if rates rise or income falls?** A rate rise from the next rate change, with an optional budget check. A shortfall shows free, independent help (MoneyHelper, StepChange, Citizens Advice).
- **Valuation workbook (`#workbook`, §9.5).**
  - **Export my valuations.** A privacy warning comes first. The .xlsx has these sheets: Instructions, Summary, Assets, Liabilities, Valuation history, Interest rates, Money set aside, Mortgage schedule and Lists.
  - **Formulas.** The Summary totals, equity and loan-to-value are real Excel formulas next to the app's own figure, so you can check them. The mortgage schedule's interest and closing balances are formulas too.
  - **Cells.** Yellow cells are for you to fill in; grey cells are worked out. Drop-downs list the allowed values.
  - **Blank template.** The same layout, with no data.
  - **Import.** You see a preview of every row first: new, changed, unchanged, needs a decision, or can't import. Each problem names its sheet, row and column.
  - **When a row needs a decision.** If something changed in the app after the export, or a different value already exists on that date, the row needs a decision and is skipped. It never silently overwrites.
  - **Applying it.** **Import these changes** applies everything as one step, which **Undo** reverses.
- **Overview** now shows net worth, accessible cash, set aside and uncommitted cash (or a shortfall), with links to the tabs.

## Evidence

| Check | Result |
|---|---|
| `npm run verify`: typecheck, lint, unit tests, 4 time zones, build, browser tests | PASS |
| Unit tests | 1,028 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer), in each of 4 time zones. 99 new for Phase 7: 20 amortisation, 15 holdings and position, 10 workbook, 14 edge cases, 40 data version 7; plus v7 fixture tests |
| Coverage (`src/lib`) | 97.5% statements, 90.6% branches, 98.4% functions, 99.0% lines (thresholds 95/90/95/95). The weakest branch figures are in the XLSX reader (82.7%), options (87.4%) and the workbook (88.2%) |
| Browser tests against the exact build | 64 passed. 4 are new in `holdings.spec.ts` (holdings and corrections with undo; money set aside and shortfall; mortgage rates, schedule, comparison and stress; workbook export, re-import, template, damaged file and filled-template import with undo). The menu order and narrow-screen checks now include Assets & debts. Each test checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `2ca668a31ee1138cb337ff365565ebcc6a45267a50a9a06d03adbe39cf1d91e2` (266 files) |
| Offline check | Passed: 75 files scanned; 59 inert URL strings, no remote resources |
| `npm audit` | 0 findings. No new dependencies (the XLSX reader is written for the app) |

### Acceptance tests covered (PRD §9–§10)

| Requirement | Where |
|---|---|
| R9-D mortgage fixture (£250k at 4%, £1,500 on day 31): interest, principal and balances to the penny for three months; equity follows | `amortise.test.ts` |
| Annuity payment (£200k, 4.5%, 300 months = £1,111.66) | `amortise.test.ts` |
| §9.3 cash example: accessible £25,000 − set aside £18,000 = £7,000 uncommitted; then a £3,000 shortfall | `holdings.test.ts`, e2e |
| Missing values are never zero; partial net worth; FX exclusions | `holdings.test.ts`, `edges.test.ts`, e2e |
| Corrections keep the original; the history shows both | `holdings.test.ts`, e2e |
| Payments seen in statements, the grace window, re-anchoring, holidays, fees, interest-only and mixed loans, daily interest, unknown rates stop | `amortise.test.ts`, `edges.test.ts` |
| A rate change recalculates a recorded payment (labelled as an estimate) | `edges.test.ts` |
| Five-way comparison with early repayment charges and allowance; stress test with signpost | `amortise.test.ts`, e2e |
| Workbook: export structure and formulas; round trip is unchanged; edits, conflicts, errors and refusals; blank template; reader safety (zip bomb, encryption, tampering, size, rows); writer safety | `workbook.test.ts`, `edges.test.ts`, e2e |
| Format compatibility: v1–v6 open through migration; reserves become earmarks; the v7 fixture holds every Phase 7 record; damaged v7 files are refused | `version7.test.ts` (40), `workspace-fixture.test.ts` |

## Bugs found and fixed while testing

1. **A payment made a few days late fell into the next month.** A payment on 2 March for a 28 February due date counted against March, so February looked missed. Each due date now takes payments made up to 7 days after it.
2. **Refinancing was a month out and ignored an added fee.** The new term now ends on the right payment date, and a fee added to the loan is included in the new payment.
3. **Pennies were left at the end of a term** from rounding. The final payment now clears them.
4. **A stress test with a fixed instalment showed no change.** A recorded payment is now recalculated when the rate changes, and labelled as an estimate until your lender confirms it.
5. **Change between dates didn't explain a first valuation.** A holding valued for the first time is now named separately, not shown as a gain.
6. **Workbook import:**
   - Importing the same file twice added duplicate money-set-aside records. Duplicates now need a decision.
   - Re-importing a correction showed a conflict. It now shows "unchanged".
   - One bad rate row could hide another row's result. Each row now reports separately.
   - A blank cached formula value was refused. It is now read as empty.
7. **Found while making the screenshot walkthrough (after the first review):**
   - **Loans ending early in the month kept one payment too many.** A mortgage ending on the 1st with payments on the 28th counted a payment in its final month that never comes. A recalculated payment then left about one month's payment (£1,382 in the walkthrough) owed after the last payment. Only payment dates on or before the end date are now counted, and a test reproduces the case.
   - **"Cash left" in the option comparison ignored the lump sum.** Paying in (or investing) £10,000 showed the same cash as doing nothing. The lump sum now comes off, and the column is renamed "Uncommitted cash left". "First payment" for paying extra each month now includes the extra.
   - **The whole-term schedule stopped exactly on the end date,** which hid a balance still owed at the end. It now runs one month past the end date, so that balance is reported.
   - **The stress test showed the free-help message twice.** It now appears once.

## Things you should know

- **Estimates are always marked.** A mortgage balance between lender statements is an estimate from your terms and payments, anchored on the latest figure you entered. Your lender's statement is the authority.
- **Nothing is assumed.** No mortgage is assumed absent, no unknown rate is guessed, and a missing value is never zero.
- **Money set aside lowers uncommitted cash and cover, never net worth.**
- **The workbook is not encrypted.** Keep it somewhere private. Account numbers are shown only as the last four digits.
- **Formulas in the workbook are for checking.** The app never runs a formula from a file. A formula typed into a yellow cell is refused with its location.

## Limitations

- Holdings without statements (pensions, investments, property) are only as current as the last value you entered.
- The daily interest method uses actual days ÷ 365. Lenders who use 360 days or other conventions will differ slightly.
- Options and stress tests use your assumptions. They don't model tax, inflation or changes in house prices.
- The workbook export has been checked against the Excel file format and in the app's own reader. Opening it in real Excel 2016 is Windows check 85.
- Investment lines are one set per date. There is no price feed (the app is offline).

## Windows steps for you

Run checks 77–90 in `docs/windows-validation.md` on Windows 11 in Edge and Chrome:
- use made-up figures for checks 77–89, including opening the exported workbook in Excel 2016 (check 85);
- use your own figures, locally, for check 90, and record only what it asks for.

Also open a workspace saved by the Phase 6 build that has money set aside, to confirm the upgrade (check 88).

## Next

Phase 8: goals and scenarios. These build on uncommitted cash, net worth and the mortgage engine.
