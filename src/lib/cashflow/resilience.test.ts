/**
 * PRD §8.4–§8.6: regular payments, normal / irregular / exceptional spending,
 * and essential spending cover. SYNTHETIC data only (fake 9999xxxx numbers).
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, setKey, T0 } from "../../../tests/support/ledger";
import { monthlyStatements, ordinaryMonth } from "../../../tests/synthetic/cashflow";
import { hsbcCard, lloyds, savings, templateStatement, type Row, type StatementSpec } from "../../../tests/synthetic/household";
import { editCategory } from "../categories";
import type { Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { addEarmark, removeEarmark } from "../holdings/earmarks";
import { saveFxRate } from "../reconcile/fx";
import { reconcileStatements } from "../reconcile/statements";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  completeMonths,
  decideSeries,
  draftOf,
  essentialCover,
  flowParts,
  forgetSeries,
  mergeIntoSeries,
  nextDate,
  regularPayments,
  removeTagRule,
  rhythm,
  saveTagRule,
  setChangeThreshold,
  setCoverAccount,
  setEssentialMonthly,
  setSpendingType,
  spendingPatterns,
  typeSpending,
  updateSeries,
  upcoming,
  type SeriesView,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const ids = (doc: WorkspaceDocument, description: string): Id<"transaction">[] => counted(doc).filter((t) => t.description === description).map((t) => t.id);
const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];

/** Six months of an ordinary household, all statements reconciled. */
async function household(extra: (month: string, i: number) => readonly Row[] = () => [], opening = "500.00"): Promise<WorkspaceDocument> {
  const statements = monthlyStatements(lloyds, MONTHS.map((m, i) => ordinaryMonth(m, extra(m, i))), opening);
  let doc = (await importFiles(freshDoc(), statements.map((s, i) => file(`m${i}.csv`, s)))).doc;
  doc = setKey(doc, ids(doc, "SYNTHETIC EMPLOYER LTD SALARY"), "salary");
  doc = setKey(doc, ids(doc, "SYNTHETIC ISA PROVIDER"), "investment-contribution");
  doc = setKey(doc, ids(doc, "SYNTHETIC MORTGAGE CO"), "mortgage-payment");
  return expectValid(doc);
}

function series(doc: WorkspaceDocument, asOf = "2026-06-30", threshold = 10): SeriesView[] {
  return regularPayments(doc, flowParts(doc), { asOf: asOf as never, changeThresholdPercent: threshold, reconciliations: reconcileStatements(doc), categoryName: (id) => doc.categories.find((c) => c.id === id)?.name ?? null });
}

const byName = (list: readonly SeriesView[], name: string) => {
  const s = list.find((x) => x.name === name || x.payeeKey === name);
  if (!s) throw new Error(`no series ${name}: ${list.map((x) => x.name).join(", ")}`);
  return s;
};

describe("rhythm and dates", () => {
  it("recognises each frequency from the gaps, and four-weekly only when exact", () => {
    const d = (list: string[]) => list as never[];
    expect(rhythm(d(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]))).toEqual({ frequency: "weekly", fit: 1 });
    expect(rhythm(d(["2026-01-01", "2026-01-15", "2026-01-29"]))?.frequency).toBe("fortnightly");
    expect(rhythm(d(["2026-01-01", "2026-01-29", "2026-02-26", "2026-03-26"]))?.frequency).toBe("four-weekly");
    expect(rhythm(d(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]))?.frequency).toBe("monthly");
    expect(rhythm(d(["2026-01-15", "2026-04-15", "2026-07-15"]))?.frequency).toBe("quarterly");
    expect(rhythm(d(["2025-03-01", "2026-03-02"]))?.frequency).toBe("yearly");
    expect(rhythm(d(["2026-01-01", "2026-01-04", "2026-03-20"]))).toBeNull();
    expect(rhythm(d(["2026-01-01"]))).toBeNull();
    expect(nextDate("2026-01-31" as never, "monthly")).toBe("2026-02-28");
    expect(nextDate("2026-01-01" as never, "quarterly")).toBe("2026-04-01");
    expect(nextDate("2026-01-01" as never, "yearly")).toBe("2027-01-01");
    expect(nextDate("2026-01-01" as never, "fortnightly")).toBe("2026-01-15");
    expect(nextDate("2026-01-01" as never, "four-weekly")).toBe("2026-01-29");
    expect(nextDate("2026-01-01" as never, "weekly")).toBe("2026-01-08");
  });
});

