/**
 * Awkward statements through reconciliation and every export (PRD §7.1–§7.3,
 * §4.3): no account yet, no printed period, running balances that break at
 * two rows, a row that couldn't be read, a row dated only by posting date,
 * a closing balance that disagrees and an overlap with the previous
 * statement. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later } from "../../../tests/support/ledger";
import { pagesOf } from "../../../tests/support/pdf";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { utf8Decode } from "../bytes";
import { readStoredZip } from "../export/zip";
import type { LocalDate } from "../dates";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  DEFAULT_RECONCILIATION_FILTER,
  filterReconciliations,
  reconcileStatements,
  reconciliationCounts,
  reconciliationCsv,
  reconciliationPdf,
  reconciliationXlsx,
  reportRows,
  summaryLines,
  type StatementReconciliation,
} from "./index";

const META = { generatedAt: new Date("2026-12-28T09:30:00.000Z"), householdName: "SYNTHETIC test household", scope: "All statements" };

let doc: WorkspaceDocument;
let list: StatementReconciliation[];
const of = (name: string) => list.find((r) => r.statement.fileName === name) as StatementReconciliation;

beforeAll(async () => {
  doc = freshDoc();
  const loose = templateStatement({
    provider: "",
    nickname: "",
    type: "current",
    number: "",
    rows: [
      { date: "2026-05-02", description: "SYNTHETIC A", out: "10.00", balance: "90.00" },
      { date: "2026-05-03", description: "SYNTHETIC B", out: "10.00", balance: "70.00" },
      { date: "2026-05-04", description: "SYNTHETIC C", out: "10.00", balance: "50.00" },
      { date: "2026-05-05", description: "SYNTHETIC UNREADABLE", out: "ten pounds" },
    ],
  });
  doc = (await importFiles(doc, [{ name: "loose.csv", text: loose }])).doc;
  const posted = lloyds(
    [
      { date: "", posted: "2026-05-05", description: "SYNTHETIC POSTED ONLY", out: "1.00" },
      { date: "2026-05-28", description: "SYNTHETIC Q", out: "1.00" },
    ],
    { start: "2026-05-01", end: "2026-05-31", opening: "100.00", closing: "97.00" },
  );
  doc = (await importFiles(doc, [{ name: "posted.csv", text: templateStatement(posted) }], later(1))).doc;
  const overlap = lloyds([{ date: "2026-05-29", description: "SYNTHETIC R", out: "1.00" }], { start: "2026-05-20", end: "2026-06-19", opening: "97.00", closing: "96.00" });
  doc = (await importFiles(doc, [{ name: "overlap.csv", text: templateStatement(overlap) }], later(2))).doc;
  expectValid(doc);
  list = reconcileStatements(doc);
});

describe("awkward statements", () => {
  it("a statement with no account and no printed period: dates from its rows, both running breaks located, the unreadable row noted", () => {
    const r = of("loose.csv");
    expect(r).toMatchObject({ status: "unassigned", account: null, issues: ["running", "skipped-rows"] });
    expect(r.period).toEqual({ from: "2026-05-02", to: "2026-05-04", fromSource: "transactions", toSource: "transactions" });
    expect(r.running).toMatchObject({ status: "fail", mismatches: 2, firstMismatchRow: 3 });
    expect(r.localisation.outcome).toBe("located");
    expect(r.localisation.candidates.map((c) => c.description)).toEqual(["SYNTHETIC B", "SYNTHETIC C"]);
    expect(r.comments).toEqual([
      "Account not chosen yet",
      "2 running balances don't follow (first at row 3)",
      "1 row couldn't be read",
      "Dates covered are from the first and last transaction; the statement doesn't print its period",
    ]);
  });

  it("a closing balance that disagrees is its own failed check, and a posting-date row is called out", () => {
    const r = of("posted.csv");
    expect(r).toMatchObject({ status: "needs-reconciliation", issues: ["closing"], postingDateRows: 1 });
    expect(r.comments).toEqual(["Closing balance check: reported is £1.00 lower than calculated", "1 row uses its posting date (no transaction date given)"]);
    expect(r.localisation.outcome).toBe("not-identified");
  });

  it("an overlap with the previous statement is noted, never double-counted", () => {
    const r = of("overlap.csv");
    expect(r.status).toBe("reconciled");
    expect(r.adjacent).toMatchObject({ gapDays: -12 });
    expect(r.comments).toContain("Overlaps the previous statement by 12 days; rows already recorded aren't counted twice");
  });

  it("counts and filters without merging statements", () => {
    expect(summaryLines(list)).toEqual([
      "3 statement(s): 1 reconciled, 1 need reconciliation, 0 transactions only, 1 without an account.",
      "GBP: 0 credit discrepancy check(s) and 0 debit discrepancy check(s) failed; 1 closing balance check(s) and 0 running balance check(s) failed. Each statement is listed separately; differences are never added together.",
    ]);
    expect(reconciliationCounts(list).byCurrency).toEqual([{ currency: "GBP", creditIssues: 0, debitIssues: 0, closingIssues: 1, runningIssues: 0 }]);
    const names = (f: Partial<typeof DEFAULT_RECONCILIATION_FILTER>) => filterReconciliations(list, { ...DEFAULT_RECONCILIATION_FILTER, ...f }).map((r) => r.statement.fileName).sort();
    expect(names({})).toEqual(["loose.csv", "posted.csv"]);
    expect(names({ scope: "all" })).toEqual(["loose.csv", "overlap.csv", "posted.csv"]);
    expect(names({ scope: "all", status: "unassigned" })).toEqual(["loose.csv"]);
    expect(names({ scope: "all", issue: "skipped-rows" })).toEqual(["loose.csv"]);
    expect(names({ scope: "all", from: "2026-06-01" as LocalDate })).toEqual(["overlap.csv"]);
    expect(names({ scope: "all", to: "2026-05-10" as LocalDate })).toEqual(["loose.csv", "posted.csv"]);
    expect(names({ scope: "all", currency: "EUR" })).toEqual([]);
    expect(names({ scope: "all", accountId: of("posted.csv").statement.accountId })).toEqual(["overlap.csv", "posted.csv"]);
  });
});

describe("more awkward statements", () => {
  it("one running break from a row read with the wrong sign, a one-day overlap and two unreadable rows", async () => {
    let d = freshDoc();
    const first = lloyds([{ date: "2026-07-02", description: "SYNTHETIC JULY", out: "1.00" }], { start: "2026-07-01", end: "2026-07-31" });
    const second = lloyds(
      [
        { date: "2026-08-02", description: "SYNTHETIC OUT", out: "10.00", balance: "90.00" },
        { date: "2026-08-03", description: "SYNTHETIC REFUND READ AS OUT", out: "10.00", balance: "100.00" },
        { date: "2026-08-04", description: "SYNTHETIC BAD 1", out: "one" },
        { date: "2026-08-05", description: "SYNTHETIC BAD 2", out: "two" },
      ],
      { start: "2026-07-31", end: "2026-08-31" },
    );
    d = (await importFiles(d, [{ name: "july.csv", text: templateStatement(first) }])).doc;
    d = (await importFiles(d, [{ name: "august.csv", text: templateStatement(second) }], later(1))).doc;
    const r = reconcileStatements(d).find((x) => x.statement.fileName === "august.csv");
    expect(r?.running).toMatchObject({ status: "fail", mismatches: 1 });
    expect(r?.localisation.reason).toBe("One printed running balance doesn't follow from the row before; each point is shown.");
    expect(r?.localisation.candidates[0]?.reason).toContain("may have been read with the wrong sign");
    expect(r?.comments).toEqual(expect.arrayContaining(["1 running balance doesn't follow (first at row 3)", "2 rows couldn't be read", "Overlaps the previous statement by 1 day; rows already recorded aren't counted twice"]));
    expect(reconciliationCounts(reconcileStatements(d)).byCurrency).toEqual([{ currency: "GBP", creditIssues: 0, debitIssues: 0, closingIssues: 0, runningIssues: 1 }]);
  });
});

describe("exports of awkward statements", () => {
  it("report rows say Unassigned, the period basis and where the running balance broke", () => {
    const rows = reportRows(list);
    const loose = rows.find((r) => r.reconciliation.statement.fileName === "loose.csv");
    expect(loose?.values.account).toEqual({ kind: "text", text: "Unassigned" });
    expect(loose?.values.running).toMatchObject({ kind: "text" });
    expect(JSON.stringify(loose?.values.running)).toContain("First at row 3");
    expect(loose?.values.periodBasis).toEqual({ kind: "text", text: "first or last transaction" });
    const posted = rows.find((r) => r.reconciliation.statement.fileName === "posted.csv");
    expect(JSON.stringify(posted?.values.dateBasis)).toContain("1 row(s) posting date only");
    expect(posted?.values.creditDiscrepancy).toEqual({ kind: "money", minor: null, currency: "GBP" });
  });

  it("CSV, XLSX and PDF carry every statement and the located rows", async () => {
    const csv = reconciliationCsv(list);
    expect(csv).toContain("Unassigned");
    expect(csv).toContain("Not available");

    const entries = readStoredZip(reconciliationXlsx(list, META));
    const sheet3 = utf8Decode(entries.find((e) => e.name === "xl/worksheets/sheet3.xml")?.data ?? new Uint8Array());
    expect(sheet3).toContain("SYNTHETIC B");
    expect(sheet3).toContain("SYNTHETIC C");

    const pages = await pagesOf(reconciliationPdf(list, { ...META, scope: "Exceptions" }));
    const all = pages.flatMap((p) => p.items.map((i) => i.text)).join(" ");
    expect(all).toContain("Unassigned");
    expect(all).toContain("Where the differences are");
    // WinAnsi has no minus sign: it is written as a hyphen-minus, never as "?".
    expect(all).toContain("Credit discrepancy = extracted credits - statement credits");
    expect(all).not.toContain(" ? ");
    expect(all).toContain("SYNTHETIC B");
    expect(all).toContain("Not available");
  });

  it("an empty report still opens", async () => {
    const pages = await pagesOf(reconciliationPdf([], META));
    expect(pages.flatMap((p) => p.items.map((i) => i.text)).join(" ")).toContain("Statement reconciliation");
    expect(reconciliationCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
    expect(readStoredZip(reconciliationXlsx([], META)).length).toBe(10);
  });
});
