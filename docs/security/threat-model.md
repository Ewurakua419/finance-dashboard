# Threat model and data inventory

**Status:** living document, Phase 0 baseline (26/12/2026). Update it in every phase and review it at every release (PRD §3.2, S-01).
**Scope:** the Household Finance desktop app (Next.js static export hosted in a Tauri/WebView2 shell on Windows 11) and its developer build pipeline.

This model adapts the **OWASP Top 10:2025** and relevant **OWASP ASVS** controls to a private, offline, single-household app, as the PRD asks (§3.2). It is not a claim of ASVS compliance or independent certification.

---

## 1. What we are protecting

| Asset | Sensitivity | Where it lives | Phase |
|---|---|---|---|
| Bank, card, loan and investment statements (PDF/CSV/XLSX) | Very high | Owner's own folders; read locally, never copied into a hidden archive | 2–4 |
| Transactions, balances, valuations, goals, scenarios, rules | Very high | One encrypted workspace file (`.hfw`) chosen by the owner | 1+ |
| Workspace passphrase | Critical | Owner's memory only; never stored | 1 |
| Derived encryption key | Critical | Process memory while unlocked; discarded on lock | 1 |
| Account numbers | High | Read locally to fingerprint accounts; shown masked; never logged or exported in full | 4 |
| Exports (XLSX/PDF/CSV) and backups | High | Wherever the owner saves them; exports are plaintext unless stated | 9 |
| Build artifact and dependencies | Integrity-critical | Developer machine, release package | 0+ |

**Data we never hold:** bank login credentials, telemetry, analytics, crash reports, cloud copies.

## 2. Architecture and trust boundaries

```
 Owner ──► Tauri window (WebView2, Windows 11)
             │  static HTML/JS/CSS from the app bundle (tauri://, http://tauri.localhost)
             │  CSP: default-src 'none'; no network; no inline code except hashed bootstrap
             │
             ├─► Local files the owner picks (statements, workspace, exports)   ◄── untrusted input
             └─► (Phase 1+) narrowly scoped native save/open permissions

 Developer machine ──► npm / crates.io registries ──► build ──► out/ + fingerprint ──► Windows validation
```

Trust boundaries:

1. **Imported files → app.** Every statement, spreadsheet, assumption pack and workspace file is untrusted. It may be malformed, oversized or deliberately malicious.
2. **App → disk.** Workspace writes must be atomic, encrypted and read back. Exports leave the encrypted boundary.
3. **Web content → native shell.** The web view gets no native permissions unless a capability grants them.
4. **Supply chain → build.** Third-party packages run on the developer machine and can end up in the shipped bundle.
5. **Device.** Anyone with access to an unlocked session can see data. This is explained to the owner, not solved by the app.

## 3. OWASP Top 10:2025 mapped to this app

Status key: ✅ done and tested in Phase 0 · 🟡 partly done · ⏳ planned (phase shown) · ➖ not applicable, with the reason.

### A01:2025 Broken Access Control (includes SSRF)
| Threat here | Control | Status |
|---|---|---|
| Someone at the computer opens the app and sees data | No data shown before unlock; encrypted workspace; inactivity lock (§3.4) | ⏳ Phase 1 |
| Web content gains native file access beyond what is needed | Tauri capability grants **no** permissions in Phase 0; later grants scoped to dialogs the owner opens | ✅ tested (`security-config.test.ts`) |
| App sends data to a remote host (SSRF/exfiltration) | CSP `connect-src 'self'`, `default-src 'none'`; lint bans `fetch`/XHR/WebSocket/`sendBeacon` in app code | ✅ tested (e2e: external fetch and image blocked) |

### A02:2025 Security Misconfiguration
| Threat here | Control | Status |
|---|---|---|
| Permissive content policy allows script injection | Strict CSP: no `unsafe-inline`/`unsafe-eval`; inline bootstrap scripts allowed by SHA-256 hash only; build fails on inline styles or handlers | ✅ tested |
| Devtools or global Tauri API exposed in release | `devtools: false`, `withGlobalTauri: false`, `freezePrototype: true` | ✅ tested |
| Installer downloads components from the internet | `webviewInstallMode: skip` (WebView2 is built into Windows 11) | ✅ tested |
| Framework telemetry during build | `NEXT_TELEMETRY_DISABLED=1` on every Next.js command | ✅ |
| Source maps leak code | `productionBrowserSourceMaps: false`; offline check fails on `.map` files | ✅ |

### A03:2025 Software Supply Chain Failures
| Threat here | Control | Status |
|---|---|---|
| Compromised or vulnerable package | Exact version pins (npm and Cargo), lock file with integrity hashes, `npm audit` in inventory, few dependencies | ✅ tested |
| Malicious install script | `.npmrc ignore-scripts=true` | ✅ tested |
| Packages from unexpected sources | Inventory fails if anything is not from registry.npmjs.org or lacks an integrity hash | ✅ |
| Known-vulnerable PDF.js (5.6.205 flagged by the PRD) | Use a current patched release and re-check advisories at each release | ⏳ Phase 4 |
| Unverified build shipped | Exact-build fingerprint (`artifacts/build-manifest.json`, `SHA256SUMS`) | ✅ |
| Rust crate advisories | `cargo audit` on the Windows build machine; commit `Cargo.lock` | ⏳ first Windows build |

