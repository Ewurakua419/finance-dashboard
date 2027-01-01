#!/usr/bin/env node
// Makes artifacts/household-finance-for-windows.zip: the project as it is now,
// saved or not, without Mac-only folders, downloaded packages, builds or
// anything git ignores (so no workspaces, statements or .env files).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ZIP = join(ROOT, "artifacts", "household-finance-for-windows.zip");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const files = [...new Set(git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0"))]
  .filter((f) => f !== "" && existsSync(join(ROOT, f)) && !f.endsWith(".DS_Store"))
  .sort();
const stray = files.filter((f) => /\.hfw$/.test(f) && !f.startsWith("tests/fixtures/"));
if (stray.length > 0) throw new Error(`These workspaces shouldn't be shared: ${stray.join(", ")}`);

mkdirSync(join(ROOT, "artifacts"), { recursive: true });
rmSync(ZIP, { force: true });
execFileSync("zip", ["-q", "-X", ZIP, "-@"], { cwd: ROOT, input: files.join("\n") });
console.log(`${files.length} files, ${(statSync(ZIP).size / 1024 / 1024).toFixed(1)} MB: artifacts/household-finance-for-windows.zip`);
console.log("On Windows: right-click it, choose Extract All, open the folder and double-click RUN-CHECKS.cmd.");
