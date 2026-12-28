/**
 * Reader edge cases on hand-positioned page text (no PDF engine): headings
 * over two lines, two date columns, balance and total rows inside the table,
 * tables that end, rows that can't be used, sign inference, OCR confidence,
 * identity and bank ambiguity, and summary-field conflicts. All SYNTHETIC.
 */
import { describe, expect, it } from "vitest";
import { toCurrencyCode } from "../money";
import type { LocalDate } from "../dates";
import { buildPdfLayout } from "./pdf-layouts";
import { documentLines } from "./lines";
import type { PageText, TextItem } from "./model";
import { readPdfStatement, type PdfReadOutcome } from "./statement";
import { buildFields, collectCandidates, findCurrency, findIdentity, findPeriod, findProvider, findRepayment, statementDateFrom } from "./summary";
import { findHeader } from "./table";

const CHAR = 5;
type Run = [x: number, text: string, opts?: { right?: boolean; conf?: number; size?: number }];

/** One page from rows of [y, runs]; x is the left edge, or the right edge with { right: true }. */
function page(rows: [number, Run[]][], source: "text" | "ocr" = "text", n = 1): PageText {
  const items: TextItem[] = [];
  for (const [y, runs] of rows) {
    for (const [x, text, opts] of runs) {
      const size = opts?.size ?? 10;
      const width = text.length * CHAR * (size / 10);
      items.push({ text, x: opts?.right ? x - width : x, y, width, height: size, confidence: source === "ocr" ? (opts?.conf ?? 90) : null });
    }
  }
  return { page: n, width: 600, height: 800, source, items };
}

const R = (x: number, text: string, conf?: number): Run => [x, text, { right: true, ...(conf === undefined ? {} : { conf }) }];

function read(pages: PageText[], options: Partial<Parameters<typeof readPdfStatement>[1]> = {}): PdfReadOutcome {
  return readPdfStatement(pages, { layouts: [], ...options });
}

function parsedOf(outcome: PdfReadOutcome) {
  if (outcome.kind !== "parsed") throw new Error(`expected parsed, got ${outcome.kind}: ${"reason" in outcome ? outcome.reason : "message" in outcome ? outcome.message : ""}`);
  return outcome.parsed;
}

const header: [number, Run[]][] = [
  [40, [[40, "SYNTHETIC BANK PLC", { size: 14 }]]],
  [70, [[40, "Account number 99990123"], [300, "1 March 2026 to 31 March 2026"]]],
];

