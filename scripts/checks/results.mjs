// What the check runner and the guided page share: where things are, the saved
// state, and the one results file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const NODE_MODULES = join(ROOT, "node_modules");
export const RESULTS = join(ROOT, "check-results");
export const CHECK_FILES = join(RESULTS, "files-to-use");
const STATE = join(RESULTS, "state.json");
const REPORT = join(RESULTS, "Windows-check-results.md");

export const LIST = JSON.parse(readFileSync(join(ROOT, "tests/manual/windows-checks.json"), "utf8"));
export const PLACES = { edge: "Edge", chrome: "Chrome", app: "Windows app" };

/** Take out the user's folder, name and computer name, so the results can be shared. */
export function tidy(text) {
  let out = text;
  const swap = (value, label) => {
    if (value && value.length > 2) out = out.split(value).join(label);
  };
  swap(ROOT.replace(/[\\/]$/, ""), "[project]");
  swap(ROOT.replace(/[\\/]$/, "").replaceAll("\\", "/"), "[project]");
  swap(homedir(), "[home]");
  swap(homedir().replaceAll("\\", "/"), "[home]");
  swap(hostname(), "[computer]");
  swap(userInfo().username, "[user]");
  return out;
}

export function readState() {
  const empty = { computer: {}, source: "", automatic: {}, byHand: {} };
  if (!existsSync(STATE)) return empty;
  try {
    return { ...empty, ...JSON.parse(readFileSync(STATE, "utf8")) };
  } catch {
    return empty;
  }
}

const cell = (s) => String(s ?? "").replace(/[\r\n]+/g, " ").replaceAll("|", "\\|");

export function report(state) {
  const autos = Object.values(state.automatic);
  const steps = LIST.byHand.flatMap((s) => s.places.map((place) => ({ ...s, place, answer: state.byHand[`${s.id}:${place}`] })));
  const count = (r) => steps.filter((s) => s.answer?.result === r).length;
  const waiting = steps.filter((s) => !s.answer?.result).length;
  const lines = [
    "# Check results",
    "",
    "Made by RUN-CHECKS. It has no financial figures, and your name, folder and computer name are taken out.",
    "",
    `- Computer: ${state.computer.system ?? ""}`,
    `- Edge ${state.computer.edge ?? "?"}, Chrome ${state.computer.chrome ?? "?"}, WebView2 ${state.computer.webview2 ?? "?"}, Node.js ${state.computer.node ?? "?"}`,
    `- Code: ${state.source}`,
    `- Automatic: ${autos.filter((c) => c.ok).length} passed, ${autos.filter((c) => !c.ok).length} failed`,
    `- By hand: ${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped, ${waiting} not done yet`,
    "",
    "## Automatic",
    "",
    "| Check | Result | Detail | Time | When |",
    "|---|---|---|---|---|",
    ...autos.map((c) => `| ${cell(c.title)} | ${c.ok ? "PASS" : "**FAIL**"} | ${cell(c.detail)} | ${c.seconds}s | ${c.at.slice(0, 16).replace("T", " ")} |`),
    "",
    "## By hand",
    "",
    "| Check | Where | Result | Note |",
    "|---|---|---|---|",
    ...steps.map((s) => `| ${cell(s.title)} | ${PLACES[s.place]} | ${{ pass: "PASS", fail: "**FAIL**", skip: "Skipped" }[s.answer?.result] ?? "Not done yet"} | ${cell(s.answer?.note)} |`),
    "",
  ];
  for (const c of autos.filter((x) => !x.ok && x.tail)) lines.push(`## What failed: ${c.title}`, "", "```text", c.tail.replaceAll("```", "'''"), "```", "");
  return tidy(lines.join("\n"));
}

export function writeResults(state) {
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(STATE, JSON.stringify(state, null, 1));
  writeFileSync(REPORT, report(state));
}
