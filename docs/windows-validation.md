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
| WebView2 direct write (check 16) | YES (native dialogs) / NO (download fallback) |
| Tauri close warning (check 4) | Warns / Closes without warning |
| Password manager prompt (check 15) | None / Edge / Chrome |
| Notes | |

Record a FAIL as a FAIL, then fix it and rerun. A release stays TEST ONLY until every mandatory gate passes (§3.2).
