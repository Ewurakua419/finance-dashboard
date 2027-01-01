/**
 * Scenario calculations (PRD §12) against figures worked out by hand on a
 * SYNTHETIC household. Every scenario starts from the plan's date, cash,
 * currency and horizon, and never changes the plan itself.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { must, T0 } from "../../../tests/support/ledger";
import { scenarioHousehold, TODAY, type ScenarioHousehold } from "../../../tests/synthetic/scenarios";
import type { LocalDate } from "../dates";
import { setDebtStatus } from "../../../tests/support/scenarios";
import { newId } from "../ids";
import { schedule } from "../holdings";
import { addPlannedItem, futureValue, setPlanningSettings } from "../planning";
import type { ScenarioChange, WorkspaceDocument } from "../workspace/schema";
import { applyChanges, evaluateScenario, scenarioContext, type ScenarioContext } from "./index";

const d = (s: string) => s as LocalDate;
let h: ScenarioHousehold;
let ctx: ScenarioContext;
beforeAll(async () => {
  h = await scenarioHousehold();
  ctx = scenarioContext(h.doc, TODAY);
});

const end = (o: { closings: readonly number[] }) => must(o.closings.at(-1));
const run = (...changes: ScenarioChange[]) => evaluateScenario(h.doc, changes, ctx);
/** How much more cash the scenario has at the end than the plan. */
const gain = (...changes: ScenarioChange[]) => {
  const r = run(...changes);
  expect(r.issues).toEqual([]);
  return end(r.outcome) - end(r.plan);
};
const on = (doc: WorkspaceDocument, ...changes: ScenarioChange[]) => evaluateScenario(doc, changes, scenarioContext(doc, TODAY));
const goal = (over: Partial<Extract<ScenarioChange, { kind: "goal" }>>): ScenarioChange => ({ kind: "goal", goalId: h.school, costPercent: 0, shiftMonths: 0, monthlySaving: null, assumedReturn: null, inflationRate: null, ...over });
const overpay = (over: Partial<Extract<ScenarioChange, { kind: "overpay" }>>): ScenarioChange => ({ kind: "overpay", debtId: h.mortgage, monthly: 0, from: d("2027-01-01"), lump: 0, lumpDate: null, ...over });
const item = (over: Partial<Extract<ScenarioChange, { kind: "item" }>>): ScenarioChange => ({ kind: "item", name: "SYNTHETIC item", direction: "out", amount: 10_000, currency: "GBP", frequency: "once", start: d("2027-03-01"), end: null, inflated: false, ...over });

describe("the basis", () => {
  it("starts from uncommitted cash, and no changes give exactly the plan", () => {
    // £500 + 6 months of £3,000 − £1,610.99, less £5,000 set aside.
    expect(ctx.basis).toEqual({ date: TODAY, startingCash: 383_406, currency: "GBP", horizonMonths: 12 });
    const r = run();
    expect(r.outcome).toEqual(r.plan);
    expect(r.plan.closings).toHaveLength(13);
    expect(r.effects).toEqual([]);
  });

  it("never changes the plan", () => {
    const before = JSON.stringify(h.doc);
    run({ kind: "release", earmarkId: h.pot, amount: 400_000 }, goal({ costPercent: 20 }), { kind: "planned", itemId: h.car, skip: true, amount: null, shiftMonths: 0 }, { kind: "fx", currency: "GHS", percent: 10 }, { kind: "inflation", rate: "9", periods: [] });
    expect(JSON.stringify(h.doc)).toBe(before);
  });
});

