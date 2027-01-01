# Windows 11 validation

The PRD requires every release to be tested on the exact build in real Windows 11 Edge **and** Chrome (§3.3, S-02). Tests on a Mac don't count for this. This page is the checklist for the Windows machine.

Use made-up data only. Never use real statements for these checks.

## One-time setup (developer tools, not needed by the owner)

1. Install **Node.js 24 LTS** from nodejs.org.
2. Install **Git**.
3. For the Windows app build only: install **Microsoft C++ Build Tools** (the "Desktop development with C++" workload), then **Rust** from rustup.rs (choose the default MSVC toolchain).
4. Install `cargo-audit`: `cargo install cargo-audit --locked`.
5. Make sure **Microsoft Edge** and **Google Chrome** are both installed and up to date.

## Phase 0 checks

Run in PowerShell from the project folder:

```powershell
npm ci
npm run verify                          # typecheck, lint, unit tests, build, browser tests (bundled Chromium)
npm run build:repro                     # builds twice; both fingerprints must match
$env:PW_TARGET_BROWSERS = "1"
npm run test:e2e                        # the same browser tests in installed Edge and Chrome
Remove-Item Env:PW_TARGET_BROWSERS
npm run tauri build                     # builds the Windows app
cd src-tauri; cargo audit; cd ..        # Rust dependency advisories
```

Then by hand:

- [ ] Open `src-tauri\target\release\household-finance.exe` directly (no install). The app opens, shows "No workspace is open" and the test-only warning.
- [ ] Turn off Wi-Fi or unplug the network. Restart the app and check it behaves the same.
- [ ] Optional network evidence: run Windows Resource Monitor (Network tab) while the app is open and confirm `household-finance.exe` has no remote connections.
- [ ] Install with the NSIS installer from `src-tauri\target\release\bundle\nsis\`. It installs for the current user without admin and without downloading anything. Uninstall it the same way.
- [ ] Commit the newly created `src-tauri/Cargo.lock`.

## Phase 1 checks: encrypted workspace

Automated tests on the Mac use **simulated** file pickers. They prove the app's logic, not that real Windows dialogs behave the same (§3.3). Run each check below in **Edge**, in **Chrome** (after `npm run build`, run `npm run serve:out` and open `http://127.0.0.1:4173`) and in the **Tauri app** (`household-finance.exe`). Use a made-up household name and a throwaway passphrase, for example `orbit lantern pebble quartz`.

