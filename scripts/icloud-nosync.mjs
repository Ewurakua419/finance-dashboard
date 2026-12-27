#!/usr/bin/env node
// Developer-only. Keeps node_modules and the Next.js build cache (.next) out
// of iCloud Drive sync.
//
// iCloud skips folders whose names end in ".nosync", so the real folders are
// node_modules.nosync and .next.nosync, and node_modules and .next are
// symlinks to them. Without this, iCloud uploads thousands of package files
// and creates "name 2" duplicates inside .next, which made the typecheck hang
// on a duplicate that iCloud had evicted from the disk.
//
// `npm ci` deletes the node_modules symlink and installs into a real folder,
// so run this after every install (`npm run setup` does both).
//
// (Next.js's distDir option is not a substitute: with output "export" it moves
// the exported app, not the build cache.)
//
// Does nothing outside iCloud Drive or on Windows. Safe to run repeatedly.
import { lstat, mkdir, readlink, rename, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const inICloud = ROOT.includes("/Library/Mobile Documents/");
if (process.platform !== "darwin" || !inICloud) {
  console.log("Not in iCloud Drive: folders left as they are.");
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

/**
 * @param {string} name folder name (node_modules, .next)
 * @param {"keep-contents" | "discard-contents"} existing what to do with a real folder found in place of the link
 * @param {boolean} createIfMissing create an empty .nosync folder when there is none
 */
async function keepOutOfSync(name, existing, createIfMissing) {
  const link = join(ROOT, name);
  const realName = `${name}.nosync`;
  const real = join(ROOT, realName);
  const linkKind = await kind(link);
  if (linkKind === "link" && (await readlink(link)) === realName && (await kind(real)) === "dir") {
    console.log(`${name} already points to ${realName} (not synced by iCloud).`);
    return true;
  }
  if (linkKind === "dir") {
    if (existing === "keep-contents") {
      // Fresh install: replace any old copy with the new packages.
      await rm(real, { recursive: true, force: true });
      await rename(link, real);
    } else {
      // A cache: may hold iCloud duplicates, so start clean.
      await rm(link, { recursive: true, force: true });
    }
  } else if (linkKind !== "missing") {
    await rm(link, { force: true });
  }
  if ((await kind(real)) !== "dir") {
    if (!createIfMissing) {
      console.error(`${realName} is missing. Run \`npm run setup\` to install packages.`);
      return false;
    }
    await mkdir(real);
  }
  await symlink(realName, link, "dir");
  console.log(`${name} now points to ${realName} (not synced by iCloud).`);
  return true;
}

const ok = [await keepOutOfSync("node_modules", "keep-contents", false), await keepOutOfSync(".next", "discard-contents", true)];
if (ok.includes(false)) process.exit(1);
