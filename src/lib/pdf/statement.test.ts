/**
 * The PDF statement reader on SYNTHETIC statements, through the real pdf.js
 * (Node build). Every figure is invented; account numbers are fake 9999xxxx.
 */
import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import { layoutFromPreview, pagesOf } from "../../../tests/support/pdf";
import { statement } from "../../../tests/synthetic/csv-statements";
import {
  cardTotals,
  euroStylePdf,
  foreignHeadingPdf,
  hsbcStyleCardPdf,
  hsbcStyleCurrentPdf,
  lloydsStylePdf,
  nationwideStylePdf,
  OTHER_CARD_LAST4,
  otherIssuerCardPdf,
  type CardSpec,
} from "../../../tests/synthetic/pdf-statements";
import type { SyntheticStatement } from "../../../tests/synthetic/statements";
import type { ParsedStatement } from "../ledger";
import type { PageText } from "./model";
import { AUTO_PDF_LAYOUT_ID, PDF_PARSER_VERSION, pdfPreviewFor, readPdfStatement, type PdfReadOutcome } from "./statement";

const d = (s: string) => s as LocalDate;

async function read(bytes: Uint8Array, layouts: Parameters<typeof readPdfStatement>[1]["layouts"] = []): Promise<PdfReadOutcome> {
  return readPdfStatement(await pagesOf(bytes), { layouts });
}

async function parsed(bytes: Uint8Array): Promise<ParsedStatement> {
  const outcome = await read(bytes);
  if (outcome.kind !== "parsed") throw new Error(`expected parsed, got ${outcome.kind}: ${JSON.stringify(outcome)}`);
  return outcome.parsed;
}

/** The synthetic truth as ledger rows: date, signed amount, balance. */
const truth = (s: SyntheticStatement) => s.transactions.map((t) => [t.date, t.moneyIn ? t.moneyIn.minor : -(t.moneyOut?.minor ?? 0), t.balance.minor]);
const rowsOf = (p: ParsedStatement) => p.rows.map((r) => [r.date, r.amount, r.balance]);
const field = (p: ParsedStatement, key: string) => p.fields.filter((f) => f.key === key).map((f) => f.value);

