/**
 * Writes made-up files for checking by hand, so nothing has to be typed in:
 *  - `npm run synthetic:pdfs`: the 12 PDF statements;
 *  - the Windows checks (scripts/windows-checks.mjs): those, two CSV
 *    statements, and a whole sample household to open.
 * Opt-in only; it does nothing in the normal test run.
 */
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "vitest";
import { hsbcCard, lloyds, templateStatement } from "./household";
import { pdfSet } from "./pdf-set";

const pdfDir = process.env.SYNTHETIC_PDF_DIR;
const checkDir = process.env.CHECK_FILES_DIR;

async function writePdfs(out: string) {
  await mkdir(out, { recursive: true });
  for (const [name, bytes] of await pdfSet()) await writeFile(join(out, name), bytes);
}

it.runIf(Boolean(pdfDir))("writes the synthetic PDF statements", () => writePdfs(pdfDir ?? ""), 60_000);

it.runIf(Boolean(checkDir))("writes the files for the guided Windows checks", async () => {
  const out = checkDir ?? "";
  await writePdfs(out);
  await writeFile(join(out, "card-statement.csv"), templateStatement(hsbcCard([
    { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "300.00" },
    { date: "2026-03-09", description: "SYNTHETIC BOOKSHOP", out: "200.00" },
    { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" },
  ])));
  await writeFile(join(out, "current-account.csv"), templateStatement(lloyds([
    { date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" },
    { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
  ])));
  await copyFile(new URL("../fixtures/workspace-v10.hfw", import.meta.url), join(out, "sample-household.hfw"));
}, 60_000);
