# Phase 5 report: categories, rules, splits, giving and support

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. None of Phase 5 is committed yet.
**Date:** 28/12/2026
**Scope (as you chose):** PRD §6 and test I-4A now, planning (§8) next. Built-in payees for the UK, Ghana and remittance services. Splits included. Spending by category and optional monthly amounts, in neutral wording.

## What Phase 5 delivers

Every transaction now says **what it was for**, and the app does that on this device, automatically only when it is sure.

- **Income & spending** (was "Transactions") has five tabs: Transactions, Spending by category, Giving & support, Needs attention, and Categories & rules. Each tab has its own address (`#spending`, `#giving`…) and works from the keyboard.
- **Categories.** About 70 built-in categories in groups: income, other money received, living costs, giving and support, tax, debt costs, savings, investments and debt repayments. The group decides how a row counts, so renaming or hiding a category never changes a total. You can add your own categories and subcategories (one level). You can mark spending categories essential or flexible. Deleting one of your own categories moves its transactions to another category first.
- **Automatic when sure, otherwise a suggestion.** The app recognises common UK and Ghanaian shops, utilities, transport, churches and charities. It never guesses from a transfer service (WorldRemit, MTN MoMo…), a bank or a person's name: those say how money moved, not why. A suggestion counts as nothing until you accept it. A deposit is never assumed to be income: the salary shows "Suggested: Salary and wages" until you confirm it. Your own consistent choices for a payee become the automatic answer next time.
- **Choose… on any row**, or on many selected rows at once: category, person or organisation, and a note. You can choose for **this transaction only** or **remember for similar payments**. Remembering makes a rule: you see the payee words, direction, account and type code, a preview of how many past rows would change, and any conflicts. A rule never overrides your own choices, splits or matches.
- **Splits.** One payment in up to 20 parts that must add up exactly ("£10.00 too much" / "£30.00 still to allocate"). Each part has its own category and person. A part can be "decided later".
- **Giving & support (I-4A).** Totals by category, by person or organisation, and by month, with the share of **confirmed** income. "Might be giving or support?" lists transfers for you to decide; they are never assumed.
- **Needs attention.** Rows grouped by reason, each with its money in and out:
  - income not confirmed;
  - purpose not chosen;
  - transfer or card repayment whose other side wasn't found;
  - cash: what was it for?;
  - split parts left to categorise.

  **Accept all suggestions** works one group at a time. Statements needing reconciliation are counted here too, with a link.
- **Monthly amounts.** An optional figure for any spending category, from a month onwards. It is shown beside actual spending as "£10.00 less than your monthly amount". This is never a judgement.
- **Overview** now shows:
  - where the money went (the top 5 categories);
  - giving and its share of income;
  - monthly amounts for the month;
  - how many transactions need a decision.

  It also adds tiles for cash taken out, other money received, giving, and investments.
- **Exports.** Spending by category, Giving & support, and every transaction with its category (one line per split part). Each is CSV, formula-safe, with account numbers masked, after the privacy warning, and recorded in the audit log.
- **Re-run built-in categories.** Shows what would change before changing anything, never touches your choices, and can be undone.
- **Your Phase 4 file opens.** Each earlier "how it counts" choice becomes the matching category. Any that didn't fit the direction of the money go to "Unclassified" with "please check it".

## Evidence

| Check | Result |
|---|---|
| `npm run verify`: typecheck, lint, unit tests, 4 time zones, build, browser tests | PASS |
| Unit tests | 812 passed, 2 skipped (the opt-in fixture regenerator and the synthetic-PDF writer), in each of 4 time zones; 111 new for Phase 5 |
| Coverage (`src/lib`) | 97.3% statements, 90.7% branches, 97.9% functions, 98.9% lines (thresholds 95/90/95/95) |
| Browser tests against the exact build | 56 passed (3 new: categories, rules, splits, giving, needs attention, monthly amounts, re-run). Each checks that no request left the computer |
| Reproducible build | Two builds, same fingerprint `44fa952a49af758bdf86d6eb156cea36c3194ee2b896aa687d1f3143b050c41c` (251 files) |
| Offline check | Passed: 60 files scanned; 59 inert URL strings, no remote resources. The payee dictionary ships inside the app |
| `npm audit` | 0 findings. No new dependencies |

### The built-in classifier, measured

A labelled corpus of synthetic statement lines (`tests/synthetic/classification-corpus.ts`): 112 training cases used while building the dictionary and 50 held-out cases written separately and not tuned against. The test fails if any automatic category is wrong.