describe("Lloyds-style deposit statements (I-2A)", () => {
  it("reads every row, the dated summary, the product name and the account evidence", async () => {
    const s = statement({ seed: 11, transactionCount: 14 });
    const p = await parsed(lloydsStylePdf(s));
    expect(rowsOf(p)).toEqual(truth(s));
    expect(p).toMatchObject({ format: "pdf", layoutId: AUTO_PDF_LAYOUT_ID, parserVersion: PDF_PARSER_VERSION, currency: "GBP", rowsRead: 14, skippedCount: 0 });
    expect(p.hint).toEqual({ provider: "Lloyds Bank", nickname: null, productName: "Classic Account", type: "current", accountNumber: "99990001" });
    expect(p.reported).toEqual({
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
      issueDate: null,
      openingBalance: s.openingBalance.minor,
      closingBalance: s.closingBalance.minor,
      moneyIn: s.totalIn.minor,
      moneyOut: s.totalOut.minor,
    });
    expect(p.pdf).toEqual({ pages: 1, ocrPages: 0, ocrConfidence: null, kind: "deposit", provider: "Lloyds Bank", maskedNumber: "••0001" });
    // Balance-on-date labels keep their printed wording and become dated opening/closing balances.
    expect(p.fields.find((f) => f.key === "opening-balance")?.label).toBe("Balance on 1 March 2026");
    expect(p.fields.find((f) => f.key === "closing-balance")?.label).toBe("Balance on 31 March 2026");
    expect(p.fields.find((f) => f.key === "period-start")?.label).toBe("Statement period");
    expect(p.rows.every((r) => r.typeCode !== null && r.sourcePage === 1)).toBe(true);
  });

  it("joins wrapped descriptions and follows a table across pages, ignoring page furniture", async () => {
    const s = statement({ seed: 12, transactionCount: 40, periodStart: "2026-01-01", periodEnd: "2026-02-28" });
    const p = await parsed(lloydsStylePdf(s, { rowsPerPage: 12, wrapEvery: 5 }));
    expect(rowsOf(p)).toEqual(truth(s));
    expect(p.pdf?.pages).toBe(4);
    expect(new Set(p.rows.map((r) => r.sourcePage))).toEqual(new Set([1, 2, 3, 4]));
    expect(p.rows[0]?.description).toBe(`${s.transactions[0]?.description ?? ""} REF SYNTH0`);
    expect(p.rows[5]?.description).toBe(`${s.transactions[5]?.description ?? ""} REF SYNTH5`);
    // Footers, page numbers and the rotated margin code never become rows or text.
    expect(p.rows.some((r) => /page|registered|SYNTHETIC0001/i.test(r.description))).toBe(false);
  });

  it("reads overdrawn (OD) balances as negative, the asset becoming an overdraft liability", async () => {
    const s = statement({ seed: 13, transactionCount: 8, openingMinor: -20_000 });
    const p = await parsed(lloydsStylePdf(s));
    expect(rowsOf(p)).toEqual(truth(s));
    expect(p.reported.openingBalance).toBe(-20_000);
    expect(p.reported.closingBalance).toBe(s.closingBalance.minor);
    expect(p.rows.some((r) => (r.balance ?? 0) < 0)).toBe(true);
  });

  it("keeps an independently printed closing balance exactly as printed, even when it disagrees", async () => {
    const s = statement({ seed: 14, transactionCount: 6 });
    const p = await parsed(lloydsStylePdf(s, { closingOffset: 1234 }));
    expect(p.reported.closingBalance).toBe(s.closingBalance.minor + 1234);
    // No balancing row is invented: the rows are the printed transactions only.
    expect(rowsOf(p)).toEqual(truth(s));
  });

  it("still reads every transaction when the summary is missing", async () => {
    const s = statement({ seed: 15, transactionCount: 6 });
    const p = await parsed(lloydsStylePdf(s, { omitSummary: true }));
    expect(rowsOf(p)).toEqual(truth(s));
    expect(p.reported).toMatchObject({ openingBalance: null, closingBalance: null, moneyIn: null, moneyOut: null, periodStart: "2026-03-01" });
  });
});

describe("other deposit layouts", () => {
  it("HSBC-style: carried dates, amount on the last line, codes before details, b/f and c/f rows kept out of the ledger", async () => {
    const s = statement({ seed: 21, transactionCount: 20 });
    const outcome = await read(hsbcStyleCurrentPdf(s, { splitEvery: 3, rowsPerPage: 8 }));
    if (outcome.kind !== "parsed") throw new Error(outcome.kind);
    const p = outcome.parsed;
    // HSBC prints the balance only on the last row of each day.
    const expected = truth(s).map(([date, amount, balance], i) => [date, amount, s.transactions[i + 1]?.date === date ? null : balance]);
    expect(rowsOf(p)).toEqual(expected);
    expect(outcome.diagnostics.amountLast).toBe(true);
    expect(p.hint).toMatchObject({ provider: "HSBC UK", accountNumber: "99990002" });
    expect(p.reported).toMatchObject({ openingBalance: s.openingBalance.minor, closingBalance: s.closingBalance.minor, moneyIn: s.totalIn.minor, moneyOut: s.totalOut.minor });
    expect(p.rows.some((r) => /brought|carried|forward/i.test(r.description))).toBe(false);
    expect(p.rows.filter((r) => /^(DD|SO|CR|VIS|\)\)\)|BP|DEB)\s/.test(r.description)).map((r) => [r.description, r.typeCode])).toEqual([]);
  });

  it("another bank: one signed Amount column, alternative summary labels", async () => {
    const s = statement({ seed: 22, transactionCount: 10 });
    const p = await parsed(nationwideStylePdf(s));
    expect(rowsOf(p)).toEqual(truth(s));
    expect(p.hint).toMatchObject({ provider: "Nationwide", accountNumber: "99990077", type: "current" });
    expect(p.reported).toMatchObject({ openingBalance: s.openingBalance.minor, closingBalance: s.closingBalance.minor, moneyIn: null, moneyOut: null });
  });

  it("an unknown bank with decimal commas and euro amounts", async () => {
    const s = statement({ seed: 23, transactionCount: 10, currency: "EUR" });
    const outcome = await read(euroStylePdf(s));
    if (outcome.kind !== "parsed") throw new Error(outcome.kind);
    expect(rowsOf(outcome.parsed)).toEqual(truth(s));
    expect(outcome.parsed.currency).toBe("EUR");
    expect(outcome.parsed.hint.provider).toBeNull();
    expect(outcome.diagnostics.decimalSeparator).toBe(",");
  });

  it("never stores a full account number in any field label", async () => {
    const s = statement({ seed: 24, transactionCount: 4 });
    for (const bytes of [lloydsStylePdf(s), hsbcStyleCurrentPdf(s), nationwideStylePdf(s), euroStylePdf(s)]) {
      const p = await parsed(bytes);
      const stored = JSON.stringify({ fields: p.fields, pdf: p.pdf, rows: p.rows });
      expect(stored).not.toMatch(/9999\d{4}/);
    }
  });
});

