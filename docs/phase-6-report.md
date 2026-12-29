# Phase 6 report: cash flow and resilience

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. None of Phase 6 is committed yet.
**Date:** 28/12/2026
**Scope (as you chose):**
- All of PRD §8, with essential cover worked out from statement balances.
- Regular payments are detected and you confirm them.
- For "normal" figures you choose the months and the method each time; there is no default.
- Debt payments use your splits, otherwise they count as "split unknown".

## What Phase 6 delivers

A new **Cash flow** page (in the menu after Income & spending) with five tabs, each with its own address (`#use`, `#cash`, `#regular`, `#patterns`, `#cover`).

- **Use of income (§8.1–8.3).** What income was used for, for any period you choose:
  - spending (by group);
  - required debt repayments;
  - **cash available to allocate**;
  - saved, invested (pension included) and extra debt repayments;
  - **cash left after allocations**;
  - invested share and saved-and-invested share of income.

  Two more pieces:
  - **Monthly cards** use only months where every account has a statement, and the same months for every figure. Months are listed as included, partial, missing statements or no transactions. Figures are marked *provisional* while decisions in those months are still open.
  - **The bridge** explains, line by line, why the change in your bank balances differs from cash left: timing, card repayments, loan movements, money received, withdrawals, cash, unclassified, unresolved and moves between your own accounts. Bank change = cash left + the lines, exactly.

  **Export CSV** follows the same privacy rules as the other exports.
- **Cash in & out.** Per account: opening and closing balance (from the statement, or rebuilt from rows, or "not available"), money in and out, and any discrepancy. Current, savings, borrowing and investment accounts are grouped separately. Tick the accounts in your view; moves between them are shown, then removed from the combined totals.
- **Regular payments (§8.4).**
  - **Finding them.** The app finds payments to the same payee at a steady rhythm (weekly to yearly). Two subscriptions to one payee at different amounts are kept apart.
  - **Your decision.** You **confirm** (name, frequency, amount range, essential), mark **not regular**, **stop following**, merge another payee wording into a confirmed one with **Same as…**, or **forget** your decision.
  - **Flags.** New, amount changed (beyond your threshold, 10% by default), expected date passed, possibly ended.
  - **Dates after your last statement.** These are "not covered yet", never "missed".
  - **Next 60 days.** The list of upcoming payments is labelled as estimates.
- **Spending patterns (§8.5).**
  - **Types.** Each spending row is routine, predictable irregular or exceptional. Your tag wins, then your payee tags, then regular payments, then history. Anything else stays "not typed yet" and is shown separately.
  - **No figures until you choose.** Nothing "normal" appears until you choose the months (last 3, 6 or 12 complete months) and the method (median or mean).
  - **What you get then:** a normal month (needs at least 3 complete months), the monthly allowance for predictable irregular costs, and **normalised capacity**, labelled as a planning figure.
- **Essential cover (§8.6).** How many months accessible cash would cover a month of essentials, to one decimal place.
  - **What counts as cash.** Only current and savings accounts, at the latest statement closing balance whose numbers agree. Cards, loans, investments, pensions and unconfirmed balances are listed with the reason they don't count.
  - **Your adjustments.** You can untick an account that isn't available now and record money set aside (deducted once). You can also enter your own monthly amount instead of history.
  - **If something is missing.** The answer says "Not available — …" and why.
  - **What if?** Income lower by x% and essentials higher by y%.
- **Overview** shows the monthly cash-flow cards and links to Cash flow and Essential cover. The Overview shows no cover figure, because cover needs your choice of method.

## Evidence

| Check | Result |
|---|---|
| `npm run verify`: typecheck, lint, unit tests, 4 time zones, build, browser tests | PASS |
| Unit tests | 930 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer); 118 new for Phase 6: 39 flow roles, sums and bridge lines; 16 use of income, bridge, cash view, monthly and export; 29 regular payments, patterns and cover; 32 data version 6; plus fixture tests. 884 of them also passed in each of 4 time zones in `verify`, before the last 46 edge-case tests were added |
| Coverage (`src/lib`) | 97.4% statements, 90.8% branches, 98.0% functions, 99.0% lines (thresholds 95/90/95/95). The cash-flow library alone: 97.7 / 90.5 / 98.1 / 99.3 |
| Browser tests against the exact build | 60 passed (4 new in `cashflow.spec.ts`, and the menu order and narrow-screen checks now include Cash flow). Each checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `97b2fb58a01e1761b9dbeb2f48f28ed4ef8e6d5eb61bb3af1512263598fa2a12` (257 files) |
| Offline check | Passed: 66 files scanned; 59 inert URL strings, no remote resources |
| `npm audit` | 0 findings. No new dependencies |
| Lint | 0 errors, 0 warnings (6 old warnings also cleared) |

### Acceptance tests covered (PRD §8)

| Requirement | Where |
|---|---|
| §8.2 worked example: income 12,000, net spending 1,500, capacity 9,800, cash left 5,300, invested share 25.0% | `use-of-income.test.ts` |
| Bank change = cash left + bridge lines, exactly, for every range and account view | `use-of-income.test.ts`, e2e |
| §8.3 monthly basis from complete months only, the same months for every figure | `use-of-income.test.ts`, e2e |
| §8.4 detection, confirmation, merge, flags, "not covered yet" and estimates | `resilience.test.ts`, e2e |
| §8.5 typing precedence, no default method, normal month, allowance and normalised capacity | `resilience.test.ts`, e2e |
| §8.6 cover from reconciled balances, exclusions, reserves, own amount, "Not available" reasons and scenario | `resilience.test.ts`, e2e |
| Format compatibility: v1–v5 open through migration; the v6 fixture holds series, tags and cover settings; damaged v6 files are refused | `version6.test.ts`, `workspace-fixture.test.ts` |

## Bugs found and fixed while testing

1. **Two subscriptions to one payee looked like one fortnightly payment.** Monthly payments on the 2nd and the 17th merged into a single "fortnightly" series. Detection now keeps amount bands apart when each band is regular on its own.
2. **A rule's form re-checked itself on every keystroke** (an old Phase 5 lint warning in the category dialog). The draft is now worked out only when its inputs change.

## Things you should know

- **Nothing is invented.** If income is zero, statements are missing, or a balance isn't confirmed, a figure says "Not available" and why. It never shows a guess, an infinity or a zero.
- **Cash left is not your bank balance.** The bridge shows the difference. For example, card spending counts when you spend, but the bank pays the card later.
- **Unsplit mortgage and loan payments** count in full as required debt ("split unknown") until you split interest from principal.
- **Regular payments never change your categories or your statements.** They only predict, and predictions are labelled.
- **Every normal figure and every cover figure from history** uses the months and method you chose on screen. Nothing is remembered as a default.

## Limitations

- Cover uses statement balances, not live balances or holdings; holdings (§9) are a later phase.
- Detection needs three payments at a steady rhythm (two for yearly ones). A new subscription appears only after that.
- Weekly or fortnightly pay that shifts around bank holidays may show as "uncertain" until you confirm it.
- Scenarios change only income and essential spending. They don't model interest-rate changes or new debts.
- The cash-flow export is CSV only.

## Windows steps for you

Run checks 67–76 in `docs/windows-validation.md` on Windows 11 in Edge and Chrome:
- use made-up files for checks 67–75;
- use your own statements, locally, for check 76, and record only the figures it asks for.

Also open a workspace saved by the Phase 5 build, to confirm the upgrade (check 74).

## Next

Phase 7: goals, holdings and scenarios (PRD §9 onwards). These build on cash available to allocate and essential cover.
