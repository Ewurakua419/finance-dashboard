#!/usr/bin/env node
// Copies the PDF reader (pdf.js) and the local text-recognition engine
// (tesseract.js, its WebAssembly core and English language data) from
// node_modules into public/vendor/, so the built app carries them as local
// files (PRD §3.1: no remote OCR, no CDN, works offline; T12).
//
// Both libraries contain *default* CDN addresses that are only used when the
// caller doesn't say where the files are. The app always says, and the
// Content Security Policy blocks other origins anyway; as a third layer this
// script rewrites those defaults to a local path that doesn't exist, so a
// configuration mistake fails locally instead of reaching the internet.
// Source-map references are removed (no maps are shipped).
//
// The copy is deterministic (same inputs → same bytes), so reproducible-build
// fingerprints still hold. public/vendor/ is generated, not committed.
// Writes public/vendor/manifest.json listing every file with its package
// version and SHA-256, as evidence for the dependency inventory.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NM = join(ROOT, "node_modules");
const OUT = join(ROOT, "public", "vendor");

/** Remote defaults inside the vendor files, replaced with a local dead path. */
const REMOTE_DEFAULTS = [/https:\/\/cdn\.jsdelivr\.net\/npm\//g, /https:\/\/unpkg\.com\//g];
const DEAD_LOCAL_PATH = "/vendor/not-configured/";
const SOURCE_MAP = /\n?\/\/# sourceMappingURL=\S+\s*$/;

async function pkgVersion(name) {
  return JSON.parse(await readFile(join(NM, name, "package.json"), "utf8")).version;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** [package, source path inside package, destination inside public/vendor, patch text?] */
async function plan() {
  const files = [
    ["pdfjs-dist", "build/pdf.min.mjs", "pdfjs/pdf.min.js", true],
    ["pdfjs-dist", "build/pdf.worker.min.mjs", "pdfjs/pdf.worker.min.js", true],
    ["pdfjs-dist", "wasm/openjpeg.wasm", "pdfjs/wasm/openjpeg.wasm", false],
    ["pdfjs-dist", "wasm/jbig2.wasm", "pdfjs/wasm/jbig2.wasm", false],
    ["pdfjs-dist", "wasm/qcms_bg.wasm", "pdfjs/wasm/qcms_bg.wasm", false],
    ["pdfjs-dist", "LICENSE", "pdfjs/LICENSE.txt", false],
    ["tesseract.js", "dist/tesseract.esm.min.js", "tesseract/tesseract.esm.min.js", true],
    ["tesseract.js", "dist/worker.min.js", "tesseract/worker.min.js", true],
    ["tesseract.js", "LICENSE.md", "tesseract/LICENSE.txt", false],
    ["tesseract.js-core", "tesseract-core-lstm.wasm.js", "tesseract/core/tesseract-core-lstm.wasm.js", true],
    ["tesseract.js-core", "tesseract-core-simd-lstm.wasm.js", "tesseract/core/tesseract-core-simd-lstm.wasm.js", true],
    ["tesseract.js-core", "tesseract-core-relaxedsimd-lstm.wasm.js", "tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js", true],
    ["tesseract.js-core", "LICENSE", "tesseract/core/LICENSE.txt", false],
    ["@tesseract.js-data/eng", "4.0.0_best_int/eng.traineddata.gz", "tesseract/lang/eng.traineddata.gz", false],
  ];
  for (const dir of ["cmaps", "standard_fonts", "iccs"]) {
    for (const name of (await readdir(join(NM, "pdfjs-dist", dir))).sort()) {
      files.push(["pdfjs-dist", `${dir}/${name}`, `pdfjs/${dir}/${name}`, false]);
    }
  }
  return files;
}

async function main() {
  // Empty the folder rather than replace it: in iCloud Drive it is a link to a
  // folder that isn't synced (scripts/icloud-nosync.mjs).
  await mkdir(OUT, { recursive: true });
  for (const name of await readdir(OUT)) await rm(join(OUT, name), { recursive: true, force: true });
  const manifest = { generatedBy: "scripts/vendor-assets.mjs", note: "Generated; do not edit or commit.", packages: {}, files: [] };
  for (const [pkg, from, to, patch] of await plan()) {
    manifest.packages[pkg] ??= await pkgVersion(pkg);
    const source = join(NM, pkg, from);
    const target = join(OUT, to);
    await mkdir(dirname(target), { recursive: true });
    const original = await readFile(source);
    let replaced = 0;
    if (patch) {
      let text = original.toString("utf8");
      for (const pattern of REMOTE_DEFAULTS) {
        text = text.replace(pattern, () => {
          replaced += 1;
          return DEAD_LOCAL_PATH;
        });
      }
      text = text.replace(SOURCE_MAP, "\n");
      await writeFile(target, text);
    } else {
      await copyFile(source, target);
    }
    const written = await readFile(target);
    manifest.files.push({ path: relative(OUT, target), package: pkg, source: from, sourceSha256: sha256(original), sha256: sha256(written), remoteDefaultsRemoved: replaced });
  }
  await writeFile(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const total = manifest.files.length;
  const removed = manifest.files.reduce((n, f) => n + f.remoteDefaultsRemoved, 0);
  console.log(`vendor-assets: ${total} files copied to public/vendor (${removed} remote default address(es) disabled).`);
}

await main();
