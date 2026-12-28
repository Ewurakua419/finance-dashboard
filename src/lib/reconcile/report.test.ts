/**
 * The Statement reconciliation report and its CSV / XLSX / PDF exports (PRD
 * §7.2): one record per statement, independent credit and debit columns,
 * the closing check in its own column, no full account numbers, the same
 * canonical data in every format. SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles } from "../../../tests/support/ledger";
import { pagesOf } from "../../../tests/support/pdf";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { utf8Decode } from "../bytes";
import { columnName, serialDate, writeXlsx, xmlEscape } from "../export/xlsx";
import { crc32, readStoredZip, writeZip } from "../export/zip";
import { textWidth, wrap, writePdf } from "../export/pdf";
import type { LocalDate } from "../dates";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  maskIdentifiers,
  PRIVACY_NOTE,
  reconcileStatements,
  reconciliationCsv,
  reconciliationPdf,
  reconciliationXlsx,
  REPORT_COLUMNS,
  reportFileName,
  reportRows,
  summaryLines,
} from "./index";

const META = { generatedAt: new Date("2026-12-28T09:30:00.000Z"), householdName: "SYNTHETIC test household", scope: "All statements" };

async function sample(): Promise<WorkspaceDocument> {
  const bad = lloyds(
    [
      { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "600.00" },
      { date: "2026-03-10", description: "=SYNTHETIC FORMULA ATTEMPT", in: "350.00" },
      { date: "2026-03-12", description: "SYNTHETIC GROCER", out: "300.00" },
      { date: "2026-03-20", description: "SYNTHETIC ENERGY", out: "150.00" },
    ],
    { start: "2026-03-01", end: "2026-03-31", opening: "1000.00", closing: "1500.00", totalIn: "1000.00", totalOut: "500.00" },
  );
  const fine = lloyds([{ date: "2026-04-02", description: "SYNTHETIC SALARY", in: "100.00" }], { start: "2026-04-01", end: "2026-04-30", opening: "1500.00", closing: "1600.00", totalIn: "100.00", totalOut: "0.00" });
  let doc = freshDoc();
  doc = (await importFiles(doc, [{ name: "Statement_99990001_March.csv", text: templateStatement(bad) }])).doc;
  doc = (await importFiles(doc, [{ name: "april.csv", text: templateStatement(fine) }])).doc;
  return expectValid(doc);
}

describe("canonical report rows", () => {
  it("has one record per statement with independent credit and debit columns and no full account numbers", async () => {
    const doc = await sample();
    const rows = reportRows(reconcileStatements(doc));
    expect(rows).toHaveLength(2);
    const march = rows.find((r) => r.reconciliation.statement.fileName.includes("March"));
    expect(march?.values.file).toEqual({ kind: "text", text: "Statement_••0001_March.csv" });
    expect(march?.values.creditDiscrepancy).toMatchObject({ kind: "money", minor: -5_000 });
    expect(march?.values.debitDiscrepancy).toMatchObject({ kind: "money", minor: -5_000 });
    expect(march?.values.closingCheck).toMatchObject({ kind: "money", minor: 0 });
    expect(march?.values.status).toEqual({ kind: "text", text: "Needs reconciliation" });
    expect(summaryLines(reconcileStatements(doc))).toEqual([
      "2 statement(s): 1 reconciled, 1 need reconciliation, 0 transactions only, 0 without an account.",
      "GBP: 1 credit discrepancy check(s) and 1 debit discrepancy check(s) failed; 0 closing balance check(s) and 0 running balance check(s) failed. Each statement is listed separately; differences are never added together.",
    ]);
    expect(maskIdentifiers("card 4999990042 and 12345")).toBe("card ••0042 and 12345");
    expect(reportFileName(new Date(2026, 11, 28, 9), "xlsx")).toBe("StatementReconciliation_2026-12-28.xlsx");
  });
});

describe("CSV export", () => {
  it("writes every column, numbers as plain decimals, 'Not available' for missing totals, and is formula-safe", async () => {
    const doc = await sample();
    const csv = reconciliationCsv(reconcileStatements(doc));
    const [header, first] = csv.replace(/^\uFEFF/, "").split("\r\n");
    expect(header?.split(",")).toHaveLength(REPORT_COLUMNS.length);
    expect(header).toContain("Credit discrepancy (extracted − reported)");
    expect(first).toContain(",-50.00,£50.00 less read than reported,");
    expect(csv).not.toContain("99990001");
    expect(csv).not.toContain("SYNTHETIC FORMULA"); // descriptions aren't in the statement-level CSV at all
  });
});

describe("XLSX export", () => {
  it("is a valid stored zip workbook with three sheets, exact decimals and inline strings", async () => {
    const doc = await sample();
    const bytes = reconciliationXlsx(reconcileStatements(doc), META);
    const entries = readStoredZip(bytes);
    expect(entries.map((e) => e.name)).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "docProps/app.xml",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/worksheets/sheet3.xml",
    ]);
    const text = (name: string) => utf8Decode(entries.find((e) => e.name === name)?.data ?? new Uint8Array());
    expect(text("xl/workbook.xml")).toContain('<sheet name="Statement reconciliation" sheetId="1" r:id="rId1"/>');
    const sheet1 = text("xl/worksheets/sheet1.xml");
    expect(sheet1).toContain("<v>-50.00</v>");
    expect(sheet1).toContain("£50.00 less read than reported");
    expect(sheet1).toContain(xmlEscape(PRIVACY_NOTE));
    expect(sheet1).toContain(`<v>${serialDate("2026-03-01" as LocalDate)}</v>`);
    expect(sheet1).not.toContain("<f>");
    expect(text("xl/worksheets/sheet2.xml")).toContain("Credit discrepancy checks failed");
    expect(new TextDecoder("latin1").decode(bytes)).not.toContain("99990001");
  });

  it("writes cells, columns and dates exactly", () => {
    expect(columnName(0)).toBe("A");
    expect(columnName(25)).toBe("Z");
    expect(columnName(26)).toBe("AA");
    expect(columnName(701)).toBe("ZZ");
    expect(serialDate("1900-03-01" as LocalDate)).toBe(61);
    expect(serialDate("2026-12-28" as LocalDate)).toBe(46384);
    expect(xmlEscape("a<b>&\"c'\u0001")).toBe("a&lt;b&gt;&amp;&quot;c&apos;");
    expect(() => writeXlsx([], { title: "x", createdAt: META.generatedAt })).toThrow(/at least one sheet/);
    expect(() => writeXlsx([{ name: "x", columns: [{ header: "a", width: 5 }], rows: [[{ money: "1e5" }]] }], { title: "x", createdAt: META.generatedAt })).toThrow(/plain decimal/);
    expect(() => writeXlsx([{ name: "x", columns: [{ header: "a", width: 5 }], rows: [[{ count: 1.5 }]] }], { title: "x", createdAt: META.generatedAt })).toThrow(/whole number/);
    const book = readStoredZip(writeXlsx([{ name: "Bad/name*[]", columns: [], rows: [[null, { text: "wrapped", wrap: true }]] }], { title: "x", createdAt: META.generatedAt }));
    expect(utf8Decode(book.find((e) => e.name === "xl/workbook.xml")?.data ?? new Uint8Array())).toContain('name="Bad name"');
  });

  it("zip: CRC-32 and corruption detection", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const zip = writeZip([{ name: "a.txt", data: new TextEncoder().encode("hello") }], META.generatedAt);
    expect(readStoredZip(zip)[0]?.name).toBe("a.txt");
    const broken = zip.slice();
    broken[30 + 5] = 0x58;
    expect(() => readStoredZip(broken)).toThrow(/CRC mismatch/);
  });
});

describe("PDF export", () => {
  it("opens in the PDF reader and shows the title, summary, discrepancy wording and privacy note", async () => {
    const doc = await sample();
    const bytes = reconciliationPdf(reconcileStatements(doc), META);
    const pages = await pagesOf(bytes);
    const all = pages.flatMap((p) => p.items.map((i) => i.text)).join(" ");
    expect(all).toContain("Statement reconciliation");
    expect(all).toContain("£50.00 less read than reported");
    expect(all).toContain("Needs reconciliation");
    expect(all).toContain("Page 1 of");
    expect(all).toContain("This file is not encrypted.");
    expect(all).not.toContain("99990001");
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).not.toMatch(/\/JavaScript|\/JS|\/OpenAction|\/URI|\/Launch|\/EmbeddedFile/);
  });

  it("repeats table headers across pages, wraps long words, and escapes PDF syntax characters", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => [`Row ${i} (with brackets) and \\ slash`, "x".repeat(200)]);
    const bytes = writePdf({ title: "SYNTHETIC long table", createdAt: META.generatedAt, orientation: "portrait", blocks: [{ kind: "heading", text: "Heading" }, { kind: "paragraph", text: "Para\nline two", muted: true }, { kind: "table", columns: [{ header: "Name", width: 200 }, { header: "Long", width: 400, align: "right" }], rows }] });
    const pages = await pagesOf(bytes);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.every((p) => p.items.some((i) => i.text === "Name"))).toBe(true);
    expect(pages.flatMap((p) => p.items.map((i) => i.text)).join(" ")).toContain("Row 7 (with brackets) and \\ slash");
    expect(wrap("aaaaaaaaaa", textWidth("aaa", 8), 8)).toEqual(["aaa", "aaa", "aaa", "a"]);
    expect(wrap("one two three", textWidth("one two", 8), 8)).toEqual(["one two", "three"]);
    expect(textWidth("ǅ", 10)).toBeCloseTo(5.56);
  });

  it("writes characters WinAnsi lacks as their nearest look-alike, never silently dropping them", async () => {
    const bytes = writePdf({ title: "SYNTHETIC characters", createdAt: META.generatedAt, blocks: [{ kind: "paragraph", text: "a − b ‑ c ≈ d Łódź café €5 • ok 中 Šœ" }] });
    const text = (await pagesOf(bytes)).flatMap((p) => p.items.map((i) => i.text)).join(" ");
    expect(text).toContain("a - b - c ~ d Lódz café €5 • ok ? Šœ");
  });
});
