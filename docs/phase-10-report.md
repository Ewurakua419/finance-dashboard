# Phase 10 report: pay, tax, retirement and one-click Windows checks

**Status:** test build, made-up data only. Claude doesn't commit; the owner reviews and commits. Run once on Windows 10; the problems found are fixed and need a second run.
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
| Unit tests | 1,542 passed, 4 skipped (opt-in file writers), in the main run and in each of 4 time zones |
| Coverage (`src/lib`) | 97.54% statements, 90.52% branches, 98.19% functions, 99.2% lines (thresholds 95/90/95/95). Lowest here: retirement branches, 87.45% |
| Browser tests against the build | 105 passed in Chromium, 6 of them new after the first Windows run. Each fails if the app tries to reach the internet, except the security-policy tests, which try on purpose |
| Reproducible build | Two builds, same fingerprint `7b4bb4c8f7f7c74fae0ff21d0c980d53f9066f310778bb3e5eeae6311850d6f2` (286 files) |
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

## The first Windows run (01/01/2027)

Windows 10 (build 19045) with Edge 158 and Chrome 159. 7 of 9 automatic checks passed. By hand, 12 passed, 6 failed, 3 were skipped and 2 weren't done.

| What you saw | Cause | Fix |
|---|---|---|
| The Windows app's menu did nothing. 8 tests failed in Edge and 7 in Chrome | On Windows, the build tool gave 10 page files the wrong names | Renamed after every build. Proved on a copy of your own Windows build |
| No warning on closing | The Windows app was never told its window was closing. In a browser, text typed but not added yet didn't count as a change | Both now ask first |
| The browser offered to save the passphrase | Browsers do that for any password box | The box is no longer one they recognise |
| The PDF report was greyed out | The page showed only statements needing attention, and there were none | It now shows every statement when none needs attention |
| The comments column was too thin | A long status label took the width | The label wraps; both tables fit a 1280-pixel window |
| The installer wasn't made | The download of a small tool was cut off | It now tries three times and says if it didn't work |
| A second run overwrote results and failed | Two check windows were open at once | The second one now stops and says so |

The installer step was marked Pass, but no installer existed yet, so it needs doing again.

## Limitations

- **Windows:** the fixes above are tested on a Mac only until you run the checks again. The plan also asks for Windows 11, and this computer has Windows 10.
- **Not worked out:** tax on savings interest, dividends and gains, Marriage Allowance, the High Income Child Benefit Charge, unusual tax codes, self-employment, and inheritance tax. The page lists them.
- **Yearly tax is an estimate for the whole year.** One payslip can differ.
- **The 2027/28 file** leaves Scottish tax, student loans and qualifying earnings blank, because they weren't published on 01/01/2027.
- **Future years use the latest figures the app has,** and say so.
- **Updating the plan from a scenario** changes the retirement plan but not recorded pay.
- **Results are estimates** from your own entries, not predictions or advice.

## Next

Protection, estate planning, guided setup and the review centre.