describe("credit-card statements (I-3)", () => {
  const base: CardSpec = {
    statementDate: d("2026-01-15"),
    dueDate: d("2026-02-10"),
    debitDate: d("2026-02-10"),
    previousBalance: 45_000,
    creditLimit: 300_000,
    directDebit: "full",
    transactions: [
      { received: d("2025-12-17"), date: d("2025-12-15"), description: "SYNTHETIC BOOKSHOP", amount: 1299 },
      { received: d("2025-12-20"), date: d("2025-12-19"), description: "PAYMENT RECEIVED - THANK YOU", amount: -45_000 },
      { received: d("2026-01-05"), date: d("2026-01-04"), description: "SYNTHETIC CAFE", amount: 450, foreign: "USD 5.70 @ 1.2667" },
    ],
  };

  it("(a) reads every summary field with its printed label, and no summary row becomes a transaction", async () => {
    const outcome = await read(hsbcStyleCardPdf(base));
    if (outcome.kind !== "parsed") throw new Error(outcome.kind);
    const p = outcome.parsed;
    const { debits, credits, newBalance, minimum } = cardTotals(base);
    expect(p.hint).toMatchObject({ provider: "HSBC UK", type: "credit-card", productName: "Visa Credit Card" });
    expect(p.pdf).toMatchObject({ kind: "card", maskedNumber: "••0042" });
    expect(Object.fromEntries(p.fields.filter((f) => f.key !== "apr").map((f) => [f.key, f.value]))).toEqual({
      "statement-date": { type: "date", date: "2026-01-15" },
      "previous-balance": { type: "money", minor: 45_000, marker: null },
      debits: { type: "money", minor: debits, marker: null },
      credits: { type: "money", minor: credits, marker: null },
      "new-balance": { type: "money", minor: newBalance, marker: null },
      "transaction-balance": { type: "money", minor: newBalance, marker: null },
      "minimum-payment": { type: "money", minor: minimum, marker: null },
      "payment-due-date": { type: "date", date: "2026-02-10" },
      "credit-limit": { type: "money", minor: 300_000, marker: null },
    });
    expect(field(p, "apr")).toEqual([
      { type: "rate", percent: "24.9" },
      { type: "rate", percent: "29.9" },
    ]);
    expect(p.fields.filter((f) => f.key === "apr").map((f) => f.label)).toEqual(["Purchase rate APR", "Cash rate APR"]);
    // Card convention: owed is positive; opening = previous balance, closing = new balance.
    expect(p.reported).toEqual({ periodStart: null, periodEnd: null, issueDate: "2026-01-15", openingBalance: 45_000, closingBalance: newBalance, moneyIn: credits, moneyOut: debits });
    expect(p.rows).toHaveLength(3);
    expect(outcome.diagnostics.hasPeriod).toBe(false);
  });

  it("resolves December/January years from the statement date, never from 'since 2011' or the due date", async () => {
    const p = await parsed(hsbcStyleCardPdf(base));
    expect(p.rows.map((r) => [r.date, r.postedDate, r.dateBasis])).toEqual([
      ["2025-12-15", "2025-12-17", "transaction"],
      ["2025-12-19", "2025-12-20", "transaction"],
      ["2026-01-04", "2026-01-05", "transaction"],
    ]);
    expect(p.rows.some((r) => r.date.startsWith("2011"))).toBe(false);
    expect(p.reported.issueDate).toBe("2026-01-15");
  });

  it("signs purchases as money out and payments as money in, with no running balance invented", async () => {
    const p = await parsed(hsbcStyleCardPdf(base));
    expect(p.rows.map((r) => [r.description, r.amount, r.balance])).toEqual([
      ["SYNTHETIC BOOKSHOP", -1299, null],
      ["PAYMENT RECEIVED - THANK YOU", 45_000, null],
      ["SYNTHETIC CAFE USD 5.70 @ 1.2667", -450, null],
    ]);
  });

  it.each([
    ["full", 1749, "full"],
    ["minimum", 2500, "minimum"],
    ["fixed", 10_000, "fixed"],
  ] as const)("records a scheduled %s direct debit as an expectation only, with the nominated account", async (kind, amount, basis) => {
    const p = await parsed(hsbcStyleCardPdf({ ...base, directDebit: kind }));
    expect(p.expectedRepayment).toMatchObject({ amount, date: "2026-02-10", fromAccountLast4: "9911", basis });
    expect(p.rows).toHaveLength(3);
  });

  it("has no expectation when no direct debit is printed", async () => {
    expect((await parsed(hsbcStyleCardPdf({ ...base, directDebit: null }))).expectedRepayment).toBeNull();
  });

  it("(b) a card statement with no summary still yields its reliable transactions", async () => {
    const p = await parsed(hsbcStyleCardPdf({ ...base, omitSummary: true, directDebit: null }));
    expect(p.rows.map((r) => r.amount)).toEqual([-1299, 45_000, -450]);
    expect(p.reported).toMatchObject({ openingBalance: null, closingBalance: null, moneyIn: null, moneyOut: null });
  });

  it("never guesses a year: with no period or statement date at all, the file is reported plainly", async () => {
    const outcome = await read(hsbcStyleCardPdf({ ...base, omitSummary: true, omitStatementDate: true, directDebit: null }));
    expect(outcome).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/dates in this PDF have no year/) });
  });

  it("(c) keeps printed totals that disagree with the transactions, for the checks to report", async () => {
    const p = await parsed(hsbcStyleCardPdf({ ...base, debitsOffset: 500 }));
    expect(p.reported.moneyOut).toBe(cardTotals(base).debits + 500);
    expect(p.rows.reduce((a, r) => a + (r.amount < 0 ? -r.amount : 0), 0)).toBe(cardTotals(base).debits);
  });

  it("(d) a credit balance printed as CR is a negative amount owed", async () => {
    const spec: CardSpec = { ...base, previousBalance: 1000, directDebit: null };
    const { newBalance } = cardTotals(spec);
    expect(newBalance).toBeLessThan(0);
    const p = await parsed(hsbcStyleCardPdf(spec));
    expect(p.reported.closingBalance).toBe(newBalance);
    expect(field(p, "new-balance")).toEqual([{ type: "money", minor: -newBalance, marker: "CR" }]);
  });

  it("(d) another issuer's labels, columns, dd/mm/yy dates and minus-sign credit balance", async () => {
    const spec: CardSpec = {
      ...base,
      previousBalance: 2000,
      directDebit: null,
      transactions: [
        { received: d("2025-12-29"), date: d("2025-12-28"), description: "SYNTHETIC TRAINLINE", amount: 3150 },
        { received: d("2026-01-03"), date: d("2026-01-02"), description: "SYNTHETIC REFUND", amount: -8000 },
      ],
    };
    const { debits, credits, newBalance } = cardTotals(spec);
    const p = await parsed(otherIssuerCardPdf(spec));
    expect(p.pdf).toMatchObject({ kind: "card", provider: null, maskedNumber: `••${OTHER_CARD_LAST4}` });
    expect(p.hint.type).toBe("credit-card");
    expect(p.rows.map((r) => [r.date, r.amount])).toEqual([
      ["2025-12-28", -3150],
      ["2026-01-02", 8000],
    ]);
    expect(p.reported).toMatchObject({ issueDate: "2026-01-15", openingBalance: 2000, closingBalance: newBalance, moneyIn: credits, moneyOut: debits });
    expect(field(p, "minimum-payment")).toEqual([{ type: "money", minor: 0, marker: null }]);
    expect(field(p, "payment-due-date")).toEqual([{ type: "date", date: "2026-02-10" }]);
    expect(field(p, "available-credit")).toHaveLength(1);
    expect(field(p, "apr")).toEqual([{ type: "rate", percent: "22.9" }]);
  });

  it("follows a long card statement over several pages", async () => {
    const transactions = Array.from({ length: 45 }, (_, i) => ({
      received: d(`2025-12-${String(20 + (i % 10)).padStart(2, "0")}`),
      date: d(`2025-12-${String(19 + (i % 10)).padStart(2, "0")}`),
      description: `SYNTHETIC SHOP ${i + 1}`,
      amount: 100 + i,
    }));
    const spec: CardSpec = { ...base, transactions, rowsPerPage: 20, directDebit: null };
    const p = await parsed(hsbcStyleCardPdf(spec));
    expect(p.rows).toHaveLength(45);
    expect(p.pdf?.pages).toBe(3);
    expect(p.reported.moneyOut).toBe(cardTotals(spec).debits);
  });
});