describe("regular payments (§8.4)", () => {
  it("detects monthly salary, mortgage, groceries, streaming and investing, with typical amount, next date and yearly cost", async () => {
    const doc = await household();
    const list = series(doc);
    const salary = byName(list, "SYNTHETIC EMPLOYER LTD SALARY");
    expect(salary).toMatchObject({ status: "detected", direction: "in", frequency: "monthly", frequencySource: "detected", typical: 300_000, annualised: 3_600_000, expectedNext: "2026-07-25", flags: [], category: "Salary and wages" });
    expect(salary.occurrences).toHaveLength(6);
    expect(byName(list, "NETFLIX COM")).toMatchObject({ frequency: "monthly", typical: 1_099, annualised: 13_188 });
    expect(byName(list, "SYNTHETIC MORTGAGE CO").category).toBe("Mortgage payment (not split)");
    expect(list.every((s) => s.status === "detected")).toBe(true);
    // The next dates are beyond the statements: unknown, not missed.
    expect(salary.notes).toContain("Next date not covered by your statements yet: unknown, not missed");
  });

  it("flags a changed amount above the owner's threshold, and not below it", async () => {
    const doc = await household((m) => (m === "2026-06" ? [{ date: "2026-06-06", description: "SYNTHETIC GYM", out: "45.00", type: "DD" }] : [{ date: `${m}-06`, description: "SYNTHETIC GYM", out: "40.00", type: "DD" }]));
    expect(byName(series(doc), "SYNTHETIC GYM")).toMatchObject({ flags: ["changed"], previousAmount: 4_000, typical: 4_000 });
    expect(byName(series(doc, "2026-06-30", 20), "SYNTHETIC GYM").flags).toEqual([]);
  });

  it("treats a variable bill as changed only when outside its usual range", async () => {
    const amounts = ["60.00", "75.00", "55.00", "80.00", "70.00", "66.00"];
    const doc = await household((m, i) => [{ date: `${m}-12`, description: "SYNTHETIC WATER CO", out: amounts[i] as string, type: "DD" }]);
    const water = byName(series(doc), "SYNTHETIC WATER CO");
    expect(water).toMatchObject({ variable: true, flags: [], low: 5_500, high: 8_000 });
  });

  it("says a payment is missing only when the statements cover the date it was due, and possibly ended after two", async () => {
    const doc = await household((m, i) => (i < 4 ? [{ date: `${m}-08`, description: "SYNTHETIC MAGAZINE", out: "5.00", type: "DD" }] : []));
    const mag = byName(series(doc), "SYNTHETIC MAGAZINE");
    expect(mag.flags).toEqual(["possibly-ended"]);
    expect(mag.coveredTo).toBe("2026-06-30");
    const short = await household((m, i) => (i < 5 ? [{ date: `${m}-08`, description: "SYNTHETIC MAGAZINE", out: "5.00", type: "DD" }] : []));
    expect(byName(series(short), "SYNTHETIC MAGAZINE").flags).toEqual(["missing"]);
  });

  it("marks a recently started series as new", async () => {
    const doc = await household((m, i) => (i >= 3 ? [{ date: `${m}-20`, description: "SYNTHETIC STREAMING PLUS", out: "8.99", type: "DD" }] : []));
    expect(byName(series(doc), "SYNTHETIC STREAMING PLUS").flags).toEqual(["new"]);
  });

  it("tells two subscriptions from one payee apart by amount", async () => {
    const doc = await household((m) => [
      { date: `${m}-02`, description: "SYNTHETIC APP STORE", out: "0.99", type: "DEB" },
      { date: `${m}-17`, description: "SYNTHETIC APP STORE", out: "9.99", type: "DEB" },
    ]);
    const apps = series(doc).filter((s) => s.payeeKey === "SYNTHETIC APP STORE");
    expect(apps.map((s) => [s.typical, s.amountMin, s.amountMax, s.frequency])).toEqual(
      expect.arrayContaining([
        [99, 99, 99, "monthly"],
        [999, 999, 999, "monthly"],
      ]),
    );
  });

  it("never counts card repayments or transfers between the household's accounts as regular payments", async () => {
    const months = MONTHS.slice(0, 4);
    const statements = monthlyStatements(lloyds, months.map((m) => ({ month: m, rows: [{ date: `${m}-20`, description: "HSBC CREDIT CARD 4321", out: "100.00", type: "DD" }] })), "1000.00");
    const card = monthlyStatements(hsbcCard, months.map((m) => ({ month: m, rows: [{ date: `${m}-21`, description: "PAYMENT RECEIVED - THANK YOU", in: "100.00" }, { date: `${m}-05`, description: "SYNTHETIC CAFE", out: "100.00" }] })), "0.00", true);
    const doc = (await importFiles(freshDoc(), [...statements, ...card].map((s, i) => file(`s${i}.csv`, s)))).doc;
    const list = series(doc);
    expect(list.map((s) => s.payeeKey)).toEqual(["SYNTHETIC CAFE"]);
  });

  it("follows the owner's decisions: confirm with a name and frequency, merge a renamed payee, stop, mark one-off, forget", async () => {
    let doc = await household((m, i) => [{ date: `${m}-09`, description: i < 3 ? "SYNTHETIC COUNCIL" : "SYNTHETIC BOROUGH COUNCIL", out: "150.00", type: "DD" }]);
    const detected = series(doc).filter((s) => s.payeeKey.includes("COUNCIL"));
    expect(detected).toHaveLength(2);
    const first = detected.find((s) => s.payeeKey === "SYNTHETIC COUNCIL") as SeriesView;
    const saved = decideSeries(doc, { ...draftOf(first), name: "Council tax", essential: true }, "confirmed", T0);
    doc = expectValid(saved.doc);
    doc = expectValid(mergeIntoSeries(doc, saved.series.id, "SYNTHETIC BOROUGH COUNCIL", T0));
    let council = byName(series(doc), "Council tax");
    expect(council).toMatchObject({ status: "confirmed", essential: true, mergedKeys: ["SYNTHETIC BOROUGH COUNCIL"] });
    expect(council.occurrences).toHaveLength(6);
    expect(series(doc).filter((s) => s.payeeKey.includes("COUNCIL"))).toHaveLength(1);
    // The owner's own frequency wins over the detected one.
    doc = updateSeries(doc, saved.series.id, { ...draftOf(council), frequency: "quarterly" }, "confirmed", T0);
    council = byName(series(doc), "Council tax");
    expect(council).toMatchObject({ frequency: "quarterly", frequencySource: "yours" });
    doc = updateSeries(doc, saved.series.id, draftOf(council), "stopped", T0);
    expect(byName(series(doc), "Council tax")).toMatchObject({ status: "stopped", flags: [] });
    expect(() => decideSeries(doc, { ...draftOf(council), name: "Again" }, "confirmed", T0)).toThrow('already in "Council tax"');
    doc = forgetSeries(doc, saved.series.id, T0);
    expect(series(doc).filter((s) => s.payeeKey.includes("COUNCIL")).every((s) => s.status === "detected")).toBe(true);
    expect(doc.audit.at(-1)?.action).toBe("recurring.removed");
  });

  it("refuses names with long numbers, bad payee words, upside-down amount ranges and unknown accounts", async () => {
    const doc = await household();
    const base = draftOf(byName(series(doc), "NETFLIX COM"));
    expect(() => decideSeries(doc, { ...base, name: "  " }, "confirmed", T0)).toThrow(ChangeError);
    expect(() => decideSeries(doc, { ...base, name: "Card 12345678" }, "confirmed", T0)).toThrow("account or phone numbers");
    expect(() => decideSeries(doc, { ...base, name: "x".repeat(81) }, "confirmed", T0)).toThrow("80 characters");
    expect(() => decideSeries(doc, { ...base, payeeKey: "netflix" }, "confirmed", T0)).toThrow("payee words");
    expect(() => decideSeries(doc, { ...base, amountMin: 500, amountMax: 100 }, "confirmed", T0)).toThrow("smallest amount");
    expect(() => decideSeries(doc, { ...base, accountId: "acct_00000000-0000-4000-8000-000000000000" as never }, "confirmed", T0)).toThrow("no longer exists");
    expect(() => decideSeries(doc, { ...base, mergedKeys: ["NETFLIX COM"] }, "confirmed", T0)).toThrow("once");
    expect(() => updateSeries(doc, "rec_00000000-0000-4000-8000-000000000000" as never, base, "confirmed", T0)).toThrow("no longer exists");
    expect(() => forgetSeries(doc, "rec_00000000-0000-4000-8000-000000000000" as never, T0)).toThrow("no longer exists");
    expect(() => mergeIntoSeries(doc, "rec_00000000-0000-4000-8000-000000000000" as never, "X", T0)).toThrow("no longer exists");
    const oneOff = decideSeries(doc, base, "one-off", T0);
    expect(oneOff.doc.audit.at(-1)?.detail).toBe("A regular payment marked one-off.");
    expect(decideSeries(doc, base, "stopped", T0).doc.audit.at(-1)?.detail).toBe("A regular payment no longer monitored.");
  });

  it("lists expected dates ahead as estimates, separately from actuals", async () => {
    const doc = await household();
    const ahead = upcoming(series(doc), "2026-07-01" as never, "2026-08-31" as never);
    const salary = ahead.filter((u) => u.name === "SYNTHETIC EMPLOYER LTD SALARY");
    expect(salary.map((u) => u.date)).toEqual(["2026-07-25", "2026-08-25"]);
    expect(salary[0]).toMatchObject({ direction: "in", amount: 300_000 });
    expect(ahead.map((u) => u.date)).toEqual([...ahead.map((u) => u.date)].sort());
  });
});

