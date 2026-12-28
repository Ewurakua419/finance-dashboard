import { describe, expect, it } from "vitest";
import { layoutFromPreview, pagesOf } from "../../../tests/support/pdf";
import { statement } from "../../../tests/synthetic/csv-statements";
import { foreignHeadingPdf } from "../../../tests/synthetic/pdf-statements";
import { ChangeError } from "../ledger";
import { createWorkspaceDocument, MAX_PDF_LAYOUTS, type PdfLayout } from "../workspace";
import { documentLines } from "./lines";
import type { Cell, Line } from "./model";
import { bandsToColumns, buildPdfLayout, buildPreview, layoutColumns, locateSaved, PDF_ROLE_LABELS, removePdfLayout, savePdfLayout, type PdfLayoutInput } from "./pdf-layouts";
import { readPdfStatement } from "./statement";

const T0 = new Date("2026-12-27T10:00:00.000Z");

const cell = (text: string, x0: number, index: number, width = 60): Cell => ({ text, x0, x1: x0 + width, top: index * 12, bottom: index * 12 + 10, confidence: null });

const input = (over: Partial<PdfLayoutInput> = {}): PdfLayoutInput => ({
  name: "SYNTHETIC layout",
  provider: null,
  headerSignature: "a|b|c",
  bands: [
    { from: 600, to: 1000, role: "date" },
    { from: 2000, to: 3000, role: "description" },
    { from: 7000, to: 7900, role: "amount" },
    { from: 8700, to: 9300, role: "balance" },
  ],
  kind: "deposit",
  amountSign: "positive-in",
  dateOrder: "dmy",
  decimalSeparator: ".",
  ...over,
});

