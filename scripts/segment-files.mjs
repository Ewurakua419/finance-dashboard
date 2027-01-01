#!/usr/bin/env node
// Post-build fix for Windows. The menu loads each page from files named like
// `__next.accounts.__PAGE__.txt`. Next.js 16.5.3 builds that name by replacing
// "/" with ".", so on Windows, where paths use "\", it writes
// `__next.accounts\__PAGE__.txt` instead: a folder and a file the app never
// asks for. Browsers then log errors, and the Windows app's menu does nothing.
// This gives the files the same names on every system. It changes nothing on
// a Mac. scripts/check-offline.mjs fails the build if any are left.
import { readdir, rename, rmdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Move everything inside `dir` up beside it, as `dir.name`. */
async function flatten(dir) {
  let moved = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const from = join(dir, entry.name);
    if (entry.isDirectory()) moved += await flatten(from);
  }
  for (const name of await readdir(dir)) {
    const to = `${dir}.${name}`;
    if (await stat(to).catch(() => null)) throw new Error(`${to} already exists`);
    await rename(join(dir, name), to);
    moved += 1;
  }
  await rmdir(dir);
  return moved;
}

export async function fixSegmentFiles(root) {
  let moved = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "_next") continue;
    const dir = join(root, entry.name);
    moved += entry.name.startsWith("__next.") ? await flatten(dir) : await fixSegmentFiles(dir);
  }
  return moved;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const moved = await fixSegmentFiles(fileURLToPath(new URL("../out/", import.meta.url)));
  console.log(`Page files: ${moved === 0 ? "names already right" : `${moved} renamed`}.`);
}
