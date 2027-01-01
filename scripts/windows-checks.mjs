#!/usr/bin/env node
// Every release check in one go (PRD §3.3, §17.1, S-02). On Windows, start it
// by double-clicking RUN-CHECKS.cmd. It also runs on a Mac, where it uses the
// bundled Chromium and says so: that is a rehearsal, not Windows evidence.
//
//   (nothing)  all automatic checks, then the guided page
//   --auto     automatic checks only
//   --guide    the guided page only
//   --app      build the Windows app and check its Rust packages
//
// Results go to check-results/Windows-check-results.md (one file, no personal
// details: the user's folder and computer name are taken out).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { CHECK_FILES, NODE_MODULES, readState, ROOT, tidy, writeResults } from "./checks/results.mjs";

const args = new Set(process.argv.slice(2));
const win = process.platform === "win32";
const LOGS = join(ROOT, "check-results", "logs");
mkdirSync(LOGS, { recursive: true });
const bin = (path) => join(NODE_MODULES, path);
const state = readState();

/** Run a program, keep its output in a log file, and never stop the other checks. */
function run(command, commandArgs, { log, env = {}, shell = false }) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd: ROOT, env: { ...process.env, ...env }, shell, windowsHide: true });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const done = (code) => {
      // Colour codes make the log unreadable in Notepad.
      out = tidy(out.replace(/\u001b\[[0-9;]*[A-Za-z]/g, ""));
      writeFileSync(join(LOGS, `${log}.txt`), out);
      resolve({ ok: code === 0, out });
    };
    child.on("error", (e) => {
      out += String(e);
      done(1);
    });
    child.on("close", done);
  });
}

const node = (script, scriptArgs, options) => run(process.execPath, [bin(script), ...scriptArgs], options);
const found = (out, pattern) => out.match(pattern)?.[0].replace(/\s+/g, " ").trim() ?? "";

async function check(key, title, work, describe) {
  const started = Date.now();
  console.log(`  ...  ${title}`);
  const { ok, out } = await work();
  const seconds = Math.round((Date.now() - started) / 1000);
  const detail = describe?.(out) ?? "";
  state.automatic[key] = { title, ok, seconds, detail, tail: ok ? "" : out.trim().split("\n").slice(-25).join("\n"), at: new Date().toISOString() };
  writeResults(state);
  console.log(`  ${ok ? "PASS" : "FAIL"} ${title}${detail ? ` (${detail})` : ""}, ${seconds}s`);
  return ok;
}

function registryVersion(key) {
  const r = spawnSync("reg", ["query", key, "/v", "pv"], { encoding: "utf8", windowsHide: true });
  return r.stdout?.match(/pv\s+REG_SZ\s+([\d.]+)/)?.[1] ?? null;
}
function browserVersion(id) {
  for (const root of ["HKLM\\SOFTWARE\\WOW6432Node", "HKLM\\SOFTWARE", "HKCU\\SOFTWARE"]) {
    const v = registryVersion(`${root}\\${id}`);
    if (v && v !== "0.0.0.0") return v;
  }
  return null;
}

function describeComputer() {
  state.computer = {
    system: win ? `Windows ${Number(release().split(".")[2]) >= 22000 ? "11" : "10 or older"} (build ${release()})` : `${process.platform} ${release()}: a rehearsal, NOT Windows evidence`,
    node: process.version,
    edge: win ? (browserVersion("Microsoft\\EdgeUpdate\\Clients\\{56EB18F8-B008-4CBD-B6D2-8C97FE7E9062}") ?? "not found") : "not used",
    chrome: win ? (browserVersion("Google\\Update\\Clients\\{8A69D345-D564-463C-AFF1-A69D9E530F96}") ?? "not found") : "not used",
    webview2: win ? (browserVersion("Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}") ?? "not found") : "not used",
  };
  const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  state.source = commit.status === 0 ? `git ${commit.stdout.trim()}` : "from a zip file";
}

/** Install the exact pinned packages, only when they're missing or the list has changed. */
async function install() {
  const wanted = createHash("sha256").update(readFileSync(join(ROOT, "package-lock.json"))).digest("hex");
  const marker = join(NODE_MODULES, ".installed-for");
  const ready = existsSync(bin("next/package.json")) && (!win || (existsSync(marker) && readFileSync(marker, "utf8") === wanted));
  if (ready) return true;
  const ok = await check("install", "Download the developer tools (the first time only, a few minutes)", () => run("npm ci", [], { log: "install", shell: true }));
  if (ok) writeFileSync(marker, wanted);
  return ok;
}

