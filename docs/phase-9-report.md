# Phase 9 report: scenarios, assumption packs and decisions

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits.
**Date:** 01/01/2027
**Scope (as you chose):**
- Scenarios (PRD §12) and assumption packs (§13) together.
- Scenarios can change income and spending, goals and school costs, the mortgage, and inflation and exchange rates. Salary sacrifice, tax and retirement wait for a later phase.
- A scenario updates your plan only after you review every change. Your old plan is kept.
- Packs come in as Excel or CSV files, with blank templates for both.

## What Phase 9 delivers

Pictures of every screen are in [Phase 9 screens](screens/phase-9-compare-decisions.md).

A new **Compare decisions** page (in the menu after Goals & plans) with four tabs, each with its own address.

- **Scenarios (`#scenarios`).**
  - **Starters:** Allocate your surplus, Pay more off your mortgage, Income stops or falls, School or goal costs change, or start from your plan.
  - **Results appear as you edit,** beside your plan: cash at the end and at its lowest, the first month below zero, what goals still need, loan interest and payoff date. Each change shows its own effect.
  - **Saving keeps every version** with the results it had then. You can also recalculate, duplicate, archive and remove, several at once.
  - **Undo unsaved edits, Reset to my plan, Use my current plan's assumptions** and **Discard unsaved scenario** are separate actions.
  - **Update my plan** lists what each change would do. You untick any you don't want, then it all happens in one step that Undo reverses. Statements, balances and loan terms never change.
- **Compare (`#compare`).** Up to five scenarios beside the plan. It warns when they use different days, lengths, starting cash, plans or packs, and can recalculate them together. Export to Excel or CSV, after a privacy warning.
- **Assumption packs (`#packs`).**
  - **Blank Excel and CSV templates** and a format guide, next to the file picker. The Excel one has instructions and drop-down lists.
  - **Every row is checked and previewed first:** new, changed, the same, can't be imported, or reference only.
  - **An imported pack is off.** Once it's on, you start a scenario from it, and see each figure as a normal change you can edit.
- **Decisions (`#decisions`).** What you compared, which one you chose, why, what you're unsure of, and a date to look again. Overview reminds you when that date comes. Earlier plans are kept here too.

## Evidence

| Check | Result |
|---|---|
| Type check and lint | PASS |
| Unit tests | 1,297 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer), in the main run and in each of 4 time zones |
| Coverage (`src/lib`) | 97.58% statements, 90.55% branches, 98.41% functions, 99.19% lines (thresholds 95/90/95/95). Scenarios: 96.98 / 88.11 / 97.62 / 99.88. The weakest figure is the branches of `adopt.ts` (73.94%) |
| Browser tests against the exact build | 76 passed. 6 are new in `scenarios.spec.ts`, and each checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `0c323fb859c748514278ed5fe75f36084fa3ecf3ace7ddc8e6c4dfdb021e5e80` (280 files) |
| Offline check | Passed: 89 files scanned; 59 inert URL strings, no remote resources |
| `npm audit` | 0 findings. No new dependencies |

### Acceptance tests covered (PRD §12, §13)

| Requirement | Where |
|---|---|
| §12 same starting point for plan and scenario; each change's effect adds up to the whole difference | `evaluate.test.ts` |
| §12 versions, recalculating, duplicate, archive and remove in bulk, discard | `records.test.ts`, e2e |
| §12 only an explicit review changes the plan; the old plan is kept; one Undo | `records.test.ts`, e2e |
| §12 warnings when comparing unlike scenarios; Excel and CSV export | `records.test.ts`, e2e |
| §13 / R9-H templates, checked import, off by default, two pack scenarios with different results | `packs.test.ts`, e2e |
| Format compatibility: version 1–8 files open through migration; damaged version 9 files are refused | `version9.test.ts`, `workspace-fixture.test.ts` |

## Bugs found and fixed while testing

Three were in the Phase 8 forecast, so **its figures can change** for a household with a mortgage:
1. **A mortgage silently stopped** in the forecast when no rate was known after a fix ended. It now carries on at the regular payment, with a warning.
2. **Extra payments already recorded for future dates** were missing from the forecast. They are now counted.
3. **A balance still owed at the end of the term** gave no warning. It does now.

Found by looking at the screens, after the automated checks had passed:

4. **A decision didn't say which option was chosen.** It now asks, and shows it.
5. **The review left out later inflation rates,** in your plan and in the scenario. Both are now shown.
6. **With no surplus,** the page said "Your plan leaves -£3,099.05". It now says there is no surplus.
7. **"Not known"** was shown for a loan that isn't paid off by the end of its term. It now says that.
8. **Two messages pointed to a "Settings" page that doesn't exist.** They now name Reconciliation → Exchange rates.
9. **Layout:** cramped forms, a squeezed comparison table, a Recalculate button that couldn't help, and two styles of minus sign.
10. **The security page still said "Phase 3".** It now shows the current phase.

## Limitations

- **Not in scenarios yet:** salary sacrifice, tax, pensions and retirement. Packs can carry those figures, marked reference only.
- **Some changes can't go into your plan:** exchange rates, a new mortgage rate or deal, everyday spending, and temporary or all-income changes. The review says why, and what to do instead.
- **Extra mortgage payments** go into the plan as planned costs. Record each one on the loan when you make it, or its balance won't fall.
- **Investment growth** is your own assumption, and isn't put into the plan.
- **Problem rows in a pack** are fixed in the file and imported again, not on screen.
- **Scenarios can be exported but not imported.** Packs can do both.
- **An earlier plan is a copy to look back on.** Only Undo, before you lock or close, puts it back.
- **Results are estimates** from your own entries, not predictions or advice.

## Windows steps for you

Run checks 106–119 in `docs/windows-validation.md` on Windows 11 in Edge and Chrome. Use made-up figures for 106–118, including the Excel 2016 checks (113 and 117). Use your own figures, locally, for 119, and record only what it asks for.

## Next

Tax, salary sacrifice and retirement, which scenarios will then be able to use.
