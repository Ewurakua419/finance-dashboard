# Architecture

How the app is put together and why. Decisions are recorded so later phases don't undo them by accident.

## Shape of the system

```
src-tauri/          Native shell (Rust, Tauri 2). Opens one WebView2 window and serves the static bundle.
                    No custom commands, no plugins, no permissions in Phase 0.
out/                Static export produced by `next build` (+ CSP and fingerprint post-steps). This is the app.
src/app/            Next.js App Router pages (static only: no server, no API routes).
src/components/     React components.
src/lib/            Pure TypeScript domain code: no React, no I/O. The single calculation engine grows here.
  money/            Exact money in integer minor units.
  dates/            Calendar dates and inclusive ranges without time zones.
  ids.ts            Stable, typed record IDs.
  release.ts        Release status (TEST ONLY until security gates pass).
tests/e2e/          Playwright tests against the exact built bundle.
tests/unit/         Configuration and security-setting tests.
tests/synthetic/    Synthetic fixture generators (never shipped).
scripts/            Build steps (CSP, offline check, fingerprint, inventory) and dev-only tools.
docs/               Architecture, threat model, inventory, validation, phase reports.
```

## Decisions

### D1. Next.js static export inside Tauri (no server, no cloud)
The PRD forbids cloud processing, hosted sites, servers and owner-installed runtimes (§1.2, §3.1). The front end is Next.js as requested, built with `output: "export"` so it is plain files. Tauri wraps those files in a small Windows app that uses WebView2. WebView2 is built into Windows 11, so the owner installs nothing else. The installer is configured never to download WebView2.

Java and Convex were considered and rejected: Convex stores data in the cloud, and Java needs a runtime (see the conversation record of 26/12/2026).

### D2. One calculation engine in `src/lib`
Every screen, report and export will call the same pure functions (§2.1). `src/lib` has no React and no I/O, so it is testable on its own and can't drift between views.

### D3. Money is an integer count of minor units
`{ minor: number, currency }`, with checks for safe integers. Multiplication and division use BigInt with a named rounding mode. Different currencies can't be combined without an explicit dated rate. Display formats from an exact decimal string, never a float. Verified against the PRD's mortgage (R9-D) and inflation (R9-E) fixtures to the penny.

### D4. Dates are `YYYY-MM-DD` strings, not `Date` objects
Statement and transaction dates are calendar days. Arithmetic uses an integer day number, so time zones and daylight saving cannot shift a transaction into another month. Tests run in UTC−11, UTC−8, UK time and UTC+14. Display uses dd/mm/yyyy and mmm-yy (§16.1).

### D5. Strict Content Security Policy by hash
Next.js emits a few inline bootstrap scripts. Rather than allowing `unsafe-inline`, `scripts/apply-csp.mjs` hashes each one and writes a per-page `<meta>` policy. The build fails if a page gains inline styles, `style=""` attributes or inline event handlers. The Tauri shell enforces the same directives, plus its IPC channel, and a unit test keeps the two in sync.

### D6. No browser storage for financial data
`localStorage`, `sessionStorage` and IndexedDB are banned by lint and checked empty by e2e tests. The encrypted workspace file (Phase 1) is the only persistent store (§3.4).

### D7. Stable typed IDs
`acct_<uuid>`, `txn_<uuid>`, and so on, generated with `crypto.randomUUID`. The prefix makes audit logs readable, and the TypeScript brand stops an account ID being passed where a transaction ID is expected.

### D8. Supply-chain minimalism
Runtime dependencies are `next`, `react` and `react-dom` only. Every version is pinned exactly, install scripts are disabled, and every release regenerates the inventory and audit (`npm run deps:inventory`). New dependencies need a reason recorded here.

### D9. Synthetic data only
`tests/synthetic` generates reproducible fixtures, all labelled `SYNTHETIC`, with no realistic account numbers. Real statements are validated only by the owner on their own machine (§1.2).

## Build pipeline

`npm run build` runs:

1. `next build`: static export to `out/`, telemetry disabled
2. `scripts/apply-csp.mjs`: per-page CSP; fails on inline styles or handlers
3. `scripts/check-offline.mjs`: fails on any non-inert URL, off-origin attribute or source map; writes `artifacts/offline-check.json`
4. `scripts/fingerprint.mjs`: SHA-256 of every file plus an overall fingerprint, written to `artifacts/build-manifest.json` and `artifacts/SHA256SUMS`

`npm run verify` runs the full chain: typecheck, lint, unit tests, build and browser tests.

The Windows app: `npm run tauri build` on the Windows machine (it needs the Rust toolchain; developer-only). See `docs/windows-validation.md`.
