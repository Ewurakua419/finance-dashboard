/**
 * Category CSV exports (PRD §6.4, §6.7, §2.3): formula-safe, identifiers
 * masked, one line per split part, never adding across currencies.
 * SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, freshDoc, importFiles, T0 } from "../../../tests/support/ledger";
import { lloyds, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { Id } from "../ids";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  addBeneficiary,
  addCategory,
  categoryReportFileName,
  categorisedTransactionsCsv,
  givingCsv,
  givingReport,
  setCategory,
  spendingByCategory,
  spendingCsv,
  splitTransaction,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const lines = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split(/\r\n/);

async function doc(): Promise<WorkspaceDocument> {
  return (
    await importFiles(freshDoc(), [
      file(
        "lloyds.csv",
        lloyds([
          { date: "2026-04-01", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "1000.00", type: "BGC" },
          { date: "2026-04-02", description: "OXFAM GB", out: "10.00", type: "DD" },
          { date: "2026-04-03", description: "TESCO STORES 9999", out: "40.00", type: "DEB" },
          { date: "2026-04-04", description: "=SYNTHETIC SHOP 99991234 REF", out: "12.50", type: "DEB" },
          { date: "2026-04-05", description: "SYNTHETIC ARGOS 9999", out: "100.00", type: "DEB" },
        ]),
      ),
    ])
  ).doc;
}

const idOf = (d: WorkspaceDocument, description: string): Id<"transaction"> => {
  const t = counted(d).find((x) => x.description === description);
  if (!t) throw new Error(`no row "${description}"`);
  return t.id;
};

describe("category CSV exports", () => {
  it("names files by kind and local date", () => {
    expect(categoryReportFileName("SpendingByCategory", new Date(2026, 0, 5, 23, 0))).toBe("SpendingByCategory_2026-01-05.csv");
    expect(categoryReportFileName("GivingAndSupport", new Date(2026, 11, 28))).toBe("GivingAndSupport_2026-12-28.csv");
    expect(categoryReportFileName("CategorisedTransactions", new Date(2026, 8, 30))).toBe("CategorisedTransactions_2026-09-30.csv");
  });

  it("exports spending by category with totals and neutralises a formula-looking category name", async () => {
    let d = await doc();
    const own = addCategory(d, { name: "=HYPERLINK(\"x\")", group: "living", parentId: null }, T0);
    d = setCategory(own.doc, [idOf(own.doc, "=SYNTHETIC SHOP 99991234 REF")], { categoryId: own.category.id }, T0);
    const csv = spendingCsv(spendingByCategory(d, null));
    const out = lines(csv);
    expect(out[0]).toBe("Currency,Group,Category,Level,Spent,Refunded,Net,Transactions");
    // The owner's formula-looking name is written as text, never as a formula.
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csv).toContain("'=HYPERLINK");
    expect(out.at(-1)).toMatch(/^GBP,,Total,,\d+\.\d{2},\d+\.\d{2},\d+\.\d{2},$/);
    // Every line is GBP; totals add only within the currency.
    expect(out.slice(1).every((l) => l.startsWith("GBP,"))).toBe(true);
    expect(out.at(-1)).toContain("162.50");
  });

  it("exports giving by category, by person and by month, with the share of income", async () => {
    let d = await doc();
    const aunt = addBeneficiary(d, { nickname: "Aunty SYNTHETIC", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
    d = setCategory(aunt.doc, [idOf(aunt.doc, "SYNTHETIC ARGOS 9999")], { categoryId: catId(aunt.doc, "family-support-ghana"), beneficiaryId: aunt.beneficiary.id }, T0);
    d = setCategory(d, [idOf(d, "SYNTHETIC EMPLOYER LTD SALARY")], { categoryId: catId(d, "salary") }, T0);
    const out = lines(givingCsv(givingReport(d, null)));
    expect(out[0]).toBe("Currency,View,Name,Net,Transactions");
    expect(out).toContain("GBP,By person or organisation,Aunty SYNTHETIC,100.00,1");
    expect(out.some((l) => l.startsWith("GBP,By month,2026-04,110.00"))).toBe(true);
    expect(out.at(-1)).toBe("GBP,Total,11.0% of income,110.00,");
  });

  it("says when there is no income rather than inventing a share", async () => {
    const d = await doc();
    const out = lines(givingCsv(givingReport(d, null)));
    expect(out.at(-1)).toBe("GBP,Total,No income in the period,10.00,");
  });

  it("exports every counted transaction with its category, one line per split part, and masks long numbers", async () => {
    let d = await doc();
    const tesco = idOf(d, "TESCO STORES 9999");
    d = splitTransaction(d, tesco, [{ amount: -3000, categoryId: catId(d, "groceries") }, { amount: -1000, categoryId: catId(d, "home-goods"), note: "ref 12345678 bulbs" }], T0);
    const csv = categorisedTransactionsCsv(d);
    const out = lines(csv);
    expect(out[0]).toBe("Date,Account,Description,Currency,Amount,Category,Counts as,Status,Person or organisation,Note");
    // 5 rows, one of them split in two.
    expect(out).toHaveLength(1 + 6);
    const tescoLines = out.filter((l) => l.includes("TESCO STORES 9999"));
    expect(tescoLines).toHaveLength(2);
    expect(tescoLines[0]).toContain("-30.00");
    expect(tescoLines[1]).toContain("-10.00");
    expect(tescoLines[1]).toContain("ref ••5678 bulbs");
    expect(csv).not.toContain("12345678");
    expect(csv).not.toContain("99991234");
    // The description starting with "=" is neutralised.
    expect(csv).toContain("'=SYNTHETIC SHOP ••1234 REF");
    // Unchosen rows say so rather than inventing a category.
    expect(out.find((l) => l.includes("SYNTHETIC EMPLOYER LTD SALARY"))).toContain("No category yet");
    // Sorted by date.
    const dates = out.slice(1).map((l) => l.slice(0, 10));
    expect([...dates].sort()).toEqual(dates);
  });

  it("names the person on a split part and the owner's note, and copes with a row whose account has no name", async () => {
    let d = await doc();
    const friend = addBeneficiary(d, { nickname: "SYNTHETIC friend", kind: "friend", country: null, recurrence: "one-off", commitment: "discretionary", note: "" }, T0);
    d = friend.doc;
    const argos = idOf(d, "SYNTHETIC ARGOS 9999");
    d = splitTransaction(d, argos, [{ amount: -7000, categoryId: catId(d, "gifts"), beneficiaryId: friend.beneficiary.id, note: "birthday" }, { amount: -3000, categoryId: null }], T0);
    d = setCategory(d, [idOf(d, "OXFAM GB")], { categoryId: catId(d, "giving-charity"), note: "monthly gift" }, T0);
    const unnamed = { ...d, accounts: d.accounts.map((a) => ({ ...a, nickname: "" })) };
    const out = lines(categorisedTransactionsCsv(unnamed));
    const parts = out.filter((l) => l.includes("SYNTHETIC ARGOS 9999"));
    expect(parts[0]).toMatch(/-70\.00,Gifts,.*,Split,SYNTHETIC friend,birthday$/);
    expect(parts[1]).toMatch(/-30\.00,No category yet,.*,Split,,$/);
    expect(out.find((l) => l.includes("OXFAM GB"))).toMatch(/,monthly gift$/);
    expect(out.every((l, i) => i === 0 || l.split(",")[1] === "")).toBe(true);
  });
});
