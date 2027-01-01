#!/usr/bin/env node
// Developer-only. Keeps node_modules, the Next.js build cache (.next), the
// exported app (out) and the copied PDF/OCR files (public/vendor) out of iCloud
// Drive sync, and clears the "name 2" duplicates iCloud left beside them.
//
// iCloud skips folders whose names end in ".nosync", so the real folders are
// node_modules.nosync, .next.nosync, out.nosync and vendor.nosync, and the
// usual names are symlinks to them. Without this, iCloud uploads thousands of package files
// and creates "name 2" duplicates inside .next, which made the typecheck hang
// on a duplicate that iCloud had evicted from the disk.
//
// `npm ci` deletes the node_modules symlink and installs into a real folder,
// so run this after every install (`npm run setup` does both).
//
// (With output "export", Next.js's distDir option moves the exported app, not
// the build cache. next.config.ts uses it so that Next.js, which deletes and
// recreates its output folder, doesn't delete the `out` link.)
//
// Does nothing outside iCloud Drive or on Windows. Safe to run repeatedly.
import { lstat, mkdir, readdir, readlink, rename, rm, symlink } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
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
 * @param {string} name folder name (node_modules, .next, out, public/vendor)
 * @param {"keep-contents" | "discard-contents"} existing what to do with a real folder found in place of the link
 * @param {boolean} createIfMissing create an empty .nosync folder when there is none
 * @param {string} folder the real folder, from the project root
 */
async function keepOutOfSync(name, existing, createIfMissing, folder = `${name}.nosync`) {
  const link = join(ROOT, name);
  const real = join(ROOT, folder);
  // Links are relative, so the project folder can be moved.
  const realName = relative(dirname(link), real);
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
  await mkdir(dirname(link), { recursive: true });
  await symlink(realName, link, "dir");
  console.log(`${name} now points to ${realName} (not synced by iCloud).`);
  return true;
}

/** Folders that only ever hold generated files, so a "name 2" copy of one is safe to delete. */
const GENERATED = ["node_modules", ".next", "out", "coverage", "artifacts", "test-results", "playwright-report"];

async function clearDuplicates() {
  for (const entry of await readdir(ROOT, { withFileTypes: true })) {
    const original = entry.name.replace(/ \d+$/, "");
    if (original === entry.name || !entry.isDirectory() || !GENERATED.includes(original)) continue;
    await rm(join(ROOT, entry.name), { recursive: true, force: true });
    console.log(`Removed the iCloud duplicate "${entry.name}".`);
  }
}

const ok = [
  await keepOutOfSync("node_modules", "keep-contents", false),
  await keepOutOfSync(".next", "discard-contents", true),
  await keepOutOfSync("out", "discard-contents", true),
  await keepOutOfSync("public/vendor", "discard-contents", true, "vendor.nosync"),
];
await clearDuplicates();
if (ok.includes(false)) process.exit(1);
