# Household Finance

A private, offline household financial planning app for Windows 11. It is built to the *Personal Financial Planning System — Product Requirements Specification v1.0*.

- **Offline only.** No internet access, cloud, bank connection, telemetry or login.
- **Encrypted.** Your data lives in one encrypted workspace file (`.hfw`) that you choose: AES-256-GCM, with a key derived from your passphrase. The app locks itself after 10 minutes of inactivity (adjustable).
- **Starts empty.** No sample accounts, transactions or balances are included.
- **Nothing to install for the owner.** It's a self-contained Windows app using the WebView2 engine built into Windows 11.

> **Status: TEST BUILD, Phase 10 (pay, tax and retirement).** Use made-up data only. Security release gates have not been run on Windows 11 yet. PDF and CSV statements import, are reconciled and matched so nothing is counted twice, every transaction gets a category, and the **Cash flow** page explains where income went. The **Assets & debts** page shows net worth, accessible, set-aside and uncommitted cash, property equity, mortgages and an Excel valuation workbook. The **Goals & plans** page plans children's goals and their dated costs, shows what's still needed, runs the cash flow forward month by month, and projects savings. The **Compare decisions** page tries out choices next to the plan, imports assumption packs, and updates the plan only after a review. The **Pay & retirement** page estimates take-home pay, compares pension choices and follows retirement year by year. Protection, estate planning and the review centre come next. See `docs/phase-10-report.md`.

## Checking it on Windows

Unzip the project, then double-click **`RUN-CHECKS.cmd`**. It runs every automatic check in Edge and Chrome, then opens a page for the few that need a person. To make the zip on the Mac, run `npm run zip:windows`. Details are in `docs/windows-validation.md`.

## For developers

Requirements: Node.js 24 (see `.nvmrc`). Building the Windows app also needs Rust and the MSVC build tools on Windows (`docs/windows-validation.md`).

```bash
npm run setup           # npm ci (exact pinned dependencies, install scripts disabled), then keep node_modules out of iCloud
npx playwright install chromium   # once, for browser tests
npm run dev             # dev server at http://localhost:3000 (CSP is applied to builds, not dev)
npm run verify          # typecheck → lint → unit tests → time-zone tests → build → browser tests
```

| Script | What it does |
|---|---|
| `npm run setup` | Install dependencies. If the project is in iCloud Drive, keeps `node_modules`, `.next`, `out` and `public/vendor` in `.nosync` folders (not synced) behind links |
| `npm run build` | Copy pdf.js and the text-recognition engine into `public/vendor/`, static export to `out/`, then strict CSP, offline check and build fingerprint |
| `npm run vendor` | Only the copy into `public/vendor/` (also run by `dev` and `build`) |
| `npm run synthetic:pdfs` | Write the SYNTHETIC PDF statements for the Windows checks to `artifacts/synthetic-pdfs/` |
| `npm run build:repro` | Build twice and fail unless both fingerprints match (release evidence) |
| `npm test` | Unit tests (Vitest) |
| `npm run test:coverage` | Unit tests with coverage thresholds |
| `npm run test:tz` | Unit tests in four time zones (UTC−11 to UTC+14) |
| `npm run test:e2e` | Browser tests against the exact build. Set `PW_TARGET_BROWSERS=1` to use installed Edge and Chrome |
| `npm run deps:inventory` | Regenerate `docs/security/dependency-inventory.md`, including `npm audit` |
| `npm run checks` | Everything `RUN-CHECKS.cmd` does |
| `npm run checks:guide` | Only the guided page |
| `npm run zip:windows` | Make `artifacts/household-finance-for-windows.zip` to copy to Windows |
| `npm run tauri build` | Build the Windows app (on Windows) |

Build evidence is written to `artifacts/`: `build-manifest.json`, `SHA256SUMS` and `offline-check.json`.

## Documentation

- `docs/architecture.md`: structure and design decisions
- `docs/security/threat-model.md`: threat model and OWASP Top 10:2025 mapping
- `docs/security/dependency-inventory.md`: pinned dependencies, licences and audit result
- `docs/windows-validation.md`: Windows 11 Edge and Chrome release checklist
- `docs/phase-0-report.md`: what Phase 0 delivers, the evidence, and what is not done yet
- `docs/phase-1-report.md`: the encrypted workspace: what it delivers, the evidence, and the limits
- `docs/phase-2-report.md`: accounts, statements and transactions: what it delivers, the evidence, and the limits
- `docs/phase-3-report.md`: PDF statements, scanned pages and card summaries: what it delivers, the evidence, and the limits
- `docs/phase-4-report.md`: reconciliation, matching between accounts and the reconciliation report: what it delivers, the evidence, and the limits
- `docs/phase-5-report.md`: categories, rules, splits, giving and support, needs attention and monthly amounts: what it delivers, the evidence, and the limits
- `docs/phase-6-report.md`: cash flow, regular payments, spending patterns and essential cover: what it delivers, the evidence, and the limits
- `docs/phase-7-report.md`: assets, debts, net position, mortgages and the valuation workbook: what it delivers, the evidence, and the limits
- `docs/phase-8-report.md`: children's goals and milestones, household inflation, the forward cash flow and savings projections: what it delivers, the evidence, and the limits
- `docs/screens/phase-8-goals-and-plans.md`: pictures of every Goals & plans screen, with made-up data
- `docs/phase-9-report.md`: scenarios, comparing, updating the plan, assumption packs and decisions: what it delivers, the evidence, and the limits
- `docs/screens/phase-9-compare-decisions.md`: pictures of every Compare decisions screen, with made-up data
- `docs/phase-10-report.md`: pay, tax, pension choices, retirement and the one-click Windows checks: what it delivers, the evidence, and the limits
- `docs/screens/phase-10-pay-and-retirement.md`: pictures of every Pay & retirement screen, with made-up data
- `docs/tax-years/README.md`: the 2027/28 tax file, updating figures each spring, and the official sources

## Rules for contributors

- Never record full account or card numbers anywhere. The app keeps a keyed fingerprint and the last four digits only.
- Never commit real statements, workspaces, screenshots or personal figures. Tests use `tests/synthetic` only. The only `.hfw` files allowed are the synthetic fixtures in `tests/fixtures`.
- Money is integer minor units (`src/lib/money`). Never use floats for amounts.
- Dates are `LocalDate` strings (`src/lib/dates`). Never use `Date` for transaction or statement dates.
- No network calls, browser storage, inline styles, `eval` or raw HTML. Lint and the CSP enforce this.
- Pin every new dependency exactly, give a reason in `docs/architecture.md` (D8), and regenerate the inventory.
- Statements are never sent anywhere, including to AI services. Text recognition runs on the computer (architecture D24).