describe("table shapes", () => {
  it("joins a heading printed over two lines (Money / in, Money / out)", () => {
    const outcome = read([
      page([
        ...header,
        [120, [[40, "Date"], [120, "Details"], R(420, "Money"), R(490, "Money"), R(560, "Balance")]],
        [131, [R(420, "in"), R(490, "out")]],
        [150, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(490, "10.00"), R(560, "90.00")]],
        [163, [[40, "03/03/2026"], [120, "SYNTHETIC PAY"], R(420, "50.00"), R(560, "140.00")]],
      ]),
    ]);
    const p = parsedOf(outcome);
    expect(p.rows.map((r) => [r.date, r.amount, r.balance])).toEqual([
      ["2026-03-02", -1000, 9000],
      ["2026-03-03", 5000, 14_000],
    ]);
    expect(outcome.kind === "parsed" && outcome.diagnostics.headerSignature).toContain("money in");
  });

  it("reads two plain Date columns as transaction and posting dates", () => {
    const p = parsedOf(
      read([
        page([
          ...header,
          [120, [[40, "Date"], [110, "Date"], [180, "Description"], R(560, "Amount")]],
          [140, [[40, "02/03/2026"], [110, "04/03/2026"], [180, "SYNTHETIC SHOP"], R(560, "-10.00")]],
        ]),
      ]),
    );
    expect(p.rows[0]).toMatchObject({ date: "2026-03-02", postedDate: "2026-03-04", dateBasis: "transaction", amount: -1000 });
  });

  it("keeps brought/carried forward rows and total rows as evidence for the figures, never as transactions", () => {
    const p = parsedOf(
      read([
        page([
          [40, [[40, "SYNTHETIC BANK PLC", { size: 14 }]]],
          [70, [[40, "Account number 99990123"], [300, "1 March 2026 to 31 March 2026"]]],
          [120, [[40, "Date"], [120, "Details"], R(420, "Paid in"), R(490, "Paid out"), R(560, "Balance")]],
          [140, [[40, "01/03/2026"], [120, "BALANCE BROUGHT FORWARD"], R(560, "100.00")]],
          [153, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(490, "10.00"), R(560, "90.00")]],
          [166, [[40, "03/03/2026"], [120, "SYNTHETIC PAY"], R(420, "50.00"), R(560, "140.00")]],
          [179, [[120, "Totals"], R(420, "50.00"), R(490, "10.00")]],
          [192, [[40, "31/03/2026"], [120, "BALANCE CARRIED FORWARD"], R(560, "140.00")]],
        ]),
      ]),
    );
    expect(p.rows).toHaveLength(2);
    expect(p.reported).toMatchObject({ openingBalance: 10_000, closingBalance: 14_000, moneyIn: 5000, moneyOut: 1000 });
  });

  it("ends the table at a summary label or a large gap, so later figures are not rows", () => {
    const p = parsedOf(
      read([
        page([
          ...header,
          [120, [[40, "Date"], [120, "Details"], R(560, "Amount")]],
          [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(560, "-10.00")]],
          [153, [[120, "Closing balance"], R(560, "90.00")]],
          [400, [[40, "15/04/2026"], [120, "SYNTHETIC ADVERT OFFER"], R(560, "5.00")]],
        ]),
      ]),
    );
    expect(p.rows.map((r) => r.description)).toEqual(["SYNTHETIC SHOP"]);
    expect(p.reported.closingBalance).toBe(9000);
  });

  it("reports a dated line with no amount and a row with both money in and money out", () => {
    const p = parsedOf(
      read([
        page([
          ...header,
          [120, [[40, "Date"], [120, "Details"], R(420, "Money in"), R(490, "Money out")]],
          [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(490, "10.00")]],
          [153, [[40, "03/03/2026"], [120, "SYNTHETIC NOTE ONLY"]]],
          [166, [[40, "04/03/2026"], [120, "SYNTHETIC ODD"], R(420, "5.00"), R(490, "6.00")]],
          [179, [[40, "05/03/2026"], [120, "SYNTHETIC PAY"], R(420, "50.00")]],
        ]),
      ]),
    );
    expect(p.rows.map((r) => r.amount)).toEqual([-1000, 5000]);
    expect(p.skippedCount).toBe(2);
    expect(p.skipped.map((s) => s.reason).join(" ")).toMatch(/both Money in and Money out/);
    expect(p.skipped.map((s) => s.reason).join(" ")).toMatch(/a dated line with no amount \(SYNTHETIC NOTE ONLY\)/);
  });

  it("amount on the last line: pending text without an amount is reported, trailing text joins the last row", () => {
    const outcome = read([
      page([
        ...header,
        [120, [[40, "Date"], [120, "Details"], R(490, "Paid out"), R(560, "Balance")]],
        [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"]]],
        [153, [[130, "REF 1"], R(490, "10.00"), R(560, "90.00")]],
        [166, [[40, "03/03/2026"], [120, "SYNTHETIC CAFE"]]],
        [179, [[130, "REF 2"], R(490, "5.00"), R(560, "85.00")]],
        [192, [[40, "04/03/2026"], [120, "SYNTHETIC LOST"]]],
        [205, [[40, "05/03/2026"], [120, "SYNTHETIC GYM"]]],
        [218, [[130, "REF 4"], R(490, "1.00"), R(560, "84.00")]],
        [231, [[130, "MORE TEXT"]]],
      ]),
    ]);
    const p = parsedOf(outcome);
    expect(outcome.kind === "parsed" && outcome.diagnostics.amountLast).toBe(true);
    expect(p.rows.map((r) => [r.date, r.description, r.amount])).toEqual([
      ["2026-03-02", "SYNTHETIC SHOP REF 1", -1000],
      ["2026-03-03", "SYNTHETIC CAFE REF 2", -500],
      ["2026-03-05", "SYNTHETIC GYM REF 4 MORE TEXT", -100],
    ]);
    expect(p.skipped.map((s) => s.reason).join(" ")).toMatch(/SYNTHETIC LOST/);
  });

  it("a balance printed alone on the next line belongs to the row above", () => {
    const p = parsedOf(
      read([
        page([
          ...header,
          [120, [[40, "Date"], [120, "Details"], R(490, "Paid out"), R(560, "Balance")]],
          [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(490, "10.00")]],
          [153, [R(560, "90.00")]],
        ]),
      ]),
    );
    expect(p.rows[0]?.balance).toBe(9000);
  });

  it("infers that positive amounts are money out when the running balances say so", () => {
    const p = parsedOf(
      read([
        page([
          ...header,
          [120, [[40, "Date"], [120, "Details"], R(490, "Amount"), R(560, "Balance")]],
          [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(490, "10.00"), R(560, "90.00")]],
          [153, [[40, "03/03/2026"], [120, "SYNTHETIC CAFE"], R(490, "5.00"), R(560, "85.00")]],
          [166, [[40, "04/03/2026"], [120, "SYNTHETIC REFUND"], R(490, "-20.00"), R(560, "105.00")]],
        ]),
      ]),
    );
    expect(p.rows.map((r) => r.amount)).toEqual([-1000, -500, 2000]);
  });

  it("says plainly when a statement has no transactions", () => {
    const p = parsedOf(read([page([...header, [120, [[40, "There were no transactions during this period"]]], [140, [[40, "Closing balance"], R(300, "100.00")]]])]));
    expect(p.rows).toEqual([]);
    expect(p.reported.closingBalance).toBe(10_000);
  });

  it("does not trust low-confidence recognised amounts, and records the mean confidence", () => {
    const outcome = read([
      page(
        [
          ...header,
          [120, [[40, "Date"], [120, "Details"], R(560, "Amount")]],
          [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(560, "-10.00", 95)]],
          [153, [[40, "03/03/2026"], [120, "SYNTHETIC CAFE"], R(560, "-8.00", 20)]],
        ],
        "ocr",
      ),
    ]);
    const p = parsedOf(outcome);
    expect(p.rows.map((r) => r.description)).toEqual(["SYNTHETIC SHOP"]);
    expect(p.skipped[0]?.reason).toMatch(/amount on this scanned page couldn.t be read clearly/);
    expect(p.pdf).toMatchObject({ ocrPages: 1 });
    expect(p.pdf?.ocrConfidence).toBeGreaterThan(80);
  });

  it("uses a saved headerless layout chosen by the recognised bank", () => {
    const pages = [
      page([
        [40, [[40, "Nationwide", { size: 14 }]]],
        [70, [[40, "Account number 99990123"], [300, "1 March 2026 to 31 March 2026"]]],
        [140, [[40, "02/03/2026"], [120, "SYNTHETIC SHOP"], R(560, "-10.00")]],
        [153, [[40, "03/03/2026"], [120, "SYNTHETIC CAFE"], R(560, "-5.00")]],
      ]),
    ];
    const layout = buildPdfLayout({
      name: "SYNTHETIC headerless",
      provider: "Nationwide",
      headerSignature: "",
      bands: [
        { from: 600, to: 1700, role: "date" },
        { from: 2000, to: 4400, role: "description" },
        { from: 8500, to: 9400, role: "amount" },
      ],
      kind: "deposit",
      amountSign: "positive-in",
      dateOrder: "dmy",
      decimalSeparator: ".",
    });
    const p = parsedOf(read(pages, { layouts: [layout] }));
    expect(p.layoutId).toBe(layout.id);
    expect(p.rows.map((r) => r.amount)).toEqual([-1000, -500]);
    // Without the layout there is no heading to go on.
    expect(read(pages).kind).toBe("needs-layout");
  });

  it("finds no header in lines without one", () => {
    expect(findHeader(documentLines([page(header)]))).toBeNull();
  });
});

