/**
 * Acceptance test I-3 (remaining part, PRD §5): a scheduled full or partial
 * card repayment is forecast without duplicating the minimum payment, then
 * matched to the actual bank debit and card payment, and the expectation is
 * cleared or adjusted, never double-counted. SYNTHETIC card PDFs only.
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later, T0 } from "../../../tests/support/ledger";
import { nodePdfReader } from "../../../tests/support/pdf";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { hsbcStyleCardPdf, type CardSpec } from "../../../tests/synthetic/pdf-statements";
import type { LocalDate } from "../dates";
import { identityFor, importStatements, readStatementFile } from "../ledger";
import type { WorkspaceDocument } from "../workspace/schema";
import { householdTotals, repaymentViews, upcomingCommitments } from "./index";

const d = (s: string) => s as LocalDate;

/** The January card statement: £300 spent, £200 fixed direct debit due 10 February from ••9911, minimum £25. */
const JANUARY: CardSpec = {
  statementDate: d("2026-01-15"),
  dueDate: d("2026-02-10"),
  debitDate: d("2026-02-10"),
  previousBalance: 0,
  directDebit: "fixed",
  fixedAmount: 20_000,
  transactions: [{ received: d("2026-01-05"), date: d("2026-01-04"), description: "SYNTHETIC GARDEN CENTRE", amount: 30_000 }],
};

const february = (over: Partial<CardSpec> = {}): CardSpec => ({
  statementDate: d("2026-02-15"),
  dueDate: d("2026-03-10"),
  debitDate: d("2026-03-10"),
  previousBalance: 30_000,
  directDebit: null,
  transactions: [
    { received: d("2026-02-11"), date: d("2026-02-11"), description: "DIRECT DEBIT PAYMENT - THANK YOU", amount: -20_000 },
    { received: d("2026-02-03"), date: d("2026-02-02"), description: "SYNTHETIC CINEMA", amount: 5_000 },
  ],
  ...over,
});

async function importPdf(doc: WorkspaceDocument, name: string, spec: CardSpec, now = T0): Promise<WorkspaceDocument> {
  const read = await readStatementFile(doc, name, hsbcStyleCardPdf(spec), { pdfReader: nodePdfReader });
  if (read.outcome.kind !== "parsed") throw new Error(read.outcome.kind);
  return expectValid(importStatements(doc, [{ fileName: name, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: null }], now).doc);
}

const bank = (amount: string, extra: Partial<Parameters<typeof lloyds>[1]> = {}) => ({
  name: `lloyds-${amount}.csv`,
  text: templateStatement(
    lloyds([{ date: "2026-02-01", description: "SYNTHETIC SALARY", in: "1500.00" }, ...(amount === "0" ? [] : [{ date: "2026-02-10", description: "HSBC CREDIT CARD", out: amount, type: "DD" }])], {
      number: "99999911",
      start: "2026-02-01",
      end: "2026-02-28",
      ...extra,
    }),
  ),
});