Save to a plain local folder such as `C:\Users\<you>\Documents\hf-test\`. Use a OneDrive folder only for check 12.

| # | Check | Expected |
|---|---|---|
| 1 | **New workspace**: enter a name and the passphrase twice, tick the recovery box, create | Opens empty. Status "Not saved yet". Weak passphrases (e.g. `password1234`) are refused with a reason |
| 2 | **Save workspace** | A **native Windows Save dialog** opens, offering `.hfw`. After saving: "Saved at HH:MM". The file exists in File Explorer |
| 3 | Rename the household, then **Save workspace** again | Saves straight away, **no dialog**. Explorer shows a new modified time |
| 4 | Close the window with unsaved changes | A "leave this page?" warning appears. **In the Tauri app, write down what happens**; it may close without warning |
| 5 | Reopen the app, **Open workspace**, choose the file, enter the passphrase | Native Open dialog. Workspace opens with the renamed household. Status "Opened · no changes" |
| 6 | Open with a **wrong** passphrase | "That passphrase didn't unlock the file…". The current workspace is unchanged |
| 7 | Open a non-workspace file (e.g. a `.txt` renamed to `.hfw`) | "This isn't a Household Finance workspace file…". Nothing else changes |
| 8 | **Lock**, then unlock | The lock screen hides everything. A wrong passphrase stays locked; the right one restores the workspace, with unsaved changes kept |
| 9 | Set **auto-lock** to 1 minute on the Security page; leave the app alone for over a minute | Locks by itself: "The workspace locked itself because it wasn't used for a while…" |
| 10 | While the file is open in the app, edit it elsewhere (e.g. copy another `.hfw` over it in Explorer), then **Save** | Refuses to overwrite ("The workspace file was changed outside this app…"); the next save asks for a new file |
| 11 | Make the file read-only (Explorer → Properties → Read-only), change something, **Save** | A clear failure message, the changes stay unsaved, nothing claims "Saved". Remove the read-only flag afterwards |
| 12 | Optional: save into a **OneDrive** folder | Works. The Security page explains that synced folders copy the encrypted file |
| 13 | **Save a backup copy** | A second file is written; Save still targets the original |
| 14 | **Change passphrase** (Security page), save, close and reopen | Only the new passphrase opens the file |
| 15 | Password manager | Edge/Chrome should **not** offer to save the passphrase. If one does, note which and when |
| 16 | **WebView2 direct write** (Tauri app only) | Check 2 shows a native Save dialog and check 3 needs no dialog. If instead the Tauri app **downloads** a file and shows "Copy downloaded, not yet confirmed", WebView2 lacks the File System Access API. Record it: Tauri dialog/file plugins will then be added (architecture D13) |
| 17 | Look at Edge/Chrome DevTools → Application → Storage after using the app (browser only) | Local storage, session storage, IndexedDB and cookies are all empty |

If check 16 fails, also record:
- what `window.showSaveFilePicker` returns in the Tauri app. Temporarily set `devtools: true` in a **local, uncommitted** copy of `tauri.conf.json` to see it;
- the WebView2 runtime version (`edge://version` inside a WebView2 app, or Windows **Settings → Apps → Installed apps → Microsoft Edge WebView2 Runtime**).

## Phase 2 checks: statements, accounts and transactions

Do checks 18–27 with **made-up files** first: download the blank template from the app and fill in a few invented rows. Then do check 28 with your **real** Lloyds and HSBC CSV exports. Real files stay on your computer: never send them, or screenshots of them, to anyone.

| # | Check | Expected |
|---|---|---|
| 18 | **Statements & accounts → Download blank template** and **Template guide** | Two files download: `statement-data-template-v1.csv` (header row only) and the guide. Opening the template in Excel shows the columns and no data |
| 19 | Fill in 3–5 invented rows plus the statement totals, save as CSV, then **Upload statements** | "N new transactions. Account: new account …". The statement shows "Imported and checked"; **Details** shows four "Agrees" results |
| 20 | Upload the same file again | "…has already been uploaded. No new transactions were added." |
| 21 | Change one total in the file by £1, save under a new name, upload | "Imported with problems". Details shows which total doesn't agree. Money in and money out are listed separately |
| 22 | **Drag** two files onto the upload area at once | Both are processed, each with its own result line |
| 23 | Select a statement → **Delete selected** → confirm, then **Undo** | The statement and its transactions disappear, then come back |
| 24 | **Add a person** twice, then **Change** the account and tick both owners | The account shows "Joint: A and B" |
| 25 | **Transactions → Add a transaction** with the same date and amount as an existing one | "This might already be recorded" appears with the matching row, and **Add anyway** adds it |
| 26 | Filter Transactions by account and by month | The list and the Money in / Money out totals change to match |
| 27 | **Save**, close, reopen with the passphrase | Statements, accounts, people and transactions are all still there |
| 28 | **Real files (owner only):** upload a real Lloyds CSV and a real HSBC CSV export | Write down only: did the file import, how many rows, any "couldn't be read" reasons, did the account match, did the totals agree with the paper statement. **Do not record any figures, descriptions or account numbers here.** If a starter layout misreads, use **Change column matching** and note which columns were wrong |

## Phase 3 checks: PDF statements

Make the invented PDFs first: `npm run synthetic:pdfs` writes 12 SYNTHETIC statements to `artifacts/synthetic-pdfs/` (fake `9999xxxx` numbers). Do checks 29–42 with those, in Edge, Chrome and the Tauri app. Then do checks 43–45 with your **real** statements. They stay on your computer; record outcomes only, never figures, descriptions or numbers.

