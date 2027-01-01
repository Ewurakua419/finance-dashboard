# Phase 10 report: pay, tax, retirement and one-click Windows checks

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. **Nothing has been run on Windows yet.**
**Date:** 01/01/2027
**Scope (as you chose):**
- Take-home pay, pension choices and retirement together, all usable in scenarios.
- Tax figures for 2025/26 and 2026/27 built in, and later years from a file you can update.
- All the Windows checks behind one double-click, from a GitHub download or a zip.

## What Phase 10 delivers

Pictures of every screen are in [Phase 10 screens](screens/phase-10-pay-and-retirement.md).

A new **Pay & retirement** page with four tabs.

- **Pay and tax.** Each adult's pay for a full tax year: income tax (including Scotland), National Insurance, student loans, pension, and what reaches the bank. It can be compared with the pay in your statements, and warns about the pension allowance and the minimum wage.
- **Pension choices.** One slice of pay used five ways: kept as cash, given up for a workplace pension, put in another pension, paid off a mortgage or loan, or invested. Four of them can be saved as a scenario.
- **Retirement.** Month by month to the age you choose, with tax each year. Pensions are never used before they're allowed. Tests show what would hurt most: stopping earlier, poor returns, higher inflation, a longer life, one of you alone, a year without pay.
- **Tax years.** The figures in use, with source and date. Export a year, change what moved, import it. A [2027/28 file](tax-years/README.md) with the announced figures is ready.

**Scenarios** can now change salary sacrifice, a salary, when someone stops work, and retirement assumptions.

### Windows checks

- **`RUN-CHECKS.cmd`** runs every automatic check in Edge and Chrome, then opens a guided page for what needs a person. One results file.
- **`BUILD-WINDOWS-APP.cmd`** builds the Windows app and its installer.
- **`npm run zip:windows`** makes the zip to copy across.
- Of the numbered checks, only 15 have no automatic test. The guided page has 14 steps; two use your own figures and only you can do them.

How to use them is at the top of [Windows validation](windows-validation.md).

## Evidence (on the Mac)

| Check | Result |
|---|---|
| Type check and lint | PASS |
| Unit tests | 1,540 passed, 4 skipped (opt-in file writers), in the main run and in each of 4 time zones |
| Coverage (`src/lib`) | 97.54% statements, 90.52% branches, 98.19% functions, 99.2% lines (thresholds 95/90/95/95). Lowest here: retirement branches, 87.45% |
| Browser tests against the build | 99 passed in Chromium. Each fails if the app tries to reach the internet, except the security-policy tests, which try on purpose |
| Reproducible build | Two builds, same fingerprint `52797da83aa1c98b65b1aa1f94856e22960acf6fcff3a54236b5f6b8f4757a33` (286 files) |
| Offline check | Passed: 95 files scanned, no remote resources |
| `npm audit` | 0 findings. No new dependencies |
| Chart colours | Cash, investments and pensions pass the colour-blind separation check. Two are below 3:1 contrast on white, so the same figures are in the table below the chart |
| Windows bundle, rehearsed on the Mac | Unzipped into an empty folder, installed and ran all 8 automatic checks: passed. The guided page opened, saved answers and refused other websites. No personal details in the results |

The fingerprint depends on the folder the project is in, so the one on Windows will be different. What matters is that two builds there match.

### Acceptance tests covered

| Requirement | Where |
|---|---|
| §11.3 tax per adult, dated figures with sources, no silent use of today's rates | `engine.test.ts`, `years.test.ts`, `pay.spec.ts` |
| §11.4 pension methods, allowance, taper, the 2029 limit, comparing uses of the same pay | `engine.test.ts`, `pay.test.ts`, `pay.spec.ts` |
| §11.7 access dates, tax on what's taken, shortfalls, one-change tests | `src/lib/retirement/engine.test.ts`, `pay.spec.ts` |
| Changes in scenarios, and updating the plan after a review | `pay-changes.test.ts` |
| Version 1–9 files open; damaged version 10 files are refused | `version10.test.ts`, `workspace-fixture.test.ts` |

## Found and fixed while testing

1. **iCloud copies broke the build** ("pdfjs 2"). All generated folders are now kept out of iCloud.
2. **The retirement table was cramped,** and didn't say when only one person was still working.
3. **Check 42 was worded wrongly.** The app is right: an account's own number is never taken over by another account.

## Limitations

- **Windows:** the two double-click files, and Edge and Chrome themselves, are untested until you run them.
- **Not worked out:** tax on savings interest, dividends and gains, Marriage Allowance, the High Income Child Benefit Charge, unusual tax codes, self-employment, and inheritance tax. The page lists them.
- **Yearly tax is an estimate for the whole year.** One payslip can differ.
- **The 2027/28 file** leaves Scottish tax, student loans and qualifying earnings blank, because they weren't published on 01/01/2027.
- **Future years use the latest figures the app has,** and say so.
- **Updating the plan from a scenario** changes the retirement plan but not recorded pay.
- **Results are estimates** from your own entries, not predictions or advice.

## Next

Protection, estate planning, guided setup and the review centre.
