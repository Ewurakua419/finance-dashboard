/**
 * Test I-4A (PRD §6.7, §8.1): giving, support and mixed-purpose payments are
 * counted once, in the right place, and never guessed from a person's name
 * or a transfer service. SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { classifyAll, householdTotals } from "../reconcile";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import { acceptSuggestions, addBeneficiary, givingReport, needsAttention, possibleGiving, setCategory, spendingByCategory, splitTransaction } from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const row = (doc: WorkspaceDocument, description: string): Transaction => {
  const t = counted(doc).find((x) => x.description === description);
  if (!t) throw new Error(`no row "${description}"`);
  return t;
};
const gbp = (doc: WorkspaceDocument) => householdTotals(doc, null).find((t) => t.currency === "GBP");

async function household(): Promise<WorkspaceDocument> {
  return (
    await importFiles(freshDoc(), [
      file(
        "lloyds.csv",
        lloyds([
          { date: "2026-03-01", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "2000.00", type: "BGC" },
          { date: "2026-03-02", description: "SYNTHETIC CHURCH TITHE", out: "100.00", type: "SO" },
          { date: "2026-03-03", description: "OXFAM GB", out: "10.00", type: "DD" },
          { date: "2026-03-05", description: "WORLDREMIT SYNTHETIC", out: "150.00", type: "DEB" },
          { date: "2026-03-06", description: "WORLDREMIT SYNTHETIC", out: "400.00", type: "DEB" },
          { date: "2026-03-07", description: "SYNTHETIC K MENSAH", out: "50.00", type: "FPO" },
          { date: "2026-03-08", description: "SYNTHETIC K MENSAH", out: "700.00", type: "FPO" },
          { date: "2026-03-09", description: "TESCO STORES 9999", out: "90.00", type: "DEB" },
          { date: "2026-03-10", description: "MTN MOMO SYNTHETIC", out: "30.00", type: "FPO" },
          { date: "2026-03-20", description: "SYNTHETIC CHURCH TITHE", out: "100.00", type: "SO" },
        ]),
      ),
      file("card.csv", hsbcCard([{ date: "2026-03-12", description: "JUSTGIVING SYNTHETIC APPEAL", out: "25.00" }, { date: "2026-03-15", description: "JUSTGIVING SYNTHETIC APPEAL REFUND", in: "25.00" }])),
    ])
  ).doc;
}

describe("I-4A giving and support", () => {
  it("recognises charity and church giving automatically, and never guesses from a transfer service or a person's name", async () => {
    const doc = await household();
    const all = classifyAll(doc);
    expect(all.get(row(doc, "OXFAM GB").id)).toMatchObject({ status: "automatic", categoryId: catId(doc, "giving-charity"), treatment: "spending" });
    for (const t of counted(doc).filter((x) => x.description === "SYNTHETIC CHURCH TITHE")) expect(all.get(t.id)).toMatchObject({ status: "automatic", categoryId: catId(doc, "giving-church") });
    for (const d of ["WORLDREMIT SYNTHETIC", "SYNTHETIC K MENSAH", "MTN MOMO SYNTHETIC"]) {
      for (const t of counted(doc).filter((x) => x.description === d)) expect(all.get(t.id)).toMatchObject({ status: "needs-purpose", categoryId: null, treatment: "money-out" });
    }
    // Giving = 100 + 100 + 10 + 25. The JustGiving credit is only SUGGESTED as a charity refund
    // (money back from a payee you pay is never automatic), so it doesn't reduce giving yet.
    expect(givingReport(doc, null)[0]).toMatchObject({ net: 23_500, income: 0, shareOfIncome: null, automatic: 4, chosen: 0 });
    const refund = row(doc, "JUSTGIVING SYNTHETIC APPEAL REFUND");
    expect(all.get(refund.id)).toMatchObject({ status: "suggested", treatment: "refund", categoryId: null });
    expect(refund.suggestion?.categoryId).toBe(catId(doc, "giving-charity"));
    // The salary is suggested as salary but not counted as income until accepted.
    expect(all.get(row(doc, "SYNTHETIC EMPLOYER LTD SALARY").id)).toMatchObject({ status: "suggested", treatment: "money-in" });
    expect(gbp(doc)).toMatchObject({ income: 0, giving: 23_500 });
    // Transfer-service rows are listed as "might be giving", not counted.
    expect(possibleGiving(doc, null)).toEqual([{ currency: "GBP", ids: counted(doc).filter((t) => /WORLDREMIT|MOMO/.test(t.description)).map((t) => t.id), amount: 58_000 }]);
  });

  it("recurring family support is giving for one beneficiary; the same service used for an own-account transfer is not", async () => {
    let doc = await household();
    const auntie = addBeneficiary(doc, { nickname: "SYNTHETIC Auntie", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, later(1));
    doc = auntie.doc;
    const [support, ownTransfer] = counted(doc).filter((t) => t.description === "WORLDREMIT SYNTHETIC") as [Transaction, Transaction];
    doc = setCategory(doc, [support.id], { categoryId: catId(doc, "family-support-ghana"), beneficiaryId: auntie.beneficiary.id, note: "SYNTHETIC school fees" }, later(2));
    doc = setKey(doc, [ownTransfer.id], "internal-transfer", later(3));
    expectValid(doc);
    const report = givingReport(doc, null)[0];
    expect(report?.net).toBe(23_500 + 15_000);
    expect(report?.byBeneficiary).toEqual([
      { beneficiaryId: null, name: "No one named", net: 23_500, count: 4 },
      { beneficiaryId: auntie.beneficiary.id, name: "SYNTHETIC Auntie", net: 15_000, count: 1 },
    ]);
    const totals = gbp(doc);
    // The own-account transfer moves money; it is neither spending nor giving.
    expect(totals?.internal.transfer).toBe(40_000);
    expect(totals?.giving).toBe(38_500);
    expect(possibleGiving(doc, null)[0]?.ids).toEqual([row(doc, "MTN MOMO SYNTHETIC").id]);
  });

  it("unrelated payments to the same person are categorised row by row", async () => {
    let doc = await household();
    const [gift, rent] = counted(doc).filter((t) => t.description === "SYNTHETIC K MENSAH") as [Transaction, Transaction];
    doc = setKey(doc, [gift.id], "gifts", later(1));
    doc = setKey(doc, [rent.id], "rent", later(2));
    const lines = spendingByCategory(doc, null)[0]?.lines ?? [];
    expect(lines.find((l) => l.categoryId === catId(doc, "gifts"))).toMatchObject({ spent: 5_000 });
    expect(lines.find((l) => l.categoryId === catId(doc, "rent"))).toMatchObject({ spent: 70_000, depth: 1 });
    // Rent rolls up into Housing.
    expect(lines.find((l) => l.categoryId === catId(doc, "housing"))).toMatchObject({ spent: 70_000, depth: 0 });
    expect(givingReport(doc, null)[0]?.net).toBe(23_500 + 5_000);
  });

  it("a mixed-purpose payment is split so only the giving part is giving, and every penny is counted once", async () => {
    let doc = await household();
    const shop = row(doc, "TESCO STORES 9999");
    const before = gbp(doc);
    doc = splitTransaction(doc, shop.id, [{ amount: -6_000, categoryId: catId(doc, "groceries") }, { amount: -3_000, categoryId: catId(doc, "gifts"), note: "SYNTHETIC present" }], later(1));
    expectValid(doc);
    const after = gbp(doc);
    expect(after?.spending).toBe(before?.spending);
    expect(after?.netSpending).toBe(before?.netSpending);
    expect(after?.giving).toBe((before?.giving ?? 0) + 3_000);
    const c = classifyAll(doc).get(shop.id);
    expect(c).toMatchObject({ status: "split", basis: "split", treatment: "spending" });
    expect(c?.parts?.map((p) => p.amount)).toEqual([-6_000, -3_000]);
    const lines = spendingByCategory(doc, null)[0]?.lines ?? [];
    expect(lines.find((l) => l.categoryId === catId(doc, "groceries"))?.spent).toBe(6_000);
  });

  it("a split with a part left open needs attention under one reason only", async () => {
    let doc = await household();
    const shop = row(doc, "TESCO STORES 9999");
    doc = splitTransaction(doc, shop.id, [{ amount: -6_000, categoryId: catId(doc, "groceries") }, { amount: -3_000, categoryId: null }], later(1));
    const groups = needsAttention(doc);
    expect(groups.find((g) => g.reason === "split-unresolved")?.ids).toEqual([shop.id]);
    const ids = groups.flatMap((g) => g.ids);
    expect(new Set(ids).size).toBe(ids.length);
    // The open part is money out with no purpose yet (like any uncategorised bank row), never giving.
    const before = gbp(await household());
    expect(gbp(doc)?.unclassifiedOut).toBe((before?.unclassifiedOut ?? 0) + 3_000);
    expect(gbp(doc)?.spending).toBe((before?.spending ?? 0) - 9_000 + 6_000);
    expect(gbp(doc)?.giving).toBe(23_500);
  });

  it("an ambiguous payment stays out of giving until the owner says what it is; a refund of a gift reduces giving", async () => {
    const doc = await household();
    expect(givingReport(doc, null)[0]?.byMonth).toEqual([{ month: "2026-03", net: 23_500 }]);
    const ambiguous = row(doc, "MTN MOMO SYNTHETIC");
    const accepted = setKey(doc, [ambiguous.id], "family-support-ghana", later(1));
    expect(givingReport(accepted, null)[0]?.net).toBe(26_500);
    expect(givingReport(accepted, null)[0]?.chosen).toBe(1);
    // Accepting the JustGiving refund suggestion makes it a refund against charity: giving goes down, income doesn't go up.
    const refund = row(doc, "JUSTGIVING SYNTHETIC APPEAL REFUND");
    const { doc: refunded } = acceptSuggestions(accepted, [refund.id], later(2));
    expect(classifyAll(refunded).get(refund.id)).toMatchObject({ treatment: "refund", status: "accepted", categoryId: catId(doc, "giving-charity") });
    expect(givingReport(refunded, null)[0]?.net).toBe(24_000);
    expect(gbp(refunded)?.income).toBe(0);
  });

  it("giving shows its share of income once income is confirmed", async () => {
    let doc = await household();
    doc = setKey(doc, [row(doc, "SYNTHETIC EMPLOYER LTD SALARY").id], "salary", later(1));
    expect(givingReport(doc, null)[0]).toMatchObject({ income: 200_000, net: 23_500, shareOfIncome: "11.8%" });
    expect(givingReport(doc, { from: "2026-04-01" as never, to: "2026-04-30" as never })).toEqual([]);
  });

  it("is untouched by the owner's choices elsewhere (pure functions: undo is the previous document)", async () => {
    const doc = await household();
    const snapshot = JSON.stringify(doc);
    setKey(doc, [row(doc, "OXFAM GB").id], "gifts", T0);
    splitTransaction(doc, row(doc, "TESCO STORES 9999").id, [{ amount: -1, categoryId: null }, { amount: -8_999, categoryId: null }], T0);
    expect(JSON.stringify(doc)).toBe(snapshot);
  });
});
