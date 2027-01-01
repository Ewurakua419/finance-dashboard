import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import type { NextConfig } from "next";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

/**
 * In iCloud Drive `out` is a link to a folder that isn't synced
 * (scripts/icloud-nosync.mjs). Next.js deletes and recreates its output folder,
 * which would delete the link, so give it the real folder. Everywhere else,
 * including Windows, this is undefined and the output goes to ./out.
 */
function linkedOutput(): string | undefined {
  const out = new URL("./out", import.meta.url);
  const link = lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink();
  return link ? readlinkSync(out) : undefined;
}
const exportDir = linkedOutput();

/**
 * Static export only: the app is a set of local files served by the Tauri
 * shell (or a local test server). There is no Next.js server, no API routes,
 * no image optimiser and no remote fonts. See docs/architecture.md.
 */
const nextConfig: NextConfig = {
  output: "export",
  ...(exportDir === undefined ? {} : { distDir: exportDir }),
  trailingSlash: true,
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
  productionBrowserSourceMaps: false,
  devIndicators: false,
  // Reproducible builds: Next.js otherwise uses a random build ID, so the same
  // source would produce a different fingerprint each time and an exact-build
  // check (§3.2, §17.2) could never be repeated. The app is served offline from
  // local files, so there is no cache to bust.
  generateBuildId: () => `hf-${pkg.version}`,
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
};

export default nextConfig;
