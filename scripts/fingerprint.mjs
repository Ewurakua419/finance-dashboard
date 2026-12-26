#!/usr/bin/env node
// Exact-build fingerprint (PRD §3.2 "exact-build fingerprint", §17.2 "exact
// build hashes", S-08). Hashes every file in ./out and writes
// artifacts/build-manifest.json. The overall fingerprint is the SHA-256 of
// the sorted "<sha256>  <path>" lines, so any change to any file changes it.
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = join(ROOT, "out");
const ARTIFACTS = join(ROOT, "artifacts");

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const files = [];
for await (const file of walk(OUT)) {
  const bytes = await readFile(file);
  files.push({
    path: relative(OUT, file).split(sep).join("/"),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

const lines = files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n";
const fingerprint = createHash("sha256").update(lines).digest("hex");
const pkg = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));

const manifest = {
  app: pkg.name,
  version: pkg.version,
  fingerprint,
  generatedAt: new Date().toISOString(),
  gitCommit: git(["rev-parse", "HEAD"]),
  gitDirty: (git(["status", "--porcelain"]) ?? "") !== "",
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  fileCount: files.length,
  totalBytes: files.reduce((acc, f) => acc + f.bytes, 0),
  files,
};

await mkdir(ARTIFACTS, { recursive: true });
await writeFile(join(ARTIFACTS, "build-manifest.json"), JSON.stringify(manifest, null, 2));
await writeFile(join(ARTIFACTS, "SHA256SUMS"), lines);
console.log(`Build fingerprint ${fingerprint} (${files.length} files)`);
