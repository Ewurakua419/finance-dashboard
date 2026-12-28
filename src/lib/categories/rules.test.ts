/**
 * "Remember for similar" (PRD §6.3, §6.5, test I-4A): rules preview what
 * they change, never overwrite the owner's choices, apply to history and
 * future separately, and can be edited, turned off and deleted. SYNTHETIC.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { Id } from "../ids";
import { classifyAll } from "../reconcile";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import {
  bestRule,
  compareRules,
  describeMatch,
  draftFromTransaction,
  previewRule,
  removeRule,
  ruleMatches,
  ruleProblem,
  saveRule,
  setCategory,
  setRuleEnabled,
  specificity,
  splitTransaction,
  updateRule,
  type RuleDraft,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const rows = (doc: WorkspaceDocument, description: string): Transaction[] => counted(doc).filter((x) => x.description === description);
const one = (doc: WorkspaceDocument, description: string): Transaction => rows(doc, description)[0] as Transaction;

async function household(): Promise<WorkspaceDocument> {
  return (
    await importFiles(freshDoc(), [
      file(
        "lloyds.csv",
        lloyds([
          { date: "2026-03-01", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" },
          { date: "2026-03-08", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" },
          { date: "2026-03-15", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" },
          { date: "2026-03-20", description: "SYNTHETIC KOFI MENSAH RENT", out: "700.00", type: "SO" },
          { date: "2026-03-22", description: "SYNTHETIC KOFI MENSAH", in: "20.00", type: "FPI" },
          { date: "2026-03-25", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" },
        ]),
      ),
    ])
  ).doc;
}

const draft = (doc: WorkspaceDocument, key: string, extra: Partial<RuleDraft> = {}): RuleDraft => ({ ...draftFromTransaction(one(doc, "SYNTHETIC KOFI MENSAH"), catId(doc, key)), ...extra });

describe("rule matching", () => {
  const t = { description: "DD SOUTH EAST WATER REF 1", typeCode: "DD", reference: "SYN REF", amount: -100, accountId: "acct_x" };
  const m = { payee: "SOUTH EAST WATER", direction: "out" as const, accountId: null, typeCode: null, reference: null };

  it("matches whole words only, with each narrowing", () => {
    expect(ruleMatches(m, t)).toBe(true);
    expect(ruleMatches({ ...m, payee: "EAST" }, t)).toBe(true);
    expect(ruleMatches({ ...m, payee: "EE" }, { ...t, description: "BANK FEES" })).toBe(false);
    expect(ruleMatches({ ...m, direction: "in" }, t)).toBe(false);
    expect(ruleMatches({ ...m, direction: "out" }, { ...t, amount: 100 })).toBe(false);
    expect(ruleMatches({ ...m, direction: "any" }, { ...t, amount: 100 })).toBe(true);
    expect(ruleMatches(m, { ...t, amount: 0 })).toBe(false);
    expect(ruleMatches({ ...m, accountId: "acct_y" as never }, t)).toBe(false);
    expect(ruleMatches({ ...m, typeCode: "dd" }, t)).toBe(true);
    expect(ruleMatches({ ...m, typeCode: "SO" }, t)).toBe(false);
    expect(ruleMatches({ ...m, reference: "syn ref" }, t)).toBe(true);
    expect(ruleMatches({ ...m, reference: "REF 1" }, t)).toBe(true);
    expect(ruleMatches({ ...m, reference: "OTHER" }, t)).toBe(false);
    expect(ruleMatches({ ...m, typeCode: "DD" }, { ...t, typeCode: null })).toBe(false);
    expect(ruleMatches({ ...m, reference: "SYN" }, { ...t, reference: null, description: "SOUTH EAST WATER" })).toBe(false);
  });

  it("ranks the most specific rule first, deterministically", () => {
    expect(specificity({ ...m, payee: "SOUTH EAST WATER" })).toBeGreaterThan(specificity({ ...m, payee: "WATER", accountId: "a" as never, typeCode: "DD", reference: "X" }));
    const base = { categoryId: "cat_a" as never, beneficiaryId: null, future: true, enabled: true, createdFrom: null, version: 1, createdAt: T0.toISOString() as never };
    const a = { ...base, id: "rule_a" as never, match: { ...m, payee: "WATER" }, updatedAt: "2026-01-01T00:00:00.000Z" as never };
    const b = { ...base, id: "rule_b" as never, match: { ...m, payee: "SOUTH EAST WATER" }, updatedAt: "2026-01-01T00:00:00.000Z" as never };
    const c = { ...base, id: "rule_c" as never, match: { ...m, payee: "WATER" }, updatedAt: "2026-02-01T00:00:00.000Z" as never };
    const d = { ...base, id: "rule_d" as never, match: { ...m, payee: "WATER" }, updatedAt: "2026-01-01T00:00:00.000Z" as never };
    expect(bestRule([a, b, c], t)).toBe(b);
    expect(bestRule([a, c], t)).toBe(c);
    expect([d, a].sort(compareRules)).toEqual([a, d]);
    expect(compareRules(a, a)).toBe(0);
    expect(bestRule([], t)).toBeNull();
    expect(describeMatch({ ...m, typeCode: "DD", reference: "REF" }, "SYNTHETIC Lloyds")).toBe('Money out with "SOUTH EAST WATER" in the description, on SYNTHETIC Lloyds, with type DD, mentioning "REF"');
    expect(describeMatch({ ...m, direction: "any" }, null)).toBe('Money in or out with "SOUTH EAST WATER" in the description');
    expect(describeMatch({ ...m, direction: "in" }, null)).toMatch(/^Money in with/);
  });
});

describe("rules (I-4A)", () => {
  it("previews exactly what it would change, and applies to history and future", async () => {
    let doc = await household();
    const first = one(doc, "SYNTHETIC KOFI MENSAH");
    // The owner's category for the row they are on is saved first, so it stands even if the rule is refused.
    doc = setKey(doc, [first.id], "family-support-ghana", later(1));
    const d = draft(doc, "family-support-ghana");
    expect(d).toMatchObject({ payee: "SYNTHETIC KOFI MENSAH", direction: "out", applyToHistory: true, future: true, createdFrom: first.id });
    const preview = previewRule(doc, d);
    // Four money-out rows match ("…RENT" too, as whole words); the money-in row doesn't.
    expect(preview.matched).toBe(5);
    expect(preview.alreadyThere).toBe(1);
    expect(preview.willChange).toHaveLength(4);
    expect(preview.totals).toEqual([{ currency: "GBP", moneyIn: 0, moneyOut: 85_000 }]);
    expect(preview.conflicts).toEqual([]);
    const saved = saveRule(doc, d, later(2));
    doc = expectValid(saved.doc);
    expect(saved.applied).toBe(4);
    expect(saved.rule).toMatchObject({ version: 1, enabled: true, future: true });
    const all = classifyAll(doc);
    for (const t of rows(doc, "SYNTHETIC KOFI MENSAH").filter((x) => x.amount < 0 && x.id !== first.id)) {
      expect(all.get(t.id)).toMatchObject({ status: "rule", basis: "rule", categoryId: catId(doc, "family-support-ghana") });
      expect(t.category?.evidence).toBe('Your rule: Money out with "SYNTHETIC KOFI MENSAH" in the description');
    }
    expect(all.get(first.id)?.status).toBe("accepted");
    // Future statements: the rule categorises new rows on import.
    const next = (await importFiles(doc, [file("april.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" }]))], later(3))).doc;
    const april = counted(next).find((t) => t.date === "2026-04-01");
    expect(april?.category).toMatchObject({ source: "rule", ruleId: saved.rule.id });
    expect(next.audit.some((a) => a.action === "rule.saved" && a.detail === "Rule saved; applied to 4 past transaction(s); used for future statements.")).toBe(true);
  });

  it("never overwrites the owner's own choice, a split or a matched transfer, and says why", async () => {
    let doc = await household();
    const [a, b, c] = rows(doc, "SYNTHETIC KOFI MENSAH") as [Transaction, Transaction, Transaction];
    doc = setKey(doc, [a.id], "gifts", later(1));
    doc = splitTransaction(doc, b.id, [{ amount: -2_000, categoryId: catId(doc, "gifts") }, { amount: -3_000, categoryId: null }], later(2));
    const preview = previewRule(doc, draft(doc, "family-support-ghana"));
    expect(preview.conflicts).toEqual([
      { id: a.id, reason: "owner" },
      { id: b.id, reason: "split" },
    ]);
    const { doc: ruled } = saveRule(doc, draft(doc, "family-support-ghana"), later(3));
    expect(ruled.transactions.find((t) => t.id === a.id)?.category?.categoryId).toBe(catId(doc, "gifts"));
    expect(ruled.transactions.find((t) => t.id === b.id)?.splits).toHaveLength(2);
    expect(ruled.transactions.find((t) => t.id === c.id)?.category?.source).toBe("rule");
    // A single exception after the rule: the owner's choice on one row wins and stays.
    const excepted = setKey(ruled, [c.id], "gifts", later(4));
    expect(classifyAll(excepted).get(c.id)).toMatchObject({ status: "accepted", categoryId: catId(doc, "gifts") });
    expect(previewRule(excepted, draft(excepted, "family-support-ghana"), excepted.rules[0]?.id ?? null).conflicts.map((x) => x.reason)).toEqual(["owner", "split", "owner"]);
  });

  it("does not touch a matched transfer", async () => {
    const doc = (
      await importFiles(freshDoc(), [
        file("card.csv", hsbcCard([{ date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" }])),
        file("lloyds.csv", lloyds([{ date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" }])),
      ])
    ).doc;
    expect(doc.links).toHaveLength(1);
    const debit = one(doc, "HSBC CREDIT CARD");
    const d: RuleDraft = { ...draftFromTransaction(debit, catId(doc, "general-spending")), payee: "HSBC CREDIT CARD" };
    expect(previewRule(doc, d).conflicts).toEqual([{ id: debit.id, reason: "matched" }]);
    const saved = saveRule(doc, d, later(1));
    expect(saved.applied).toBe(0);
    expect(saved.doc.links).toHaveLength(1);
  });

  it("the most specific rule wins; a general rule doesn't take rows from it", async () => {
    let doc = await household();
    doc = saveRule(doc, draft(doc, "family-support-ghana"), later(1)).doc;
    const rent: RuleDraft = { ...draft(doc, "rent"), payee: "SYNTHETIC KOFI MENSAH RENT" };
    const p = previewRule(doc, rent);
    expect(p.willChange).toEqual([one(doc, "SYNTHETIC KOFI MENSAH RENT").id]);
    doc = saveRule(doc, rent, later(2)).doc;
    expect(classifyAll(doc).get(one(doc, "SYNTHETIC KOFI MENSAH RENT").id)?.categoryId).toBe(catId(doc, "rent"));
    // Re-previewing the general rule now reports the rent row as covered by a more specific rule.
    const general = doc.rules.find((r) => r.match.payee === "SYNTHETIC KOFI MENSAH");
    expect(previewRule(doc, { ...draft(doc, "family-support-ghana"), applyToHistory: true }, general?.id ?? null).conflicts).toEqual([{ id: one(doc, "SYNTHETIC KOFI MENSAH RENT").id, reason: "other-rule" }]);
  });

  it("refuses broad, empty, duplicate or wrong-way rules in plain English", async () => {
    const doc = await household();
    const ok = draft(doc, "family-support-ghana");
    expect(ruleProblem(doc, ok)).toBeNull();
    expect(ruleProblem(doc, { ...ok, payee: "" })).toMatch(/at least one word/);
    expect(ruleProblem(doc, { ...ok, payee: "PAYMENT TO" })).toMatch(/too general/);
    expect(ruleProblem(doc, { ...ok, payee: "EE" })).toMatch(/short, so the rule must also say money in or out and which account/);
    const account = doc.accounts[0]?.id ?? null;
    expect(ruleProblem(doc, { ...ok, payee: "EE", accountId: account })).toBeNull();
    expect(ruleProblem(doc, { ...ok, payee: "A B C D E F G H I" })).toMatch(/at most 8 words/);
    expect(ruleProblem(doc, { ...ok, direction: "any", categoryId: catId(doc, "salary") })).toMatch(/money coming in.*Make the rule for money in or money out only/);
    expect(ruleProblem(doc, { ...ok, direction: "out", categoryId: catId(doc, "salary") })).toMatch(/money coming in/);
    expect(ruleProblem(doc, { ...ok, applyToHistory: false, future: false })).toMatch(/past transactions, future statements, or both/);
    expect(ruleProblem(doc, { ...ok, accountId: "acct_00000000-0000-4000-8000-000000000000" as Id<"account"> })).toMatch(/no longer/);
    expect(ruleProblem(doc, { ...ok, typeCode: "X".repeat(81) })).toMatch(/80 characters/);
    expect(ruleProblem(doc, { ...ok, beneficiaryId: "ben_00000000-0000-4000-8000-000000000000" as Id<"beneficiary"> })).toMatch(/no longer/);
    const saved = saveRule(doc, ok, later(1)).doc;
    expect(ruleProblem(saved, { ...ok, payee: "synthetic  kofi mensah" })).toMatch(/already have a rule/);
    expect(() => saveRule(saved, ok)).toThrow(/already have a rule/);
    expect(() => saveRule(doc, { ...ok, createdFrom: "txn_00000000-0000-4000-8000-000000000000" as Id<"transaction"> })).toThrow(/no longer/);
    expect(() => ruleProblem(null as never, ok)).toThrow(TypeError);
  });

  it("future-only rules leave past rows alone; history-only rules aren't used for new statements", async () => {
    let doc = await household();
    const futureOnly = saveRule(doc, { ...draft(doc, "family-support-ghana"), applyToHistory: false }, later(1));
    expect(futureOnly.applied).toBe(0);
    expect(futureOnly.doc.transactions.every((t) => t.category?.source !== "rule")).toBe(true);
    doc = saveRule(doc, { ...draft(doc, "family-support-ghana"), future: false }, later(1)).doc;
    const next = (await importFiles(doc, [file("april.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" }]))], later(2))).doc;
    expect(counted(next).find((t) => t.date === "2026-04-01")?.category).toBeNull();
  });

  it("editing a rule re-checks its rows; turning it off stops future use; deleting keeps or reverts", async () => {
    let doc = await household();
    const saved = saveRule(doc, draft(doc, "family-support-ghana"), later(1));
    doc = saved.doc;
    const id = saved.rule.id;
    // Narrow it to standing orders: the four FPO rows go back to automatic, the rent SO row follows the edit.
    const edited = updateRule(doc, id, { ...draft(doc, "gifts"), typeCode: "so", applyToHistory: false }, later(2));
    expect(edited.reverted).toBe(4);
    expect(edited.rule).toMatchObject({ version: 2, match: { typeCode: "SO" } });
    doc = expectValid(edited.doc);
    expect(one(doc, "SYNTHETIC KOFI MENSAH RENT").category).toMatchObject({ source: "rule", categoryId: catId(doc, "gifts") });
    expect(rows(doc, "SYNTHETIC KOFI MENSAH").filter((t) => t.category?.source === "rule")).toEqual([]);
    // Widen it again with "apply to past": the FPO rows follow.
    const widened = updateRule(doc, id, { ...draft(doc, "gifts"), applyToHistory: true }, later(3));
    expect(widened.applied).toBe(4);
    doc = widened.doc;
    expect(() => updateRule(doc, "rule_00000000-0000-4000-8000-000000000000" as Id<"rule">, draft(doc, "gifts"))).toThrow(/no longer/);

    const off = setRuleEnabled(doc, id, false, later(4));
    expect(off.rules[0]?.enabled).toBe(false);
    expect(setRuleEnabled(off, id, false)).toBe(off);
    const imported = (await importFiles(off, [file("april.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC KOFI MENSAH", out: "50.00", type: "FPO" }]))], later(5))).doc;
    expect(counted(imported).find((t) => t.date === "2026-04-01")?.category).toBeNull();
    expect(setRuleEnabled(off, id, true, later(6)).rules[0]?.enabled).toBe(true);
    expect(() => setRuleEnabled(doc, "rule_00000000-0000-4000-8000-000000000000" as Id<"rule">, true)).toThrow(/no longer/);

    const kept = removeRule(doc, id, "keep", later(7));
    expect(kept.affected).toBe(5);
    expectValid(kept.doc);
    expect(kept.doc.rules).toEqual([]);
    expect(rows(kept.doc, "SYNTHETIC KOFI MENSAH").filter((t) => t.amount < 0).every((t) => t.category?.source === "rule" && t.category.ruleId === null)).toBe(true);
    const reverted = removeRule(doc, id, "revert", later(7));
    expect(reverted.affected).toBe(5);
    expect(counted(reverted.doc).every((t) => t.category === null)).toBe(true);
    expect(() => removeRule(doc, "rule_00000000-0000-4000-8000-000000000000" as Id<"rule">, "keep")).toThrow(/no longer/);
  });

  it("reverting falls back to another matching rule", async () => {
    let doc = await household();
    const general = saveRule(doc, draft(doc, "family-support-ghana"), later(1));
    doc = general.doc;
    const specific = saveRule(doc, { ...draft(doc, "rent"), payee: "SYNTHETIC KOFI MENSAH RENT" }, later(2));
    doc = removeRule(specific.doc, specific.rule.id, "revert", later(3)).doc;
    expect(one(doc, "SYNTHETIC KOFI MENSAH RENT").category).toMatchObject({ source: "rule", ruleId: general.rule.id });
  });

  it("a rule for a spending category undoes a match it contradicts", async () => {
    const doc = (
      await importFiles(freshDoc(), [
        file("card.csv", hsbcCard([{ date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" }])),
        file("lloyds.csv", lloyds([{ date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" }])),
      ])
    ).doc;
    // An owner choice is what undoes it (rules don't touch matched rows); a later rule then applies.
    const debit = one(doc, "HSBC CREDIT CARD");
    const spent = setCategory(doc, [debit.id], { categoryId: catId(doc, "general-spending") }, later(1));
    expect(spent.links).toEqual([]);
  });
});
