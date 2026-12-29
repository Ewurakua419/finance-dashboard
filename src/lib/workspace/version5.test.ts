/**
 * Data version 5 (Phase 5): strict validation of categories, category
 * assignments, suggestions, splits, rules, beneficiaries and monthly
 * amounts, and the v4 → v5 upgrade. A file that breaks any rule is refused
 * whole. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { addBeneficiary, addCategory, draftFromTransaction, saveRule, setBudget, setCategory, splitTransaction } from "../categories";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV4ToV5, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Raw = Json & { transactions: Json[]; categories: Json[]; rules: Json[]; beneficiaries: Json[]; budgets: Json[]; links: Json[] };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

let v5: WorkspaceDocument;

beforeAll(async () => {
  let doc = (
    await importFiles(freshDoc(), [
      file("card.csv", hsbcCard([{ date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" }])),
      file(
        "lloyds.csv",
        lloyds([
          { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
          { date: "2026-04-12", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" },
          { date: "2026-04-13", description: "TESCO STORES 9999", out: "60.00", type: "DEB" },
          { date: "2026-04-14", description: "SYNTHETIC REFUND", in: "5.00", type: "FPI" },
          { date: "2026-04-15", description: "AMAZON SYNTHETIC", out: "20.00", type: "DEB" },
          { date: "2026-04-16", description: "SOUTH EAST WATER", out: "30.00", type: "DD" },
        ]),
      ),
    ])
  ).doc;
  const row = (d: string) => counted(doc).find((t) => t.description === d) as NonNullable<ReturnType<typeof counted>[number]>;
  const ben = addBeneficiary(doc, { nickname: "SYNTHETIC Kofi", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
  doc = ben.doc;
  doc = addCategory(doc, { name: "SYNTHETIC Crafts", group: "living", parentId: catId(doc, "shopping") }, T0).doc;
  doc = setCategory(doc, [row("SYNTHETIC KOFI MENSAH").id], { categoryId: catId(doc, "family-support-ghana"), beneficiaryId: ben.beneficiary.id, note: "SYNTHETIC" }, T0);
  doc = saveRule(doc, { ...draftFromTransaction(row("SYNTHETIC KOFI MENSAH"), catId(doc, "family-support-ghana")), beneficiaryId: ben.beneficiary.id }, T0).doc;
  doc = splitTransaction(doc, row("TESCO STORES 9999").id, [{ amount: -4_000, categoryId: catId(doc, "groceries") }, { amount: -2_000, categoryId: null, beneficiaryId: ben.beneficiary.id }], T0);
  doc = setBudget(doc, { categoryId: catId(doc, "groceries"), currency: "GBP", monthlyAmount: 30_000, fromMonth: "2026-04", note: "" }, T0).doc;
  v5 = expectValid(doc);
});

const reject = (raw: unknown, path: RegExp) => {
  let error: unknown = null;
  try {
    validateWorkspaceDocument(raw);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(InvalidWorkspaceContentError);
  expect(String((error as Error).message)).toMatch(path);
};

const txn = (raw: Raw, description: string) => raw.transactions.find((t) => t.description === description) as Json;
const cat = (raw: Raw, key: string) => raw.categories.find((c) => c.key === key) as Json;
const custom = (raw: Raw) => raw.categories.find((c) => c.key === null) as Json;

describe("version 5 workspace", () => {
  it("has categories, an owner category, a rule, a split, a beneficiary and a monthly amount, and is accepted exactly as saved", () => {
    expect(v5.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(v5.rules).toHaveLength(1);
    expect(v5.beneficiaries).toHaveLength(1);
    expect(v5.budgets).toHaveLength(1);
    expect(v5.transactions.some((t) => t.splits !== null)).toBe(true);
    expect(v5.transactions.some((t) => t.suggestion !== null)).toBe(true);
    expect(v5.transactions.some((t) => t.category?.source === "automatic")).toBe(true);
    expect(validateWorkspaceDocument(clone(v5))).toEqual(v5);
    expect(migrateToCurrent(clone(v5))).toMatchObject({ fromVersion: CURRENT_SCHEMA_VERSION, migrated: false });
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    // Categories
    ["a built-in category removed", (raw) => void (raw.categories = raw.categories.filter((c) => c.key !== "groceries" && c.parentId !== cat(raw, "groceries").id)), /built-in category "groceries" is missing|refers to a category that does not exist/],
    ["a built-in key recorded twice", (raw) => void raw.categories.push({ ...cat(raw, "water"), id: "cat_00000000-0000-4000-8000-000000000001", name: "SYNTHETIC other" }), /key: recorded twice/],
    ["an unknown built-in key", (raw) => void (custom(raw).key = "lottery"), /is not a built-in category/],
    ["a built-in category in another group", (raw) => void (cat(raw, "water").group = "giving"), /keeps its group/],
    ["two categories with one name under the same parent", (raw) => void (custom(raw).name = "clothing"), /same parent has this name/],
    ["a sub-subcategory", (raw) => void (custom(raw).parentId = cat(raw, "clothing").id), /one level deep/],
    ["a subcategory in another group", (raw) => void (custom(raw).parentId = cat(raw, "gifts").id), /same group as its parent/],
    ["a parent that doesn't exist", (raw) => void (custom(raw).parentId = "cat_00000000-0000-4000-8000-000000000000"), /parentId: refers to a category that does not exist/],
    ["an unknown group", (raw) => void (custom(raw).group = "fun"), /group/],
    ["an unknown essential flag", (raw) => void (custom(raw).essential = "maybe"), /essential/],
    // Assignments
    ["a category on the wrong side", (raw) => void ((txn(raw, "SYNTHETIC KOFI MENSAH").category as Json).categoryId = cat(raw, "salary").id), /category\.categoryId: Income categories are for money coming in/],
    ["a rule named by an owner's choice", (raw) => void ((txn(raw, "SYNTHETIC KOFI MENSAH").category as Json).ruleId = (raw.rules[0] as Json).id), /only a category given by a rule names a rule/],
    ["an unknown source", (raw) => void ((txn(raw, "SYNTHETIC KOFI MENSAH").category as Json).source = "magic"), /category\.source/],
    ["a missing rule", (raw) => void Object.assign(txn(raw, "SYNTHETIC KOFI MENSAH").category as Json, { source: "rule", ruleId: "rule_00000000-0000-4000-8000-000000000000" }), /refers to a rule that does not exist/],
    ["a missing beneficiary", (raw) => void ((txn(raw, "SYNTHETIC KOFI MENSAH").category as Json).beneficiaryId = "ben_00000000-0000-4000-8000-000000000000"), /refers to a beneficiary who does not exist/],
    ["a long note", (raw) => void ((txn(raw, "SYNTHETIC KOFI MENSAH").category as Json).note = "x".repeat(201)), /note/],
    ["a matched transfer put in a spending category", (raw) => void (txn(raw, "HSBC CREDIT CARD").category = { ...(txn(raw, "SYNTHETIC KOFI MENSAH").category as Json), ruleId: null, beneficiaryId: null }), /matched transfer can't also be spending or income/],
    ["a suggestion for a missing category", (raw) => void (txn(raw, "AMAZON SYNTHETIC").suggestion = { categoryId: "cat_00000000-0000-4000-8000-000000000000", evidence: "x", classifierVersion: 1 }), /suggestion\.categoryId: refers to a category/],
    // Splits
    ["a split of one part", (raw) => void (txn(raw, "TESCO STORES 9999").splits = [(txn(raw, "TESCO STORES 9999").splits as Json[])[0]]), /at least two parts/],
    ["a split whose parts don't add up", (raw) => void (((txn(raw, "TESCO STORES 9999").splits as Json[])[0] as Json).amount = -3_999), /add up exactly/],
    ["a split part going the other way", (raw) => void Object.assign(txn(raw, "TESCO STORES 9999"), { splits: [{ ...(txn(raw, "TESCO STORES 9999").splits as Json[])[0], amount: -7_000 }, { ...(txn(raw, "TESCO STORES 9999").splits as Json[])[1], amount: 1_000 }] }), /same way as the transaction/],
    ["a split with a category too", (raw) => void (txn(raw, "TESCO STORES 9999").category = txn(raw, "SYNTHETIC KOFI MENSAH").category), /categories on its parts/],
    ["a split part ID used twice", (raw) => void Object.assign(((txn(raw, "TESCO STORES 9999").splits as Json[])[1] as Json), { id: ((txn(raw, "TESCO STORES 9999").splits as Json[])[0] as Json).id }), /duplicate identifier/],
    ["a split part for a missing person", (raw) => void (((txn(raw, "TESCO STORES 9999").splits as Json[])[1] as Json).beneficiaryId = "ben_00000000-0000-4000-8000-000000000000"), /beneficiary who does not exist/],
    ["a matched transfer that is split", (raw) => void (txn(raw, "HSBC CREDIT CARD").splits = [{ id: "part_00000000-0000-4000-8000-000000000001", amount: -25_000, categoryId: null, beneficiaryId: null, note: "" }, { id: "part_00000000-0000-4000-8000-000000000002", amount: -25_000, categoryId: null, beneficiaryId: null, note: "" }]), /matched transfer can't be split/],
    // Rules
    ["a rule with a broad payee", (raw) => void (((raw.rules[0] as Json).match as Json).payee = "PAYMENT"), /too general/],
    ["a rule for a missing category", (raw) => void ((raw.rules[0] as Json).categoryId = "cat_00000000-0000-4000-8000-000000000000"), /rules\[0\]\.categoryId: refers to a category/],
    ["a rule whose category can't take its direction", (raw) => void ((raw.rules[0] as Json).categoryId = cat(raw, "salary").id), /money coming in/],
    ["an any-direction rule for a one-way category", (raw) => void Object.assign(raw.rules[0] as Json, { categoryId: cat(raw, "cash-withdrawal").id, match: { ...((raw.rules[0] as Json).match as Json), direction: "any" } }), /Make the rule for money in or money out only/],
    ["a rule for a missing account", (raw) => void Object.assign((raw.rules[0] as Json).match as Json, { accountId: "acct_00000000-0000-4000-8000-000000000000" }), /match\.accountId: refers to an account/],
    ["a rule for a missing person", (raw) => void ((raw.rules[0] as Json).beneficiaryId = "ben_00000000-0000-4000-8000-000000000000"), /rules\[0\]\.beneficiaryId/],
    ["a rule at version 0", (raw) => void ((raw.rules[0] as Json).version = 0), /version/],
    // Beneficiaries and budgets
    ["a country that isn't a code", (raw) => void ((raw.beneficiaries[0] as Json).country = "Ghana"), /two-letter country code/],
    ["an unknown kind of beneficiary", (raw) => void ((raw.beneficiaries[0] as Json).kind = "pet"), /kind/],
    ["a monthly amount for income", (raw) => void ((raw.budgets[0] as Json).categoryId = cat(raw, "salary").id), /monthly amounts are for spending/],
    ["a monthly amount of zero", (raw) => void ((raw.budgets[0] as Json).monthlyAmount = 0), /monthlyAmount/],
    ["a monthly amount with a bad month", (raw) => void ((raw.budgets[0] as Json).fromMonth = "2026-13"), /YYYY-MM/],
    ["a monthly amount recorded twice", (raw) => void raw.budgets.push({ ...(raw.budgets[0] as Json), id: "bud_00000000-0000-4000-8000-000000000001" }), /recorded twice/],
    ["a monthly amount for a missing category", (raw) => void ((raw.budgets[0] as Json).categoryId = "cat_00000000-0000-4000-8000-000000000000"), /budgets\[0\]\.categoryId: refers to a category/],
    ["categories that aren't a list", (raw) => void ((raw as Json).categories = {}), /categories/],
  ])("rejects %s", (_name, mutate, path) => {
    const raw = clone(v5);
    mutate(raw);
    reject(raw, path);
  });
});

describe("migrating version 4 to version 5", () => {
  const base = { schemaVersion: 4, createdAt: "2026-01-01T00:00:00.000Z" };
  const row = (treatment: unknown, amount: number) => ({ id: "txn_x", amount, createdAt: "2026-02-01T00:00:00.000Z", treatment });

  it("turns each owner treatment into an owner category, adds the built-ins and empty lists, and invents nothing", () => {
    const out = migrateV4ToV5({ ...base, transactions: [row("spending", -1), row(null, -1), row("income", 1), row("transfer", 1), row("savings-withdrawal", 1)] }) as Json & { transactions: Json[]; categories: { id: string; key: string }[] };
    const id = (key: string) => out.categories.find((c) => c.key === key)?.id;
    expect(out).toMatchObject({ schemaVersion: 5, rules: [], beneficiaries: [], budgets: [] });
    expect(out.transactions.map((t) => (t.category as Json | null)?.categoryId ?? null)).toEqual([id("general-spending"), null, id("other-income"), id("internal-transfer"), id("savings")]);
    expect(out.transactions[0]).toEqual({ id: "txn_x", amount: -1, createdAt: "2026-02-01T00:00:00.000Z", suggestion: null, splits: null, category: { categoryId: id("general-spending"), source: "owner", ruleId: null, beneficiaryId: null, note: "", evidence: "Chosen by you before categories were added", classifierVersion: null, at: "2026-02-01T00:00:00.000Z" } });
    expect(out.transactions.every((t) => !("treatment" in t))).toBe(true);
  });

  it("asks again about a version 4 choice that doesn't fit the row's direction, instead of refusing the file", () => {
    const out = migrateV4ToV5({ ...base, transactions: [row("refund", -1), row("loan-repayment", 1), row("cash-advance", 1), row("income", -5)] }) as Json & { transactions: Json[]; categories: { id: string; key: string }[] };
    const id = (key: string) => out.categories.find((c) => c.key === key)?.id;
    expect(out.transactions.map((t) => (t.category as Json).categoryId)).toEqual([id("unclassified"), id("internal-transfer"), id("unclassified"), id("unclassified")]);
    expect((out.transactions[0]?.category as Json).evidence).toBe('Chosen by you before categories were added, as "refund", which doesn\'t fit money going out: please check it');
    expect((out.transactions[1]?.category as Json).evidence).toMatch(/coming in/);
  });

  it("leaves malformed input for the validator to refuse", () => {
    expect(migrateV4ToV5({ ...base, transactions: "nope" })).toMatchObject({ transactions: "nope", schemaVersion: 5 });
    const odd = migrateV4ToV5({ schemaVersion: 4, transactions: [7, row("gift", -1)] }) as Json & { transactions: unknown[] };
    expect(odd.transactions[0]).toBe(7);
    expect((odd.transactions[1] as Json).category).toBe("gift");
    expect((migrateV4ToV5({ schemaVersion: 4 }) as Json & { categories: { createdAt: string }[] }).categories[0]?.createdAt).toBe("1970-01-01T00:00:00.000Z");
  });
});
