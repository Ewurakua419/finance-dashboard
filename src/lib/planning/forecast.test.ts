/**
 * Forward cash flow (PRD §11.1): both bases, confirmed regular payments,
 * mortgage payments from their schedule, planned items that replace a
 * regular payment, goals, annual bills, shortfalls and warnings.
 * SYNTHETIC data only: six reconciled months (June–November 2026) of an
 * ordinary household; today is 10 December 2026.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { counted, expectValid, freshDoc, importFiles, must, setKey, T0 } from "../../../tests/support/ledger";
import { monthlyStatements, ordinaryMonth } from "../../../tests/synthetic/cashflow";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { decideSeries, draftOf, flowParts, regularPayments, type SeriesView } from "../cashflow";
import { payeeKey } from "../classify/normalise";
import type { LocalDate } from "../dates";
import { addDebt, addEarmark, setRates } from "../holdings";
import { newId } from "../ids";
import { reconcileStatements } from "../reconcile";
import { DEFAULT_PLANNING_SETTINGS, type PlanningSettings, type WorkspaceDocument } from "../workspace/schema";
import { addGoal, addMilestone, addPlannedItem, datesFrom, forecastCsv, forwardCashFlow, planningPatterns, setAllocation, setPlanningSettings, type PlannedItemInput } from "./index";

const d = (s: string) => s as LocalDate;
const TODAY = d("2026-12-10");
const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const ENTERED: PlanningSettings = { ...DEFAULT_PLANNING_SETTINGS, forecastBasis: "entered", horizonMonths: 12 };
const NORMAL: PlanningSettings = { ...DEFAULT_PLANNING_SETTINGS, forecastBasis: "normal-month", normalMonths: 6, normalMethod: "median", horizonMonths: 12 };

let base: WorkspaceDocument;
const flow = (doc: WorkspaceDocument) => {
  const parts = flowParts(doc);
  const reconciliations = reconcileStatements(doc);
  const series = regularPayments(doc, parts, { asOf: TODAY, changeThresholdPercent: 10, reconciliations, categoryName: () => null });
  return { parts, reconciliations, series };
};
const run = (doc: WorkspaceDocument, settings: PlanningSettings, startingCash = 100_000, today = TODAY) => {
  const f = flow(doc);
  return forwardCashFlow(doc, { today, startingCash, series: f.series, parts: f.parts, reconciliations: f.reconciliations, patterns: planningPatterns(doc, f, today, settings), settings });
};
const named = (series: readonly SeriesView[], name: string) => must(series.find((s) => s.payeeKey === payeeKey(name)), name);
const plan = (over: Partial<PlannedItemInput> = {}): PlannedItemInput => ({ name: "SYNTHETIC nursery", direction: "out", amount: 80_000, currency: "GBP", frequency: "monthly", start: d("2027-02-01"), end: d("2027-04-30"), priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "household", rate: null }, flexibility: "essential", personId: null, replacesSeriesId: null, note: "", ...over });

beforeAll(async () => {
  const months = MONTHS.map((m, i) => ordinaryMonth(m, i === 0 ? [{ date: `${m}-20`, description: "SYNTHETIC CAR INSURE", out: "480.00", type: "DD" }] : []));
  let doc = (await importFiles(freshDoc(), monthlyStatements(lloyds, months, "500.00").map((s, i) => ({ name: `m${i}.csv`, text: templateStatement(s) })))).doc;
  const ids = (description: string) => counted(doc).filter((t) => t.description === description).map((t) => t.id);
  doc = setKey(doc, ids("SYNTHETIC EMPLOYER LTD SALARY"), "salary");
  doc = setKey(doc, ids("SYNTHETIC ISA PROVIDER"), "investment-contribution");
  doc = setKey(doc, ids("SYNTHETIC MORTGAGE CO"), "mortgage-payment");
  const detected = flow(doc).series;
  for (const name of ["SYNTHETIC EMPLOYER LTD SALARY", "NETFLIX.COM", "SYNTHETIC MORTGAGE CO", "SYNTHETIC ISA PROVIDER"]) doc = decideSeries(doc, draftOf(named(detected, name)), "confirmed", T0).doc;
  const current = must(doc.accounts.find((a) => a.type === "current"));
  doc = decideSeries(doc, { payeeKey: payeeKey("SYNTHETIC CAR INSURE"), mergedKeys: [], direction: "out", currency: "GBP", accountId: current.id, amountMin: null, amountMax: null, name: "Car insurance", frequency: "yearly", essential: true }, "confirmed", T0).doc;
  base = expectValid(doc);
});

describe("rhythm dates", () => {
  it("steps weeks by days and months from the anchor, after a date and up to an end", () => {
    expect(datesFrom(d("2026-12-01"), "weekly", d("2026-12-10"), d("2026-12-31"))).toEqual(["2026-12-15", "2026-12-22", "2026-12-29"]);
    expect(datesFrom(d("2026-10-31"), "monthly", d("2026-12-10"), d("2027-03-31"))).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(datesFrom(d("2027-01-15"), "quarterly", d("2026-12-10"), d("2027-12-31"), true)).toEqual(["2027-01-15", "2027-04-15", "2027-07-15", "2027-10-15"]);
    expect(datesFrom(d("2027-03-01"), "once", d("2026-12-10"), d("2027-12-31"))).toEqual(["2027-03-01"]);
    expect(datesFrom(d("2026-03-01"), "once", d("2026-12-10"), d("2027-12-31"))).toEqual([]);
  });
});

describe("only what you enter (plus confirmed regular payments)", () => {
  it("projects each confirmed payment on its dates, from the rest of this month", () => {
    const f = run(base, ENTERED);
    expect(f.basis).toBe("entered");
    expect(f.months.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"]);
    const dec = must(f.months[0]);
    expect(dec).toMatchObject({ partial: true, from: "2026-12-11", to: "2026-12-31", opening: 100_000, inflows: 300_000, outflows: 90_000 + 1_099 + 30_000 });
    // Statements end on 30 November, so the mortgage and Netflix due since then aren't in the starting cash yet.
    expect(dec.lines.map((l) => [l.date, l.amount, l.due])).toEqual([
      ["2026-12-01", -90_000, true],
      ["2026-12-05", -1_099, true],
      ["2026-12-15", -30_000, false],
      ["2026-12-25", 300_000, false],
    ]);
    const jan = must(f.months[1]);
    expect(jan.lines.map((l) => [l.date, l.kind, l.amount])).toEqual([
      ["2027-01-01", "regular", -90_000],
      ["2027-01-05", "regular", -1_099],
      ["2027-01-15", "regular", -30_000],
      ["2027-01-25", "regular", 300_000],
    ]);
    expect(must(f.months[6]).lines.find((l) => l.date === "2027-06-20")).toMatchObject({ name: "Car insurance", amount: -48_000, flexibility: "essential" });
    // 13 of each payment and one insurance.
    expect(f.endClosing).toBe(100_000 + 13 * (300_000 - 1_099 - 90_000 - 30_000) - 48_000);
    expect(f.firstShortfall).toBeNull();
    expect(f.lowest).toEqual({ month: "2026-12", closing: 278_901 });
    expect(f.everydayMonthly).toBeNull();
    expect(f.warnings).toContain("Only what you've entered and confirmed regular payments are included: everyday spending isn't.");
    expect(f.warnings.some((w) => /detected but not confirmed/.test(w))).toBe(true);
    expect(f.months.every((m) => m.closingToday === null)).toBe(true);
  });

  it("totals each year and lists annual bills with their monthly equivalent", () => {
    const f = run(base, ENTERED);
    expect(f.years).toHaveLength(1);
    expect(f.years[0]).toMatchObject({ year: 1, from: "2026-12", to: "2027-12", gap: 0 });
    expect(f.annualBills).toEqual([{ name: "Car insurance", source: "regular", frequency: "yearly", amount: 48_000, nextDate: "2027-06-20", monthly: 4_000 }]);
    expect(f.sinkingFundMonthly).toBe(4_000);
  });
});

describe("the normal month", () => {
  it("adds everyday spending (pro-rated this month) without the confirmed regular payments, which keep their dates", () => {
    const f = run(base, NORMAL);
    const normal = must(f.everydayMonthly);
    // £410.99 of spending a month, less Netflix (£10.99), which is confirmed and on its own date.
    expect(normal).toBe(40_000);
    const jan = must(f.months[1]);
    expect(jan.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["regular", -90_000],
      ["regular", -1_099],
      ["regular", -30_000],
      ["regular", 300_000],
      ["everyday", -40_000],
    ]);
    expect(must(f.months[0]).lines.find((l) => l.kind === "everyday")?.amount).toBe(-Math.round((40_000 * 21) / 31));
    // The yearly bill isn't in the normal month, so it stays on its date.
    expect(must(f.months[6]).lines.some((l) => l.name === "Car insurance")).toBe(true);
    expect(f.comparison.normalIn).toBe(300_000);
    expect(f.comparison.normalOut).toBe(41_099 + 90_000);
    expect(f.warnings).toContain("Household inflation isn't set, so everyday spending stays at today's prices. Set it in Assumptions.");
  });

  it("grows everyday spending with the household rate and shows today's money", () => {
    const f = run(base, { ...NORMAL, inflationRate: "3" });
    const dec2027 = must(f.months.at(-1)).lines.find((l) => l.kind === "everyday");
    expect(-must(dec2027).amount).toBeGreaterThan(40_000 * 1.029);
    expect(-must(dec2027).amount).toBeLessThan(40_000 * 1.031);
    expect(f.months.every((m) => m.closingToday !== null && m.closingToday <= m.closing)).toBe(true);
  });

  it("ending a monthly payment lowers the normal-month forecast from that date", () => {
    const netflix = must(base.recurring.find((r) => r.payeeKey === payeeKey("NETFLIX.COM")));
    const doc = addPlannedItem(base, plan({ name: "SYNTHETIC cancel", amount: 0, replacesSeriesId: netflix.id, start: d("2027-03-01"), end: null, frequency: "once" }), T0).doc;
    const [before, after] = [run(base, NORMAL), run(doc, NORMAL)];
    expect(must(after.months[2]).outflows).toBe(must(before.months[2]).outflows);
    expect(must(after.months[3]).outflows).toBe(must(before.months[3]).outflows - 1_099);
    // March to December 2027: ten payments fewer.
    expect(after.endClosing - before.endClosing).toBe(10 * 1_099);
  });

  it("keeps confirmed monthly payments when no normal month is chosen", () => {
    const f = run(base, { ...NORMAL, normalMonths: null, normalMethod: null });
    expect(must(f.months[1]).lines.some((l) => l.amount === -1_099)).toBe(true);
  });

  it("warns about a payment that may have ended", () => {
    const f = flow(base);
    const series = f.series.map((s) => (s.payeeKey === payeeKey("NETFLIX.COM") ? { ...s, flags: ["possibly-ended" as const] } : s));
    expect(forwardCashFlow(base, { today: TODAY, startingCash: 0, series, parts: f.parts, reconciliations: f.reconciliations, patterns: [], settings: ENTERED }).warnings.some((w) => w.includes("may have ended"))).toBe(true);
  });

  it("asks for the months and method when they aren't chosen", () => {
    const f = run(base, { ...NORMAL, normalMonths: null, normalMethod: null });
    expect(f.everydayMonthly).toBeNull();
    expect(f.warnings).toContain('Choose the months and method for everyday spending in Assumptions, or switch to "only what you enter".');
  });

  it("says when there aren't 3 complete months yet", () => {
    const f = forwardCashFlow(base, { today: TODAY, startingCash: 0, series: [], parts: [], reconciliations: [], patterns: [], settings: NORMAL });
    expect(f.warnings).toContain("There aren't 3 complete months of statements yet, so everyday spending isn't included.");
  });
});

describe("incomplete inputs", () => {
  it("says when a confirmed payment has no rhythm, and skips it", () => {
    const f = flow(base);
    const salary = named(f.series, "SYNTHETIC EMPLOYER LTD SALARY");
    const series = f.series.map((x) => (x === salary ? { ...x, frequency: null } : x));
    const out = forwardCashFlow(base, { today: TODAY, startingCash: 0, series, parts: f.parts, reconciliations: f.reconciliations, patterns: [], settings: ENTERED });
    expect(out.warnings).toContain(`"${salary.name}" has no rhythm yet, so its future dates aren't known.`);
    expect(out.months.flatMap((m) => m.lines).some((l) => l.name === salary.name)).toBe(false);
  });

  it("uses the currencies with enough history, says which don't, and leaves out those with no rate", () => {
    const f = flow(base);
    const [gbp] = planningPatterns(base, f, TODAY, NORMAL);
    const report = must(gbp);
    const short = { ...report, currency: "EUR" as never, normal: { ...report.normal, amount: null } };
    const noRate = { ...report, currency: "USD" as never };
    const out = forwardCashFlow(base, { today: TODAY, startingCash: 0, series: f.series, parts: f.parts, reconciliations: f.reconciliations, patterns: [report, short, noRate], settings: NORMAL });
    expect(out.everydayMonthly).toBe(40_000);
    expect(out.warnings).toContain("Fewer than 3 complete months of statements in some currencies, so their everyday spending isn't included.");
    expect(out.warnings).toContain("No exchange rate from USD to GBP: those amounts are left out. Add a rate in Reconciliation → Exchange rates.");
    // Only currencies without enough history: nothing to use.
    const none = forwardCashFlow(base, { today: TODAY, startingCash: 0, series: f.series, parts: f.parts, reconciliations: f.reconciliations, patterns: [short], settings: NORMAL });
    expect(none.everydayMonthly).toBeNull();
    expect(none.warnings).toContain("There aren't 3 complete months of statements yet, so everyday spending isn't included.");
  });
});

describe("plans, goals and loans in the forecast", () => {
  it("adds planned items with inflation, a one-off income, and ends a regular payment from a date", () => {
    const netflix = must(base.recurring.find((r) => r.name === "NETFLIX.COM" || r.payeeKey === payeeKey("NETFLIX.COM")));
    let doc = setPlanningSettings(base, { ...ENTERED, inflationRate: "3" }, T0);
    doc = addPlannedItem(doc, plan({ priceBasis: "today" }), T0).doc;
    doc = addPlannedItem(doc, plan({ name: "SYNTHETIC bonus", direction: "in", amount: 150_000, frequency: "once", start: d("2027-03-15"), end: null, flexibility: "flexible" }), T0).doc;
    doc = addPlannedItem(doc, plan({ name: "SYNTHETIC cancel Netflix", amount: 0, replacesSeriesId: netflix.id, start: d("2027-03-01"), end: null, frequency: "once" }), T0).doc;
    const f = run(doc, doc.planning);
    const planned = f.months.flatMap((m) => m.lines).filter((l) => l.kind === "planned");
    expect(planned.map((l) => [l.date, l.name])).toEqual([
      ["2027-02-01", "SYNTHETIC nursery"],
      ["2027-03-01", "SYNTHETIC nursery"],
      ["2027-03-15", "SYNTHETIC bonus"],
      ["2027-04-01", "SYNTHETIC nursery"],
    ]);
    expect(planned[0]?.amount).toBeLessThan(-80_000);
    expect(planned[2]?.amount).toBe(150_000);
    const netflixDates = f.months.flatMap((m) => m.lines).filter((l) => l.name === netflix.name).map((l) => l.date);
    expect(netflixDates).toEqual(["2026-12-05", "2027-01-05", "2027-02-05"]);
  });

  it("takes goal saving and uncovered goal payments out, but not payments covered by money set aside", () => {
    let doc = setPlanningSettings(base, ENTERED, T0);
    const e = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 100_000, purpose: "SYNTHETIC school pot", kind: "goal", from: d("2026-12-01"), until: null }, T0);
    const g = addGoal(e.doc, { name: "SYNTHETIC school", childId: null, kind: "education", currency: "GBP", target: 300_000, targetDate: d("2027-09-01"), priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "household", rate: null }, monthlySaving: 10_000, savingFrom: null, savingUntil: null, assumedReturn: null, note: "" }, T0);
    doc = setAllocation(g.doc, e.earmark.id, g.goal.id, 100_000, T0);
    doc = addMilestone(doc, { goalId: null, name: "SYNTHETIC gift", currency: "GBP", amount: 20_000, frequency: "once", date: d("2027-05-01"), until: null, priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "household", rate: null }, verification: "estimate", note: "" }, T0).doc;
    const result = run(doc, doc.planning);
    // The ISA standing order is confirmed too: it might be the same money.
    expect(result.warnings.some((w) => w.includes("If they're the same money"))).toBe(true);
    const lines = result.months.flatMap((m) => m.lines);
    const saving = lines.filter((l) => l.kind === "goal-saving");
    expect(saving.map((l) => l.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31"]);
    // £1,000 set aside + 8 × £100 saved = £1,800 of £3,000: £1,200 still needed on the day.
    expect(lines.filter((l) => l.kind === "goal-payment")).toEqual([expect.objectContaining({ date: "2027-09-01", amount: -120_000, name: "SYNTHETIC school: SYNTHETIC school" })]);
    expect(lines.filter((l) => l.kind === "unlinked-milestone")).toEqual([expect.objectContaining({ date: "2027-05-01", amount: -20_000 })]);
  });

  it("uses the amortisation schedule for a regular payment linked to a loan", () => {
    const series = must(base.recurring.find((r) => r.payeeKey === payeeKey("SYNTHETIC MORTGAGE CO")));
    const added = addDebt(base, { type: "personal-loan", nickname: "SYNTHETIC loan", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "repayment", interestOnlyPart: null, instalment: null, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2027-06-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: series.id } }, { date: d("2026-12-01"), amount: 600_000, source: "lender", note: "" }, T0);
    // Without a rate the schedule stops: the regular payment is used, and the forecast says why.
    const noRate = run(added.doc, ENTERED);
    expect(noRate.warnings.some((w) => w.startsWith('"SYNTHETIC loan": No interest rate is recorded'))).toBe(true);
    expect(noRate.months.flatMap((m) => m.lines).filter((l) => l.name === series.name && l.kind === "regular")).toHaveLength(13);
    const doc = setRates(added.doc, added.liability.id, [{ from: d("2020-01-01"), until: null, kind: "fixed", annualRate: "6", source: "supplied", note: "" }], T0);
    const lines = run(doc, ENTERED).months.flatMap((m) => m.lines);
    const loan = lines.filter((l) => l.kind === "mortgage");
    expect(loan.map((l) => l.date)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01", "2027-06-01"]);
    // £6,000 at 6% over six payments: the balance plus interest, not the £900 regular payment.
    const paid = loan.reduce((n, l) => n - l.amount, 0);
    expect(paid).toBeGreaterThan(600_000);
    expect(paid).toBeLessThan(612_000);
    // The payment already due on 1 December keeps its usual amount; the schedule gives every later one.
    expect(lines.filter((l) => l.kind === "regular" && l.name === series.name).map((l) => [l.date, l.amount, l.due])).toEqual([["2026-12-01", -90_000, true]]);
  });

  it("finds the first shortfall, the lowest point and each year's gap", () => {
    let doc = setPlanningSettings(base, { ...ENTERED, horizonMonths: 24 }, T0);
    doc = addPlannedItem(doc, plan({ name: "SYNTHETIC roof", amount: 3_000_000, frequency: "once", start: d("2027-03-10"), end: null }), T0).doc;
    const f = run(doc, doc.planning, 0);
    expect(f.firstShortfall).toBe("2027-03");
    expect(must(f.lowest).month).toBe("2027-03");
    expect(f.years).toHaveLength(2);
    expect(must(f.years[0]).gap).toBe(-must(f.lowest).closing);
    expect(must(f.years[1]).gap).toBe(Math.max(0, -must(f.years[1]).lowestClosing));
  });

  it("leaves out amounts with no exchange rate, and says so; exports CSV", () => {
    const doc = addPlannedItem(setPlanningSettings(base, ENTERED, T0), plan({ currency: "USD", frequency: "quarterly", end: null }), T0).doc;
    const f = run(doc, doc.planning);
    expect(f.warnings).toContain("No exchange rate from USD to GBP: those amounts are left out. Add a rate in Reconciliation → Exchange rates.");
    expect(f.months.flatMap((m) => m.lines).some((l) => l.kind === "planned")).toBe(false);
    const csv = forecastCsv(f);
    const lines = csv.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(lines[0]).toBe("Month,Date,Item,Kind,Essential or flexible,Amount (GBP)");
    expect(lines).toContain("2027-01,2027-01-25,SYNTHETIC EMPLOYER LTD SALARY,Confirmed regular payment,,3000.00");
    // Negative amounts stay numbers (no apostrophe).
    expect(lines.some((l) => l.startsWith("2027-01,2027-01-01,") && l.endsWith(",-900.00"))).toBe(true);
    expect(lines.at(-1)?.startsWith("2027-12,")).toBe(true);
    expect(lines.at(-1)?.endsWith(",")).toBe(true);
    // A planned item named like a formula is neutralised.
    const evil = run(addPlannedItem(base, plan({ name: "=HYPERLINK(1)" }), T0).doc, ENTERED);
    expect(forecastCsv(evil)).toContain("'=HYPERLINK(1)");
  });

  it("leaves ended, incoming and zero planned items out of the annual bills", () => {
    let doc = addPlannedItem(base, plan({ name: "SYNTHETIC old bill", frequency: "yearly", start: d("2020-01-01"), end: d("2026-01-01") }), T0).doc;
    doc = addPlannedItem(doc, plan({ name: "SYNTHETIC dividends", direction: "in", frequency: "quarterly", start: d("2027-01-01"), end: null }), T0).doc;
    doc = addPlannedItem(doc, plan({ name: "SYNTHETIC licence", amount: 17_450, frequency: "yearly", start: d("2025-04-01"), end: null }), T0).doc;
    const bills = run(doc, ENTERED).annualBills;
    expect(bills.map((b) => b.name)).toEqual(["Car insurance", "SYNTHETIC licence"]);
    const insurance = must(base.recurring.find((r) => r.name === "Car insurance"));
    const ended = addPlannedItem(base, plan({ name: "SYNTHETIC sell car", amount: 0, frequency: "once", start: d("2027-05-01"), end: null, replacesSeriesId: insurance.id }), T0).doc;
    expect(run(ended, ENTERED).annualBills).toEqual([]);
    expect(bills[1]).toMatchObject({ nextDate: "2027-04-01", monthly: Math.round(17_450 / 12) });
  });

  it("names a goal with a milestone that has no exchange rate", () => {
    const g = addGoal(base, { name: "SYNTHETIC trip", childId: null, kind: "travel", currency: "GBP", target: null, targetDate: null, priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "household", rate: null }, monthlySaving: null, savingFrom: null, savingUntil: null, assumedReturn: null, note: "" }, T0);
    const doc = addMilestone(g.doc, { goalId: g.goal.id, name: "SYNTHETIC flights", currency: "USD", amount: 20_000, frequency: "once", date: d("2027-05-01"), until: null, priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "none", rate: null }, verification: "estimate", note: "" }, T0).doc;
    expect(run(doc, ENTERED).warnings.some((w) => w.startsWith('Part of "SYNTHETIC trip"'))).toBe(true);
  });

  it("lists quarterly planned costs as annual bills", () => {
    const doc = addPlannedItem(base, plan({ name: "SYNTHETIC water", amount: 12_000, frequency: "quarterly", start: d("2027-01-15"), end: null }), T0).doc;
    const f = run(doc, ENTERED);
    expect(f.annualBills).toContainEqual({ name: "SYNTHETIC water", source: "planned", frequency: "quarterly", amount: 12_000, nextDate: "2027-01-15", monthly: 4_000 });
    expect(f.sinkingFundMonthly).toBe(8_000);
  });
});

describe("payments due since the last statement", () => {
  const firstMonth = (doc: WorkspaceDocument, today = TODAY) => must(run(doc, ENTERED, 100_000, today).months[0]).lines;
  const seriesId = (name: string) => must(base.recurring.find((r) => r.payeeKey === payeeKey(name))).id;

  it("counts a payment due today, and nothing the statements already cover", () => {
    expect(firstMonth(base, d("2026-12-01")).filter((l) => l.due).map((l) => [l.date, l.amount])).toEqual([["2026-12-01", -90_000]]);
    expect(firstMonth(base, d("2026-11-30")).filter((l) => l.due)).toEqual([]);
  });

  it("drops each one once a statement covers its date", async () => {
    const next = (await importFiles(base, monthlyStatements(lloyds, [ordinaryMonth("2026-12")], "500.00").map((s) => ({ name: "dec.csv", text: templateStatement(s) })))).doc;
    expect(firstMonth(next, d("2026-12-31")).filter((l) => l.due)).toEqual([]);
  });

  it("counts income due too, and warns when statements are more than a month old", () => {
    const f = run(base, ENTERED, 100_000, d("2027-01-10"));
    expect(must(f.months[0]).lines.filter((l) => l.due).map((l) => [l.date, l.amount])).toEqual([
      ["2026-12-01", -90_000],
      ["2026-12-05", -1_099],
      ["2026-12-15", -30_000],
      ["2026-12-25", 300_000],
      ["2027-01-01", -90_000],
      ["2027-01-05", -1_099],
    ]);
    expect(f.warnings.some((w) => w.startsWith("Some statements end on 30/11/2026."))).toBe(true);
    expect(run(base, ENTERED).warnings.some((w) => w.startsWith("Some statements end on"))).toBe(false);
  });

  it("uses a payment typed in by hand at its own amount, because the balance doesn't include it", () => {
    const source = must(counted(base).filter((t) => t.description === "SYNTHETIC MORTGAGE CO").at(-1));
    const typed = { ...source, id: newId("transaction"), statementId: null, origin: "manual" as const, sourceRow: null, sourcePage: null, date: d("2026-12-02"), postedDate: null, balance: null, amount: -91_000 };
    const due = firstMonth({ ...base, transactions: [...base.transactions, typed] }).filter((l) => l.due);
    expect(due.map((l) => [l.date, l.amount])).toEqual([["2026-12-02", -91_000], ["2026-12-05", -1_099]]);
  });

  it("gives a replacement the dates of the payment it replaces", () => {
    const doc = addPlannedItem(base, plan({ name: "SYNTHETIC new mortgage", amount: 95_000, replacesSeriesId: seriesId("SYNTHETIC MORTGAGE CO"), start: d("2026-12-01"), end: null }), T0).doc;
    const dec = firstMonth(doc);
    expect(dec.filter((l) => l.date === "2026-12-01").map((l) => [l.name, l.amount, l.due])).toEqual([["SYNTHETIC new mortgage", -95_000, true]]);
  });

  it("labels them in the CSV, and doesn't call income essential", () => {
    const f = run(addPlannedItem(base, plan({ direction: "in", name: "SYNTHETIC tutoring" }), T0).doc, ENTERED);
    expect(forecastCsv(f)).toContain('"Confirmed regular payment (due, not yet in your statements)",flexible,-900.00');
    expect(f.months.flatMap((m) => m.lines).filter((l) => l.amount > 0).every((l) => l.flexibility === null)).toBe(true);
  });

  it("counts a planned item dated since the last statement, but not one the statements cover", () => {
    const once = (date: string) => firstMonth(addPlannedItem(base, plan({ name: "SYNTHETIC boiler", frequency: "once", start: d(date), end: null }), T0).doc).filter((l) => l.name === "SYNTHETIC boiler").map((l) => [l.date, l.due]);
    expect(once("2026-12-10")).toEqual([["2026-12-10", true]]);
    expect(once("2026-12-03")).toEqual([["2026-12-03", true]]);
    expect(once("2026-11-30")).toEqual([]);
    expect(once("2026-12-11")).toEqual([["2026-12-11", false]]);
  });

  it("without any statements, counts a planned item dated today but not earlier ones", () => {
    const once = (date: string) => firstMonth(addPlannedItem(freshDoc(), plan({ frequency: "once", start: d(date), end: null }), T0).doc).length;
    expect(once("2026-12-10")).toBe(1);
    expect(once("2026-12-09")).toBe(0);
  });
});

describe("a loan that is paid off", () => {
  const loan = (date: string, amount: number, maturity = "2027-06-01") => {
    const series = must(base.recurring.find((r) => r.payeeKey === payeeKey("SYNTHETIC MORTGAGE CO")));
    const added = addDebt(base, { type: "personal-loan", nickname: "SYNTHETIC loan", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "repayment", interestOnlyPart: null, instalment: null, paymentDay: 1, firstPaymentDate: null, maturityDate: d(maturity), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: series.id } }, { date: d(date), amount, source: "lender", note: "" }, T0);
    const doc = setRates(added.doc, added.liability.id, [{ from: d("2020-01-01"), until: null, kind: "fixed", annualRate: "6", source: "supplied", note: "" }], T0);
    const f = run(doc, ENTERED);
    return { f, paid: f.months.flatMap((m) => m.lines).filter((l) => l.name === series.name || l.sourceId === added.liability.id) };
  };

  it("carries on at the regular payment when the schedule stops part-way, and says so", () => {
    const series = must(base.recurring.find((r) => r.payeeKey === payeeKey("SYNTHETIC MORTGAGE CO")));
    const terms = { repayment: "repayment" as const, interestOnlyPart: null, instalment: 90_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2040-06-01"), interestMethod: "monthly" as const, overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: series.id };
    const added = addDebt(base, { type: "mortgage", nickname: "SYNTHETIC fix", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms }, { date: d("2026-12-01"), amount: 10_000_000, source: "lender", note: "" }, T0);
    // The fix ends on 31 March and no later rate is recorded: the payments don't stop with it.
    const doc = setRates(added.doc, added.liability.id, [{ from: d("2020-01-01"), until: d("2027-03-31"), kind: "fixed", annualRate: "4", source: "supplied", note: "" }], T0);
    const f = run(doc, ENTERED);
    const lines = f.months.flatMap((m) => m.lines).filter((l) => !l.due && l.name === series.name);
    expect(lines.map((l) => [l.date, l.kind])).toEqual(["01", "02", "03"].map((m) => [`2027-${m}-01`, "mortgage"]).concat(["04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) => [`2027-${m}-01`, "regular"])));
    expect(f.warnings.some((w) => w.startsWith('"SYNTHETIC fix":') && w.endsWith("from then on."))).toBe(true);
  });

  it("warns when a balance is still owed at the end of the term", () => {
    const series = must(base.recurring.find((r) => r.payeeKey === payeeKey("SYNTHETIC MORTGAGE CO")));
    const added = addDebt(base, { type: "mortgage", nickname: "SYNTHETIC interest-only", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "interest-only", interestOnlyPart: null, instalment: null, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2027-06-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: series.id } }, { date: d("2026-12-01"), amount: 10_000_000, source: "lender", note: "" }, T0);
    const doc = setRates(added.doc, added.liability.id, [{ from: d("2020-01-01"), until: null, kind: "fixed", annualRate: "4", source: "supplied", note: "" }], T0);
    expect(run(doc, ENTERED).warnings).toContainEqual(expect.stringContaining('"SYNTHETIC interest-only": £100,000.00 is still owed when its term ends on 01/06/2027.'));
  });

  it("isn't charged after its balance is recorded as zero, and the forecast says so", () => {
    const { f, paid } = loan("2026-11-30", 0);
    expect(paid).toEqual([]);
    expect(f.warnings.some((w) => w.startsWith('"SYNTHETIC loan" was paid off by 30/11/2026'))).toBe(true);
  });

  it("keeps a last payment due before the payoff", () => {
    expect(loan("2026-12-05", 0).paid.map((l) => [l.date, l.due])).toEqual([["2026-12-01", true]]);
  });

  it("stops when its schedule ended before today", () => {
    const { f, paid } = loan("2026-09-01", 180_000, "2026-11-01");
    expect(paid).toEqual([]);
    expect(f.warnings.some((w) => w.includes("was paid off by 01/11/2026"))).toBe(true);
  });

  it("is still charged while money is owed", () => {
    const { f, paid } = loan("2026-12-01", 600_000);
    expect(paid.length).toBeGreaterThan(5);
    expect(f.warnings.some((w) => w.includes("was paid off"))).toBe(false);
  });
});
