#!/usr/bin/env node
// Post-build offline boundary check (PRD §3.1, §3.2, T12; OWASP A01/A02:2025).
//
// Scans every file in ./out for:
//   1. Any http(s) URL. Each must match an allow-listed INERT pattern (text in
//      error messages, XML namespaces, feature-detection strings). Anything
//      else fails the build, because it could be a remote resource or beacon.
//   2. HTML src/href attributes that point off-origin.
//   3. Source maps (they would ship our source and are not needed).
// Writes artifacts/offline-check.json as evidence.
//
// This is a static indicator. The authoritative evidence is the network
// observation in tests/e2e (and the Windows trace required by S-02).
import { fileURLToPath } from "node:url";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";

const OUT = fileURLToPath(new URL("../out/", import.meta.url));
const ARTIFACTS = fileURLToPath(new URL("../artifacts/", import.meta.url));

const INERT = [
  { pattern: /^http:\/\/www\.w3\.org\/(1999\/xlink|2000\/svg|1999\/xhtml|XML\/1998\/namespace|1998\/Math\/MathML)$/, reason: "XML/SVG namespace identifier, never fetched" },
  { pattern: /^https:\/\/react\.dev\/errors\/$/, reason: "React production error-message decoder link (text only)" },
  { pattern: /^https:\/\/nextjs\.org\/docs\//, reason: "Next.js error-message documentation link (text only)" },
  { pattern: /^https:\/\/github\.com\/zloirock\/core-js(\/blob\/v[\d.]+\/LICENSE)?$/, reason: "core-js licence comment" },
  { pattern: /^https:\/\/(x|a@b|тест|a|a\/c%20d\?a=1&c=3|a#б)$/, reason: "core-js URL feature-detection test string (new URL(...) parse check), never fetched" },
  { pattern: /^http:\/\/n$/, reason: "Next.js placeholder base passed to new URL() when parsing a relative path, never fetched" },
  // Written into the XLSX reconciliation report (src/lib/export/xlsx.ts): Office Open XML
  // namespace and relationship-type identifiers that the file format requires, never fetched.
  {
    pattern: /^http:\/\/schemas\.openxmlformats\.org\/(spreadsheetml\/2006\/main|officeDocument\/2006\/(relationships(\/(officeDocument|worksheet|styles|extended-properties))?|extended-properties)|package\/2006\/(relationships(\/metadata\/core-properties)?|metadata\/core-properties|content-types))$/,
    reason: "Office Open XML namespace / relationship type written into the XLSX report, never fetched",
  },
  { pattern: /^http:\/\/purl\.org\/dc\/(elements\/1\.1|terms|dcmitype)\/$/, reason: "Dublin Core namespace in the XLSX report's document properties, never fetched" },
  { pattern: /^http:\/\/www\.w3\.org\/2001\/XMLSchema-instance$/, reason: "XML Schema instance namespace in the XLSX report's document properties, never fetched" },
];

/**
 * Inert addresses inside the bundled pdf.js files (vendor/pdfjs/*). Each is
 * text, never fetched: licence headers, XML/XFA/XMP namespace identifiers,
 * placeholder bases passed to new URL() when checking whether a link in a
 * PDF is absolute, and the "http://" prefix pdf.js adds to "www." links it
 * displays (the app shows no links from PDFs). Scoped to those files only.
 */
const VENDOR_INERT = [
  { file: /^vendor\/(pdfjs|tesseract)\//, pattern: /^http:\/\/www\.apache\.org\/licenses\/(LICENSE-2\.0)?$/, reason: "Apache-2.0 licence text of a bundled library" },
  { file: /^vendor\/pdfjs\//, pattern: /^http:\/\/www\.w3\.org\/(1999\/xhtml|2000\/svg|1999\/XSL\/Transform|2000\/09\/xmldsig#?)$/, reason: "XML namespace identifier, never fetched" },
  { file: /^vendor\/pdfjs\//, pattern: /^http:\/\/ns\.adobe\.com\/(xdp|xdp\/pdf|xfdf|xmpmeta)\/?$/, reason: "Adobe XDP/XFDF/XMP namespace identifier, never fetched" },
  { file: /^vendor\/pdfjs\//, pattern: /^http:\/\/www\.xfa\.org\/schema\/[a-z-]+\/([\d.]+\/)?$/, reason: "XFA schema namespace identifier, never fetched (XFA is disabled)" },
  { file: /^vendor\/pdfjs\//, pattern: /^https?:\/\/(example\.com|foo\.bar)$/, reason: "placeholder base for new URL() when testing whether a PDF link is absolute, never fetched" },
  { file: /^vendor\/pdfjs\/pdf(\.worker)?\.min\.js$/, pattern: /^http:\/\/\$$/, reason: "start of the template `http://${…}` that prefixes www. links inside a PDF; the app never displays or opens PDF links" },
];

const TEXT_EXTENSIONS = new Set([".html", ".js", ".mjs", ".css", ".txt", ".json", ".svg", ".webmanifest"]);
const URL_PATTERN = /https?:\/\/[^\s"'`<>()\\,;{}[\]]+/g;
const ATTR_PATTERN = /\s(?:src|href|action|poster|data)="([^"]+)"/gi;

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

const findings = [];
const failures = [];
let filesScanned = 0;

for await (const file of walk(OUT)) {
  const name = relative(OUT, file);
  // Next.js never emits names with spaces. "index 2.html" or "_next 2/" are
  // copies made by a sync service (e.g. iCloud Drive) and must never be
  // fingerprinted or shipped.
  if (/\s/.test(name)) {
    failures.push({ file: name, issue: "unexpected file (sync-service duplicate?): delete out/ and rebuild" });
    continue;
  }
  // A Windows build needs scripts/segment-files.mjs, or the menu stops working.
  if (/(^|[\\/])__next\.[^\\/]*[\\/]/.test(name)) {
    failures.push({ file: name, issue: "page file the app can't find: run scripts/segment-files.mjs" });
    continue;
  }
  if (name.endsWith(".map")) {
    failures.push({ file: name, issue: "source map shipped in build" });
    continue;
  }
  if (!TEXT_EXTENSIONS.has(extname(file))) continue;
  filesScanned += 1;
  const text = await readFile(file, "utf8");

  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(/[.`]+$/, "");
    const rule = INERT.find((r) => r.pattern.test(url)) ?? VENDOR_INERT.find((r) => r.file.test(name.split(sep).join("/")) && r.pattern.test(url));
    if (rule) findings.push({ file: name, url, status: "inert", reason: rule.reason });
    else failures.push({ file: name, issue: `unrecognised URL: ${url}` });
  }

  if (extname(file) === ".html") {
    for (const match of text.matchAll(ATTR_PATTERN)) {
      const value = match[1] ?? "";
      if (/^(https?:)?\/\//i.test(value)) failures.push({ file: name, issue: `off-origin attribute: ${value}` });
    }
  }
}

const summary = new Map();
for (const f of findings) summary.set(f.url, (summary.get(f.url) ?? 0) + 1);

await mkdir(ARTIFACTS, { recursive: true });
await writeFile(
  join(ARTIFACTS, "offline-check.json"),
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      filesScanned,
      result: failures.length ? "FAIL" : "PASS",
      failures,
      inertUrls: [...summary.entries()].map(([url, count]) => ({
        url,
        count,
        reason: INERT.find((r) => r.pattern.test(url))?.reason,
      })),
    },
    null,
    2,
  ),
);

if (failures.length) {
  console.error("Offline check FAILED:\n  " + failures.map((f) => `${f.file}: ${f.issue}`).join("\n  "));
  process.exit(1);
}
console.log(`Offline check passed: ${filesScanned} files, ${summary.size} distinct inert URL strings, no remote resources.`);
