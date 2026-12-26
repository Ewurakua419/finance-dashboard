#!/usr/bin/env node
// Reproducible-build check (PRD §3.2 exact-build fingerprint, §17.2). Builds
// twice from the same source and fails unless both fingerprints match, listing
// any files that differ. Run before recording release evidence.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MANIFEST = new URL("../artifacts/build-manifest.json", import.meta.url);
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

async function build() {
  execFileSync(npm, ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  return JSON.parse(await readFile(MANIFEST, "utf8"));
}

const first = await build();
const second = await build();
if (first.fingerprint === second.fingerprint) {
  console.log(`Reproducible: both builds have fingerprint ${first.fingerprint} (${first.fileCount} files).`);
} else {
  const a = new Map(first.files.map((f) => [f.path, f.sha256]));
  const b = new Map(second.files.map((f) => [f.path, f.sha256]));
  const paths = [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
  console.error(`NOT reproducible: ${first.fingerprint} vs ${second.fingerprint}. Differing files:\n  ${paths.join("\n  ")}`);
  process.exit(1);
}
