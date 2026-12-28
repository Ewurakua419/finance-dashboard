/**
 * Managing categories, beneficiaries and monthly amounts (PRD §6.1, §6.4,
 * §6.7), and the taxonomy rules they rely on. SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey } from "../../../tests/support/ledger";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import type { Id } from "../ids";
import { CATEGORY_GROUPS, type WorkspaceDocument } from "../workspace/schema";
import {
  addBeneficiary,
  addCategory,
  BUILT_IN_CATEGORIES,
  builtInCategories,
  categoryByKey,
  categoryUsage,
  directionProblem,
  editBeneficiary,
  editCategory,
  GROUP_DIRECTIONS,
  GROUP_LABELS,
  removeBeneficiary,
  removeBudget,
  removeCategory,
  saveRule,
  draftFromTransaction,
  setBudget,
  setCategory,
  splitTransaction,
  treatmentFor,
  type BeneficiaryInput,
} from "./index";

const MISSING_CAT = "cat_00000000-0000-4000-8000-000000000000" as Id<"category">;

async function household(): Promise<WorkspaceDocument> {
  const text = templateStatement(
    lloyds([
      { date: "2026-03-01", description: "SYNTHETIC POTTERY CLASS", out: "30.00", type: "DEB" },
      { date: "2026-03-02", description: "SYNTHETIC POTTERY CLASS", out: "30.00", type: "DEB" },
      { date: "2026-03-03", description: "SYNTHETIC CRAFT SHOP", out: "50.00", type: "DEB" },
    ]),
  );
  return (await importFiles(freshDoc(), [{ name: "lloyds.csv", text }])).doc;
}

describe("taxonomy", () => {
  it("has unique built-in keys in known groups, with parents in the same group", () => {
    const keys = BUILT_IN_CATEGORIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of BUILT_IN_CATEGORIES) {
      expect(CATEGORY_GROUPS).toContain(c.group);
      if (c.parent) expect(BUILT_IN_CATEGORIES.find((p) => p.key === c.parent)?.group).toBe(c.group);
    }
    const made = builtInCategories("2026-01-01T00:00:00.000Z");
    expect(made.filter((c) => c.parentId !== null).every((c) => made.some((p) => p.id === c.parentId && p.parentId === null))).toBe(true);
    for (const g of CATEGORY_GROUPS) expect(GROUP_LABELS[g].length).toBeGreaterThan(2);
    expect(() => categoryByKey({ categories: [] }, "groceries")).toThrow(/missing/);
  });

  it("decides how a row counts from its group and direction", () => {
    expect(treatmentFor("income", null, 1, false)).toBe("income");
    expect(treatmentFor("receipts", null, 1, false)).toBe("receipt");
    expect(treatmentFor("refunds", null, 1, false)).toBe("refund");
    expect(treatmentFor("living", null, -1, false)).toBe("spending");
    expect(treatmentFor("giving", null, 1, false)).toBe("refund");
    expect(treatmentFor("tax", null, -1, false)).toBe("spending");
    expect(treatmentFor("debt-costs", null, -1, false)).toBe("fees-interest");
    expect(treatmentFor("debt-costs", null, 1, false)).toBe("refund");
    expect(treatmentFor("debt-principal", null, -1, false)).toBe("loan-repayment");
    expect(treatmentFor("savings", null, -1, false)).toBe("savings-contribution");
    expect(treatmentFor("savings", null, 1, false)).toBe("savings-withdrawal");
    expect(treatmentFor("investments", null, -1, false)).toBe("investment-contribution");
    expect(treatmentFor("investments", null, 1, false)).toBe("investment-withdrawal");
    expect(treatmentFor("cash", null, -1, true)).toBe("cash-advance");
    expect(treatmentFor("cash", null, -1, false)).toBe("cash-withdrawal");
    expect(treatmentFor("internal", "card-repayment", -1, false)).toBe("card-repayment");
    expect(treatmentFor("internal", "internal-transfer", -1, false)).toBe("transfer");
    expect(treatmentFor("unclassified", null, 1, false)).toBe("money-in");
    expect(treatmentFor("unclassified", null, -1, false)).toBe("money-out");
  });

  it("explains every direction restriction", () => {
    for (const g of CATEGORY_GROUPS) {
      for (const amount of [-1, 1]) {
        const allowed = amount > 0 ? GROUP_DIRECTIONS[g].in : GROUP_DIRECTIONS[g].out;
        const problem = directionProblem(g, amount);
        expect(problem === null).toBe(allowed);
        if (problem) expect(problem.length).toBeGreaterThan(20);
      }
    }
  });
});

describe("categories", () => {
  it("adds the owner's own categories and subcategories, with plain-English refusals", async () => {
    const doc = await household();
    const shopping = catId(doc, "shopping");
    const added = addCategory(doc, { name: "  SYNTHETIC   Crafts ", group: "living", parentId: shopping }, later(1));
    expect(added.category).toMatchObject({ name: "SYNTHETIC Crafts", key: null, group: "living", parentId: shopping, essential: "undecided", hidden: false });
    expectValid(added.doc);
    expect(() => addCategory(added.doc, { name: "synthetic crafts", group: "living", parentId: shopping })).toThrow(/already a category called/);
    expect(() => addCategory(doc, { name: " ", group: "living", parentId: null })).toThrow(/Give the category a name/);
    expect(() => addCategory(doc, { name: "x".repeat(81), group: "living", parentId: null })).toThrow(/80 characters/);
    expect(() => addCategory(doc, { name: "SYNTHETIC", group: "internal", parentId: null })).toThrow(/can't be in "Between your accounts"/);
    expect(() => addCategory(doc, { name: "SYNTHETIC", group: "giving", parentId: shopping })).toThrow(/same group as its parent/);
    expect(() => addCategory(added.doc, { name: "SYNTHETIC", group: "living", parentId: added.category.id })).toThrow(/one level deep/);
    expect(() => addCategory(doc, { name: "SYNTHETIC", group: "living", parentId: MISSING_CAT })).toThrow(/no longer/);
    const full: WorkspaceDocument = { ...doc, categories: Array.from({ length: 1000 }, () => doc.categories[0] as never) };
    expect(() => addCategory(full, { name: "SYNTHETIC", group: "living", parentId: null })).toThrow(/up to 1000/);
  });

  it("renames, hides and marks built-in categories, but never deletes them", async () => {
    let doc = await household();
    const groceries = catId(doc, "groceries");
    doc = editCategory(doc, groceries, { name: "SYNTHETIC Food shopping", essential: "essential" }, later(1));
    expect(doc.categories.find((c) => c.id === groceries)).toMatchObject({ name: "SYNTHETIC Food shopping", key: "groceries", essential: "essential" });
    expect(editCategory(doc, groceries, { name: "SYNTHETIC Food shopping" })).toBe(doc);
    expect(() => editCategory(doc, catId(doc, "unclassified"), { hidden: true })).toThrow(/can't be hidden/);
    expect(() => editCategory(doc, catId(doc, "eating-out"), { name: "SYNTHETIC Food shopping" })).toThrow(/already a category/);
    expect(() => removeCategory(doc, groceries, catId(doc, "unclassified"))).toThrow(/built in, so it can be hidden but not deleted/);
    expectValid(editCategory(doc, groceries, { hidden: true }, later(2)));
  });

  it("deletes the owner's category, moving its rows, split parts and rules", async () => {
    let doc = await household();
    const hobbies = addCategory(doc, { name: "SYNTHETIC Hobbies", group: "living", parentId: null }, later(1));
    const crafts = addCategory(hobbies.doc, { name: "SYNTHETIC Crafts", group: "living", parentId: hobbies.category.id }, later(1));
    doc = crafts.doc;
    const [a, b] = counted(doc).filter((t) => t.description === "SYNTHETIC POTTERY CLASS");
    const shop = counted(doc).find((t) => t.description === "SYNTHETIC CRAFT SHOP");
    if (!a || !b || !shop) throw new Error("setup");
    doc = setCategory(doc, [a.id], { categoryId: crafts.category.id }, later(2));
    doc = saveRule(doc, { ...draftFromTransaction(a, crafts.category.id), applyToHistory: true }, later(3)).doc;
    doc = splitTransaction(doc, shop.id, [{ amount: -2_000, categoryId: crafts.category.id }, { amount: -3_000, categoryId: null }], later(4));
    doc = setBudget(doc, { categoryId: crafts.category.id, currency: "GBP", monthlyAmount: 1_000, fromMonth: "2026-03", note: "" }, later(5)).doc;
    expect(categoryUsage(doc, crafts.category.id)).toEqual({ rows: 2, parts: 1, rules: 1, budgets: 1, children: 0 });
    expect(categoryUsage(doc, hobbies.category.id).children).toBe(1);
    expect(() => removeCategory(doc, hobbies.category.id, catId(doc, "unclassified"))).toThrow(/subcategories .* first/);
    expect(() => removeCategory(doc, crafts.category.id, crafts.category.id)).toThrow(/different category/);
    expect(() => removeCategory(doc, crafts.category.id, catId(doc, "salary"))).toThrow(/another Living costs category/);
    const moved = expectValid(removeCategory(doc, crafts.category.id, hobbies.category.id, later(6)));
    expect(counted(moved).filter((t) => t.category?.categoryId === hobbies.category.id)).toHaveLength(2);
    expect(counted(moved).find((t) => t.id === shop.id)?.splits?.[0]?.categoryId).toBe(hobbies.category.id);
    expect(moved.rules[0]?.categoryId).toBe(hobbies.category.id);
    expect(moved.budgets).toEqual([]);
    expect(moved.audit.at(-1)?.detail).toMatch(/^Category deleted; 3 transaction\(s\) or part\(s\) and 1 rule\(s\) moved, 1 monthly amount\(s\) removed\.$/);
    // Moving to Unclassified drops the rule, but its rows keep their (moved) category.
    const toUnclassified = expectValid(removeCategory(doc, crafts.category.id, catId(doc, "unclassified"), later(6)));
    expect(toUnclassified.rules).toEqual([]);
    expect(counted(toUnclassified).filter((t) => t.category?.source === "rule").every((t) => t.category?.ruleId === null && t.category.categoryId === catId(doc, "unclassified"))).toBe(true);
    expect(() => removeCategory(doc, MISSING_CAT, hobbies.category.id)).toThrow(/no longer/);
  });

  it("moving a row out of a removed suggestion's category clears the suggestion", async () => {
    let doc = await household();
    const hobbies = addCategory(doc, { name: "SYNTHETIC Hobbies", group: "living", parentId: null }, later(1));
    doc = hobbies.doc;
    const shop = counted(doc).find((t) => t.description === "SYNTHETIC CRAFT SHOP");
    if (!shop) throw new Error("setup");
    doc = { ...doc, transactions: doc.transactions.map((t) => (t.id === shop.id ? { ...t, suggestion: { categoryId: hobbies.category.id, evidence: "SYNTHETIC", classifierVersion: 1 } } : t)) };
    const removed = removeCategory(doc, hobbies.category.id, catId(doc, "unclassified"), later(2));
    expect(counted(removed).find((t) => t.id === shop.id)?.suggestion).toBeNull();
  });
});

describe("beneficiaries", () => {
  const input: BeneficiaryInput = { nickname: "SYNTHETIC Auntie", kind: "family", country: "gh", recurrence: "recurring", commitment: "committed", note: "" };

  it("adds, edits and removes; nicknames only", async () => {
    let doc = await household();
    const added = addBeneficiary(doc, input, later(1));
    expect(added.beneficiary).toMatchObject({ nickname: "SYNTHETIC Auntie", country: "GH" });
    doc = added.doc;
    expect(() => addBeneficiary(doc, input)).toThrow(/already someone called/);
    expect(() => addBeneficiary(doc, { ...input, nickname: "SYNTHETIC 9999 0001 23" })).toThrow(/nickname only/);
    expect(() => addBeneficiary(doc, { ...input, nickname: "SYNTHETIC B", country: "Ghana" })).toThrow(/country from the list/);
    expect(() => addBeneficiary(doc, { ...input, nickname: "" })).toThrow(/Give the person or organisation a name/);
    expect(addBeneficiary(doc, { ...input, nickname: "SYNTHETIC C", country: " " }).beneficiary.country).toBeNull();
    doc = editBeneficiary(doc, added.beneficiary.id, { ...input, nickname: "SYNTHETIC Aunt", note: "SYNTHETIC" }, later(2));
    expect(doc.beneficiaries[0]).toMatchObject({ nickname: "SYNTHETIC Aunt", note: "SYNTHETIC" });
    const t = counted(doc)[0];
    if (!t) throw new Error("setup");
    doc = setCategory(doc, [t.id], { categoryId: catId(doc, "family-support-ghana"), beneficiaryId: added.beneficiary.id }, later(3));
    doc = saveRule(doc, { ...draftFromTransaction(t, catId(doc, "family-support-ghana")), beneficiaryId: added.beneficiary.id }, later(4)).doc;
    const shop = counted(doc).find((x) => x.description === "SYNTHETIC CRAFT SHOP");
    if (!shop) throw new Error("setup");
    doc = splitTransaction(doc, shop.id, [{ amount: -1_000, categoryId: null, beneficiaryId: added.beneficiary.id }, { amount: -4_000, categoryId: null }], later(5));
    const removed = expectValid(removeBeneficiary(doc, added.beneficiary.id, later(6)));
    expect(removed.beneficiaries).toEqual([]);
    expect(counted(removed).every((x) => x.category?.beneficiaryId == null && (x.splits ?? []).every((p) => p.beneficiaryId === null))).toBe(true);
    expect(removed.rules[0]?.beneficiaryId).toBeNull();
    const missing = "ben_00000000-0000-4000-8000-000000000000" as Id<"beneficiary">;
    expect(() => editBeneficiary(doc, missing, input)).toThrow(/no longer/);
    expect(() => removeBeneficiary(doc, missing)).toThrow(/no longer/);
    const full: WorkspaceDocument = { ...doc, beneficiaries: Array.from({ length: 2000 }, () => doc.beneficiaries[0] as never) };
    expect(() => addBeneficiary(full, { ...input, nickname: "SYNTHETIC Z" })).toThrow(/up to 2000/);
  });
});

describe("monthly amounts", () => {
  it("sets, replaces and removes, only for spending categories", async () => {
    let doc = await household();
    const groceries = catId(doc, "groceries");
    const first = setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 30_000, fromMonth: "2026-03", note: "" }, later(1));
    doc = first.doc;
    const again = setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 35_000, fromMonth: "2026-03", note: "SYNTHETIC" }, later(2));
    expect(again.budget.id).toBe(first.budget.id);
    expect(again.doc.budgets).toHaveLength(1);
    expectValid(again.doc);
    expect(() => setBudget(doc, { categoryId: catId(doc, "salary"), currency: "GBP", monthlyAmount: 1, fromMonth: "2026-03", note: "" })).toThrow(/spending, giving, tax and charges/);
    expect(() => setBudget(doc, { categoryId: groceries, currency: "XYZ1", monthlyAmount: 1, fromMonth: "2026-03", note: "" })).toThrow(/currency/);
    expect(() => setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 0, fromMonth: "2026-03", note: "" })).toThrow(/above zero/);
    expect(() => setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 1.5, fromMonth: "2026-03", note: "" })).toThrow(/above zero/);
    expect(() => setBudget(doc, { categoryId: groceries, currency: "GBP", monthlyAmount: 1, fromMonth: "2026-3", note: "" })).toThrow(/month it starts/);
    expect(() => setBudget(doc, { categoryId: MISSING_CAT, currency: "GBP", monthlyAmount: 1, fromMonth: "2026-03", note: "" })).toThrow(/no longer/);
    const full: WorkspaceDocument = { ...doc, budgets: Array.from({ length: 2000 }, () => doc.budgets[0] as never) };
    expect(() => setBudget(full, { categoryId: groceries, currency: "GBP", monthlyAmount: 1, fromMonth: "2027-01", note: "" })).toThrow(/up to 2000/);
    const removed = removeBudget(again.doc, first.budget.id, later(3));
    expect(removed.budgets).toEqual([]);
    expect(() => removeBudget(removed, first.budget.id)).toThrow(/no longer/);
    expect(setKey).toBeTypeOf("function");
  });
});