describe("income and spending", () => {
  it("lowers income between two dates only", () => {
    expect(gain({ kind: "income", seriesId: h.salary.id, percent: -50, from: d("2027-01-01"), until: d("2027-03-31") })).toBe(-3 * 150_000);
    expect(gain({ kind: "income", seriesId: null, percent: -100, from: d("2027-02-01"), until: d("2027-02-28") })).toBe(-300_000);
    expect(gain({ kind: "income", seriesId: null, percent: 2.5, from: d("2027-12-01"), until: null })).toBe(7_500);
  });

  it("also applies to planned income that replaces a salary, but not to income the scenario adds", () => {
    const doc = addPlannedItem(h.doc, { name: "SYNTHETIC new salary", direction: "in", amount: 320_000, currency: "GBP", frequency: "monthly", start: d("2027-01-25"), end: null, priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "none", rate: null }, flexibility: "flexible", personId: null, replacesSeriesId: h.salary.id, note: "" }, T0).doc;
    const r = on(doc, { kind: "income", seriesId: null, percent: -100, from: d("2027-06-01"), until: d("2027-06-30") }, item({ name: "SYNTHETIC benefit", direction: "in", amount: 50_000, frequency: "monthly", start: d("2027-06-10"), end: d("2027-06-30") }));
    expect(r.effects.map((e) => e.endCash)).toEqual([-320_000, 50_000]);
  });

  it("adds a cost on its dates, in its own currency, from tomorrow", () => {
    expect(gain(item({}))).toBe(-10_000);
    expect(gain(item({ frequency: "quarterly", start: d("2027-02-01") }))).toBe(-4 * 10_000);
    // GHS 1,000 at 0.06.
    expect(gain(item({ currency: "GHS", amount: 100_000 }))).toBe(-6_000);
    // Started in the past: only dates after today count (15 December to 15 November, 12 of them).
    expect(gain(item({ frequency: "monthly", start: d("2026-01-15"), end: d("2027-11-30") }))).toBe(-12 * 10_000);
  });

  it("changes everyday spending when the forecast includes it, and says when it doesn't", () => {
    const change: ScenarioChange = { kind: "everyday", percent: -10, from: d("2027-01-01"), until: null };
    expect(run(change).notes.some((n) => n.startsWith("Everyday spending isn't in your forecast"))).toBe(true);
    const doc = setPlanningSettings(h.doc, { ...h.doc.planning, forecastBasis: "normal-month", normalMonths: 3, normalMethod: "median" }, T0);
    const r = on(doc, change);
    const everyday = must(r.planForecast.everydayMonthly);
    expect(everyday).toBeGreaterThan(0);
    expect(end(r.outcome) - end(r.plan)).toBe(12 * (everyday - Math.round(everyday * 0.9)));
    expect(r.notes.some((n) => n.startsWith("Everyday spending isn't"))).toBe(false);
  });
});

describe("planned items", () => {
  const planned = (over: Partial<Extract<ScenarioChange, { kind: "planned" }>>): ScenarioChange => ({ kind: "planned", itemId: h.car, skip: false, amount: null, shiftMonths: 0, ...over });

  it("leaves one out, changes its amount or moves it", () => {
    expect(gain(planned({ skip: true }))).toBe(600_000);
    expect(gain(planned({ amount: 450_000 }))).toBe(150_000);
    expect(gain(planned({ shiftMonths: 3 }))).toBe(0);
    expect(gain(planned({ shiftMonths: 12 }))).toBe(600_000);
  });

  it("keeps dates up to today as planned when an item has already started", () => {
    // 15 December 2026 to 15 December 2027: 13 payments of £500.
    expect(gain(planned({ itemId: h.nursery, skip: true }))).toBe(13 * 50_000);
    expect(gain(planned({ itemId: h.nursery, amount: 60_000 }))).toBe(-13 * 10_000);
    expect(gain(planned({ itemId: h.nursery, amount: 60_000 }), planned({ itemId: h.nursery, skip: true }))).toBe(13 * 50_000);
  });

  it("refuses to move one into the past, whole", () => {
    const r = run(planned({ shiftMonths: -12, amount: 1 }));
    expect(r.issues).toEqual([{ index: 0, message: 'Moving "SYNTHETIC car" that far would put it in the past.' }]);
    expect(r.outcome).toEqual(r.plan);
  });
});