| # | Check | Expected |
|---|---|---|
| 29 | Upload `01-lloyds-style-march.pdf` | "14 new transactions. Account: new account Classic Account ••0001". **Details** shows four "Agrees", the bank, "••0001", the statement period and the summary fields with their printed labels ("Balance on 1 March 2026") |
| 30 | Upload `11-lloyds-style-march-copy.pdf` (same statement, other name) | "…is identical to 01-lloyds-style-march.pdf…". Nothing added |
| 31 | Upload `02-lloyds-style-closing-mismatch.pdf` | "Imported with problems". Details shows the printed and calculated closing balances and a £10.00 difference; money in, money out and running balances still agree. No extra "balancing" transaction appears |
| 32 | Upload `03-hsbc-style-current.pdf` | 20 transactions; no "BALANCE BROUGHT/CARRIED FORWARD" rows in Transactions; running-balance note says how many rows print a balance |
| 33 | Upload `04-card-full-balance.pdf` | A **Credit card** account ••0042; 3 transactions dated 15/12/2025, 19/12/2025 and 04/01/2026 (years cross correctly; nothing in 2011). Details: credits, debits and closing amount owed agree; the repayment line reads "£17.49 is due to be collected on 10/02/2026 from the account ending 9911, as the full balance"; the summary table lists APRs, minimum payment, due date and credit limit. The repayment is **not** a transaction |
| 34 | Upload `05-other-issuer-card.pdf` | A second credit-card account ••0099; the credit balance shows as money owed to you (negative amount owed) |
| 35 | Upload `06-other-bank.pdf` | New account at Nationwide; totals agree |
| 36 | Upload `07-unfamiliar-headings.pdf` | "Couldn't find the transaction table's column headings". **Layout report** opens: check it shows only 9s and X's for figures, names and the account number, and **Save report to this computer** downloads `pdf-layout-report.txt`. **Match columns**: the suggested roles are Date, Description, Amount, Balance and the trial says "8 transactions read". Save. Then upload `12-unfamiliar-headings-april.pdf`: it is read with your saved layout without asking |
| 37 | Upload `08-password-SYNTHETIC-pw.pdf` | A password box. A wrong password says so; `SYNTHETIC-pw` opens it. The password is not shown anywhere afterwards and isn't in the saved workspace |
| 38 | Upload `09-scanned.pdf` | Progress "Recognising text on scanned page 1 of 1 (on this computer)", a "Scanned" badge, an average confidence, and 10 transactions. Note how long it took |
| 39 | Upload `10-damaged.pdf` together with any other file | The damaged one is explained plainly; the other still imports |
| 40 | With the network **off** (Wi-Fi off / cable out), repeat 29 and 38 | Both work exactly the same |
| 41 | DevTools → Network while doing 38 (browser only) | Every request is to `127.0.0.1` / the app itself; nothing to the internet |
| 42 | Move one statement to another account (**Move selected**), then upload another statement with that number | The second one goes to the chosen account and Details says "Matched by an account number you confirmed for this account earlier." |
| 43 | **Real files (owner only):** upload one recent Lloyds PDF statement and one HSBC current-account PDF | Record only: imported or not, rows read, rows that couldn't be read (the reasons, no content), account matched, each check Agrees / Doesn't agree / Not available |
| 44 | **Real files:** an HSBC credit-card PDF, and if you have one, an older statement from a different year | Record the same, plus: dates in the right year? repayment notice read as expected-only? |
| 45 | **Real files:** anything that misreads | Use **Layout report**, read it fully, and only if you are happy that it shows nothing private, send it to me. Otherwise describe the problem in words |

## Phase 4 checks: reconciliation

