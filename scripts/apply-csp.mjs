#!/usr/bin/env node
// Post-build step: add a strict Content-Security-Policy <meta> tag to every
// exported HTML page. Next.js emits a few inline bootstrap scripts; instead of
// allowing 'unsafe-inline' we allow exactly those scripts by SHA-256 hash.
// The build fails if a page contains anything the policy would have to relax
// for: inline <style>, style="" attributes or inline event handlers.
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { buildPolicy } from "./csp-policy.mjs";

const OUT = fileURLToPath(new URL("../out/", import.meta.url));

async function* htmlFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(full);
    else if (entry.name.endsWith(".html")) yield full;
  }
}

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
const FORBIDDEN = [
  { pattern: /<style[\s>]/i, reason: "inline <style> element" },
  { pattern: /\sstyle="/i, reason: "inline style attribute" },
  { pattern: /\son[a-z]+="/i, reason: "inline event handler attribute" },
  { pattern: /http-equiv="Content-Security-Policy"/i, reason: "page already has a CSP meta tag (apply-csp ran twice?)" },
];

const problems = [];
let pages = 0;

for await (const file of htmlFiles(OUT)) {
  const name = relative(OUT, file);
  let html = await readFile(file, "utf8");
  for (const { pattern, reason } of FORBIDDEN) {
    if (pattern.test(html)) problems.push(`${name}: ${reason}`);
  }
  const hashes = new Set();
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const attrs = match[1] ?? "";
    // JSON data blocks are not executed and need no hash.
    if (/type="application\/(ld\+)?json"/i.test(attrs)) continue;
    hashes.add(createHash("sha256").update(match[2] ?? "", "utf8").digest("base64"));
  }
  const policy = buildPolicy([...hashes].sort());
  const meta =
    `<meta http-equiv="Content-Security-Policy" content="${policy}"/>` +
    `<meta name="referrer" content="no-referrer"/>`;
  const charset = /<meta charSet="utf-8"\/>/i;
  if (charset.test(html)) html = html.replace(charset, (m) => m + meta);
  else if (/<head>/i.test(html)) html = html.replace(/<head>/i, (m) => m + meta);
  else problems.push(`${name}: no <head> to insert the policy into`);
  await writeFile(file, html);
  pages += 1;
}

if (problems.length) {
  console.error("CSP check failed:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`CSP applied to ${pages} page(s).`);