describe("I-3: expected card repayment, forecast then settled", () => {
  it("forecasts the scheduled £200 without adding the £25 minimum payment", async () => {
    const doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    const [view] = repaymentViews(doc, d("2026-02-01"));
    expect(view).toMatchObject({ status: "pending", minimumPayment: 2_500, dueDate: "2026-02-10", payingAccount: null, superseded: false });
    expect(view?.repayment).toMatchObject({ amount: 20_000, basis: "fixed", fromAccountLast4: "9911" });
    expect(view?.text).toBe("£200.00 on 10 February 2026 is expected to be collected from the account ending 9911 (not one of your accounts here).");
    expect(upcomingCommitments(repaymentViews(doc, d("2026-02-01")))).toEqual([expect.objectContaining({ currency: "GBP", total: 20_000 })]);
    // The notice is not a transaction and not spending.
    expect(householdTotals(doc, null)[0]).toMatchObject({ spending: 30_000, unresolvedOut: 0 });
  });

  it("clears the expectation when the bank debit arrives, then matches the card's own payment record", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    doc = (await importFiles(doc, [bank("200.00")], later(1))).doc;
    let [view] = repaymentViews(doc, d("2026-02-12"));
    expect(view?.payingAccount?.identity?.last4).toBe("9911");
    expect(view).toMatchObject({ status: "paid", difference: null });
    expect(view?.text).toBe("Paid: £200.00 on 10 February 2026 (taken from the bank account).");
    expect(upcomingCommitments(repaymentViews(doc, d("2026-02-12")))).toEqual([]);

    doc = await importPdf(doc, "card-feb.pdf", february(), later(2));
    expect(doc.links).toHaveLength(1);
    expect(doc.links[0]?.evidence).toEqual(expect.arrayContaining(["expected-repayment", "card-payment-words"]));
    [view] = repaymentViews(doc, d("2026-02-20"));
    expect(view?.status).toBe("paid");
    expect(view?.evidence.map((e) => e.side).sort()).toEqual(["bank", "card"]);
    // Purchases counted once; the repayment is a settlement, not spending or income.
    const totals = householdTotals(doc, null).find((t) => t.currency === "GBP");
    expect(totals).toMatchObject({ spending: 35_000, income: 0, unresolvedIn: 0, unresolvedOut: 0 });
    expect(totals?.internal["card-repayment"]).toBe(20_000);
  });

  it("adjusts the expectation when a different amount is paid", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    doc = (await importFiles(doc, [bank("150.00")], later(1))).doc;
    const [view] = repaymentViews(doc, d("2026-02-12"));
    expect(view).toMatchObject({ status: "paid-different", difference: -5_000 });
    expect(view?.text).toBe("£150.00 was paid instead of the scheduled £200.00 (£50.00 less).");
    expect(upcomingCommitments(repaymentViews(doc, d("2026-02-12")))).toEqual([]);
  });

  it("says why no payment was found after the date: which statements are missing", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    let [view] = repaymentViews(doc, d("2026-03-01"));
    expect(view).toMatchObject({ status: "not-found" });
    expect(view?.text).toBe("No payment of £200.00 on 10 February 2026 found: the next card statement isn't imported yet.");
    doc = (await importFiles(doc, [bank("0")], later(1))).doc;
    [view] = repaymentViews(doc, d("2026-03-01"));
    expect(view?.text).toBe("No payment of £200.00 on 10 February 2026 found: the next card statement isn't imported yet.");
    doc = await importPdf(doc, "card-feb.pdf", february({ transactions: [{ received: d("2026-02-03"), date: d("2026-02-02"), description: "SYNTHETIC CINEMA", amount: 5_000 }] }), later(2));
    [view] = repaymentViews(doc, d("2026-03-01"));
    expect(view?.text).toBe("No payment of £200.00 on 10 February 2026 found in the imported statements that cover that date.");
  });

  it("counts a notice printed on two statements once, and a newer notice replaces an older pending one", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    doc = await importPdf(doc, "card-jan-copy.pdf", { ...JANUARY, transactions: [...JANUARY.transactions, { received: d("2026-01-06"), date: d("2026-01-06"), description: "SYNTHETIC KIOSK", amount: 100 }] }, later(1));
    const views = repaymentViews(doc, d("2026-02-01"));
    expect(views.map((v) => v.status)).toEqual(["pending", "repeated"]);
    expect(upcomingCommitments(views)[0]?.total).toBe(20_000);

    let next = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    next = await importPdf(next, "card-feb.pdf", february({ directDebit: "fixed", fixedAmount: 7_500, transactions: [{ received: d("2026-02-03"), date: d("2026-02-02"), description: "SYNTHETIC CINEMA", amount: 5_000 }] }), later(1));
    const both = repaymentViews(next, d("2026-02-05"));
    expect(both.map((v) => [v.repayment.amount, v.status, v.superseded])).toEqual([
      [20_000, "pending", true],
      [7_500, "pending", false],
    ]);
    expect(upcomingCommitments(both)[0]?.total).toBe(7_500);
  });
});

describe("I-3: repayment wording in every case", () => {
  it("is paid when only the card shows the payment", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    doc = await importPdf(doc, "card-feb.pdf", february(), later(1));
    const [view] = repaymentViews(doc, d("2026-02-20"));
    expect(view).toMatchObject({ status: "paid" });
    expect(view?.text).toBe("Paid: £200.00 on 11 February 2026 (shown on the card).");
  });

  it("says how much more was paid when the card shows a larger payment", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    const more = february({ transactions: [{ received: d("2026-02-11"), date: d("2026-02-11"), description: "DIRECT DEBIT PAYMENT - THANK YOU", amount: -30_000 }] });
    doc = await importPdf(doc, "card-feb.pdf", more, later(1));
    const [view] = repaymentViews(doc, d("2026-02-20"));
    expect(view).toMatchObject({ status: "paid-different", difference: 10_000 });
    expect(view?.text).toBe("£300.00 was paid instead of the scheduled £200.00 (£100.00 more).");
  });

  it("names the paying account's missing statement, or says the covering statements show no payment", async () => {
    let doc = await importPdf(freshDoc(), "card-jan.pdf", JANUARY);
    // The paying account is known, but only its March statement is here.
    doc = (await importFiles(doc, [{ ...bank("0", { start: "2026-03-01", end: "2026-03-31" }), name: "lloyds-march.csv" }], later(1))).doc;
    let [view] = repaymentViews(doc, d("2026-03-01"));
    expect(view?.text).toBe("No payment of £200.00 on 10 February 2026 found: the statement of the paying account for 10 February 2026 isn't imported yet, and the next card statement isn't imported yet.");
    // With February from the bank and the next card statement, both cover the date and neither shows it.
    doc = (await importFiles(doc, [bank("0")], later(2))).doc;
    doc = await importPdf(doc, "card-feb.pdf", february({ transactions: [{ received: d("2026-02-03"), date: d("2026-02-02"), description: "SYNTHETIC CINEMA", amount: 5_000 }] }), later(3));
    [view] = repaymentViews(doc, d("2026-03-01"));
    expect(view).toMatchObject({ status: "not-found" });
    expect(view?.text).toBe("No payment of £200.00 on 10 February 2026 found in the imported statements that cover that date.");
  });
});