Use invented files only. A quick way to make them is `npm run synthetic:pdfs` for cards, plus two small CSVs in the statement-data template (**Download template** on Statements & accounts). Use a card with £300 and £200 purchases and a "PAYMENT RECEIVED - THANK YOU" credit of £500. Use a current account (fake number `99990001`) with a salary and a £500 "HSBC CREDIT CARD" direct debit two days earlier. Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 46 | Upload the card CSV and the current-account CSV together | A notice: "1 payment matched automatically between your accounts. It is counted once, as card repayment…", with **Looks right: keep it** and **Review or change** |
| 47 | **Looks right: keep it**, then **Overview** | Household money: Spending £500.00, Income £0.00, "Moved between your accounts… Card repayments: £500.00". Switching **Date by** to Posting date keeps the figures |
| 48 | Undo, upload again, then **Review or change** → **Not a match** | The match goes; both rows show under "Other side not found yet", and Overview shows them apart, not as spending or income |
| 49 | **Transactions** → Counts as "Other side not found yet" → tick both → **Link as one payment between my accounts** | "Linked as one payment…" (not an error). The rows say "Matched with …". **Undo** reverses it in one step |
| 50 | Upload a statement whose printed totals are £50 more than its rows on both sides (closing balance still agrees) | Comments: "extracted credits differ by £50.00 (less read than reported)" and the same for debits; "1 statement to check" → Reconciliation lists it as **Needs reconciliation**; **Details** shows each check separately and never nets them |
| 51 | **Export XLSX**, **Export PDF**, **Export CSV** | Each first shows the privacy warning; files are named `StatementReconciliation_YYYY-MM-DD.*`. The XLSX opens in Excel with three sheets, a frozen header and filters, numbers as numbers and dates as dates, and no formulas. The PDF opens in Edge with "Page 1 of 1" and the minus signs printed as "-". No full account number appears in any file |
| 52 | **Exchange rates** tab: add EUR → GBP 0.86; upload a EUR statement with a transfer that is about £500 at that rate | Shown as a suggestion "close at your exchange rate", never linked automatically |
| 53 | **Card repayments** tab with `04-card-full-balance.pdf` | The scheduled repayment shows as pending (the minimum payment isn't added); after the paying account's statement with the debit is uploaded it shows **Paid** |
| 54 | Reconciliation tabs with the keyboard only | Arrow keys, Home and End move between tabs; the address ends in `#statements`, `#matches`, `#repayments` or `#rates` |
| 55 | With the network **off**, repeat 46 and 51 | Both work the same |
| 56 | **Real files (owner only):** a month of real Lloyds and HSBC card statements | Record only: was the card repayment matched automatically, suggested or not found? Is spending counted once? Does each statement reconcile (Agrees / Doesn't agree / Not available per check)? |

## Phase 5 checks: categories, giving and needs attention

Use invented files only: a current-account CSV in the statement-data template with a salary, OXFAM GB, TESCO STORES, two payments to the same made-up person and a WORLDREMIT payment. Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 57 | Upload the file, open **Income & spending** | TESCO shows Groceries and OXFAM Charity (Automatic); the person and WorldRemit say "No category yet"; the salary shows "Suggested: Salary and wages" |
| 58 | **Choose…** on one payment to the person → Family support — Ghana → **Remember for similar payments** | The preview says how many past rows would change; after saving both payments show the category and **Categories & rules** lists one rule |
| 59 | **Choose…** on TESCO → **Split** → £60 and £30 (decide later) | Typing £40 shows "£10.00 too much" and Save is disabled; after saving, the row shows the split and Needs attention lists it |
| 60 | **Giving & support** | Total £130.00; "No confirmed income in this period" until the salary is accepted on **Needs attention**, then 6.5% |
| 61 | **Categories & rules**: add a category, set Groceries £100 a month, then **Spending by category** for that month | The monthly amount shows "£10.00 less than your monthly amount" (neutral wording, no colours of judgement) |
| 62 | **Check what re-running would change** after choosing a category yourself | Your choice is never in the list; **Undo** reverses a re-run in one step |
| 63 | **Download transactions with categories (CSV)** and open it in Excel | Privacy warning first; one line per split part; no full account numbers; a description starting with = shows as text |
| 64 | Open a workspace saved by the Phase 4 build | Opens; your earlier "how it counts" choices are now categories; any that didn't fit say "please check it" |
| 65 | With the network **off**, repeat 57–61 | Same results |
| 66 | **Real files (owner only):** a month of real statements | Record only: share of rows categorised automatically, any automatic category that was wrong (this should be none), and the suggestions you had to correct |

## Phase 6 checks: cash flow and resilience

Use invented files only: four monthly current-account statements in the statement-data template (each with period, opening and closing balances, and totals), each with a salary, a mortgage payment, TESCO STORES, NETFLIX.COM and an ISA transfer, plus a one-off IKEA payment in one month. Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 67 | Upload the four files, open **Cash flow** | Five tabs; **Use of income** shows monthly cards for the same months, the period table, and the bridge whose bank change matches the statements' closing minus opening balance |
| 68 | Choose a single month in **From**/**To** | Bridge lines and totals change; bank change = cash left + the lines exactly |
| 69 | **Cash in & out** | Opening and closing balances per account match the statements; untick an account and the totals change |
| 70 | **Regular payments** → **Confirm…** NETFLIX, name it, save | Status "Confirmed by you"; the next date is marked as an estimate; **Not regular** on TESCO removes it from the list |
| 71 | **Spending patterns** | Nothing "normal" is shown until both months and method are chosen; then tag IKEA as exceptional and it appears under exceptional items and is left out of a normal month |
| 72 | **Essential cover** → enter your own monthly amount, add money set aside, untick the account | Months to 1 decimal place; the reserve reduces it; unticking gives "Not available" with the reason |
| 73 | Export the cash-flow CSV and open it in Excel | Privacy warning first; no full account numbers; a description starting with = shows as text |
| 74 | Open a workspace saved by the Phase 5 build | Opens; Regular payments, patterns and cover start empty; nothing else changed |
| 75 | With the network **off**, repeat 67–72 | Same results |
| 76 | **Real files (owner only):** three or more months of real statements | Record only: whether the bridge explained the bank change, how many regular payments were detected and how many you had to correct |

## Phase 7 checks: assets, debts, mortgages and the valuation workbook

Use invented figures only (names starting "SYNTHETIC"). Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 77 | Open **Assets & debts** | Five tabs (`#position`, `#holdings`, `#set-aside`, `#mortgages`, `#workbook`); with nothing recorded, the position says so |
| 78 | **Assets and debts** → **Add a property and mortgage**: £450,000 home, £200,000 mortgage with a monthly payment, payment day and end date | Both listed; **Position** shows net worth £250,000 and equity £250,000 with LTV 44.4% |
| 79 | Add a current account worth £3,000, then **Update value** to £3,500 and **History** → **Correct** it to £3,400 | The latest value follows; the history keeps the original, marked "Corrected"; **Undo** restores £3,500 |
| 80 | Leave an asset with no value | It shows **Missing**, is named under what's left out, and net worth is marked partial (never counted as zero) |
| 81 | **Money set aside** → £5,000 for school fees | **Position** shows set aside £5,000 and a **shortfall** of £2,000 (not a negative figure); net worth is unchanged. **Release** it: uncommitted cash returns to £3,000 |
| 82 | **Mortgages and loans** with no rate | The schedule stops and says a rate is needed; add 4.5% from two months ago: the schedule appears by year and month by month, future months marked estimates |
| 83 | **Compare options** with £100 a month extra, a £10,000 lump sum, a 3.9% new rate and a 5% assumed return | Five rows with interest, charges, payoff date and net at the end; returns are labelled as your assumption |
| 84 | **What if rates rise** +2 points with income and essentials entered | A sentence with the new payment; with a shortfall, the free-help signpost appears |
| 85 | **Valuation workbook** → **Export my valuations**, open in **Excel 2016** (I-9) | Privacy warning first; yellow input cells and grey worked-out cells; Summary totals recalculate in Excel and match the app's net position (difference 0.00); drop-downs work; no full account numbers |
| 86 | In Excel, change a value, add a row in Assets, save, then **Import** it | The preview lists each row as new, changed or unchanged before anything changes; **Import these changes** applies them; **Undo** reverses the whole import |
| 87 | Import a workbook with a formula typed into a yellow cell, a password-protected workbook, and a renamed .txt file | Each is refused with the sheet, row and column, or the reason; nothing changes |
| 88 | Open a workspace saved by the Phase 6 build that had money set aside on Essential cover | Opens; the reserves now appear under **Money set aside**; cover figures are unchanged |
| 89 | With the network **off**, repeat 77–86 | Same results |
| 90 | **Real figures (owner only):** your real pension, ISA and mortgage | Record only whether the mortgage estimate was within £10 of your lender's statement, and whether the workbook's Summary matched the app |

## Phase 8 checks: goals, plans and the forward cash flow

Use invented figures only (names starting "SYNTHETIC"). Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 91 | Open **Goals & plans** | Five tabs (`#goals`, `#costs`, `#forecast`, `#projections`, `#assumptions`); with nothing recorded, Goals says so |
| 92 | **Plan a goal step by step**: a new child, an education goal, a £1,000 one-off and £2,000 each term for 3 terms, all at today's prices | One goal under the child with 2 milestones; total cost £7,000.00; a note says household inflation isn't set |
| 93 | On that goal, **Set money aside for this goal** £2,500 | Set aside £2,500.00, still needed £4,500.00; **Assets & debts → Money set aside** lists it, and uncommitted cash falls by £2,500 |
| 94 | Add a second goal, then allocate the same pot to it beyond what's free | Refused: the message says how much isn't allocated to another goal |
| 95 | **Assumptions**: household rate 5%, with 2.5% from next year | The goal's cost rises above £7,000 and its note disappears; clearing the rate while the later rate remains is refused |
| 96 | **Remove** the child, then **Undo** | The confirmation says the goal becomes a household goal; Undo brings the child back |
| 97 | **Planned costs**: a £5,000 one-off in two months; £400 a month coming in; £120 each quarter | Listed with direction, dates and prices |
| 98 | **Forward cash flow** with no months chosen for the normal month | It asks you to choose the months and method; switch to **Only what I enter**: the first month below zero, the lowest point, each year's gap and a monthly sinking-fund amount appear |
| 99 | With real statements imported in a test workspace, choose **Last 6 complete months** and **Median** in Assumptions, then the normal-month basis | Everyday spending is the normal month in **Cash flow → Spending patterns** less your confirmed regular payments, which appear on their own dates; nothing is listed twice; ending a monthly payment with a planned item lowers later months. A confirmed payment due after the last statement and by today is in **Rest of** this month, marked "due, not yet in your statements"; importing a statement that covers it removes it. Recording a linked loan's balance as £0 stops its payment, with a note |
| 100 | Forecast **Export as CSV**, open in Excel 2016 | Privacy warning first; amounts are numbers (negative amounts too); an item named `=1+1` opens as text |
| 101 | **Savings projections**: £10,000, £100 a month, 5%, 10 years, 2% inflation | £31,725.26; paid in £12,000.00; assumed growth £9,725.26; real return 2.94% |
| 102 | On **Cash flow → Regular payments**, try to forget a payment that a mortgage or a planned item uses | Refused, naming what uses it; the workspace still saves |
| 103 | Open a workspace saved by the Phase 7 build | Opens; Goals & plans is empty; the assumptions are blank |
| 104 | With the network **off**, repeat 92–101 | Same results |
| 105 | **Real figures (owner only):** your real goals and bills | Record only whether the forecast's first month roughly matches what you expect, and anything that looked wrong |

## Phase 9 checks: scenarios, assumption packs and decisions

Use invented figures only (names starting "SYNTHETIC"). You need a test workspace with a goal and a mortgage. Record outcomes only.

| # | Check | Expected |
|---|---|---|
| 106 | Open **Compare decisions** | Four tabs (`#scenarios`, `#compare`, `#packs`, `#decisions`) |
| 107 | **Pay more off your mortgage**: £200 more a month from next month | Less cash at the end, less loan interest; the change shows its own effect |
| 108 | Save it, edit the amount, **Undo unsaved edits**, edit again and save | Undo brings back the saved amount; the second save is version 2 and version 1 is still listed |
| 109 | **Allocate your surplus** between a goal and investing | It says what the plan leaves each month, or that there's no surplus; investing needs an assumed return |
| 110 | **Update my plan…** on a scenario with an extra mortgage payment and an exchange rate change | The review lists both; the exchange rate is marked "Not added" with the reason; the button counts the changes that will be made |
| 111 | Confirm, look at **Goals & plans**, then **Undo** once | The planned cost appears; the loan's terms are unchanged; the old plan is in **Decisions**; one Undo removes all of it |
| 112 | **Compare** two scenarios saved on different days, then recalculate | A warning names the days; after recalculating it goes |
| 113 | Export the comparison to Excel and CSV; open both in Excel 2016 | Privacy warning first; both open without a repair message; amounts are numbers |
| 114 | Import the blank CSV template unfilled | Refused: the file has no rows yet |
| 115 | Fill in two scenarios with different household inflation and one row with a wrong unit, then import | The wrong row says why and the rest import; the pack is **Off** |
| 116 | Switch it on and start a scenario from each of the two | Each shows its figures as changes; their results differ |
| 117 | Open the blank Excel template in Excel 2016 and fill in a row | No repair message; instructions sheet; drop-down lists work; the saved file imports |
| 118 | With the network **off**, repeat 107–116. Then open a workspace saved by the Phase 8 build | Same results; the older file opens with its goals intact and no scenarios |
| 119 | **Real figures (owner only):** one real choice you're weighing up | Record only whether the results looked believable, and anything that looked wrong |

## Record the results

| Item | Value |
|---|---|
| Date | |
| Windows version (Settings → System → About) | |
| Edge version | |
| Chrome version | |
| Build fingerprint (`artifacts/build-manifest.json`) | |
| `npm run verify` | PASS / FAIL |
| `npm run build:repro` (same fingerprint twice) | PASS / FAIL |
| e2e in Edge | PASS / FAIL (n/n) |
| e2e in Chrome | PASS / FAIL (n/n) |
| `tauri build` | PASS / FAIL |
| `cargo audit` | findings |
| Portable exe opens, empty, test-only warning shown | PASS / FAIL |
| Works with network off | PASS / FAIL |
| No remote connections observed | PASS / FAIL / NOT RUN |
| Installer: current user, no download | PASS / FAIL |
| Phase 1 checks 1–17 in Edge | PASS / FAIL (list numbers that failed) |
| Phase 1 checks 1–17 in Chrome | PASS / FAIL (list numbers that failed) |
| Phase 1 checks 1–16 in the Tauri app | PASS / FAIL (list numbers that failed) |
| Phase 2 checks 18–28 | PASS / FAIL (list numbers that failed) |
| Phase 3 checks 29–42 in Edge / Chrome / Tauri | PASS / FAIL (list numbers that failed) |
| Scanned page time (check 38) | seconds |
| Real PDFs (checks 43–45) | outcomes only |
| WebView2 direct write (check 16) | YES (native dialogs) / NO (download fallback) |
| Tauri close warning (check 4) | Warns / Closes without warning |
| Password manager prompt (check 15) | None / Edge / Chrome |
| Notes | |

Record a FAIL as a FAIL, then fix it and rerun. A release stays TEST ONLY until every mandatory gate passes (§3.2).
