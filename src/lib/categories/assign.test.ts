/**
 * The owner's category choices, splits, suggestions, re-running the
 * classifier, and the reports that read them (PRD §6.3, §6.4, §8.1).
 * SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { CLASSIFIER_VERSION, rerunClassifier, rerunPreview } from "../classify";
import type { Id } from "../ids";
import { addManualTransaction } from "../ledger";
import { accountCashFlow, CATEGORY_STATUSES, classifyAll, householdTotals, STATUS_LABELS } from "../reconcile";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import {
  acceptSuggestions,
  addBeneficiary,
  addCategory,
  ATTENTION_REASONS,
  ATTENTION_TEXT,
  attentionReason,
  budgetsVsActual,
  clearCategory,
  confirmAutomatic,
  differenceText,
  editCategory,
  needsAttention,
  percentText,
  removeSplit,
  setBudget,
  setCategory,
  spendingByCategory,
  splitTransaction,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const one = (doc: WorkspaceDocument, description: string): Transaction => {
  const t = counted(doc).find((x) => x.description === description);
  if (!t) throw new Error(`no row ${description}`);
  return t;
};
const MISSING_TXN = "txn_00000000-0000-4000-8000-000000000000" as Id<"transaction">;

async function household(): Promise<WorkspaceDocument> {
  return (
    await importFiles(freshDoc(), [
      file(
        "lloyds.csv",
        lloyds([
          { date: "2026-03-01", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "2000.00", type: "BGC" },
          { date: "2026-03-02", description: "SOUTH EAST WATER", out: "30.00", type: "DD" },
          { date: "2026-03-03", description: "TESCO STORES 9999", out: "60.00", type: "DEB" },
          { date: "2026-03-04", description: "AMAZON.CO.UK*SYNTH", out: "40.00", type: "DEB" },
          { date: "2026-03-05", description: "SYNTHETIC J SMITH", out: "25.00", type: "FPO" },
          { date: "2026-03-06", description: "CASH WITHDRAWAL SYNTHETIC", out: "50.00", type: "CPT" },
          { date: "2026-03-07", description: "SYNTHETIC A OWUSU", in: "15.00", type: "FPI" },
          { date: "2026-03-08", description: "SYNTHETIC SAVER 99990003", out: "100.00", type: "FPO" },
          { date: "2026-04-03", description: "TESCO STORES 9999", out: "45.00", type: "DEB" },
        ]),
      ),
      file("card.csv", hsbcCard([{ date: "2026-03-09", description: "SYNTHETIC GADGET SHOP", out: "80.00" }, { date: "2026-03-10", description: "PAYMENT RECEIVED - THANK YOU", in: "300.00" }])),
    ])
  ).doc;
}

describe("statuses on import", () => {
  it("gives every row one clear status", async () => {
    const doc = await household();
    const all = classifyAll(doc);
    const status = (d: string) => all.get(one(doc, d).id)?.status;
    expect(status("SOUTH EAST WATER")).toBe("automatic");
    expect(status("SYNTHETIC EMPLOYER LTD SALARY")).toBe("suggested");
    expect(status("AMAZON.CO.UK*SYNTH")).toBe("suggested");
    expect(status("SYNTHETIC J SMITH")).toBe("needs-purpose");
    expect(status("CASH WITHDRAWAL SYNTHETIC")).toBe("cash");
    expect(status("SYNTHETIC SAVER 99990003")).toBe("needs-purpose");
    expect(status("PAYMENT RECEIVED - THANK YOU")).toBe("pending-card");
    expect(status("SYNTHETIC GADGET SHOP")).toBe("suggested");
    expect(one(doc, "SOUTH EAST WATER").category).toMatchObject({ source: "automatic", classifierVersion: CLASSIFIER_VERSION, evidence: 'Matched "SOUTH EAST WATER", paid by direct debit' });
    expect(Object.keys(STATUS_LABELS)).toEqual([...CATEGORY_STATUSES]);
  });

  it("a manual row is categorised the same way", async () => {
    const doc = await household();
    const account = doc.accounts.find((a) => a.type === "current");
    if (!account) throw new Error("setup");
    const { transaction } = addManualTransaction(doc, { accountId: account.id, date: "2026-03-20", description: "OXFAM GB", amount: "10.00", direction: "out" }, later(1));
    expect(transaction.category).toMatchObject({ source: "automatic", categoryId: catId(doc, "giving-charity") });
  });
});

describe("setting categories", () => {
  it("sets one or many rows, with a beneficiary and a note, and explains direction limits", async () => {
    let doc = await household();
    const smith = one(doc, "SYNTHETIC J SMITH");
    const owusu = one(doc, "SYNTHETIC A OWUSU");
    const ben = addBeneficiary(doc, { nickname: "SYNTHETIC J", kind: "friend", country: null, recurrence: "one-off", commitment: "discretionary", note: "" }, later(1));
    doc = setCategory(ben.doc, [smith.id], { categoryId: catId(doc, "gifts"), beneficiaryId: ben.beneficiary.id, note: "  SYNTHETIC birthday " }, later(2));
    expect(one(doc, "SYNTHETIC J SMITH").category).toMatchObject({ source: "owner", beneficiaryId: ben.beneficiary.id, note: "SYNTHETIC birthday", evidence: "Chosen by you", classifierVersion: null });
    expect(setCategory(doc, [smith.id], { categoryId: catId(doc, "gifts"), beneficiaryId: ben.beneficiary.id, note: "SYNTHETIC birthday" })).toBe(doc);
    expect(() => setCategory(doc, [smith.id, owusu.id], { categoryId: catId(doc, "salary") })).toThrow('"Salary and wages" can\'t be used here (1 of the 2 selected rows). Income categories are for money coming in.');
    expect(() => setCategory(doc, [owusu.id], { categoryId: catId(doc, "cash-withdrawal") })).toThrow(/Cash paid in/);
    expect(() => setCategory(doc, [owusu.id], { categoryId: catId(doc, "loan-repayment") })).toThrow(/Loans received/);
    expect(() => setCategory(doc, [smith.id], { categoryId: catId(doc, "refund") })).toThrow(/money coming back/);
    expect(() => setCategory(doc, [smith.id], { categoryId: catId(doc, "gifts"), note: "x".repeat(201) })).toThrow(/200 characters/);
    expect(() => setCategory(doc, [smith.id], { categoryId: catId(doc, "gifts"), beneficiaryId: "ben_00000000-0000-4000-8000-000000000000" as never })).toThrow(/no longer/);
    const hidden = editCategory(doc, catId(doc, "gifts"), { hidden: true }, later(3));
    expect(() => setCategory(hidden, [owusu.id], { categoryId: catId(doc, "gifts") })).toThrow(/is hidden/);
    // Bulk: both money-in rows at once.
    const bulk = setKey(doc, [owusu.id, one(doc, "SYNTHETIC EMPLOYER LTD SALARY").id], "gift-received", later(4));
    expect(bulk.audit.at(-1)?.detail).toBe("2 transaction(s) given a category by you (Money received (not income)).");
    expect(householdTotals(bulk, null)[0]).toMatchObject({ receipts: 201_500, income: 0 });
    expectValid(bulk);
  });

  it("refuses rows that aren't counted", async () => {
    const doc = await household();
    expect(() => setKey(doc, [], "gifts")).toThrow(/Select/);
    expect(() => setKey(doc, [MISSING_TXN], "gifts")).toThrow(/no longer/);
    const t = one(doc, "SYNTHETIC J SMITH");
    const dup: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((x) => (x.id === t.id ? { ...x, duplicateOf: one(doc, "SOUTH EAST WATER").id } : x)) };
    expect(() => setKey(dup, [t.id], "gifts")).toThrow(/already counted/);
  });

  it("going back to automatic brings back the classifier's answer and suggestion", async () => {
    let doc = await household();
    const water = one(doc, "SOUTH EAST WATER");
    doc = setKey(doc, [water.id], "gifts", later(1));
    expect(classifyAll(doc).get(water.id)?.status).toBe("accepted");
    doc = clearCategory(doc, [water.id], later(2));
    expect(classifyAll(doc).get(water.id)).toMatchObject({ status: "automatic", categoryId: catId(doc, "water") });
    expect(doc.audit.at(-1)?.detail).toBe("1 transaction(s) set back to automatic.");
    expect(clearCategory(doc, [water.id])).toBe(doc);
  });

  it("the owner's habit becomes a suggestion for the same payee, and beats the dictionary", async () => {
    let doc = await household();
    const [march] = counted(doc).filter((t) => t.description === "TESCO STORES 9999") as [Transaction];
    doc = setKey(doc, [march.id], "home-goods", later(1));
    // A new Tesco row: the dictionary says groceries, the owner chose household goods: only a suggestion from history.
    const next = (await importFiles(doc, [file("may.csv", lloyds([{ date: "2026-05-03", description: "TESCO STORES 9999", out: "20.00", type: "DEB" }]))], later(2))).doc;
    const may = counted(next).find((t) => t.date === "2026-05-03");
    expect(may?.category).toBeNull();
    expect(may?.suggestion).toMatchObject({ categoryId: catId(doc, "home-goods"), evidence: 'You chose "Home and garden" for 1 earlier payment like this' });
  });

  it("accepts suggestions and keeps automatic categories, one change each", async () => {
    let doc = await household();
    const original = doc;
    const amazon = one(doc, "AMAZON.CO.UK*SYNTH");
    const water = one(doc, "SOUTH EAST WATER");
    expect(() => acceptSuggestions(doc, [water.id])).toThrow(/has a suggestion to accept/);
    const accepted = acceptSuggestions(doc, [amazon.id, water.id], later(1));
    expect(accepted.accepted).toBe(1);
    doc = accepted.doc;
    expect(one(doc, "AMAZON.CO.UK*SYNTH").category).toMatchObject({ source: "owner", categoryId: catId(doc, "shopping") });
    expect(one(doc, "AMAZON.CO.UK*SYNTH").category?.evidence).toBe('Suggested (Matched "AMAZON CO UK", paid by card); accepted by you');
    const hidden = editCategory(original, catId(doc, "shopping"), { hidden: true });
    expect(() => acceptSuggestions(hidden, [amazon.id])).toThrow(/can no longer be used/);
    doc = confirmAutomatic(doc, [water.id], later(2));
    expect(one(doc, "SOUTH EAST WATER").category).toMatchObject({ source: "owner", categoryId: catId(doc, "water") });
    expect(doc.audit.at(-1)?.detail).toBe("1 automatic category kept by you.");
    expect(() => confirmAutomatic(doc, [water.id])).toThrow(/has an automatic category to keep/);
  });

  it("an owner's transfer-type category keeps a match; matched rows show their internal category", async () => {
    const doc = (
      await importFiles(freshDoc(), [
        file("lloyds.csv", lloyds([{ date: "2026-03-08", description: "SYNTHETIC SAVER 99990003", out: "100.00", type: "FPO" }])),
        file("saver.csv", savings([{ date: "2026-03-08", description: "SYNTHETIC LLOYDS 99990001", in: "100.00" }])),
      ])
    ).doc;
    expect(doc.links).toHaveLength(1);
    const out = one(doc, "SYNTHETIC SAVER 99990003");
    expect(classifyAll(doc).get(out.id)).toMatchObject({ status: "matched", categoryId: catId(doc, "savings"), treatment: "savings-contribution" });
    const kept = setKey(doc, [out.id], "savings", later(1));
    expect(kept.links).toHaveLength(1);
    expectValid(kept);
  });
});

describe("splits", () => {
  it("validates the parts", async () => {
    const doc = await household();
    const t = one(doc, "TESCO STORES 9999");
    const g = catId(doc, "groceries");
    expect(() => splitTransaction(doc, t.id, [{ amount: -6_000, categoryId: g }])).toThrow(/at least two parts/);
    expect(() => splitTransaction(doc, t.id, Array.from({ length: 21 }, () => ({ amount: -1, categoryId: null })))).toThrow(/at most 20/);
    expect(() => splitTransaction(doc, t.id, [{ amount: -6_100, categoryId: g }, { amount: 100, categoryId: g }])).toThrow(/Part 2 must be more than zero/);
    expect(() => splitTransaction(doc, t.id, [{ amount: -5_000, categoryId: g }, { amount: -500, categoryId: g }])).toThrow(/add up exactly/);
    expect(() => splitTransaction(doc, t.id, [{ amount: -5_000, categoryId: g }, { amount: -1_000, categoryId: catId(doc, "salary") }])).toThrow(/Part 2: "Salary and wages" can't be used here/);
    expect(() => splitTransaction(doc, t.id, [{ amount: -0.5, categoryId: g }, { amount: -5_999.5, categoryId: g }])).toThrow(/Part 1/);
    const zero: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((x) => (x.id === t.id ? { ...x, amount: 0 } : x)) };
    expect(() => splitTransaction(zero, t.id, [])).toThrow(/zero/);
    expect(() => removeSplit(doc, t.id)).toThrow(/isn't split/);
  });

  it("splits, replaces a split with a category, and removes a split", async () => {
    let doc = await household();
    const t = one(doc, "TESCO STORES 9999");
    doc = splitTransaction(doc, t.id, [{ amount: -4_000, categoryId: catId(doc, "groceries") }, { amount: -2_000, categoryId: catId(doc, "home-goods"), note: "SYNTHETIC mop" }], later(1));
    expectValid(doc);
    expect(doc.audit.at(-1)?.detail).toBe("A transaction was split into 2 parts by you.");
    const lines = spendingByCategory(doc, { from: "2026-03-01" as never, to: "2026-03-31" as never })[0]?.lines ?? [];
    expect(lines.find((l) => l.categoryId === catId(doc, "home-goods"))).toMatchObject({ spent: 2_000, depth: 1 });
    expect(lines.find((l) => l.categoryId === catId(doc, "shopping"))).toMatchObject({ spent: 2_000, depth: 0 });
    const replaced = setKey(doc, [t.id], "groceries", later(2));
    expect(one(replaced, "TESCO STORES 9999").splits).toBeNull();
    expect(replaced.audit.at(-1)?.detail).toMatch(/1 split\(s\) replaced/);
    const removed = removeSplit(doc, t.id, later(3));
    expect(one(removed, "TESCO STORES 9999")).toMatchObject({ splits: null, category: { source: "automatic", categoryId: catId(doc, "groceries") } });
  });
});

describe("needs attention and monthly amounts", () => {
  it("puts each row under exactly one reason, with money in and out", async () => {
    const doc = await household();
    const groups = needsAttention(doc);
    expect(groups.map((g) => g.reason)).toEqual(["income-uncertain", "purpose", "card-to-match", "cash-use"]);
    const ids = groups.flatMap((g) => g.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(groups.find((g) => g.reason === "income-uncertain")?.totals).toEqual([{ currency: "GBP", moneyIn: 201_500, moneyOut: 0 }]);
    expect(groups.find((g) => g.reason === "cash-use")?.totals).toEqual([{ currency: "GBP", moneyIn: 0, moneyOut: 5_000 }]);
    expect(needsAttention(doc, { from: "2026-04-01" as never, to: "2026-04-30" as never })).toEqual([]);
    for (const r of ATTENTION_REASONS) expect(ATTENTION_TEXT[r].title.length).toBeGreaterThan(5);
    expect(attentionReason({ amount: -1 }, { status: "split", parts: [{ amount: -1, categoryId: "cat_x" as never, beneficiaryId: null, treatment: "spending" }] } as never)).toBeNull();
    expect(attentionReason({ amount: -1 }, { status: "pending-transfer" } as never)).toBe("transfer-to-match");
    expect(attentionReason({ amount: -1 }, { status: "accepted" } as never)).toBeNull();
  });

  it("compares spending with the owner's monthly amount in neutral words", async () => {
    let doc = await household();
    const groceries = catId(doc, "groceries");
    doc = setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 5_000, fromMonth: "2026-01", note: "" }, later(1)).doc;
    doc = setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 4_500, fromMonth: "2026-04", note: "" }, later(2)).doc;
    expect(budgetsVsActual(doc, "2026-03")).toEqual([expect.objectContaining({ name: "Groceries", monthlyAmount: 5_000, actual: 6_000, difference: 1_000, text: "£10.00 more than your monthly amount" })]);
    expect(budgetsVsActual(doc, "2026-04")[0]).toMatchObject({ monthlyAmount: 4_500, actual: 4_500, text: "The same as your monthly amount" });
    expect(budgetsVsActual(doc, "2026-05")[0]).toMatchObject({ actual: 0, text: "£45.00 less than your monthly amount" });
    expect(budgetsVsActual(doc, "2025-12")).toEqual([]);
    expect(() => budgetsVsActual(doc, "2026-13")).toThrow(/invalid month/);
    expect(differenceText(-1, "GBP")).toBe("£0.01 less than your monthly amount");
    expect(percentText(1, 3)).toBe("33.3%");
    expect(percentText(1, 0)).toBeNull();
  });
});

describe("re-running the classifier", () => {
  it("previews, then changes only rows with no category or an automatic one, as one change", async () => {
    let doc = await household();
    const water = one(doc, "SOUTH EAST WATER");
    const smith = one(doc, "SYNTHETIC J SMITH");
    // Simulate an older classifier's answers: a stale automatic category, a missing one, an owner's choice.
    doc = {
      ...doc,
      transactions: doc.transactions.map((t) => {
        if (t.id === water.id) return { ...t, category: { ...(t.category as NonNullable<Transaction["category"]>), categoryId: catId(doc, "energy"), classifierVersion: 0 } };
        if (t.description === "TESCO STORES 9999") return { ...t, category: null };
        return t;
      }),
    };
    doc = setKey(doc, [smith.id], "gifts", later(1));
    const preview = rerunPreview(doc, later(2));
    expect(preview).toMatchObject({ categoryChanges: 1, newCategories: 2, suggestionChanges: 0 });
    expect(preview.changes.find((c) => c.id === water.id)).toMatchObject({ before: catId(doc, "energy"), after: catId(doc, "water") });
    const { doc: rerun } = rerunClassifier(doc, later(3));
    expectValid(rerun);
    expect(one(rerun, "SOUTH EAST WATER").category).toMatchObject({ categoryId: catId(doc, "water"), classifierVersion: CLASSIFIER_VERSION });
    expect(one(rerun, "SYNTHETIC J SMITH").category?.source).toBe("owner");
    expect(rerun.audit.at(-1)).toMatchObject({ action: "classification.rerun", detail: `Built-in categories (version ${CLASSIFIER_VERSION}) re-run: 2 newly categorised, 1 changed, 0 suggestion(s) updated.` });
    // Nothing left to change: the same document comes back.
    expect(rerunClassifier(rerun, later(4)).doc).toBe(rerun);
  });
});

describe("categories in the owner's own words", () => {
  it("a custom category counts by its group", async () => {
    let doc = await household();
    const custom = addCategory(doc, { name: "SYNTHETIC Hobbies", group: "living", parentId: null }, later(1));
    doc = setCategory(custom.doc, [one(doc, "SYNTHETIC J SMITH").id], { categoryId: custom.category.id }, later(2));
    expect(classifyAll(doc).get(one(doc, "SYNTHETIC J SMITH").id)).toMatchObject({ treatment: "spending", categoryId: custom.category.id });
    expect(spendingByCategory(doc, null)[0]?.lines.find((l) => l.categoryId === custom.category.id)).toMatchObject({ name: "SYNTHETIC Hobbies", spent: 2_500 });
    expect(T0).toBeInstanceOf(Date);
  });
});

describe("household totals by category group", () => {
  it("keeps cash, investments and money received apart from spending and income", async () => {
    let doc = (
      await importFiles(freshDoc(), [
        file(
          "lloyds.csv",
          lloyds([
            { date: "2026-03-01", description: "CASH WITHDRAWAL SYNTHETIC", out: "50.00", type: "CPT" },
            { date: "2026-03-02", description: "VANGUARD ASSET SYNTH ISA", out: "200.00", type: "DD" },
            { date: "2026-03-03", description: "SYNTHETIC FUND SALE", in: "120.00", type: "FPI" },
            { date: "2026-03-04", description: "SYNTHETIC EXPENSES CLAIM", in: "35.00", type: "FPI" },
          ]),
        ),
      ])
    ).doc;
    doc = setKey(doc, [one(doc, "SYNTHETIC FUND SALE").id], "investment-contribution", later(1));
    doc = setKey(doc, [one(doc, "SYNTHETIC EXPENSES CLAIM").id], "reimbursement", later(2));
    expect(householdTotals(doc, null)[0]).toMatchObject({ cashWithdrawal: 5_000, investmentsIn: 20_000, investmentsOut: 12_000, receipts: 3_500, income: 0, spending: 0, unclassifiedIn: 0, unclassifiedOut: 0 });
    const flow = accountCashFlow(doc, null);
    expect(flow[0]).toMatchObject({ moneyIn: 15_500, moneyOut: 25_000, internalIn: 0, internalOut: 0 });
  });
});