| | Training (112) | Held out (50) |
|---|---|---|
| Categorised automatically | 80.4% of rows (60.4% of money) | 84.0% of rows (49.3% of money) |
| **Wrong automatic categories** | **0 (precision 100%)** | **0 (precision 100%)** |
| First answer right (automatic or suggestion) | 97.1% | 93.8% |
| Suggestions right | 10 of 10 | 3 of 4 |
| Left for you to decide | 19.6% | 16.0% |

To be honest about these figures:
- Both sets were written by the same author (Claude), with the same idea of what statements look like. The held-out set is a check against over-fitting the dictionary, not a measure of how it does on your real statements.
- The "share of money" is lower because large payments (rent to a landlord, transfers to people) are deliberately not guessed.
- The one wrong suggestion: "CATHOLIC SCHOOL" was suggested as church giving. It was a suggestion, so it counted as nothing until accepted, and it is listed under Limitations.
- Check 66 in `docs/windows-validation.md` asks you to record the real figures locally.

### Acceptance tests covered (PRD Appendix B)

| Test | Where |
|---|---|
| I-4A: charity and church giving recognised; a remittance service or a person's name never guessed; family support by person and country; giving as a share of confirmed income only; a refund from a charity reduces giving once accepted; a mixed payment split between groceries and support | `giving.test.ts` (8 tests), `categories.spec.ts` |
| I-4 still holds: card repayment counted once, and choosing a non-transfer category undoes a match in the same change | `matching.test.ts`, `assign.test.ts` |
| §6.2 income never inferred from deposits | `giving.test.ts`, `classifier.test.ts`, `corpus.test.ts` |
| §6.3 rules: preview, conflicts, specificity, history and future, edit, disable, delete with keep or revert | `rules.test.ts` (11 tests) |
| §6.5 splits that must add up exactly | `assign.test.ts`, `version5.test.ts`, e2e |
| §6.6 needs attention by reason | `assign.test.ts`, e2e |
| Format compatibility: v1–v4 fixtures still open through migration; the new v5 fixture holds categories, a rule, a split, a person and a monthly amount; 44 rejection cases for damaged files | `workspace-fixture.test.ts`, `version5.test.ts` |

## Bugs found and fixed while testing

1. **Some Phase 4 files would not have opened.** A row marked "income" by hand that was actually money out became a category on the wrong side, which validation rejects. Such rows now go to Unclassified with "please check it".
2. **"CARD PAYMENT TO TESCO" was treated as paying off a credit card.** It is a debit-card purchase. Only "payment to … card" style wording is now read as a card repayment.
3. **Single words matched too eagerly.** NEXT, GAP, SHELTER, MIND, TEMPLE, MINISTRY and similar words appear in unrelated descriptions. They now give suggestions only, and the bare word "CASH" no longer means a cash withdrawal.

## Things you should know

- **Suggestions don't count until you accept them.** Until then a payment shows as "purpose not chosen", and money coming in as "income not confirmed". This is deliberate: the totals only include what is certain.
- **Transfers to people are never assumed to be giving.** Choose a category once, tick "Remember for similar payments", and later statements follow.
- **People and organisations are nicknames only.** The app refuses a nickname with six or more digits in a row, so an account or phone number can't be saved by mistake.
- **The CSV exports are not encrypted.** The privacy warning says so each time.

## Limitations

- The dictionary covers common UK and Ghanaian payees and remittance services. Many smaller shops and local businesses will need one choice from you, plus a rule.
- The classifier reads only the description, the type code, the direction and the account type. It doesn't read amounts or dates for meaning; for example, it won't infer that the same amount every month is rent.
- "SCHOOL" with a church word can be suggested as church giving (the held-out mistake). It is only a suggestion.
- Monthly amounts are per calendar month. There is no rollover and no weekly or yearly amount (planning, §8, is next).
- Exports are CSV only for the category reports. The reconciliation report keeps its XLSX and PDF.

## Windows steps for you

Run checks 57–66 in `docs/windows-validation.md` on Windows 11 in Edge and Chrome:
- use made-up files for checks 57–65;
- use your own statements, locally, for check 66, and record only the figures it asks for.

Also open a workspace saved by the Phase 4 build, to confirm the upgrade (check 64).

## Next

Phase 6: planning and goals (PRD §8). This means a cash-flow view built on confirmed income and categorised spending, then goals and scenarios.
