import { describe, expect, it } from "vitest";
import { pagesOf } from "../../../tests/support/pdf";
import { statement } from "../../../tests/synthetic/csv-statements";
import { foreignHeadingPdf, hsbcStyleCardPdf, lloydsStylePdf, type CardSpec } from "../../../tests/synthetic/pdf-statements";
import type { LocalDate } from "../dates";
import { layoutReport, redactText } from "./layout-report";
import { readPdfStatement, type PdfDiagnostics } from "./statement";
import type { PageText } from "./model";

async function report(bytes: Uint8Array): Promise<string> {
  const pages = await pagesOf(bytes);
  const outcome = readPdfStatement(pages, { layouts: [] });
  if (outcome.kind === "unreadable") throw new Error(outcome.message);
  return layoutReport({ pages, diagnostics: outcome.diagnostics }, "9.9.9");
}

describe("redaction", () => {
  it("turns every digit into 9 and every uncommon word into X's of the same length", () => {
    expect(redactText("Balance on 1 March 2026 £1,234.56")).toBe("Balance on 9 March 9999 £9,999.99");
    expect(redactText("MR SYNTHETIC CUSTOMER, 1 Elm Road")).toBe("XX XXXXXXXXX XXXXXXXX, 9 XXX XXXX");
    expect(redactText("Money In (£)")).toBe("Money In (£)");
  });

  it("redacts non-Latin letters and digits too", () => {
    expect(redactText("Zahlung Müller ١٢٣")).toBe("XXXXXXX XXXXXX 999");
  });
});

describe("the layout report", () => {
  it("keeps positions and the reader's findings, and no figure, name, number or description", async () => {
    const s = statement({ seed: 51, transactionCount: 10 });
    const text = await report(lloydsStylePdf(s, { accountNumber: "99994321" }));
    expect(text).toContain("redacted PDF layout report");
    expect(text).toContain("App version 9.9.9, PDF reader version 1");
    expect(text).toContain("Layout used: found automatically from the column headings");
    expect(text).toContain("Bank recognised: Lloyds Bank");
    expect(text).toContain("Heading line: date|description|type|money in|money out|balance");
    expect(text).toMatch(/Columns: date \d+\.\d%-\d+\.\d%; description/);
    expect(text).toContain("Rows read: 10; rows used: 10");
    expect(text).toMatch(/Page 1 \(595 x 842 pt, text layer\)/);
    expect(text).toMatch(/\s{2}y \d{3}\s{2}\[\d{3}-\d{3}\] /);
    // Nothing that could identify the household or its money survives.
    expect(text).not.toContain("SYNTHETIC");
    expect(text).not.toContain("4321");
    expect(text).not.toMatch(/\d*[0-8]\d*[.,]\d{2}/);
    for (const t of s.transactions) {
      expect(text).not.toContain(t.description);
      expect(text).not.toContain((t.balance.minor / 100).toFixed(2));
    }
    // Only the digit 9 remains, apart from the app/reader version lines and the positions.
    const body = text.split("\n").filter((l) => !l.startsWith("App version") && !l.startsWith("Page ") && !l.includes("Columns:") && !l.includes("Rows read:") && !l.includes("Summary labels found:"));
    const withoutPositions = body.map((l) => l.replace(/^\s{2}y \d{3}/, "").replace(/\[\d{3}-\d{3}\]/g, ""));
    expect(withoutPositions.join("\n")).not.toMatch(/[0-8]/);
  });

  it("explains a statement with no recognised table, and redacts unusable-row reasons", async () => {
    const text = await report(foreignHeadingPdf(statement({ seed: 52, transactionCount: 4 }), "99998765"));
    expect(text).toContain("Bank recognised: no");
    expect(text).not.toContain("8765");
    expect(text).not.toContain("KREDITBANK");
  });

  it("names card findings and summary labels by key", async () => {
    const card: CardSpec = {
      statementDate: "2026-01-15" as LocalDate,
      dueDate: "2026-02-10" as LocalDate,
      debitDate: "2026-02-10" as LocalDate,
      previousBalance: 1000,
      transactions: [{ received: "2026-01-05" as LocalDate, date: "2026-01-04" as LocalDate, description: "SYNTHETIC CAFE", amount: 450 }],
    };
    const text = await report(hsbcStyleCardPdf(card));
    expect(text).toContain("Statement kind: credit card");
    expect(text).toContain('previous-balance = "Previous Balance" (page 1)');
    expect(text).not.toContain("0042");
  });

  it("covers the remaining wording: saved layouts, scanned pages, unknown kinds and skipped rows", () => {
    const diagnostics: PdfDiagnostics = {
      pages: [{ page: 1, source: "ocr", lines: 1 }],
      decimalSeparator: ",",
      layout: "saved",
      headerSignature: null,
      columns: [],
      amountLast: true,
      kind: "unknown",
      provider: null,
      rowsRead: 2,
      rowsUsed: 1,
      skippedReasons: ['Page 1, line 4: the date "31/02/2026" is not a date (SYNTHETIC SHOP 1234).'],
      fieldLabels: [{ key: "closing-balance", label: "Closing balance", page: null }],
      hasPeriod: false,
      hasIdentity: false,
    };
    const pages: PageText[] = [{ page: 1, width: 600, height: 800, source: "ocr", items: [{ text: "SYNTHETIC", x: 10, y: 10, width: 50, height: 10, confidence: 90 }] }];
    const text = layoutReport({ pages, diagnostics }, "1.0.0");
    expect(text).toContain("Layout used: a layout you saved");
    expect(text).toContain("Statement kind: not decided");
    expect(text).toContain("Heading line: none");
    expect(text).toContain("Columns: none");
    expect(text).toContain("Amount printed on the last line of a wrapped row: yes");
    expect(text).toContain('closing-balance = "Closing balance"');
    expect(text).toContain("read with text recognition");
    expect(text).toContain('Page 9, line 9: the date "99/99/9999" is not a date (XXXXXXXXX XXXX 9999).');
    const none = layoutReport({ pages, diagnostics: { ...diagnostics, layout: "none", kind: "deposit", fieldLabels: [], skippedReasons: [] } }, "1.0.0");
    expect(none).toContain("no transaction table found");
    expect(none).toContain("Statement kind: bank account");
    expect(none).toContain("Summary labels found: none");
  });
});