describe("normal, predictable irregular and exceptional spending (§8.5)", () => {
  async function withTags(): Promise<WorkspaceDocument> {
    let doc = await household((m, i) => [
      ...(i === 0 ? [{ date: `${m}-14`, description: "SYNTHETIC HOME INSURANCE", out: "240.00", type: "DD" }] : []),
      ...(i === 5 ? [{ date: `${m}-18`, description: "SYNTHETIC SOFA SHOP", out: "1500.00", type: "DEB" }] : []),
    ]);
    doc = setKey(doc, ids(doc, "SYNTHETIC SOFA SHOP"), "home-goods");
    doc = setKey(doc, ids(doc, "SYNTHETIC HOME INSURANCE"), "insurance");
    doc = setSpendingType(doc, ids(doc, "SYNTHETIC SOFA SHOP"), "exceptional", T0);
    doc = saveTagRule(doc, "SYNTHETIC HOME INSURANCE", "out", "irregular", T0).doc;
    return expectValid(doc);
  }

  it("types spending by the owner's tag, a payee tag, regular payments and history, never inferring exceptional", async () => {
    const doc = await withTags();
    const parts = flowParts(doc);
    const months = completeMonths(doc, "2026-06-30" as never, 6, reconcileStatements(doc), null);
    expect(months).toHaveLength(6);
    const typed = typeSpending(doc, parts, series(doc), months);
    const of = (d: string) => typed.filter((x) => x.part.transaction.description === d).map((x) => [x.type, x.source]);
    expect(of("SYNTHETIC SOFA SHOP")).toEqual([["exceptional", "yours"]]);
    expect(of("SYNTHETIC HOME INSURANCE")).toEqual([["irregular", "your-rule"]]);
    expect(of("TESCO STORES 9999")[0]).toEqual(["routine", "regular-payment"]);
    expect(typed.some((x) => x.type === "exceptional" && x.source !== "yours")).toBe(false);
    // Removing the tags puts them back to what the app can tell.
    let back = setSpendingType(doc, ids(doc, "SYNTHETIC SOFA SHOP"), null, T0);
    back = removeTagRule(back, doc.spendingTypeRules[0]?.id as never, T0);
    const again = typeSpending(back, flowParts(back), series(back), months);
    expect(again.find((x) => x.part.transaction.description === "SYNTHETIC SOFA SHOP")?.type).toBe("undecided");
  });

  it("gives normal monthly spending by the owner's chosen months and method, with actual totals that still add up", async () => {
    const doc = await withTags();
    const parts = flowParts(doc);
    const options = { range: { from: "2026-01-01", to: "2026-06-30" } as never, reconciliations: reconcileStatements(doc) };
    const [median] = spendingPatterns(doc, parts, series(doc), { ...options, method: "median", windowMonths: 6 });
    // Each month: groceries 400 + streaming 10.99 (the mortgage isn't spending here: its split isn't known).
    expect(median?.normal).toMatchObject({ amount: 41_099, insufficient: false, shortWindow: false, exceptionalExcluded: 150_000, irregularExcluded: 24_000 });
    expect(median?.normal.months).toEqual(MONTHS);
    expect(median?.actual).toEqual({ routine: 6 * 41_099, irregular: 24_000, exceptional: 150_000, undecided: 0, total: 6 * 41_099 + 24_000 + 150_000 });
    expect(median?.items.map((x) => x.part.transaction.description)).toEqual(["SYNTHETIC SOFA SHOP", "SYNTHETIC HOME INSURANCE"]);
    // Fewer than 12 complete months: no history allowance, and nothing yearly detected either.
    expect(median?.allowance).toMatchObject({ monthly: null, basis: "none" });
    expect(median?.normalIncome).toBe(300_000);
    expect(median?.normalRequiredDebt).toBe(90_000);
    expect(median?.normalisedCapacity).toBe(300_000 - 41_099 - 90_000);
    const [mean] = spendingPatterns(doc, parts, series(doc), { ...options, method: "mean", windowMonths: 3 });
    expect(mean?.normal).toMatchObject({ method: "mean", windowMonths: 3, amount: 41_099, months: ["2026-04", "2026-05", "2026-06"] });
  });

  it("says when there are too few complete months instead of guessing", async () => {
    const statements = monthlyStatements(lloyds, [ordinaryMonth("2026-05"), ordinaryMonth("2026-06")], "100.00");
    const doc = (await importFiles(freshDoc(), statements.map((s, i) => file(`m${i}.csv`, s)))).doc;
    const [r] = spendingPatterns(doc, flowParts(doc), [], { range: { from: "2026-05-01", to: "2026-06-30" } as never, method: "median", windowMonths: 12, reconciliations: reconcileStatements(doc) });
    expect(r?.normal).toMatchObject({ insufficient: true, shortWindow: true, amount: null });
    expect(r?.normalisedCapacity).toBeNull();
  });

  it("spreads a yearly bill over 12 months for planning only, from a full year of statements", async () => {
    const year = ["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", ...MONTHS];
    const statements = monthlyStatements(lloyds, year.map((m, i) => ordinaryMonth(m, i === 0 ? [{ date: `${m}-14`, description: "SYNTHETIC HOME INSURANCE", out: "1200.00", type: "DD" }] : [])), "100.00");
    let doc = (await importFiles(freshDoc(), statements.map((s, i) => file(`m${i}.csv`, s)))).doc;
    doc = saveTagRule(doc, "SYNTHETIC HOME INSURANCE", "out", "irregular", T0).doc;
    const [r] = spendingPatterns(doc, flowParts(doc), series(doc), { range: { from: "2026-06-01", to: "2026-06-30" } as never, method: "median", windowMonths: 12, reconciliations: reconcileStatements(doc) });
    expect(r?.allowance).toMatchObject({ monthly: 10_000, basis: "12-months-history" });
    // The actual June figure is untouched by the allowance.
    expect(r?.actual.irregular).toBe(0);
  });

  it("uses detected yearly payments for the allowance when there isn't a full year of statements", async () => {
    const doc = await household();
    const yearly = { status: "confirmed", currency: "GBP", direction: "out", frequency: "yearly", annualised: 60_000, occurrences: [] } as unknown as SeriesView;
    const [r] = spendingPatterns(doc, flowParts(doc), [yearly], { range: { from: "2026-06-01", to: "2026-06-30" } as never, method: "median", windowMonths: 3, reconciliations: reconcileStatements(doc) });
    expect(r?.allowance).toMatchObject({ monthly: 5_000, basis: "regular-payments" });
    expect(r?.allowance.note).toContain("only 6 complete months");
  });

  it("refuses tags for missing rows and payees without words", async () => {
    const doc = await household();
    expect(() => setSpendingType(doc, ["txn_00000000-0000-4000-8000-000000000000" as never], "routine", T0)).toThrow("no longer exist");
    expect(() => setSpendingType(doc, [], "routine", T0)).toThrow("at least one");
    expect(() => saveTagRule(doc, "12345", "out", "routine", T0)).toThrow("no payee words");
    expect(() => removeTagRule(doc, "tag_00000000-0000-4000-8000-000000000000" as never, T0)).toThrow("no longer exists");
    // A second tag for the same payee replaces the first.
    let d = saveTagRule(doc, "NETFLIX.COM", "out", "routine", T0).doc;
    d = saveTagRule(d, "NETFLIX.COM", "out", "irregular", T0).doc;
    expect(d.spendingTypeRules).toEqual([expect.objectContaining({ payeeKey: "NETFLIX COM", type: "irregular" })]);
    expectValid(d);
  });
});

