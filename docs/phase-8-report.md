# Phase 8 report: goals, plans and the forward cash flow

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. All of Phase 8 is uncommitted.
**Date:** 01/01/2027
**Scope (as you chose):**
- The planning core: children's goals and milestones (PRD §11.6), household inflation (§11.2), the forward cash flow (§11.1) and savings projections (§11.5). Scenarios (§12) and assumption packs (§13) are Phase 9.
- You decide how much of a shared pot goes to each goal.
- A child is a new record that can be linked to someone in Giving & support.
- The forecast has two options: the recommended one, or only what you enter.

## What Phase 8 delivers

A new **Goals & plans** page (in the menu after Assets & debts) with five tabs, each with its own address.

- **Children and goals (`#goals`).**
  - **Plan a goal step by step** records the child, the goal and its dated costs in one form. Each can also be added separately.
  - **Each goal shows** its total cost, the same in today's money, what is set aside, planned saving, and what is still needed. It names the first payment that falls short.
  - **Money set aside** counts only when you allocate it. The same pound can't go to two goals.
  - **Removing** a child keeps their goals, and removing a goal keeps its milestones and money. Both can be undone.
- **Planned costs and income (`#costs`).** One-off or repeating items. An item can replace or end a confirmed regular payment from a date.
- **Forward cash flow (`#forecast`).**
  - **Month by month** for 1 to 50 years, starting from uncommitted cash, with every item listed.
  - **Two options:** plans, confirmed regular payments and a normal month of everyday spending; or only what you enter with confirmed regular payments.
  - **It shows** the first month below zero, the lowest point, each year's funding gap, and how much to put aside each month for annual and quarterly bills.
  - **Payments due since your last statement** are included and marked, because the starting balance doesn't have them yet.
  - **Export as CSV**, after a privacy warning.
- **Savings projections (`#projections`).** What a pot could grow to at a return you choose, and its value in today's money. Nothing is saved.
- **Assumptions (`#assumptions`).** Household inflation with later changes, and how the forecast is worked out. Nothing is filled in for you, and blank means "not set", not 0%.
- **Overview** shows what goals still need and the lowest point ahead.

## Evidence

| Check | Result |
|---|---|
| Type check and lint | PASS |
| Unit tests | 1,152 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer), in the main run and in each of 4 time zones |
| Coverage (`src/lib`) | 97.59% statements, 90.72% branches, 98.49% functions, 99.1% lines (thresholds 95/90/95/95). Planning: 98.44 / 91.27 / 99.4 / 100. The weakest planning figure is the forecast's branches (87.5%) |
| Browser tests against the exact build | 70 passed. 6 are new in `plans.spec.ts`. Each of those checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `ccc63185c23ba8387d10762cdc96c6afdce92141c3081793fb9a73949f52894c` (273 files) |
| Offline check | Passed: 82 files scanned; 59 inert URL strings, no remote resources |
| `npm audit` | 0 findings. No new dependencies |

### Acceptance tests covered (PRD §11)

| Requirement | Where |
|---|---|
| §11.6 goals, milestones, allocation of shared pots, safe removal | `records.test.ts`, `goals.test.ts`, e2e |
| §11.2 inflation: dated changes of rate, an item's own rate, not set is different from 0% | `inflation.test.ts`, e2e |
| §11.1 both options, shortfalls, yearly gaps, annual bills, replaced payments, loans, exchange rates, CSV | `forecast.test.ts`, e2e |
| §11.1 payments due since the last statement: due today, covered by a newer statement, typed by hand, replaced, old statements | `forecast.test.ts`, e2e |
| §11.5 savings projection against the PRD formula; £10,000 + £100 a month at 5% for 10 years = £31,725.26 | `inflation.test.ts` (formula), e2e (the £31,725.26 example) |
| Format compatibility: version 1–7 files open through migration; damaged version 8 files are refused | `version8.test.ts`, `workspace-fixture.test.ts` |

## Bugs found and fixed while testing

1. **Ending a monthly payment didn't lower the forecast,** and monthly payments vanished when no normal month was chosen. Confirmed payments are now taken out of the normal month first and listed on their own dates.
2. **Amounts could change in currencies without pennies,** such as the yen or CFA franc, when a record was edited. Part of this was from Phase 7. Forms and messages now use each currency's own decimals.
3. **Forgetting a regular payment that a loan used stopped the workspace from saving** (Phase 7). It is now refused, naming what uses it.
4. **Found in the screenshots, after the automated checks had passed:**
   - **Payments due today, or since the last statement, were missing.** In the example, every balance was £900 too high. An existing test had expected the wrong figure, and has been corrected.
   - **Cramped layout:** labels touched their boxes, buttons touched the text, and warning bullets sat outside their box. The bullet fix also applies to Cash flow → Use of income.
   - **Wording:** a date read "2029-01-01", and income was labelled "Essential".

## Still open

- **A loan that is already paid off is still charged each month.** If a loan's balance is recorded as £0 but its regular payment is still confirmed, the forecast goes on taking the payment, with no warning. Until this is fixed, stop the payment in **Cash flow → Regular payments**.

## Limitations

- Everyday spending between your last statement and today isn't in the forecast. There is a warning when statements are more than 31 days old.
- Confirmed regular payments stay at their usual amount; they don't grow with inflation.
- A planned item dated today or earlier isn't counted, unless it replaces a regular payment.
- A payment expected just before a statement ends, but taken just after, isn't marked as due.
- Some messages from Assets & debts, including loan warnings repeated in the forecast, still write dates as 2027-01-01.
- The forecast is built from your own entries and history. It isn't a prediction or advice, and it doesn't model tax.

## Windows steps for you

Run checks 91–105 in `docs/windows-validation.md` on Windows 11 in Edge and Chrome:
- use made-up figures for checks 91–104, including opening the forecast CSV in Excel 2016 (check 100);
- use your own figures, locally, for check 105, and record only what it asks for.

## Next

Phase 9: scenarios (§12) and assumption packs (§13), built on this forecast.