describe("summary evidence", () => {
  const lines = (rows: [number, Run[]][]) => documentLines([page(rows)]);
  const GBP = toCurrencyCode("GBP");

  it("ignores two different own numbers, and accepts the same card masked and in full", () => {
    expect(findIdentity(lines([[40, [[40, "Account number 99991111"]]], [60, [[40, "Account number 99992222"]]]]))).toEqual({ number: null, last4: null, conflicting: true });
    expect(findIdentity(lines([[40, [[40, "Card number 4999 99** **** 0042"]]], [60, [[40, "Card number 4999990000000042"]]]]))).toMatchObject({ last4: "0042", conflicting: false, number: "4999990000000042" });
    // The number may sit in the next cell or on the line below the label.
    expect(findIdentity(lines([[40, [[40, "Account number"], [200, "99993333"]]]])).last4).toBe("3333");
    expect(findIdentity(lines([[40, [[40, "Account number"]]], [52, [[40, "99994444"]]]])).last4).toBe("4444");
    // A sort code after the label is not an account number; nor is a sentence about another account.
    expect(findIdentity(lines([[40, [[40, "Account no 12-34-56"]]]])).number).toBeNull();
    expect(findIdentity(lines([[40, [[40, "We will collect your payment from your account ending 9911 on 3 March."]]]])).number).toBeNull();
  });

  it("names no bank when two are named about equally", () => {
    const heights = new Map([[1, 800]]);
    expect(findProvider(lines([[40, [[40, "HSBC UK"]]], [60, [[40, "Lloyds Bank"]]]]), heights)).toBeNull();
    expect(findProvider(lines([[700, [[40, "SYNTHETIC text only"]]]]), heights)).toBeNull();
  });

  it("picks the currency printed most, falling back on a tie or none", () => {
    expect(findCurrency("USD 1.00 USD 2.00 £3.00", GBP)).toBe("USD");
    expect(findCurrency("€1 £1", GBP)).toBe("GBP");
    expect(findCurrency("no symbols", toCurrencyCode("EUR"))).toBe("EUR");
  });

  it("reads periods only when credible", () => {
    expect(findPeriod(lines([[40, [[40, "Period 1 Dec to 31 Jan 2026"]]]]), "dmy")).toMatchObject({ start: "2025-12-01", end: "2026-01-31" });
    expect(findPeriod(lines([[40, [[40, "1 March 2026 to 1 March 2028"]]]]), "dmy")).toBeNull();
    expect(findPeriod(lines([[40, [[40, "5 March to 9 March"]]]]), "dmy")).toBeNull();
    expect(findPeriod(lines([[40, [[40, "01/03/26 - 31/03/26"]]]]), "dmy")).toMatchObject({ start: "2026-03-01", end: "2026-03-31", label: "Statement period" });
  });

  it("collapses repeated values, marks conflicts, and keeps a single dated balance by its date", () => {
    const ctx = { periodStart: "2026-03-01" as LocalDate, periodEnd: "2026-03-31" as LocalDate, statementDate: null };
    const repeated = collectCandidates(
      lines([
        [40, [[40, "Previous balance"], R(300, "100.00")]],
        [60, [[40, "Previous balance"], R(300, "100.00")]],
        [80, [[40, "New balance"], R(300, "10.00")]],
        [100, [[40, "New balance"], R(300, "20.00")]],
        [120, [[40, "Balance on 1 March 2026"], R(300, "5.00")]],
        [140, [[40, "Payment due date 9 April 2026"]]],
        [160, [[40, "Minimum payment £5.00"]]],
      ]),
      GBP,
      ".",
      "dmy",
    );
    const fields = buildFields(repeated, ctx);
    expect(fields.find((f) => f.key === "previous-balance")?.value).toEqual({ type: "money", minor: 10_000, marker: null });
    expect(fields.find((f) => f.key === "new-balance")?.value).toEqual({ type: "conflict", count: 2 });
    expect(fields.find((f) => f.key === "opening-balance")?.value).toEqual({ type: "money", minor: 500, marker: null });
    expect(fields.find((f) => f.key === "payment-due-date")?.value).toEqual({ type: "date", date: "2026-04-09" });
    expect(fields.find((f) => f.key === "minimum-payment")?.value).toEqual({ type: "money", minor: 500, marker: null });
    // A single dated balance on another day is not an opening or closing balance.
    const other = buildFields(collectCandidates(lines([[40, [[40, "Balance on 15 March 2026"], R(300, "5.00")]]]), GBP, ".", "dmy"), ctx);
    expect(other).toEqual([]);
    // A yearless due date with no cycle evidence is dropped rather than guessed.
    const yearless = buildFields(collectCandidates(lines([[40, [[40, "Payment due 9 April"]]]]), GBP, ".", "dmy"), { periodStart: null, periodEnd: null, statementDate: null });
    expect(yearless).toEqual([]);
  });

  it("decides the statement date only when every mention agrees", () => {
    const c = (text: string) => collectCandidates(lines([[40, [[40, text]]]]), GBP, ".", "dmy");
    expect(statementDateFrom(c("Statement date 15 January 2026"), null)).toBe("2026-01-15");
    expect(statementDateFrom([...c("Statement date 15 January 2026"), ...c("Statement date 16 January 2026")], null)).toBeNull();
    expect(statementDateFrom(c("Statement date 15 Jan"), { start: "2026-01-01" as LocalDate, end: "2026-01-31" as LocalDate })).toBe("2026-01-15");
    expect(statementDateFrom(c("Statement date 15 Jan"), null)).toBeNull();
  });

  it("reads repayment notices by wording, never a mere mention of a payment", () => {
    const ctx = { periodStart: null, periodEnd: null, statementDate: "2026-01-15" as LocalDate };
    expect(findRepayment("Please make a payment of £20.00 on 10 February 2026.", GBP, ctx, "dmy")).toBeNull();
    expect(findRepayment("No repayment notice here.", GBP, ctx, "dmy")).toBeNull();
    expect(findRepayment("We will take £20.00 from your account on 10/02/2026.", GBP, ctx, "dmy")).toMatchObject({ amount: 2000, date: "2026-02-10", basis: "unknown", fromAccountLast4: null });
    expect(findRepayment("Your Direct Debit of £5.00 (minimum payment) will be taken on 10 Feb.", GBP, ctx, "dmy")).toMatchObject({ amount: 500, date: "2026-02-10", basis: "minimum" });
  });
});