describe("layouts the reader can't recognise on its own", () => {
  it("asks for the columns once, then reads with the saved layout and recognises it next time", async () => {
    const s = statement({ seed: 31, transactionCount: 9 });
    const pages = await pagesOf(foreignHeadingPdf(s, "99993517"));
    const first = readPdfStatement(pages, { layouts: [] });
    if (first.kind !== "needs-layout") throw new Error(first.kind);
    expect(first.reason).toMatch(/column headings/);
    expect(first.preview.bands.map((b) => b.suggested)).toEqual(["date", "description", "amount", "balance"]);
    // The unknown heading row is offered as the heading by default.
    const heading = first.preview.lines.find((l) => l.key === first.preview.headingKey);
    expect(heading?.cells.map((c) => c.text)).toEqual(["Buchungstag", "Verwendungszweck", "Betrag", "Saldo"]);

    const layout = layoutFromPreview(first.preview, { name: "SYNTHETIC Kreditbank" });
    const forced = readPdfStatement(pages, { layouts: [], forceLayout: layout });
    if (forced.kind !== "parsed") throw new Error(forced.kind);
    expect(rowsOf(forced.parsed)).toEqual(truth(s));
    expect(forced.parsed).toMatchObject({ layoutId: layout.id, layoutName: "SYNTHETIC Kreditbank" });
    expect(forced.diagnostics.layout).toBe("saved");

    // A later statement with the same heading is recognised without asking.
    const s2 = statement({ seed: 32, transactionCount: 7, periodStart: "2026-04-01", periodEnd: "2026-04-30" });
    const next = await read(foreignHeadingPdf(s2, "99993517"), [layout]);
    if (next.kind !== "parsed") throw new Error(next.kind);
    expect(rowsOf(next.parsed)).toEqual(truth(s2));
  });

  it("builds a preview for any readable pages", async () => {
    const preview = pdfPreviewFor(await pagesOf(nationwideStylePdf(statement({ seed: 33, transactionCount: 3 }))));
    expect(preview.bands.length).toBeGreaterThanOrEqual(4);
    expect(preview.headingKey).not.toBeNull();
    expect(preview.decimalSeparator).toBe(".");
  });

  it("reports pages with no text at all as unreadable, never as an empty statement", () => {
    const blank: PageText[] = [{ page: 1, width: 595, height: 842, source: "text", items: [] }];
    expect(readPdfStatement(blank, { layouts: [] })).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/could not read text/) });
  });
});