describe("essential spending cover (§8.6)", () => {
  async function covered(): Promise<WorkspaceDocument> {
    let doc = await household(() => [], "5000.00");
    const saver = monthlyStatements(savings, MONTHS.map((m) => ({ month: m, rows: [{ date: `${m}-28`, description: "SYNTHETIC INTEREST", in: "1.00" }] })), "6000.00");
    doc = (await importFiles(doc, saver.map((s, i) => file(`sv${i}.csv`, s)))).doc;
    doc = editCategory(doc, catId(doc, "groceries"), { essential: "essential" }, T0);
    return expectValid(doc);
  }
  const options = (doc: WorkspaceDocument) => ({ reconciliations: reconcileStatements(doc), method: "median" as const, windowMonths: 6 as const, asOf: "2026-06-30" as never, stress: null });

  it("divides confirmed current and savings balances by essential spending plus required debt, and shows every part", async () => {
    const doc = await covered();
    const cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    // Current: 5,000 + 6 × (3,000 − 1,610.99) = 13,334.06; savings 6,006.
    expect(cover.gross).toBe(1_333_406 + 600_600);
    expect(cover.accounts.filter((a) => a.included).map((a) => a.account.type).sort()).toEqual(["current", "savings"]);
    expect(cover.asOf).toBe("2026-06-30");
    // Essential: groceries 400 a month + mortgage 900 (required, split unknown).
    expect(cover.denominator).toMatchObject({ source: "history", essentialSpending: 40_000, requiredDebt: 90_000, irregularAllowance: 0, commitments: 0, amount: 130_000, categories: ["Groceries"] });
    expect(cover.months).toBe("14.9");
    expect(cover.reason).toBeNull();
  });

  it("deducts reserves once, leaves out accounts the owner marks unavailable, and uses the owner's monthly amount when given", async () => {
    let doc = await covered();
    const saver = doc.accounts.find((a) => a.type === "savings");
    if (!saver) throw new Error("no saver");
    doc = addEarmark(doc, { accountId: null, currency: "GBP", amount: 334_006, purpose: "Holiday fund", kind: "reserve", from: "2026-01-01" as never, until: null }, T0).doc;
    let cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    expect(cover.reserves).toBe(334_006);
    expect(cover.eligible).toBe(1_600_000);
    doc = setCoverAccount(doc, saver.id, false, T0);
    cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    expect(cover.accounts.find((a) => a.account.id === saver.id)).toMatchObject({ included: false, reason: "You marked it as not available now" });
    doc = setEssentialMonthly(doc, { currency: "GBP", amount: 200_000 }, T0);
    cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    expect(cover.denominator).toMatchObject({ source: "yours", amount: 200_000 });
    expect(cover.months).toBe("5.0");
    doc = setCoverAccount(doc, saver.id, true, T0);
    doc = removeEarmark(doc, doc.earmarks[0]?.id as never, T0);
    doc = setEssentialMonthly(doc, null, T0);
    expectValid(doc);
    expect(doc.cashflow).toEqual({ changeThresholdPercent: 10, coverExcludedAccountIds: [], essentialMonthly: null });
    expect(doc.earmarks).toEqual([]);
  });

  it("is not available — with the reason — when nothing is marked essential, history is short, or no balance is confirmed", async () => {
    const plain = await household();
    expect(essentialCover(plain, flowParts(plain), [], options(plain)).reason).toContain("mark which categories are essential");
    const doc = await covered();
    const short = essentialCover(doc, flowParts(doc), [], { ...options(doc), asOf: "2026-02-28" as never });
    expect(short.reason).toContain("at least 3 complete months");
    expect(short.months).toBeNull();
    const noBalances = (await importFiles(freshDoc(), [file("l.csv", lloyds([{ date: "2026-03-01", description: "TESCO STORES 9999", out: "10.00", type: "DEB" }]))])).doc;
    const nb = essentialCover(editCategory(noBalances, catId(noBalances, "groceries"), { essential: "essential" }, T0), [], [], options(noBalances));
    expect(nb.accounts[0]).toMatchObject({ included: false, reason: "No statement with a closing balance" });
  });

  it("never counts cards, loans or investments, or a balance whose statement doesn't reconcile, and converts only at the owner's rate", async () => {
    let doc = await covered();
    doc = (await importFiles(doc, [file("card.csv", hsbcCard([{ date: "2026-06-03", description: "SYNTHETIC SHOP", out: "50.00" }], { start: "2026-06-01", end: "2026-06-30", opening: "0.00", closing: "50.00", totalIn: "0.00", totalOut: "50.00" }))])).doc;
    doc = (await importFiles(doc, [file("eur.csv", lloyds([{ date: "2026-06-03", description: "SYNTHETIC EURO SHOP", out: "10.00" }], { number: "99990005", nickname: "SYNTHETIC euro", currency: "EUR", start: "2026-06-01", end: "2026-06-30", opening: "1010.00", closing: "1000.00", totalIn: "0.00", totalOut: "10.00" }))])).doc;
    doc = (await importFiles(doc, [file("bad.csv", lloyds([{ date: "2026-06-03", description: "SYNTHETIC X", out: "10.00" }], { number: "99990008", nickname: "SYNTHETIC wrong", start: "2026-06-01", end: "2026-06-30", opening: "100.00", closing: "500.00", totalIn: "0.00", totalOut: "10.00" }))])).doc;
    let cover = essentialCover(doc, flowParts(doc), [], options(doc));
    const why = (nick: string) => cover.accounts.find((a) => a.account.nickname === nick)?.reason;
    expect(why("SYNTHETIC HSBC credit card")).toBe("Borrowing, not cash");
    expect(why("SYNTHETIC euro")).toBe("No exchange rate from EUR to GBP");
    expect(why("SYNTHETIC wrong")).toBe("Balance not confirmed: its statement needs reconciliation");
    doc = saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.86", date: "", note: "" }, T0).doc;
    cover = essentialCover(doc, flowParts(doc), [], options(doc));
    expect(cover.accounts.find((a) => a.account.nickname === "SYNTHETIC euro")).toMatchObject({ included: true, converted: 86_000 });
  });

  it("runs a labelled stress test: lower income and higher essentials", async () => {
    const doc = await covered();
    const cover = essentialCover(doc, flowParts(doc), series(doc), { ...options(doc), stress: { incomeDropPercent: 100, essentialRisePercent: 10 } });
    expect(cover.stress).toMatchObject({ monthlyEssential: 143_000, monthlyIncome: 0, monthsWithoutIncome: "13.5", monthsWithReducedIncome: "13.5" });
    expect(cover.stress?.text).toContain("Scenario: income 100% lower and essential spending 10% higher");
    const mild = essentialCover(doc, flowParts(doc), series(doc), { ...options(doc), stress: { incomeDropPercent: 20, essentialRisePercent: 0 } });
    expect(mild.stress?.monthsWithReducedIncome).toBeNull();
    expect(mild.stress?.text).toContain("Income would still cover essential spending");
  });

  it("counts an essential regular commitment once: not when its category is already essential", async () => {
    let doc = await covered();
    const list = series(doc);
    const netflix = byName(list, "NETFLIX COM");
    doc = decideSeries(doc, { ...draftOf(netflix), name: "Streaming", essential: true }, "confirmed", T0).doc;
    let cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    expect(cover.denominator?.commitments).toBe(1_099);
    doc = editCategory(doc, catId(doc, "bills"), { essential: "essential" }, T0);
    cover = essentialCover(doc, flowParts(doc), series(doc), options(doc));
    expect(cover.denominator?.commitments).toBe(0);
    expect(cover.denominator?.essentialSpending).toBe(40_000 + 1_099);
  });

  it("validates the owner's settings", async () => {
    const doc = await covered();
    expect(() => setChangeThreshold(doc, 0, T0)).toThrow("1 to 100");
    expect(setChangeThreshold(doc, 25, T0).cashflow.changeThresholdPercent).toBe(25);
    expect(() => setCoverAccount(doc, "acct_00000000-0000-4000-8000-000000000000" as never, false, T0)).toThrow("no longer exists");
    expect(() => addEarmark(doc, { accountId: null, currency: "GBP", amount: 0, purpose: "Reserve", kind: "reserve", from: "2026-01-01" as never, until: null }, T0)).toThrow("positive");
    expect(() => addEarmark(doc, { accountId: "acct_00000000-0000-4000-8000-000000000000" as never, currency: "GBP", amount: 1, purpose: "Reserve", kind: "reserve", from: "2026-01-01" as never, until: null }, T0)).toThrow("no longer exists");
    expect(() => addEarmark(doc, { accountId: null, currency: "GBP", amount: 1, purpose: "acct 12345678", kind: "reserve", from: "2026-01-01" as never, until: null }, T0)).toThrow("account or phone numbers");
    expect(() => addEarmark(doc, { accountId: null, currency: "GBP", amount: 1, purpose: "x".repeat(201), kind: "reserve", from: "2026-01-01" as never, until: null }, T0)).toThrow("200 characters");
    expect(() => removeEarmark(doc, "ear_00000000-0000-4000-8000-000000000000" as never, T0)).toThrow("no longer exists");
    expect(() => setEssentialMonthly(doc, { currency: "GBP", amount: -1 }, T0)).toThrow("positive");
  });
});

