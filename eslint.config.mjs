// ESLint flat config.
// Security-relevant rules are tagged with the OWASP Top 10:2025 category or
// PRD section they enforce. See docs/security/threat-model.md.
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const networkBan = [
  { name: "fetch", message: "No network access from app code (PRD §3.1, OWASP A01 SSRF/data exfiltration). The app is offline-only." },
  { name: "XMLHttpRequest", message: "No network access from app code (PRD §3.1)." },
  { name: "WebSocket", message: "No network access from app code (PRD §3.1)." },
  { name: "EventSource", message: "No network access from app code (PRD §3.1)." },
  { name: "localStorage", message: "No plaintext browser storage of financial data (PRD §3.4, OWASP A04). Use the encrypted workspace." },
  { name: "sessionStorage", message: "No plaintext browser storage of financial data (PRD §3.4, OWASP A04)." },
  { name: "indexedDB", message: "No plaintext browser storage of financial data (PRD §3.4, OWASP A04)." },
];

const config = [
  {
    ignores: [
      "node_modules/**",
      "node_modules.nosync/**",
      ".next/**",
      ".next.nosync/**",
      "out/**",
      "public/vendor/**",
      "artifacts/**",
      "check-results/**",
      "out.nosync/**",
      "vendor.nosync/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "src-tauri/**",
      "next-env.d.ts",
    ],
  },
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      // OWASP A05 Injection: no dynamic code execution.
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      // OWASP A05: no raw HTML injection (imported statement text is untrusted).
      "react/no-danger": "error",
      // PRD §3.1 offline boundary + §3.4 no plaintext persistence.
      "no-restricted-globals": ["error", ...networkBan],
      "no-restricted-properties": [
        "error",
        { object: "navigator", property: "sendBeacon", message: "No telemetry or network beacons (PRD §3.1)." },
        { object: "window", property: "fetch", message: "No network access from app code (PRD §3.1)." },
        { object: "window", property: "localStorage", message: "No plaintext browser storage (PRD §3.4)." },
        { object: "window", property: "sessionStorage", message: "No plaintext browser storage (PRD §3.4)." },
        { object: "Math", property: "random", message: "Use crypto.getRandomValues / crypto.randomUUID (OWASP A04)." },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='style']",
          message: "Inline style attributes are blocked by the strict CSP (style-src 'self'). Use a CSS class.",
        },
        {
          selector: "JSXAttribute[name.name='target'][value.value='_blank']",
          message: "No external links or new windows from the app (PRD §3.2 unsafe links).",
        },
      ],
      // OWASP A09: do not write financial data or secrets to logs.
      "no-console": "error",
    },
  },
  {
    files: ["src/lib/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  {
    files: ["**/*.test.ts", "tests/**/*.ts", "scripts/**/*.{mjs,ts}", "*.config.{ts,mjs}"],
    rules: {
      "no-console": "off",
      "no-restricted-properties": "off",
    },
  },
];

export default config;
