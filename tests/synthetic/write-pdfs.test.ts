/**
 * Writes the SYNTHETIC PDF statements used by the Windows checks (Phase 3)
 * into a folder, so they can be uploaded by hand: `npm run synthetic:pdfs`.
 * Opt-in only; it does nothing in the normal test run.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "vitest";
import type { LocalDate } from "../../src/lib/dates";
import { statement } from "./csv-statements";
import { foreignHeadingPdf, hsbcStyleCardPdf, hsbcStyleCurrentPdf, lloydsStylePages, lloydsStylePdf, nationwideStylePdf, otherIssuerCardPdf, scannedPdf, type CardSpec } from "./pdf-statements";

const dir = process.env.SYNTHETIC_PDF_DIR;

it.runIf(Boolean(dir))("writes the synthetic PDF statements", async () => {
  const out = dir ?? "";
  await mkdir(out, { recursive: true });
  const card: CardSpec = {
    statementDate: "2026-01-15" as LocalDate,
    dueDate: "2026-02-10" as LocalDate,
    debitDate: "2026-02-10" as LocalDate,
    previousBalance: 45_000,
    directDebit: "full",
    transactions: [
      { received: "2025-12-17" as LocalDate, date: "2025-12-15" as LocalDate, description: "SYNTHETIC BOOKSHOP", amount: 1299 },
      { received: "2025-12-20" as LocalDate, date: "2025-12-19" as LocalDate, description: "PAYMENT RECEIVED - THANK YOU", amount: -45_000 },
      { received: "2026-01-05" as LocalDate, date: "2026-01-04" as LocalDate, description: "SYNTHETIC CAFE", amount: 450 },
    ],
  };
  const march = statement({ seed: 501, transactionCount: 14 });
  const files: [string, Uint8Array][] = [
    ["01-lloyds-style-march.pdf", lloydsStylePdf(march, { wrapEvery: 4 })],
    ["02-lloyds-style-closing-mismatch.pdf", lloydsStylePdf(statement({ seed: 502, transactionCount: 8, periodStart: "2026-04-01", periodEnd: "2026-04-30" }), { closingOffset: 1000 })],
    ["03-hsbc-style-current.pdf", hsbcStyleCurrentPdf(statement({ seed: 503, transactionCount: 20 }), { splitEvery: 3 })],
    ["04-card-full-balance.pdf", hsbcStyleCardPdf(card)],
    ["05-other-issuer-card.pdf", otherIssuerCardPdf({ ...card, directDebit: null })],
    ["06-other-bank.pdf", nationwideStylePdf(statement({ seed: 504, transactionCount: 10 }))],
    ["07-unfamiliar-headings.pdf", foreignHeadingPdf(statement({ seed: 505, transactionCount: 8 }))],
    ["08-password-SYNTHETIC-pw.pdf", lloydsStylePdf(statement({ seed: 506, transactionCount: 5, periodStart: "2026-05-01", periodEnd: "2026-05-31" }), {}, { password: "SYNTHETIC-pw" })],
    ["09-scanned.pdf", await scannedPdf(lloydsStylePages(statement({ seed: 507, transactionCount: 10, periodStart: "2026-06-01", periodEnd: "2026-06-30" })))],
    ["10-damaged.pdf", new TextEncoder().encode("%PDF-1.7\nSYNTHETIC damaged file")],
    ["11-lloyds-style-march-copy.pdf", lloydsStylePdf(march, { wrapEvery: 4 })],
    ["12-unfamiliar-headings-april.pdf", foreignHeadingPdf(statement({ seed: 508, transactionCount: 6, periodStart: "2026-04-01", periodEnd: "2026-04-30" }))],
  ];
  for (const [name, bytes] of files) await writeFile(join(out, name), bytes);
}, 60_000);