describe("goals and money set aside", () => {
  it("changes cost, dates, saving and growth", () => {
    expect(run(goal({ costPercent: 10 })).effects[0]?.goalsStillNeeded).toBe(200_000);
    // January to December, £100 a month less.
    expect(gain(goal({ monthlySaving: 10_000 }))).toBe(12 * 10_000);
    expect(run(goal({ monthlySaving: 0 })).effects[0]?.goalsStillNeeded).toBeGreaterThan(20 * 20_000);
    expect(run(goal({ assumedReturn: "-10" })).effects[0]?.goalsStillNeeded).toBeGreaterThan(0);
    expect(run(goal({ shiftMonths: 12 })).effects[0]?.goalsStillNeeded).toBeLessThan(-12 * 20_000);
    expect(run(goal({ shiftMonths: -24 })).issues[0]?.message).toBe('Moving "SYNTHETIC school" that far would put some of its payments in the past.');
  });

  it("allocates money set aside, never more than there is", () => {
    expect(run({ kind: "allocation", earmarkId: h.pot, goalId: h.school, amount: 500_000 }).effects[0]?.goalsStillNeeded).toBeLessThan(-200_000);
    expect(run({ kind: "allocation", earmarkId: h.pot, goalId: h.school, amount: 500_001 }).issues).toHaveLength(1);
  });

  it("frees up money set aside as cash, and takes it from goals only when it has to", () => {
    const some = run({ kind: "release", earmarkId: h.pot, amount: 200_000 });
    expect(some.effects[0]).toMatchObject({ endCash: 200_000, goalsStillNeeded: 0 });
    const all = run({ kind: "release", earmarkId: h.pot, amount: 500_000 });
    expect(all.effects[0]?.endCash).toBe(500_000);
    expect(all.effects[0]?.goalsStillNeeded).toBeGreaterThanOrEqual(300_000);
    expect(run({ kind: "release", earmarkId: h.pot, amount: 500_001 }).issues).toHaveLength(1);
    const part = applyChanges(h.doc, [{ kind: "release", earmarkId: h.pot, amount: 400_000 }], TODAY).doc;
    expect(part.allocations.map((a) => a.amount)).toEqual([100_000]);
    expect(part.earmarks.map((e) => [e.amount, e.status])).toEqual([[100_000, "active"], [400_000, "released"]]);
  });
});

describe("mortgages and loans", () => {
  it("pays extra each month: less cash, less interest, paid off sooner", () => {
    const r = run(overpay({ monthly: 20_000 }));
    // 1 January to 1 December 2027.
    expect(end(r.outcome) - end(r.plan)).toBe(-12 * 20_000);
    expect(must(r.outcome.loanInterest)).toBeLessThan(must(r.plan.loanInterest));
    expect(must(r.outcome.loanPayoff) < must(r.plan.loanPayoff)).toBe(true);
    expect(r.outcome.loanCharges).toBe(0);
  });

  it("charges for a lump sum above the yearly allowance, on its date", () => {
    const r = run(overpay({ lump: 2_000_000, lumpDate: d("2027-02-01") }));
    // 3% of the £5,000 above 10% of £150,000.
    expect(r.outcome.loanCharges).toBe(15_000);
    expect(end(r.outcome) - end(r.plan)).toBe(-2_015_000);
    expect(must(r.forecast.months.find((m) => m.month === "2027-02")).lines.find((l) => l.kind === "scenario")).toMatchObject({ name: "SYNTHETIC mortgage: early repayment charge", amount: -15_000, date: "2027-02-01" });
  });

  it("adds only the difference for a loan that isn't linked to a regular payment", () => {
    expect(gain(overpay({ debtId: h.loan, monthly: 10_000 }))).toBe(-12 * 10_000);
  });

  it("refinances: leaving charge, fee, new payment, then no more charges", () => {
    const change: ScenarioChange = { kind: "refinance", debtId: h.mortgage, from: d("2027-06-01"), rate: "3", termMonths: 120, fee: 99_900, feeAdded: false };
    const r = run(change);
    const june = must(r.forecast.months.find((m) => m.month === "2027-06")).lines;
    const debt = must(h.doc.liabilities.find((l) => l.id === h.mortgage));
    const before = must(schedule(debt, h.doc.valuations.filter((v) => v.holdingId === h.mortgage), { today: TODAY, until: d("2027-05-31") }).rows.at(-1)).closing;
    expect(june.find((l) => l.kind === "scenario")?.amount).toBe(-Math.round(before * 0.03));
    expect(r.outcome.loanCharges).toBe(Math.round(before * 0.03) + 99_900);
    expect(r.outcome.loanPayoff).toBe("2037-05-01");
    expect(run(change, { kind: "loan-rate", debtId: h.mortgage, from: d("2028-01-01"), rate: "8" }).issues).toEqual([{ index: 0, message: "Not used: a later change also sets the rate on this loan." }]);
  });

  it("raises the rate after the fix ends", () => {
    const r = run({ kind: "loan-rate", debtId: h.mortgage, from: d("2028-01-01"), rate: "8" });
    expect(end(r.outcome)).toBe(end(r.plan));
    expect(must(r.outcome.loanInterest)).toBeGreaterThan(must(r.plan.loanInterest));
  });

  it("leaves out closed loans and loans with no terms, and says interest isn't known without a later rate", () => {
    const closed = setDebtStatus(h.doc, h.loan, "closed");
    expect(on(closed, overpay({ debtId: h.loan, monthly: 1 })).issues[0]?.message).toBe('"SYNTHETIC loan" is closed.');
    const bare = { ...h.doc, liabilities: h.doc.liabilities.map((l) => (l.id === h.loan ? { ...l, terms: null } : l)) };
    expect(on(bare, overpay({ debtId: h.loan, monthly: 1 })).issues[0]?.message).toContain("has no terms yet");
    const noRate: WorkspaceDocument = { ...h.doc, liabilities: h.doc.liabilities.map((l) => (l.id === h.mortgage && l.terms ? { ...l, terms: { ...l.terms, ratePeriods: l.terms.ratePeriods.slice(0, 1) } } : l)) };
    const r = on(noRate, overpay({ monthly: 20_000 }));
    expect([r.outcome.loanInterest, r.outcome.loanPayoff]).toEqual([null, null]);
    expect(r.outcome.loanBalanceAtEnd).not.toBeNull();
    expect(r.notes.some((n) => n.includes("Its interest and payoff can't be worked out"))).toBe(true);
  });
});

