// Writes the SYNTHETIC PDF statements for the Windows checks (docs/windows-validation.md,
// Phase 3) into artifacts/synthetic-pdfs/. Works the same on Windows and macOS.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
const dir = fileURLToPath(new URL("../artifacts/synthetic-pdfs/", import.meta.url));
const result = spawnSync(process.execPath, [vitest, "run", "tests/synthetic/write-pdfs.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, SYNTHETIC_PDF_DIR: dir },
});
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`Synthetic PDF statements written to ${dir}`);
