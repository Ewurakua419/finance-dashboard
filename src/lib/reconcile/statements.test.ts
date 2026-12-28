/**
 * Statement reconciliation and exception localisation (PRD §7.1–§7.3),
 * coverage Comments (§4.3, §4.5) and the reconciliation report (§7.2), with
 * SYNTHETIC statements only.
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, templateStatement, type Row, type StatementSpec } from "../../../tests/synthetic/household";
import type { LocalDate } from "../dates";
import { updateAccount } from "../ledger";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  accountCoverage,
  DEFAULT_RECONCILIATION_FILTER,
  filterReconciliations,
  needsAttention,
  periodCoverage,
  rangeText,
  reconcileStatements,
  reconciliationCounts,
  type StatementReconciliation,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

async function load(...files: { name: string; text: string }[]): Promise<WorkspaceDocument> {
  let doc = freshDoc();
  for (const f of files) doc = (await importFiles(doc, [f])).doc;
  return expectValid(doc);
}

const only = (doc: WorkspaceDocument, name?: string): StatementReconciliation => {
  const list = reconcileStatements(doc).filter((r) => !name || r.statement.fileName === name);
  if (list.length !== 1) throw new Error(`expected one statement, found ${list.length}`);
  return list[0] as StatementReconciliation;
};

const MARCH = { start: "2026-03-01", end: "2026-03-31" };

describe("§7.1: credit and debit discrepancies are independent and never netted", () => {
  it("the PRD example: £50 less read on both sides is two failed checks, even though the closing balance agrees", async () => {
    // Reported credits £1,000 and debits £500; extracted credits £950 and debits £450.
    const doc = await load(
      file("march.csv", lloyds([
        { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "600.00" },
        { date: "2026-03-10", description: "SYNTHETIC REFUND", in: "350.00" },
        { date: "2026-03-12", description: "SYNTHETIC GROCER", out: "300.00" },
        { date: "2026-03-20", description: "SYNTHETIC ENERGY", out: "150.00" },
      ], { ...MARCH, opening: "1000.00", closing: "1500.00", totalIn: "1000.00", totalOut: "500.00" })),
    );
    const r = only(doc);
    expect(r.credit).toMatchObject({ label: "Money in", status: "differs", reported: 100_000, extracted: 95_000, discrepancy: -5_000, text: "£50.00 less read than reported" });
    expect(r.debit).toMatchObject({ label: "Money out", status: "differs", reported: 50_000, extracted: 45_000, discrepancy: -5_000, text: "£50.00 less read than reported" });
    expect(r.closing).toMatchObject({ status: "matches", reportedClosing: 150_000, calculatedClosing: 150_000, difference: 0 });
    expect(r.summary.status).toBe("matches");
    expect(r.status).toBe("needs-reconciliation");
    expect(r.issues).toEqual(["credit", "debit"]);
    expect(r.localisation.outcome).toBe("not-identified");
    expect(r.comments).toEqual(expect.arrayContaining([
      "Statement available; extracted credits differ by £50.00 (less read than reported)",
      "Statement available; extracted debits differ by £50.00 (less read than reported)",
    ]));
    // One statement with both errors: one discrepant statement, two failed direction checks.
    expect(reconciliationCounts([r])).toMatchObject({ discrepantStatements: 1, byCurrency: [{ currency: "GBP", creditIssues: 1, debitIssues: 1, closingIssues: 0, runningIssues: 0 }] });
  });

  it("detects opposite errors and points to the row probably read with the wrong sign", async () => {
    // Truly: in £1,000, out £500. A £100 payment was read as money in.
    const doc = await load(
      file("march.csv", lloyds([
        { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "1000.00" },
        { date: "2026-03-05", description: "SYNTHETIC GYM", in: "100.00" },
        { date: "2026-03-12", description: "SYNTHETIC RENT", out: "400.00" },
      ], { ...MARCH, opening: "0.00", closing: "500.00", totalIn: "1000.00", totalOut: "500.00" })),
    );
    const r = only(doc);
    expect(r.credit.text).toBe("£100.00 more read than reported");
    expect(r.debit.text).toBe("£100.00 less read than reported");
    expect(r.closing).toMatchObject({ status: "differs", difference: -20_000, text: "Reported closing is £200.00 lower than calculated" });
    expect(r.localisation.outcome).toBe("possible-cause");
    expect(r.localisation.candidates.map((c) => [c.description, c.reason.slice(0, 18)])).toEqual([["SYNTHETIC GYM", "Read as money in; "]]);
  });

  it("suggests a repeated line when more was read than reported", async () => {
    const doc = await load(
      file("march.csv", lloyds([
        { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "1000.00" },
        { date: "2026-03-03", description: "SYNTHETIC CASHBACK", in: "50.00" },
        { date: "2026-03-12", description: "SYNTHETIC RENT", out: "500.00" },
      ], { ...MARCH, totalIn: "1000.00", totalOut: "500.00" })),
    );
    const r = only(doc);
    expect(r.credit.discrepancy).toBe(5_000);
    expect(r.debit.status).toBe("matches");
    expect(r.closing.text).toBe("Not available — no opening or closing balance supplied");
    expect(r.localisation).toMatchObject({ outcome: "possible-cause" });
    expect(r.localisation.candidates[0]?.description).toBe("SYNTHETIC CASHBACK");
    expect(r.comments).toContain("Transactions read; no opening/closing balance supplied");
  });

  it("locates a running balance divergence to its row and spots a decimal slip", async () => {
    const rows: Row[] = [
      { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "100.00", balance: "1100.00" },
      { date: "2026-03-05", description: "SYNTHETIC COFFEE", out: "5.00", balance: "1050.00" },
      { date: "2026-03-09", description: "SYNTHETIC BAKERY", out: "20.00", balance: "1030.00" },
      { date: "2026-03-15", description: "SYNTHETIC GROCER", out: "30.00", balance: "990.00" },
    ];
    const doc = await load(file("march.csv", lloyds(rows, { ...MARCH, opening: "1000.00", closing: "990.00" })));
    const r = only(doc);
    expect(r.running.status).toBe("fail");
    expect(r.running.divergences.map((d) => [d.row, d.expected, d.reported, d.difference])).toEqual([
      [3, 109_500, 105_000, -4_500],
      [5, 100_000, 99_000, -1_000],
    ]);
    expect(r.localisation.outcome).toBe("located");
    expect(r.localisation.candidates[0]).toMatchObject({ description: "SYNTHETIC COFFEE" });
    expect(r.localisation.candidates[0]?.reason).toMatch(/decimal point/);
    expect(r.localisation.candidates[1]?.reason).toMatch(/missing just before/);
    expect(r.comments).toContain("2 running balances don't follow (first at row 3)");
  });

  it("tells a statement whose own figures disagree apart from an extraction mismatch", async () => {
    const doc = await load(
      file("march.csv", lloyds([
        { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "500.00" },
        { date: "2026-03-12", description: "SYNTHETIC RENT", out: "200.00" },
      ], { ...MARCH, opening: "1000.00", closing: "1400.00", totalIn: "500.00", totalOut: "200.00" })),
    );
    const r = only(doc);
    expect([r.credit.status, r.debit.status, r.closing.status, r.summary.status]).toEqual(["matches", "matches", "differs", "differs"]);
    expect(r.summary.text).toBe("The statement's printed figures disagree with each other by £100.00");
    expect(r.localisation).toMatchObject({ outcome: "not-identified" });
    expect(r.localisation.reason).toMatch(/statement's own opening, totals and closing figures don't agree/);
  });

  it("never treats a missing total as zero", async () => {
    const doc = await load(file("bare.csv", lloyds([{ date: "2026-03-02", description: "SYNTHETIC SALARY", in: "500.00" }])));
    const r = only(doc);
    expect(r.credit).toMatchObject({ status: "not-available", discrepancy: null, text: "Not available — statement does not show total" });
    expect(r.status).toBe("transactions-only");
    expect(r.localisation.outcome).toBe("unavailable");
    expect(r.comments).toEqual(["Transactions read; no opening/closing balance or totals supplied", "Dates covered are from the first and last transaction; the statement doesn't print its period"]);
    expect(needsAttention(r)).toBe(false);
  });

  it("labels card totals as credits (payments and refunds) and debits (purchases and charges) and uses the amount owed", async () => {
    const doc = await load(
      file("card.csv", hsbcCard([
        { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "300.00" },
        { date: "2026-03-11", description: "PAYMENT RECEIVED - THANK YOU", in: "100.00" },
      ], { ...MARCH, opening: "50.00", closing: "250.00", totalIn: "100.00", totalOut: "300.00" })),
    );
    const r = only(doc);
    expect(r.owed).toBe(true);
    expect(r.credit.label).toBe("Credits (payments and refunds)");
    expect(r.debit.label).toBe("Debits (purchases and charges)");
    expect(r.closing).toMatchObject({ status: "matches", formula: "previous amount owed + debits − credits" });
    expect(r.status).toBe("reconciled");
    expect(r.comments).toEqual(["Statement available; all checks agree"]);
  });
});

describe("adjacent statements, gaps and Comments (§4.3, §7.1)", () => {
  const jan = lloyds([{ date: "2026-01-05", description: "SYNTHETIC SALARY", in: "500.00" }], { start: "2026-01-01", end: "2026-01-31", opening: "1000.00", closing: "1500.00", totalIn: "500.00", totalOut: "0.00" });
  const mar = lloyds([{ date: "2026-03-05", description: "SYNTHETIC SALARY", in: "500.00" }], { start: "2026-03-01", end: "2026-03-31", opening: "1600.00", closing: "2100.00", totalIn: "500.00", totalOut: "0.00" });
  const feb = lloyds([{ date: "2026-02-05", description: "SYNTHETIC SALARY", in: "100.00" }], { start: "2026-02-01", end: "2026-02-28", opening: "1500.00", closing: "1600.00", totalIn: "100.00", totalOut: "0.00" });

  it("reports the exact missing month and the balance jump, and clears both when the month arrives", async () => {
    let doc = await load(file("mar.csv", mar), file("jan.csv", jan));
    const r = only(doc, "mar.csv");
    expect(r.adjacent).toMatchObject({ status: "differs", difference: 10_000, gapDays: 28, previousFileName: "jan.csv" });
    expect(r.adjacent.text).toMatch(/gap between the statements/);
    expect(r.issues).toEqual(["adjacent", "gap"]);
    expect(r.status).toBe("reconciled");
    expect(r.comments[1]).toBe("No statement for 1–28 February 2026");
    const [coverage] = accountCoverage(doc, "2026-04-15" as LocalDate);
    expect(coverage?.comments).toEqual(["No statement for 1–28 February 2026"]);
    expect(periodCoverage(doc, { from: "2026-01-01" as LocalDate, to: "2026-03-31" as LocalDate })[0]).toMatchObject({ status: "partial", note: "No statement for 1–28 February 2026" });

    doc = (await importFiles(doc, [file("feb.csv", feb)], later(1))).doc;
    expect(only(doc, "mar.csv").adjacent).toMatchObject({ status: "matches", gapDays: 0 });
    expect(only(doc, "mar.csv").issues).toEqual([]);
    expect(accountCoverage(doc, "2026-04-15" as LocalDate)[0]?.comments).toEqual(["All statements available from 1 January 2026 to 31 March 2026"]);
    expect(periodCoverage(doc, { from: "2026-02-01" as LocalDate, to: "2026-02-28" as LocalDate })[0]).toMatchObject({ status: "complete" });
  });

  it("reports overlap, staleness and an opening date before the first statement", async () => {
    const overlap = lloyds([{ date: "2026-03-20", description: "SYNTHETIC SALARY", in: "1.00" }], { start: "2026-03-15", end: "2026-04-14" });
    let doc = await load(file("mar.csv", mar), file("overlap.csv", overlap));
    expect(only(doc, "overlap.csv").comments[0]).toBe("Overlaps the previous statement by 17 days; rows already recorded aren't counted twice");
    const account = doc.accounts[0];
    if (!account) throw new Error("setup");
    doc = updateAccount(doc, account.id, { ...account, provider: account.provider ?? "", openedOn: "2026-02-15" as LocalDate, status: "dormant" });
    const [coverage] = accountCoverage(doc, "2026-07-01" as LocalDate);
    expect(coverage?.comments).toEqual(["No statement for 15–28 February 2026", "No statement since 15 April 2026 (the account may not be in use; that isn't assumed)"]);
    expect(periodCoverage(doc, { from: "2026-01-01" as LocalDate, to: "2026-01-31" as LocalDate })[0]).toMatchObject({ note: "Not open during this period" });
    expect(periodCoverage(doc, { from: "2026-06-01" as LocalDate, to: "2026-06-30" as LocalDate })[0]).toMatchObject({ status: "none", note: "No statement for 1–30 June 2026" });
    // A closed account isn't "stale", and nothing after its closing date is missing.
    const closed = updateAccount(doc, account.id, { ...account, provider: account.provider ?? "", openedOn: "2026-02-15" as LocalDate, status: "closed", closedOn: "2026-05-31" as LocalDate });
    expect(accountCoverage(closed, "2026-09-01" as LocalDate)[0]?.comments).toEqual(["No statement for 15–28 February 2026", "No statement for 15 April to 31 May 2026"]);
  });

  it("counts statements needing reconciliation in the account Comments", async () => {
    const bad = lloyds([{ date: "2026-01-05", description: "SYNTHETIC SALARY", in: "400.00" }], { start: "2026-01-01", end: "2026-01-31", totalIn: "500.00" });
    const doc = await load(file("jan.csv", bad));
    expect(accountCoverage(doc, "2026-02-10" as LocalDate)[0]?.comments).toEqual(["All statements available from 1 January 2026 to 31 January 2026", "1 statement needs reconciliation — View details"]);
    const empty = accountCoverage(freshDoc(), "2026-02-10" as LocalDate);
    expect(empty).toEqual([]);
  });
});

describe("filters and counts (§7.2)", () => {
  it("defaults to exceptions, filters by account, status, issue, currency and period, and never merges statements", async () => {
    const good = lloyds([{ date: "2026-01-05", description: "SYNTHETIC SALARY", in: "500.00" }], { start: "2026-01-01", end: "2026-01-31", totalIn: "500.00", totalOut: "0.00" });
    const bad1 = lloyds([{ date: "2026-02-05", description: "SYNTHETIC SALARY", in: "450.00" }], { start: "2026-02-01", end: "2026-02-28", totalIn: "500.00", totalOut: "0.00" });
    const bad2 = lloyds([{ date: "2026-03-05", description: "SYNTHETIC SALARY", in: "550.00" }], { start: "2026-03-01", end: "2026-03-31", totalIn: "500.00", totalOut: "0.00" });
    const doc = await load(file("jan.csv", good), file("feb.csv", bad1), file("mar.csv", bad2));
    const all = reconcileStatements(doc);
    const exceptions = filterReconciliations(all, DEFAULT_RECONCILIATION_FILTER);
    expect(exceptions.map((r) => r.statement.fileName).sort()).toEqual(["feb.csv", "mar.csv"]);
    // Opposite errors on two statements don't cancel: two discrepant statements, two failed credit checks.
    expect(reconciliationCounts(all)).toMatchObject({ discrepantStatements: 2, reconciled: 1, total: 3, byCurrency: [{ currency: "GBP", creditIssues: 2, debitIssues: 0 }] });
    const f = { ...DEFAULT_RECONCILIATION_FILTER, scope: "all" as const };
    expect(filterReconciliations(all, f)).toHaveLength(3);
    expect(filterReconciliations(all, { ...f, status: "reconciled" })).toHaveLength(1);
    expect(filterReconciliations(all, { ...f, issue: "credit" })).toHaveLength(2);
    expect(filterReconciliations(all, { ...f, currency: "EUR" })).toHaveLength(0);
    expect(filterReconciliations(all, { ...f, accountId: doc.accounts[0]?.id ?? null })).toHaveLength(3);
    expect(filterReconciliations(all, { ...f, accountId: "acct_x" })).toHaveLength(0);
    expect(filterReconciliations(all, { ...f, from: "2026-02-10" as LocalDate, to: "2026-02-20" as LocalDate }).map((r) => r.statement.fileName)).toEqual(["feb.csv"]);
  });
});

describe("wording", () => {
  it("writes periods the way people say them", () => {
    expect(rangeText({ from: "2026-03-01" as LocalDate, to: "2026-03-31" as LocalDate })).toBe("1–31 March 2026");
    expect(rangeText({ from: "2026-03-15" as LocalDate, to: "2026-04-02" as LocalDate })).toBe("15 March to 2 April 2026");
    expect(rangeText({ from: "2025-12-28" as LocalDate, to: "2026-01-03" as LocalDate })).toBe("28 December 2025 to 3 January 2026");
    expect(rangeText({ from: "2026-03-05" as LocalDate, to: "2026-03-05" as LocalDate })).toBe("5 March 2026");
  });
});