describe("building a layout from the owner's choices", () => {
  it("widens each band to the midpoint of its neighbours so values of any width land inside", () => {
    expect(bandsToColumns(input().bands)).toEqual([
      { role: "date", from: 0, to: 1500 },
      { role: "description", from: 1500, to: 5000 },
      { role: "amount", from: 5000, to: 8300 },
      { role: "balance", from: 8300, to: 10_000 },
    ]);
  });

  it("saves the choices with an id and timestamp", () => {
    const layout = buildPdfLayout(input({ name: "  SYNTHETIC   Kreditbank " }), T0);
    expect(layout).toMatchObject({ name: "SYNTHETIC Kreditbank", headerSignature: "a|b|c", kind: "deposit", createdAt: T0.toISOString() });
    expect(layout.id).toMatch(/^play_/);
  });

  it.each([
    [{ name: "" }, /Give the layout a name/],
    [{ name: "x".repeat(81) }, /up to 80 characters/],
    [{ bands: [] }, /Use 1 to 12 columns/],
    [{ bands: Array.from({ length: 13 }, (_, i) => ({ from: i * 700, to: i * 700 + 500, role: "ignore" as const })) }, /Use 1 to 12 columns/],
    [{ bands: [{ from: 0, to: 10, role: "bogus" as never }] }, /Choose what each column holds/],
    [{ bands: [...input().bands, { from: 9500, to: 9900, role: "date" as const }] }, /Each kind of column can be chosen once/],
    [{ bands: input().bands.filter((b) => b.role !== "date") }, /which column holds the date/],
    [{ bands: input().bands.filter((b) => b.role !== "description") }, /which column holds the description/],
    [{ bands: input().bands.filter((b) => b.role !== "amount") }, /Choose the amount column/],
    [{ bands: [...input().bands, { from: 9500, to: 9900, role: "moneyIn" as const }] }, /not both/],
    [{ headerSignature: "" }, /no heading row and its bank wasn't recognised/],
  ])("refuses %o", (over, message) => {
    expect(() => buildPdfLayout(input(over as Partial<PdfLayoutInput>), T0)).toThrow(message);
    expect(() => buildPdfLayout(input(over as Partial<PdfLayoutInput>), T0)).toThrow(ChangeError);
  });

  it("allows a layout without a heading row when the bank is known, and any number of 'not used' columns", () => {
    const bands = [...input().bands, { from: 9400, to: 9500, role: "ignore" as const }, { from: 9600, to: 9700, role: "ignore" as const }];
    expect(buildPdfLayout(input({ headerSignature: "", provider: "Nationwide", bands }), T0)).toMatchObject({ headerSignature: "", provider: "Nationwide" });
  });

  it("labels every role for the correction screen", () => {
    expect(Object.keys(PDF_ROLE_LABELS).sort()).toEqual(["amount", "balance", "date", "description", "ignore", "moneyIn", "moneyOut", "postedDate", "typeCode"]);
  });
});

describe("saving and removing layouts", () => {
  it("saves, replaces a layout with the same heading (and bank, when headerless), and removes", () => {
    const doc = createWorkspaceDocument("SYNTHETIC", T0);
    const a = buildPdfLayout(input(), T0);
    let next = savePdfLayout(doc, a, T0);
    expect(next.pdfLayouts).toEqual([a]);
    expect(next.audit.at(-1)).toMatchObject({ action: "layout.saved", detail: "PDF statement layout saved." });

    const replacement = buildPdfLayout(input({ name: "SYNTHETIC v2" }), T0);
    next = savePdfLayout(next, replacement, T0);
    expect(next.pdfLayouts.map((l) => l.name)).toEqual(["SYNTHETIC v2"]);
    expect(next.audit.at(-1)?.detail).toBe("PDF statement layout updated.");

    const headerlessA = buildPdfLayout(input({ headerSignature: "", provider: "Nationwide" }), T0);
    const headerlessB = buildPdfLayout(input({ headerSignature: "", provider: "HSBC UK" }), T0);
    next = savePdfLayout(savePdfLayout(next, headerlessA, T0), headerlessB, T0);
    expect(next.pdfLayouts).toHaveLength(3);

    next = removePdfLayout(next, replacement.id, T0);
    expect(next.pdfLayouts.map((l) => l.provider)).toEqual(["Nationwide", "HSBC UK"]);
    expect(next.audit.at(-1)?.action).toBe("layout.removed");
    expect(() => removePdfLayout(next, replacement.id, T0)).toThrow(/no longer saved/);
  });

  it("refuses more than the saved-layout limit", () => {
    const layouts: PdfLayout[] = Array.from({ length: MAX_PDF_LAYOUTS }, (_, i) => buildPdfLayout(input({ headerSignature: `h${i}` }), T0));
    const doc = { ...createWorkspaceDocument("SYNTHETIC", T0), pdfLayouts: layouts };
    expect(() => savePdfLayout(doc, buildPdfLayout(input({ headerSignature: "new" }), T0), T0)).toThrow(/up to 500 PDF layouts/);
    // Replacing one that exists is still allowed at the limit.
    expect(savePdfLayout(doc, buildPdfLayout(input({ headerSignature: "h3", name: "SYNTHETIC again" }), T0), T0).pdfLayouts).toHaveLength(MAX_PDF_LAYOUTS);
  });
});

describe("finding a saved layout's table", () => {
  const line = (index: number, texts: string[]): Line => ({
    page: 1,
    index,
    top: index * 12,
    bottom: index * 12 + 10,
    height: 10,
    text: texts.join(" "),
    cells: texts.map((text, i) => cell(text, i * 100, index)),
  });

  it("finds the heading line, or for a headerless layout the first line with a date and an amount", () => {
    const lines = [line(1, ["SYNTHETIC BANK"]), line(2, ["Tag", "Text", "Betrag"]), line(3, ["01/03/2026", "SYNTHETIC SHOP", "12.50"])];
    const withHeading = buildPdfLayout(input({ headerSignature: "tag|text|betrag" }), T0);
    expect(locateSaved(withHeading, lines, 0)).toBe(1);
    expect(locateSaved(withHeading, lines, 2)).toBeNull();
    const headerless = buildPdfLayout(input({ headerSignature: "", provider: "Nationwide" }), T0);
    expect(locateSaved(headerless, lines, 0)).toBe(2);
    expect(locateSaved(headerless, lines.slice(0, 2), 0)).toBeNull();
  });

  it("turns saved page-width units back into points for any page width", () => {
    const layout = buildPdfLayout(input(), T0);
    expect(layoutColumns(layout, 600).columns[1]).toEqual({ role: "description", x0: 90, x1: 300 });
    expect(layoutColumns(layout, 600).zones).toBe(true);
  });

  it("reads a headerless statement with a headerless layout chosen by its bank", async () => {
    const s = statement({ seed: 61, transactionCount: 5 });
    const pages = await pagesOf(foreignHeadingPdf(s, "99995555"));
    const first = readPdfStatement(pages, { layouts: [] });
    if (first.kind !== "needs-layout") throw new Error(first.kind);
    // The owner says there is no heading row; the bank isn't recognised, so this is refused…
    expect(() => layoutFromPreview(first.preview, { headingKey: null })).toThrow(/Pick the heading row/);
    // …but with a provider it is allowed and reads every row.
    const layout = layoutFromPreview(first.preview, { headingKey: null, provider: "SYNTHETIC KREDITBANK" });
    const forced = readPdfStatement(pages, { layouts: [], forceLayout: layout });
    if (forced.kind !== "parsed") throw new Error(forced.kind);
    expect(forced.parsed.rows).toHaveLength(5);
  });
});

describe("the correction-screen preview", () => {
  it("suggests roles by content and keeps only one date and one description suggestion", async () => {
    const s = statement({ seed: 62, transactionCount: 6 });
    const pages = await pagesOf(foreignHeadingPdf(s, "99996666"));
    const lines = documentLines(pages);
    const preview = buildPreview(pages, lines, ".", "dmy", "deposit");
    expect(preview.bands.map((b) => b.suggested)).toEqual(["date", "description", "amount", "balance"]);
    expect(preview.bands[0]?.samples.length).toBeLessThanOrEqual(4);
    expect(preview.lines.filter((l) => l.kind === "row")).toHaveLength(6);
    expect(preview.suggestedKind).toBe("deposit");
  });

  it("does not offer a data line as the heading", () => {
    const pages = [{ page: 1, width: 600, height: 800, source: "text" as const, items: [] }];
    const mk = (index: number, texts: string[]): Line => ({
      page: 1,
      index,
      top: index * 12,
      bottom: index * 12 + 10,
      height: 10,
      text: texts.join(" "),
      cells: texts.map((text, i) => cell(text, i * 100, index)),
    });
    const lines = [mk(1, ["Ref 123456", "Code 99"]), mk(2, ["01/03/2026", "SYNTHETIC", "1.00"]), mk(3, ["02/03/2026", "SYNTHETIC", "2.00"])];
    expect(buildPreview(pages, lines, ".", "dmy", "deposit").headingKey).toBeNull();
    const noRows = [mk(1, ["A", "B"])];
    expect(buildPreview(pages, noRows, ".", "dmy", "deposit").headingKey).toBeNull();
  });

  it("suggests Money out, Money in and Balance for three amount columns, and type codes", () => {
    const pages = [{ page: 1, width: 600, height: 800, source: "text" as const, items: [] }];
    const mk = (index: number, texts: [string, number][]): Line => ({
      page: 1,
      index,
      top: index * 12,
      bottom: index * 12 + 10,
      height: 10,
      text: texts.map((t) => t[0]).join(" "),
      cells: texts.map(([text, x]) => cell(text, x, index, 40)),
    });
    const rows = [1, 2, 3].map((i) =>
      mk(i, [
        [`0${i}/03/2026`, 10],
        ["DD", 80],
        [`SYNTHETIC ${i}`, 130],
        [`${i}.00`, 300],
        [`${i}0.00`, 380],
        [`${i}00.00`, 460],
      ]),
    );
    expect(buildPreview(pages, rows, ".", "dmy", "deposit").bands.map((b) => b.suggested)).toEqual(["date", "typeCode", "description", "moneyOut", "moneyIn", "balance"]);
  });
});
