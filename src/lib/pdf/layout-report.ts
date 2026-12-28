/**
 * Redacted layout report (agreed in Phase 3): lets the owner share how a real
 * statement is laid out, so a reading problem can be fixed, WITHOUT sharing
 * any financial or personal information.
 *
 * What it keeps: where each piece of text sits on the page, and the reader's
 * conclusions (which columns it found, how many rows it read).
 * What it removes: every digit becomes 9, and every word that is not a common
 * statement word (Date, Balance, Money, In, month names, bank names, payment
 * codes…) becomes X's of the same length. Amounts, dates, names, addresses,
 * account numbers and descriptions therefore cannot be recovered.
 * The file name is never included (it may contain a name or account number).
 *
 * The owner sees the whole report before saving it, saves it to their own
 * computer, and decides whether to send it.
 */
import type { PdfText } from "../ledger/import";
import { documentLines } from "./lines";
import { PDF_PARSER_VERSION } from "./statement";
import { REPORT_VOCABULARY } from "./vocabulary";

/** Replace digits with 9 and unknown words with X's; keep spacing and punctuation. */
export function redactText(text: string): string {
  return text.replace(/\p{N}/gu, "9").replace(/\p{L}+/gu, (word) => (REPORT_VOCABULARY.has(word.toLowerCase()) ? word : "X".repeat([...word].length)));
}

const pad = (n: number) => String(Math.round(n)).padStart(3, "0");

export function layoutReport(pdf: PdfText, appVersion: string): string {
  const d = pdf.diagnostics;
  const out: string[] = [
    "Household Finance: redacted PDF layout report",
    `App version ${appVersion}, PDF reader version ${PDF_PARSER_VERSION}`,
    "",
    "This report shows where text sits on each page of one statement. Every digit has been replaced with 9 and every",
    "word that isn't a common statement word with X's, so it contains no amounts, dates, names, addresses, account",
    "numbers or descriptions. The file name is not included. Positions are in points from the top-left of the page.",
    "",
    "What the reader found",
    `  Layout used: ${d.layout === "saved" ? "a layout you saved" : d.layout === "automatic" ? "found automatically from the column headings" : "no transaction table found"}`,
    `  Statement kind: ${d.kind === "card" ? "credit card" : d.kind === "deposit" ? "bank account" : "not decided"}`,
    `  Bank recognised: ${d.provider ?? "no"}`,
    `  Decimal separator: "${d.decimalSeparator}"`,
    `  Heading line: ${d.headerSignature === null ? "none" : redactText(d.headerSignature)}`,
    `  Columns: ${d.columns.length ? d.columns.map((c) => `${c.role} ${(c.from / 100).toFixed(1)}%-${(c.to / 100).toFixed(1)}%`).join("; ") : "none"}`,
    `  Amount printed on the last line of a wrapped row: ${d.amountLast ? "yes" : "no"}`,
    `  Rows read: ${d.rowsRead}; rows used: ${d.rowsUsed}`,
    `  Statement period found: ${d.hasPeriod ? "yes" : "no"}; account number found: ${d.hasIdentity ? "yes" : "no"}`,
    `  Summary labels found: ${d.fieldLabels.length ? d.fieldLabels.map((f) => `${f.key} = "${redactText(f.label)}"${f.page ? ` (page ${f.page})` : ""}`).join("; ") : "none"}`,
  ];
  if (d.skippedReasons.length) {
    out.push("  Rows that couldn't be used:");
    for (const reason of d.skippedReasons.slice(0, 50)) out.push(`    ${redactText(reason)}`);
  }
  out.push("");
  for (const page of pdf.pages) {
    out.push(`Page ${page.page} (${Math.round(page.width)} x ${Math.round(page.height)} pt, ${page.source === "ocr" ? "read with text recognition" : "text layer"})`);
    for (const line of documentLines([page])) {
      const cells = line.cells.map((c) => `[${pad(c.x0)}-${pad(c.x1)}] ${redactText(c.text)}`).join("  |  ");
      out.push(`  y ${pad(line.top)}  ${cells}`);
    }
    out.push("");
  }
  return out.join("\n");
}
