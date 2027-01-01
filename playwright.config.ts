import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the exact static build in ./out, served on
 * loopback by scripts/serve-out.mjs (a developer-only tool, never shipped).
 *
 * By default the bundled Chromium is used. On the Windows 11 validation
 * machine set PW_TARGET_BROWSERS=1 to run against the installed Microsoft Edge
 * and Google Chrome as required by PRD §3.3 / S-02.
 */
const targetBrowsers = process.env.PW_TARGET_BROWSERS === "1";
const PORT = 4173;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: targetBrowsers
    ? [
        { name: "msedge", use: { ...devices["Desktop Edge"], channel: "msedge" } },
        { name: "chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
      ]
    : [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The second one answers like the Windows app does (tests/e2e/app-shell.spec.ts).
  webServer: [PORT, PORT + 2].map((port) => ({
    command: `node scripts/serve-out.mjs --port ${port}${port === PORT ? "" : " --app-shell"}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  })),
});
