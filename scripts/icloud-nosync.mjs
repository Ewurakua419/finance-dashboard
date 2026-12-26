#!/usr/bin/env node
// Developer-only. Keeps node_modules out of iCloud Drive sync.
//
// iCloud skips folders whose names end in ".nosync", so the real packages
// live in node_modules.nosync and node_modules is a symlink to it. `npm ci`
// deletes that symlink and installs into a real node_modules folder, so run
// this after every install (`npm run setup` does both).
//
// Does nothing outside iCloud Drive or on Windows. Safe to run repeatedly.
import { lstat, readlink, rename, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LINK = join(ROOT, "node_modules");
const REAL = join(ROOT, "node_modules.nosync");

const inICloud = ROOT.includes("/Library/Mobile Documents/");
if (process.platform !== "darwin" || !inICloud) {
  console.log("Not in iCloud Drive: node_modules left as it is.");
  process.exit(0);
}

async function kind(path) {
  try {
    const s = await lstat(path);
    return s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : "other";
  } catch {
    return "missing";
  }
}

const link = await kind(LINK);
if (link === "link" && (await readlink(LINK)) === "node_modules.nosync" && (await kind(REAL)) === "dir") {
  console.log("node_modules already points to node_modules.nosync (not synced by iCloud).");
  process.exit(0);
}

if (link === "dir") {
  // Fresh install: replace any old copy with the new packages.
  await rm(REAL, { recursive: true, force: true });
  await rename(LINK, REAL);
} else if (link !== "missing") {
  await rm(LINK, { force: true });
}

if ((await kind(REAL)) !== "dir") {
  console.error("node_modules.nosync is missing. Run `npm run setup` to install packages.");
  process.exit(1);
}

await symlink("node_modules.nosync", LINK, "dir");
console.log("node_modules now points to node_modules.nosync (not synced by iCloud).");