async function automatic() {
  state.automatic = {};
  console.log("\nAutomatic checks. Leave the computer on and plugged in. This can take 10 to 30 minutes.\n");
  if (!(await install())) return;
  // In groups: things that don't affect each other run together, heavy things don't.
  await Promise.all([
    check("types", "Code types", () => node("typescript/bin/tsc", ["--noEmit"], { log: "types" })),
    check("lint", "Code rules", () => node("eslint/bin/eslint.js", ["."], { log: "lint" })),
    check("audit", "Known security problems in packages", () => run("npm audit", [], { log: "audit", shell: true }), (o) => found(o, /found \d+ vulnerabilities|\d+ vulnerabilities.*/)),
  ]);
  await check("unit", "Calculations and records", () => node("vitest/vitest.mjs", ["run", "--coverage"], { log: "unit" }), (o) => found(o, /Tests\s+.*/));
  const built = await check("build", "Build the app twice, with identical results", () => run(process.execPath, ["scripts/check-reproducible.mjs"], { log: "build" }), (o) => found(o, /fingerprint [0-9a-f]{64}/));
  const test = (key, title, project) =>
    check(key, title, () => node("@playwright/test/cli.js", ["test", `--project=${project}`, "--reporter=list", `--output=test-results/${project}`], { log: key, env: win ? { PW_TARGET_BROWSERS: "1" } : {} }), (o) => found(o, /\d+ passed/));
  if (built && win) {
    // One after the other: both use the same local address.
    await test("edge", "The whole app in Microsoft Edge", "msedge");
    await test("chrome", "The whole app in Google Chrome", "chrome");
  } else if (built) {
    await test("chromium", "The whole app in Chromium (not Edge or Chrome)", "chromium");
  } else {
    state.automatic.browsers = { title: "The whole app in Edge and Chrome", ok: false, seconds: 0, detail: "not run, because the build failed", tail: "", at: new Date().toISOString() };
    writeResults(state);
  }
  await check("zones", "Dates in four time zones", () => run(process.execPath, ["scripts/test-timezones.mjs"], { log: "zones" }));
}

async function buildApp() {
  if (!win) return console.log("The Windows app can only be built on Windows.");
  if (!(await install())) return;
  console.log("\nBuilding the Windows app. The first time can take 10 to 20 minutes.\n");
  const ok = await check("app", "Build the Windows app and its installer", () => node("@tauri-apps/cli/tauri.js", ["build"], { log: "app" }));
  if (spawnSync("cargo", ["audit", "--version"], { windowsHide: true }).status !== 0) await check("cargo-audit-tool", "Get the Rust security checker", () => run("cargo", ["install", "cargo-audit", "--locked"], { log: "cargo-audit-tool" }));
  await check("cargo-audit", "Known security problems in Rust packages", () => run("cargo", ["audit", "--file", "src-tauri/Cargo.lock"], { log: "cargo-audit" }));
  if (ok) console.log("\nThe app: src-tauri\\target\\release\\household-finance.exe\nThe installer is in: src-tauri\\target\\release\\bundle\\nsis\n\nDouble-click RUN-CHECKS.cmd for the guided checks.");
}

async function guide() {
  if (!(await install())) return;
  rmSync(CHECK_FILES, { recursive: true, force: true });
  await run(process.execPath, [bin("vitest/vitest.mjs"), "run", "tests/synthetic/write-pdfs.test.ts"], { log: "check-files", env: { CHECK_FILES_DIR: CHECK_FILES } });
  if (!existsSync(join(ROOT, "out", "index.html"))) {
    console.log("The app hasn't been built, so the guided checks can't start. Run the automatic checks first.");
    return;
  }
  const { serveGuide } = await import("./checks/guide-server.mjs");
  await serveGuide(state);
}

/** After a full pass, a second double-click can go straight back to the guided page. */
async function wantsAutomatic() {
  if (args.has("--guide")) return false;
  const before = Object.values(state.automatic);
  if (args.has("--auto") || !process.stdin.isTTY || !state.automatic.zones || before.some((c) => !c.ok)) return true;
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await ask.question(`Every automatic check passed on ${state.automatic.zones.at.slice(0, 10)}.\nPress Enter to go on to the guided page, or type R and press Enter to run them all again (do this if the code has changed): `);
  ask.close();
  return /^r/i.test(answer.trim());
}

describeComputer();
writeResults(state);
if (args.has("--app")) await buildApp();
else {
  if (await wantsAutomatic()) await automatic();
  const failed = Object.values(state.automatic).filter((c) => !c.ok).length;
  console.log(`\n${failed === 0 ? "Every automatic check passed." : `${failed} automatic check${failed === 1 ? "" : "s"} failed.`}\nResults: check-results/Windows-check-results.md\n`);
  if (!args.has("--auto")) await guide();
}
if (Object.values(state.automatic).some((c) => !c.ok)) process.exitCode = 1;