### A04:2025 Cryptographic Failures
| Threat here | Control | Status |
|---|---|---|
| Workspace readable if the file is copied | AES-256-GCM authenticated encryption; PBKDF2-SHA256, 600,000 iterations (compatible with the PRD's prior format); unique random salt and nonce on every save | ⏳ Phase 1 |
| Plaintext left in browser storage | Lint bans `localStorage`/`sessionStorage`/`indexedDB`; e2e asserts storage and cookies stay empty | ✅ tested |
| Weak randomness | IDs use `crypto.randomUUID`; lint bans `Math.random` in app code | ✅ |
| Tampered or truncated workspace accepted | GCM tag verification; size limits; refuse without overwriting the original | ⏳ Phase 1 |

### A05:2025 Injection
| Threat here | Control | Status |
|---|---|---|
| Statement text containing HTML or script | React escapes all text; `dangerouslySetInnerHTML` banned by lint; CSP blocks injected scripts | ✅ tested |
| Dynamic code execution | `eval`/`new Function`/string timers blocked by CSP and lint | ✅ tested |
| Spreadsheet formula injection in exports (`=HYPERLINK(...)`) | Escape cells beginning `=`, `+`, `-`, `@`, tab or CR in every export | ⏳ Phase 2 (CSV) / 9 |
| Unbounded regex in user rules (ReDoS) | Rules use bounded token matching; no arbitrary user regex (§6.3) | ⏳ Phase 5 |

### A06:2025 Insecure Design
| Threat here | Control | Status |
|---|---|---|
| Money rounding errors that hide discrepancies | Integer minor units, BigInt arithmetic, named rounding modes, no implicit currency mixing | ✅ tested (65 money tests, PRD fixtures to the penny) |
| Unknown shown as zero | Coverage-gap primitives return gaps, never zeros; rule carried into every later phase | 🟡 primitives done |
| Credit and debit errors cancelling out | Independent, never-netted reconciliation checks (§7.1) | ⏳ Phase 3 |
| Real data in tests | Synthetic generator marks every record `SYNTHETIC`; no realistic identifiers | ✅ tested |

### A07:2025 Authentication Failures
| Threat here | Control | Status |
|---|---|---|
| Guessable passphrase | Passphrase-strength guidance at first save; slow key derivation | ⏳ Phase 1 |
| Passphrase persisted | Never stored; only a derived key in memory while unlocked | ⏳ Phase 1 |
| Session left open | Configurable inactivity lock; privacy screen is not treated as authentication | ⏳ Phase 1 |
| ➖ Online login, password reset, MFA | No accounts or server, so nothing to attack remotely | ➖ |

### A08:2025 Software or Data Integrity Failures
| Threat here | Control | Status |
|---|---|---|
| Interrupted save corrupts the only copy | Write to a new file, read back exact bytes, verify, then switch; keep versioned backups | ⏳ Phase 1 |
| Untrusted workspace or backup file | Authenticated decryption, then strict schema validation of every record (`fromRecord`, `parseId`, `parseIsoDate` validators exist now) | 🟡 validators done |
| Unreviewed update | Manual updates from reviewed files; fingerprint comparison; no auto-update service | ✅ by design (no updater) |

### A09:2025 Logging and Alerting Failures
| Threat here | Control | Status |
|---|---|---|
| Financial data or secrets in logs | `no-console` lint rule in app code; no telemetry; error screens show no stack traces or data | ✅ |
| Owner unaware of security-relevant events | Local audit trail for imports, restores, exports and rule changes (Appendix A) | ⏳ Phases 1–2 |

### A10:2025 Mishandling of Exceptional Conditions
| Threat here | Control | Status |
|---|---|---|
| Crash shows internals or data | `global-error.tsx` shows a plain message only | ✅ |
| Failure that claims success (e.g. "Saved" after a failed write) | Save status driven only by verified read-back (§3.4) | ⏳ Phase 1 |
| Partial import commits half a file | Imports are transactional; a bad file never blocks other files | ⏳ Phase 2 |
| Invalid values accepted silently | Typed errors for bad amounts, dates, currencies and IDs; precision loss refused unless rounding is explicit | ✅ tested |

## 4. Residual risks explained to the owner

- An offline app cannot protect an unlocked session, a compromised Windows account or malware on the device.
- Decrypted data sits in process memory while the app is unlocked.
- Exports and printed reports are outside the encryption boundary.
- A forgotten passphrase cannot be recovered.
- If the workspace is saved in a cloud-synced folder (OneDrive, iCloud), the encrypted file is synced. The app will warn when a path looks sync-managed (Phase 1).

## 5. Evidence and where it lives

| Evidence | Location |
|---|---|
| Unit tests (money, dates, IDs, release, config, synthetic data) | `src/**/*.test.ts`, `tests/unit`, `tests/synthetic` |
| Browser tests (CSP enforcement, offline, storage, accessibility) | `tests/e2e/shell.spec.ts` |
| Offline static scan | `artifacts/offline-check.json` (each build) |
| Build fingerprint | `artifacts/build-manifest.json`, `artifacts/SHA256SUMS` |
| Dependency inventory and audit | `docs/security/dependency-inventory.md` |
| Windows 11 Edge and Chrome evidence | `docs/windows-validation.md` (to be completed on the target machine) |