describe("essential cover and cash view: edge cases", () => {
  const options = (doc: WorkspaceDocument, extra: Partial<Parameters<typeof essentialCover>[3]> = {}) => ({ reconciliations: reconcileStatements(doc), method: "mean" as const, windowMonths: 3 as const, asOf: "2026-06-30" as never, stress: null, ...extra });
  const withType = (doc: WorkspaceDocument, nickname: string, change: Partial<WorkspaceDocument["accounts"][number]>): WorkspaceDocument => ({ ...doc, accounts: doc.accounts.map((a) => (a.nickname === nickname ? { ...a, ...change } : a)) });

  it("explains every account it leaves out: closed, investments, an unstated type", async () => {
    let doc = await household(() => [], "5000.00");
    doc = editCategory(doc, catId(doc, "groceries"), { essential: "essential" }, T0);
    const nick = doc.accounts[0]?.nickname as string;
    const reason = (d: WorkspaceDocument) => essentialCover(d, flowParts(d), [], options(d)).accounts[0]?.reason;
    expect(reason(withType(doc, nick, { status: "closed" }))).toBe("Closed");
    expect(reason(withType(doc, nick, { type: "pension" }))).toBe("Not cash you can use now");
    expect(reason(withType(doc, nick, { type: "unknown" }))).toBe("Account type not stated: not assumed to be cash");
    const none = essentialCover(withType(doc, nick, { type: "investment" }), flowParts(doc), [], options(doc));
    expect(none.reason).toBe("Not available — no current or savings account has a confirmed statement balance");
    expect(none.months).toBeNull();
  });

  it("skips a reserve on an account that isn't counted, notes a reserve it can't convert, and notes when reserves exceed cash", async () => {
    let doc = await household(() => [], "5000.00");
    doc = editCategory(doc, catId(doc, "groceries"), { essential: "essential" }, T0);
    const current = doc.accounts[0];
    if (!current) throw new Error("no account");
    doc = addEarmark(doc, { accountId: current.id, currency: "GBP", amount: 100_000, purpose: "Reserve", kind: "reserve", from: "2026-01-01" as never, until: null }, T0).doc;
    doc = addEarmark(doc, { accountId: null, currency: "EUR", amount: 5_000, purpose: "Euro float", kind: "reserve", from: "2026-01-01" as never, until: null }, T0).doc;
    let cover = essentialCover(doc, flowParts(doc), [], options(doc));
    expect(cover.reserves).toBe(100_000);
    expect(cover.notes).toContain("Money set aside in EUR isn't deducted: no exchange rate to GBP");
    doc = addEarmark(doc, { accountId: null, currency: "GBP", amount: 5_000_000, purpose: "Reserve", kind: "reserve", from: "2026-01-01" as never, until: null }, T0).doc;
    cover = essentialCover(doc, flowParts(doc), [], options(doc));
    expect(cover.eligible).toBeLessThan(0);
    expect(cover.months).toBe("0.0");
    expect(cover.notes).toContain("Reserves and overdrafts are larger than the cash available");
    doc = setCoverAccount(doc, current.id, false, T0);
    cover = essentialCover(doc, flowParts(doc), [], options(doc));
    expect(cover.reserves).toBe(5_000_000); // the reserve on the excluded account is not deducted
  });

  it("says an overdrawn balance reduces cash, and is not available when essential spending was nothing", async () => {
    const doc = await household(() => [], "-9000.00");
    const marked = editCategory(doc, catId(doc, "health"), { essential: "essential" }, T0);
    const cover = essentialCover(marked, flowParts(marked), [], options(marked));
    expect(cover.accounts[0]?.reason).toBe("Overdrawn: reduces the cash available");
    expect(cover.denominator).toMatchObject({ essentialSpending: 0, requiredDebt: 90_000 });
    expect(cover.months).toBe("0.0"); // never negative months
    // Without the mortgage there is nothing essential at all: not available, never a division by zero.
    const noDebt = essentialCover(marked, flowParts(marked).filter((p) => p.role !== "unsplit-instalment"), [], options(marked));
    expect(noDebt.reason).toBe("Not available — no essential spending recorded for the months used");
    expect(noDebt.months).toBeNull();
  });

  it("a scenario without 3 complete months doesn't use income", async () => {
    let doc = await household(() => [], "5000.00");
    doc = setEssentialMonthly(doc, { currency: "GBP", amount: 100_000 }, T0);
    const cover = essentialCover(doc, flowParts(doc), [], options(doc, { asOf: "2026-02-28" as never, stress: { incomeDropPercent: 50, essentialRisePercent: 0 } }));
    expect(cover.denominator?.source).toBe("yours");
    expect(cover.stress).toMatchObject({ monthlyIncome: null, monthsWithReducedIncome: null });
    expect(cover.stress?.text).toContain("Income isn't used: fewer than 3 complete months");
  });

  it("spreads essential yearly bills only with a full year, and notes it otherwise", async () => {
    let doc = await household((m) => (m === "2026-02" ? [{ date: `${m}-10`, description: "SYNTHETIC COUNCIL TAX", out: "1200.00", type: "DD" }] : []), "5000.00");
    doc = setKey(doc, ids(doc, "SYNTHETIC COUNCIL TAX"), "council-tax");
    doc = editCategory(doc, catId(doc, "council-tax"), { essential: "essential" }, T0);
    doc = setSpendingType(doc, ids(doc, "SYNTHETIC COUNCIL TAX"), "irregular", T0);
    const cover = essentialCover(doc, flowParts(doc), [], options(doc, { windowMonths: 6 }));
    expect(cover.denominator?.irregularAllowance).toBe(0);
    expect(cover.notes).toContain("Essential yearly bills aren't spread over the year yet: fewer than 12 complete months of statements");
  });
});