describe("investing, inflation and exchange rates", () => {
  it("moves cash into an investment and grows it at the assumed return", () => {
    const r = run({ kind: "invest", monthly: 10_000, lump: 100_000, from: d("2027-01-01"), annualReturn: "6" });
    expect(end(r.outcome) - end(r.plan)).toBe(-220_000);
    expect(r.outcome.invested).toBe(futureValue(110_000, 10_000, "6", 11));
    expect(run({ kind: "invest", monthly: 10_000, lump: 0, from: d("2027-01-01"), annualReturn: "0" }).outcome.invested).toBe(120_000);
    expect(run({ kind: "invest", monthly: 0, lump: 100_000, from: d("2027-01-01"), annualReturn: "-20" }).outcome.invested).toBeLessThan(100_000);
    expect(run({ kind: "invest", monthly: 10_000, lump: 0, from: d("2040-01-01"), annualReturn: "5" }).outcome.invested).toBe(0);
  });

  it("uses a different inflation rate for plans in today's prices", () => {
    const r = run({ kind: "inflation", rate: "0", periods: [] }, item({ inflated: true, amount: 100_000, start: d("2027-12-10") }), { kind: "inflation", rate: "10", periods: [] });
    expect(r.issues).toEqual([{ index: 0, message: "Not used: a later change also sets household inflation." }]);
    expect(r.effects[1]?.endCash).toBe(-100_000);
    expect(r.effects[2]?.endCash).toBe(-10_000);
    expect(r.plan.endToday).toBeNull();
    expect(must(r.outcome.endToday)).toBeLessThan(end(r.outcome));
  });

  it("moves an exchange rate for future amounts, whichever way round it was entered", () => {
    const cost = item({ currency: "GHS", amount: 1_000_000 });
    expect(run(cost, { kind: "fx", currency: "GHS", percent: 10 }).effects.map((e) => e.endCash)).toEqual([-60_000, -6_000]);
    const inverse = { ...h.doc, fxRates: h.doc.fxRates.map((r) => ({ ...r, from: r.to, to: r.from, rate: "20" })) };
    expect(on(inverse, cost, { kind: "fx", currency: "GHS", percent: -50 }).effects.map((e) => e.endCash)).toEqual([-50_000, 25_000]);
    expect(run({ kind: "fx", currency: "USD" as never, percent: 10 }).issues[0]?.message).toContain("no exchange rate for USD");
  });
});

describe("how changes add up", () => {
  it("gives each change's own effect, which sum to the whole difference", () => {
    const r = run({ kind: "income", seriesId: null, percent: -20, from: d("2027-01-01"), until: null }, overpay({ monthly: 5_000 }), goal({ monthlySaving: 0 }), { kind: "invest", monthly: 1_000, lump: 0, from: TODAY, annualReturn: "5" });
    expect(r.effects).toHaveLength(4);
    expect(r.effects.reduce((n, e) => n + e.endCash, 0)).toBe(end(r.outcome) - end(r.plan));
  });

  it("leaves out changes to records that are gone, and says so", () => {
    const r = run(
      { kind: "income", seriesId: newId("recurring"), percent: 5, from: TODAY, until: null },
      { kind: "planned", itemId: newId("commitment"), skip: true, amount: null, shiftMonths: 0 },
      goal({ goalId: newId("goal"), costPercent: 5 }),
      overpay({ debtId: newId("liability"), monthly: 5 }),
      { kind: "release", earmarkId: newId("earmark"), amount: 5 },
      item({ start: d("2026-01-01") }),
    );
    expect(r.issues.map((i) => i.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.outcome).toEqual(r.plan);
  });
});
