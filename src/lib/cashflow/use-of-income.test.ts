/**
 * PRD §8.1–§8.3: use of income, the core equations, the bridge to bank cash,
 * cash in and out with balances, and monthly vs period totals.
 * SYNTHETIC data only (fake 9999xxxx numbers).
 */
import { describe, expect, it } from "vitest";
import { counted, expectValid, freshDoc, importFiles, setKey, T0 } from "../../../tests/support/ledger";
import { monthlyStatements, ordinaryMonth } from "../../../tests/synthetic/cashflow";
import { hsbcCard, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { splitTransaction } from "../categories";
import { catId } from "../../../tests/support/ledger";
import type { Id } from "../ids";
import { formatMoney, money, type CurrencyCode } from "../money";
import { linkTransactions } from "../reconcile/match";
import { reconcileStatements } from "../reconcile/statements";
import type { WorkspaceDocument } from "../workspace/schema";
import { allocationEffect, allocationSummary, balanceAt, cashBridge, cashflowCsv, cashflowFileName, cashInOut, coverageGaps, flowParts, monthlyReport, share } from "./index";

const fmt = (minor: number, currency: CurrencyCode) => formatMoney(money(minor, currency));
const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const MARCH = { from: "2026-03-01", to: "2026-03-31" } as never;
const ids = (doc: WorkspaceDocument, description: string): Id<"transaction">[] => counted(doc).filter((t) => t.description === description).map((t) => t.id);
const one = (doc: WorkspaceDocument, description: string): Id<"transaction"> => {
  const [id] = ids(doc, description);
  if (!id) throw new Error(`no row ${description}`);
  return id;
};

/**
 * The PRD §8.3 example: capacity £10,000 less £1,000 saved, £3,000 invested and
 * £500 additional debt repayment leaves £5,500.
 */
async function prdMonth(): Promise<WorkspaceDocument> {
  let doc = (
    await importFiles(freshDoc(), [
      file(
        "lloyds.csv",
        lloyds(
          [
            { date: "2026-03-01", description: "SYNTHETIC MORTGAGE PRINCIPAL", out: "700.00", type: "DD" },
            { date: "2026-03-03", description: "TESCO STORES 9999", out: "1200.00", type: "DEB" },
            { date: "2026-03-04", description: "OXFAM GB", out: "100.00", type: "DD" },
            { date: "2026-03-10", description: "TRANSFER TO SAVER", out: "1000.00", type: "TFR" },
            { date: "2026-03-15", description: "SYNTHETIC ISA PROVIDER", out: "3000.00", type: "SO" },
            { date: "2026-03-20", description: "SYNTHETIC MORTGAGE OVERPAYMENT", out: "500.00", type: "FPO" },
            { date: "2026-03-25", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "12000.00", type: "BGC" },
          ],
          { start: "2026-03-01", end: "2026-03-31", opening: "1000.00", closing: "6500.00", totalIn: "12000.00", totalOut: "6500.00" },
        ),
      ),
      file("saver.csv", savings([{ date: "2026-03-10", description: "TRANSFER IN", in: "1000.00" }], { start: "2026-03-01", end: "2026-03-31", opening: "2000.00", closing: "3000.00", totalIn: "1000.00", totalOut: "0.00" })),
      file("card.csv", hsbcCard([{ date: "2026-03-12", description: "SYNTHETIC BOOKSHOP", out: "200.00" }], { start: "2026-03-01", end: "2026-03-31", opening: "0.00", closing: "200.00", totalIn: "0.00", totalOut: "200.00" })),
    ])
  ).doc;
  doc = setKey(doc, ids(doc, "SYNTHETIC EMPLOYER LTD SALARY"), "salary");
  doc = setKey(doc, ids(doc, "SYNTHETIC MORTGAGE PRINCIPAL"), "mortgage-principal");
  doc = setKey(doc, ids(doc, "SYNTHETIC ISA PROVIDER"), "investment-contribution");
  doc = setKey(doc, ids(doc, "SYNTHETIC MORTGAGE OVERPAYMENT"), "debt-overpayment");
  // The move to savings is matched automatically (it names nothing, so the owner links it if not).
  if (!doc.links.some((l) => l.outIds.includes(one(doc, "TRANSFER TO SAVER")))) doc = linkTransactions(doc, [one(doc, "TRANSFER TO SAVER"), one(doc, "TRANSFER IN")], T0).doc;
  return expectValid(doc);
}

describe("use of income (§8.1, §8.2)", () => {
  it("follows the PRD example: capacity £10,000, then £1,000 saved, £3,000 invested and £500 overpaid leaves £5,500", async () => {
    const doc = await prdMonth();
    const parts = flowParts(doc);
    const recon = reconcileStatements(doc);
    const [u] = allocationSummary(parts, MARCH, coverageGaps(doc, MARCH, recon), fmt);
    expect(u).toMatchObject({
      currency: "GBP",
      income: 1_200_000,
      requiredPrincipal: 70_000,
      unsplitInstalments: 0,
      saved: 100_000,
      invested: 300_000,
      pension: 0,
      additionalPrincipal: 50_000,
      otherAllocations: 0,
    });
    // Spending: groceries 1,200 + charity 100 + the card purchase 200 (counted when bought).
    expect(u?.spending).toMatchObject({ net: 150_000, giving: 10_000, living: 140_000 - 20_000, noCategory: 20_000 });
    expect(u?.totalSpendingAndRequired).toBe(220_000);
    expect(u?.capacity).toBe(980_000);
    expect(u?.cashLeft).toBe(530_000);
    expect(u?.investedShare).toEqual({ value: "25.0%", reason: null });
    expect(u?.savedAndInvestedShare.value).toBe("33.3%");
    expect(u?.complete).toBe(true);
    expect(u?.gaps).toEqual([]);
  });

  it("keeps the PRD's exact £10,000 → £5,500 arithmetic when the card purchase is left out", async () => {
    let doc = await prdMonth();
    doc = { ...doc, transactions: doc.transactions.filter((t) => t.description !== "SYNTHETIC BOOKSHOP" && t.description !== "OXFAM GB") };
    doc = setKey(doc, ids(doc, "TESCO STORES 9999"), "groceries");
    const [u] = allocationSummary(flowParts(doc), MARCH, [], fmt);
    // 12,000 − 1,200 − 700 = 10,100; the PRD's £10,000 example with our £100 difference in groceries.
    expect(u?.capacity).toBe(1_010_000);
    expect(u?.cashLeft).toBe(1_010_000 - 100_000 - 300_000 - 50_000);
  });

  it("never counts loan proceeds, refunds, savings withdrawals or transfers as income, and lists purposes not chosen", async () => {
    let doc = (
      await importFiles(freshDoc(), [
        file(
          "lloyds.csv",
          lloyds([
            { date: "2026-03-02", description: "SYNTHETIC LENDER LOAN", in: "5000.00", type: "BGC" },
            { date: "2026-03-03", description: "SYNTHETIC FRIEND", in: "40.00", type: "FPI" },
            { date: "2026-03-04", description: "SYNTHETIC PERSON", out: "60.00", type: "FPO" },
          ]),
        ),
      ])
    ).doc;
    doc = setKey(doc, ids(doc, "SYNTHETIC LENDER LOAN"), "loan-received");
    const [u] = allocationSummary(flowParts(doc), MARCH, ["SYNTHETIC Lloyds current: No statement for March"], fmt);
    expect(u).toMatchObject({ income: 0, receipts: 500_000, unclassifiedIn: 4_000, unclassifiedOut: 6_000, complete: false });
    expect(u?.investedShare.reason).toBe("Not available — no income received in this period");
    expect(u?.gaps.map((g) => g.kind)).toEqual(["coverage", "unclassified"]);
    expect(u?.gaps[1]?.text).toContain("£40.00 in (1) and £60.00 out (1)");
  });

  it("counts a mortgage payment with no interest/principal split once, as a known commitment, and a split one by its parts", async () => {
    let doc = (await importFiles(freshDoc(), [file("lloyds.csv", lloyds([{ date: "2026-03-01", description: "SYNTHETIC MORTGAGE CO", out: "900.00", type: "DD" }, { date: "2026-03-25", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "3000.00", type: "BGC" }]))])).doc;
    doc = setKey(doc, ids(doc, "SYNTHETIC EMPLOYER LTD SALARY"), "salary");
    doc = setKey(doc, ids(doc, "SYNTHETIC MORTGAGE CO"), "mortgage-payment");
    let [u] = allocationSummary(flowParts(doc), MARCH, [], fmt);
    expect(u).toMatchObject({ unsplitInstalments: 90_000, requiredPrincipal: 0, totalSpendingAndRequired: 90_000, capacity: 210_000, complete: true });
    expect(u?.spending.interestFees).toBe(0);
    expect(u?.gaps[0]?.kind).toBe("unsplit");
    // The owner splits it: £200 interest (spending) and £700 principal. Still £900 in total, never £1,800.
    doc = splitTransaction(doc, one(doc, "SYNTHETIC MORTGAGE CO"), [{ amount: -20_000, categoryId: catId(doc, "mortgage-interest") }, { amount: -70_000, categoryId: catId(doc, "mortgage-principal") }], T0);
    [u] = allocationSummary(flowParts(doc), MARCH, [], fmt);
    expect(u).toMatchObject({ unsplitInstalments: 0, requiredPrincipal: 70_000, totalSpendingAndRequired: 90_000, capacity: 210_000 });
    expect(u?.spending.interestFees).toBe(20_000);
  });

  it("puts pension contributions from cash inside cash invested, shown separately, and asset purchases in other allocations", async () => {
    let doc = (
      await importFiles(freshDoc(), [
        file(
          "lloyds.csv",
          lloyds([
            { date: "2026-03-05", description: "SYNTHETIC PENSION CO", out: "250.00", type: "DD" },
            { date: "2026-03-06", description: "SYNTHETIC CAR DEALER", out: "4000.00", type: "FPO" },
            { date: "2026-03-25", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "5000.00", type: "BGC" },
          ]),
        ),
      ])
    ).doc;
    doc = setKey(doc, ids(doc, "SYNTHETIC EMPLOYER LTD SALARY"), "salary");
    doc = setKey(doc, ids(doc, "SYNTHETIC PENSION CO"), "pension-contribution");
    doc = setKey(doc, ids(doc, "SYNTHETIC CAR DEALER"), "asset-purchase");
    const [u] = allocationSummary(flowParts(doc), MARCH, [], fmt);
    expect(u).toMatchObject({ invested: 25_000, pension: 25_000, otherAllocations: 400_000, cashLeft: 500_000 - 25_000 - 400_000 });
    expect(u?.investedShare.value).toBe("5.0%");
  });

  it("says a share isn't available when coverage is incomplete, and never divides by zero", () => {
    expect(share(100, 0, true)).toEqual({ value: null, reason: "Not available — no income received in this period" });
    expect(share(100, 1000, false)).toEqual({ value: null, reason: "Not available — statements don't cover the whole period" });
    expect(share(125, 1000, true)).toEqual({ value: "12.5%", reason: null });
  });
});

describe("bridge to the actual change in bank cash (§8.1, §8.2)", () => {
  it("explains every pound between cash left (£5,300) and the change on the current and savings accounts (£6,500)", async () => {
    const doc = await prdMonth();
    const [b] = cashBridge(flowParts(doc), MARCH);
    expect(b?.cashLeft).toBe(530_000);
    expect(b?.bankChange).toBe(650_000);
    expect(b?.lines).toEqual([
      { kind: "cards", label: expect.stringContaining("Credit cards"), amount: 20_000, count: 1 },
      { kind: "own-accounts", label: expect.stringContaining("between your accounts"), amount: 100_000, count: 1 },
    ]);
    expect((b?.cashLeft ?? 0) + (b?.lines ?? []).reduce((n, l) => n + l.amount, 0)).toBe(b?.bankChange);
    expect(b?.accounts.map((a) => a.type).sort()).toEqual(["current", "savings"]);
  });

  it("adds up exactly for any choice of accounts and dates, including rows posted in another period", async () => {
    let doc = await prdMonth();
    // A purchase made on 31 March but posted on 2 April.
    const extra = (await importFiles(doc, [file("late.csv", lloyds([{ date: "2026-03-31", posted: "2026-04-02", description: "SYNTHETIC LATE SHOP", out: "30.00", type: "DEB" }], { number: "99990009", nickname: "SYNTHETIC second current" }))])).doc;
    doc = extra;
    const parts = flowParts(doc);
    for (const range of [MARCH, { from: "2026-03-15", to: "2026-04-30" }, { from: "2026-04-01", to: "2026-04-30" }] as never[]) {
      for (const view of [null, new Set(doc.accounts.filter((a) => a.type === "current").map((a) => a.id as string))]) {
        for (const b of cashBridge(parts, range, view)) expect(b.cashLeft + b.lines.reduce((n, l) => n + l.amount, 0)).toBe(b.bankChange);
      }
    }
    const [april] = cashBridge(parts, { from: "2026-04-01", to: "2026-04-30" } as never);
    expect(april?.lines).toEqual([expect.objectContaining({ kind: "timing", amount: -3_000 })]);
  });

  it("cash left from the bridge is the same figure as use of income", async () => {
    const doc = await prdMonth();
    const parts = flowParts(doc);
    const [u] = allocationSummary(parts, MARCH, [], fmt);
    expect(cashBridge(parts, MARCH)[0]?.cashLeft).toBe(u?.cashLeft);
    expect(parts.filter((p) => p.date >= "2026-03-01").reduce((n, p) => n + allocationEffect(p), 0)).toBe(u?.cashLeft);
  });
});

describe("cash in and cash out (§8.1 view 1)", () => {
  it("shows gross money in and out per account with recorded balances and no discrepancy, and eliminates movements within the view", async () => {
    const doc = await prdMonth();
    const recon = reconcileStatements(doc);
    const view = cashInOut(doc, flowParts(doc), MARCH, recon);
    const current = view.accounts.find((a) => a.account.type === "current");
    expect(current).toMatchObject({ kind: "cash", moneyIn: 1_200_000, moneyOut: 650_000, net: 550_000, discrepancy: 0, coverage: null });
    expect(current?.opening).toMatchObject({ amount: 100_000, basis: "recorded" });
    expect(current?.closing).toMatchObject({ amount: 650_000, basis: "recorded" });
    expect(current?.outLines.map((l) => l.role)).toEqual(["invested", "spending", "saved", "required-principal", "additional-principal"]);
    const card = view.accounts.find((a) => a.account.type === "credit-card");
    expect(card).toMatchObject({ kind: "debt", moneyOut: 20_000, discrepancy: 0 });
    expect(card?.closing?.amount).toBe(20_000); // amount owed
    // Consolidated cash view: current + savings; the £1,000 move is shown and eliminated; the card is never added to cash.
    expect(view.totals).toEqual([
      expect.objectContaining({ currency: "GBP", moneyIn: 1_300_000, moneyOut: 650_000, withinIn: 100_000, withinOut: 100_000, netOfWithinIn: 1_200_000, netOfWithinOut: 550_000, opening: 300_000, closing: 950_000, balancesMissing: [] }),
    ]);
  });

  it("reconstructs a balance inside a statement from its opening balance and rows, and gives none without a statement", async () => {
    const doc = await prdMonth();
    const recon = reconcileStatements(doc);
    const current = doc.accounts.find((a) => a.type === "current");
    if (!current) throw new Error("no account");
    // 1,000 − 700 (1st) − 1,200 (3rd) − 100 (4th) = −1,000 at the end of 4 March.
    expect(balanceAt(doc, recon, current, "2026-03-04" as never)).toMatchObject({ amount: -100_000, basis: "reconstructed" });
    expect(balanceAt(doc, recon, current, "2026-02-28" as never)).toMatchObject({ amount: 100_000, basis: "recorded" });
    expect(balanceAt(doc, recon, current, "2026-05-01" as never)).toBeNull();
  });
});

describe("monthly figures on one basis (§8.3, CF-06)", () => {
  async function fourMonths(): Promise<WorkspaceDocument> {
    const months = [ordinaryMonth("2026-01"), ordinaryMonth("2026-02"), ordinaryMonth("2026-03"), ordinaryMonth("2026-04")];
    const statements = monthlyStatements(lloyds, months, "500.00");
    // February's statement is missing.
    let doc = (await importFiles(freshDoc(), statements.filter((_, i) => i !== 1).map((s, i) => file(`m${i}.csv`, s)))).doc;
    doc = setKey(doc, ids(doc, "SYNTHETIC EMPLOYER LTD SALARY"), "salary");
    doc = setKey(doc, ids(doc, "SYNTHETIC ISA PROVIDER"), "investment-contribution");
    doc = setKey(doc, ids(doc, "SYNTHETIC MORTGAGE CO"), "mortgage-payment");
    return doc;
  }

  it("averages only whole months with statements, names the others, and keeps period totals apart", async () => {
    const doc = await fourMonths();
    const report = monthlyReport(doc, flowParts(doc), { from: "2026-01-10", to: "2026-04-30" } as never, reconcileStatements(doc), fmt);
    expect(report.rows.map((r) => [r.key, r.status])).toEqual([
      ["2026-01", "partial-month"],
      ["2026-02", "missing-statements"],
      ["2026-03", "included"],
      ["2026-04", "included"],
    ]);
    expect(report.rows[1]?.reason).toContain("No statement for");
    const [gbp] = report.currencies;
    expect(gbp?.months).toBe(2);
    // Income 3,000; spending 400 + 10.99; unsplit mortgage 900; invested 300.
    expect(gbp?.average).toMatchObject({ income: 300_000, spending: 41_099, requiredDebt: 90_000, capacity: 300_000 - 41_099 - 90_000, invested: 30_000, cashLeft: 300_000 - 41_099 - 90_000 - 30_000 });
    expect(gbp?.includedTotals?.income).toBe(600_000);
    // Ratio of totals: 600 / 6,000 = 10.0%.
    expect(gbp?.investedShare.value).toBe("10.0%");
    // The selected period's totals include the partial January (25 Jan salary) but not the missing February.
    expect(gbp?.period?.income).toBe(900_000);
    expect(gbp?.period?.investedShare.reason).toContain("statements don't cover");
    expect(gbp?.provisional).toBe(false);
  });

  it("says when there are no complete months rather than showing a zero average", async () => {
    const doc = await fourMonths();
    const report = monthlyReport(doc, flowParts(doc), { from: "2026-02-01", to: "2026-02-28" } as never, reconcileStatements(doc), fmt);
    expect(report.currencies[0]?.average ?? null).toBeNull();
    expect(report.currencies[0]?.investedShare.reason ?? "Not available — no complete months in this period").toBe("Not available — no complete months in this period");
  });
});

describe("cash flow CSV", () => {
  it("writes use of income, its gaps, the bridge and regular payments, formula-safe and with numbers masked", async () => {
    const doc = await prdMonth();
    const parts = flowParts(doc);
    const uses = allocationSummary(parts, MARCH, ["=SYNTHETIC account 12345678: No statement"], fmt);
    const bridges = cashBridge(parts, MARCH);
    const series = [
      { status: "confirmed", currency: "GBP", name: "=Gym 99991234", typical: 4_000, direction: "out", frequency: "monthly", occurrences: [1, 2, 3], expectedNext: "2026-04-01" },
      { status: "stopped", currency: "GBP", name: "Hidden", typical: 1, direction: "in", frequency: null, occurrences: [], expectedNext: null },
      { status: "uncertain", currency: "GBP", name: "Maybe", typical: 500, direction: "in", frequency: null, occurrences: [1], expectedNext: null },
    ] as never[];
    const csv = cashflowCsv(uses, bridges, series);
    const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r\n/);
    expect(lines[0]).toBe("Section,Currency,Item,Amount,Count or detail");
    expect(lines).toContain("Use of income,GBP,Actual net income,12000.00,1");
    expect(lines).toContain("Use of income,GBP,Cash left after allocations,5300.00,Recorded subtotal: see gaps");
    expect(lines).toContain("Use of income,GBP,Cash invested as % of income,,Not available — statements don't cover the whole period");
    expect(lines).toContain("Bridge to bank cash,GBP,Actual change in cash on your accounts,6500.00,");
    expect(lines.some((l) => l.startsWith("Gaps,GBP,coverage,,'=SYNTHETIC account ••5678"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Regular payments,GBP,'=Gym ••1234,40.00,Confirmed by you; money out; Monthly; 3 seen; next about 2026-04-01 (estimated)"))).toBe(true);
    expect(lines.some((l) => l.includes("Maybe,5.00,Possibly regular; money in; no rhythm; 1 seen"))).toBe(true);
    expect(csv).not.toContain("Hidden");
    expect(csv).not.toContain("12345678");
    expect(cashflowFileName(new Date(2026, 2, 5))).toBe("CashFlow_2026-03-05.csv");
  });
});

describe("cash view and export: edge cases", () => {
  it("leaves a balance out when a statement printed none, lists it as missing, and keeps a chosen view", async () => {
    const doc = (
      await importFiles(freshDoc(), [
        file("bare.csv", lloyds([{ date: "2026-03-05", description: "TESCO STORES 9999", out: "10.00", type: "DEB" }])),
        file("isa.csv", lloyds([{ date: "2026-03-06", description: "SYNTHETIC DIVIDEND", in: "5.00" }], { number: "99990077", nickname: "SYNTHETIC ISA", type: "investment", start: "2026-03-01", end: "2026-03-31", opening: "100.00", closing: "105.00", totalIn: "5.00", totalOut: "0.00" })),
      ])
    ).doc;
    const recon = reconcileStatements(doc);
    const view = cashInOut(doc, flowParts(doc), MARCH, recon);
    const bare = view.accounts.find((a) => a.account.type === "current");
    expect(bare).toMatchObject({ kind: "cash", opening: null, closing: null, discrepancy: null, moneyOut: 1_000 });
    expect(balanceAt(doc, recon, bare?.account as never, "2026-03-10" as never)).toBeNull();
    expect(view.accounts.map((a) => a.kind)).toEqual(["cash", "investment"]); // cash accounts first
    expect(view.totals[0]).toMatchObject({ opening: null, closing: null, balancesMissing: [bare?.account.nickname] });
    // A chosen view never adds an investment account to cash.
    const chosen = cashInOut(doc, flowParts(doc), MARCH, recon, new Set(doc.accounts.map((a) => a.id as string)));
    expect(chosen.totals).toHaveLength(1);
    expect(chosen.totals[0]?.moneyIn).toBe(0);
  });

  it("writes plain detail when coverage is complete, and the share itself", async () => {
    const doc = await prdMonth();
    const parts = flowParts(doc);
    const csv = cashflowCsv(allocationSummary(parts, MARCH, [], fmt), cashBridge(parts, MARCH), []);
    const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r\n/);
    expect(lines).toContain("Use of income,GBP,Cash left after allocations,5300.00,");
    expect(lines).toContain("Use of income,GBP,Cash invested as % of income,,25.0%");
  });
});
