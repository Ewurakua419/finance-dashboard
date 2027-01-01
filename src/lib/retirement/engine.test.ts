/**
 * Retirement year by year (PRD §11.7) against figures worked out by hand.
 * Most tests use no inflation and no growth, so each amount can be checked
 * with a calculator. Every name and figure is SYNTHETIC.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { must, T0 } from "../../../tests/support/ledger";
import { jobInput, p, pension } from "../../../tests/support/pay";
import { contextOf, day, movement, onePerson, planInput, planned, reportOf, runPlan, START, stops, withAsset, withPerson, withPot } from "../../../tests/support/retirement";
import { scenarioHousehold, TODAY, type ScenarioHousehold } from "../../../tests/synthetic/scenarios";
import { setPlanningSettings } from "../planning";
import { addJob, addPensionIncome, EMPTY_PROFILE, personPay, savePensionPot, saveTaxProfile, type PensionIncomeInput } from "../tax";
import { saveFxRate } from "../reconcile";
import type { WorkspaceDocument } from "../workspace/schema";
import { retirementContext, retirementCsv, retirementNeeds, retirementOutcome, retirementReport, runRetirement, type RetirementRun } from "./index";

const inYear = (r: RetirementRun, year: string) => must(r.years.find((y) => y.year === year), year);
const income = (personId: PensionIncomeInput["personId"], over: Partial<PensionIncomeInput> = {}): PensionIncomeInput => ({ personId, kind: "defined-benefit", name: "SYNTHETIC final salary", currency: "GBP" as never, annualAmount: p(6_000), lumpSum: 0, priceBasis: "quoted", priceDate: START, inflation: { mode: "none", rate: null }, from: day("2028-01-01"), until: null, taxable: true, survivorPercent: "50", assetId: null, note: "", ...over });

/** Nothing appears or vanishes, nothing goes below zero, and nobody uses a pension early. */
function expectBalanced(r: RetirementRun, opening: number) {
  let before = opening;
  for (const y of r.years) {
    expect(Math.abs(y.total - (before + movement(y))), `${y.year} adds up`).toBeLessThanOrEqual(1);
    for (const n of [y.cash, y.investments, y.pensions, y.locked, y.shortfall]) expect(n).toBeGreaterThanOrEqual(0);
    expect(y.cash + y.investments + y.pensions + y.locked).toBe(y.total);
    before = y.total;
  }
}

describe("already retired, by hand", () => {
  it("lasts exactly as long as the money, with no tax under the allowance", () => {
    const a = onePerson("1960-06");
    const pot = withPot(a.doc, a.id, 120_000);
    const doc = planned(pot.doc, planInput([stops(a.id, "2026-01-01")]));
    const r = runPlan(doc);
    // £12,000 a year, £9,000 of it taxable: under £12,570. £120,000 lasts 120 months, to December 2036.
    expect(r.firstShortfall).toEqual({ year: "2036/37", month: "2037-01-15", reason: "Cash, investments and pensions have all been used." });
    expect(r.years[0]).toMatchObject({ year: "2026/27", living: p(3_000), fromPensions: p(3_000), tax: 0, pensions: p(117_000), phase: "retired" });
    expect(inYear(r, "2027/28")).toMatchObject({ fromPensions: p(12_000), tax: 0, pensions: p(105_000) });
    expect(inYear(r, "2036/37")).toMatchObject({ fromPensions: p(9_000), shortfall: p(3_000) });
    // Followed to the end of June 2050, when Ada is 90: 162 months after the money ends.
    expect(r.until).toBe("2050-06-30");
    expect(r.shortfallToday).toBe(162 * p(1_000));
    expect(r.assetsAtEnd).toBe(0);
    expect(r.bridge).toBeNull();
    expectBalanced(r, p(120_000));
  });

  it("takes enough to cover the tax too, worked out over the whole tax year", () => {
    const a = onePerson("1960-06");
    const doc = planned(withPot(a.doc, a.id, 1_000_000).doc, planInput([stops(a.id, "2026-01-01")], { essentialCosts: p(30_000) }));
    const y = inYear(runPlan(doc), "2027/28");
    // G − 20% × (0.75G − £12,570) = £30,000, so G = £32,336.47 and the tax £2,336.47.
    expect(y.fromPensions - p(32_336.47)).toBeLessThanOrEqual(20);
    expect(Math.abs(y.fromPensions - p(32_336.47))).toBeLessThanOrEqual(20);
    expect(Math.abs(y.tax - p(2_336.47))).toBeLessThanOrEqual(20);
    expect(y.fromPensions - y.tax).toBeGreaterThanOrEqual(p(30_000));
  });

  it("counts the State Pension from its date, and taxes it with everything else", () => {
    // Born June 1960: State Pension age 66 years and 3 months, so from October 2026.
    const a = onePerson("1960-06", { statePensionWeekly: p(240) });
    const doc = planned(withPot(a.doc, a.id, 500_000).doc, planInput([stops(a.id, "2026-01-01")], { essentialCosts: p(24_480) }));
    const y = inYear(runPlan(doc), "2027/28");
    expect(y.statePension).toBe(p(12_480));
    // £90 of allowance is left. G − 20% × (0.75G − £90) = £12,000, so G = £14,096.47.
    expect(Math.abs(y.fromPensions - p(14_096.47))).toBeLessThanOrEqual(20);
    expect(Math.abs(y.tax - p(2_096.47))).toBeLessThanOrEqual(20);
  });

  it("uses the order chosen, and keeps back the cash chosen until nothing else is left", () => {
    const a = onePerson("1960-06");
    const held = withPot(withAsset(a.doc, "stocks-isa", 12_000).doc, a.id, 12_000).doc;
    const first = (drawOrder: ("cash" | "investments" | "pensions")[], cashBuffer = 0) => {
      const r = runPlan(planned(held, planInput([stops(a.id, "2026-01-01")], { drawOrder, cashBuffer })), p(12_000));
      expect(r.firstShortfall?.month).toBe("2030-01-15");
      expectBalanced(r, p(36_000));
      const { fromCash, fromInvestments, fromPensions } = inYear(r, "2027/28");
      return [fromCash, fromInvestments, fromPensions].map((n) => n / 100);
    };
    expect(first(["cash", "investments", "pensions"])).toEqual([9_000, 3_000, 0]);
    expect(first(["pensions", "investments", "cash"])).toEqual([0, 3_000, 9_000]);
    // All but £6,000 of the cash goes first: 3 months before April, 3 after, then 9 of investments.
    expect(first(["cash", "investments", "pensions"], p(6_000))).toEqual([3_000, 9_000, 0]);
  });

  it("counts only the rest of a first month that has already begun", () => {
    const a = onePerson("1960-06");
    const doc = planned(a.doc, planInput([stops(a.id, "2026-01-01")]));
    // 21 of December's 31 days are left: £1,000 × 21/31 = £677.42.
    expect(must(runPlan(doc, p(50_000), {}, day("2026-12-10")).years[0]).living).toBe(p(3_677.42));
  });

  it("covers cash that starts below zero before anything else", () => {
    const a = onePerson("1960-06");
    const r = runPlan(planned(withAsset(a.doc, "stocks-isa", 50_000).doc, planInput([stops(a.id, "2026-01-01")])), -p(2_000));
    expect(must(r.years[0])).toMatchObject({ fromInvestments: p(5_000), cash: 0, investments: p(45_000) });
    expectBalanced(r, p(48_000));
  });
});

describe("before pensions can be used", () => {
  it("shows the gap, what there is to cover it, and how much is missing", () => {
    // Born January 1973: 57 in January 2030, so the pension opens on 1 February 2030.
    const a = onePerson("1973-01");
    const doc = planned(withPot(withAsset(a.doc, "stocks-isa", 20_000).doc, a.id, 400_000).doc, planInput([stops(a.id, "2027-01-01")]));
    const r = runPlan(doc);
    expect(r.firstShortfall).toEqual({ year: "2028/29", month: "2028-09-15", reason: "Cash and investments have run out, and pensions can't be used until 01/02/2030." });
    // January 2027 to January 2030 is 37 months: £37,000, and £20,000 to pay for it.
    expect(r.bridge).toEqual({ from: "2027-01-15", until: "2030-02-15", needed: p(37_000), available: p(20_000), shortToday: p(17_000) });
    expect(r.shortfallToday).toBe(p(17_000));
    for (const y of r.years.filter((x) => x.start < 2029)) expect([y.fromPensions, y.phase]).toEqual([0, "gap"]);
    expect(inYear(r, "2029/30")).toMatchObject({ fromPensions: p(2_000), phase: "retired" });
    expectBalanced(r, p(420_000));
  });

  it("uses the scheme's own date when there is one", () => {
    const a = onePerson("1973-01");
    const pot = withPot(a.doc, a.id, 400_000, { accessDate: day("2028-02-01") });
    const r = runPlan(planned(pot.doc, planInput([stops(a.id, "2027-01-01")])));
    expect(r.bridge?.shortToday).toBe(p(13_000));
  });

  it("opens a Lifetime ISA at 60 and savings with notice after six months, and says why others are left out", () => {
    const a = onePerson("1968-03");
    let doc = withAsset(a.doc, "lifetime-isa", 30_000, { ownerIds: [a.id], access: "locked" }).doc;
    doc = withAsset(doc, "notice", 6_000, { access: "notice" }).doc;
    doc = withAsset(doc, "fixed-term", 9_000, { access: "fixed-term" }).doc;
    doc = withAsset(doc, "property", 300_000, { access: "locked" }).doc;
    doc = withAsset(doc, "general-investment", 5_000, { access: "locked", nickname: "SYNTHETIC locked fund" }).doc;
    doc = withAsset(doc, "stocks-isa", 100, { currency: "USD", nickname: "SYNTHETIC dollars" }).doc;
    doc = withAsset(doc, "pension", 8_000, { nickname: "SYNTHETIC nobody's pension", ownerIds: [], access: "locked" }).doc;
    doc = planned(doc, planInput([stops(a.id, "2027-01-01")]));
    const r = runPlan(doc, p(6_000));
    expect(must(r.years[0])).toMatchObject({ locked: p(36_000) });
    // The notice account opens on 30 June, so it's there by July 2027; the ISA on 1 April 2028.
    expect(inYear(r, "2027/28")).toMatchObject({ locked: p(30_000) });
    expect(inYear(r, "2028/29")).toMatchObject({ locked: 0, fromInvestments: p(12_000) });
    // Between them, the small pension pays: nothing is short until everything has gone.
    expect(inYear(r, "2027/28")).toMatchObject({ fromPensions: p(3_000), shortfall: 0 });
    const { basis } = reportOf(doc, p(6_000));
    expect(basis.leftOut.map((x) => x.name).sort()).toEqual(["SYNTHETIC dollars", "SYNTHETIC fixed-term", "SYNTHETIC locked fund", "SYNTHETIC property"]);
    // One person in the plan, so a pension with no owner is theirs.
    expect(basis.counted.find((c) => c.name === "SYNTHETIC nobody's pension")).toMatchObject({ as: "pension" });
  });
});

describe("tax-free money and the limits on it", () => {
  it("can be taken as one lump sum when work stops, and is kept in cash", () => {
    const a = onePerson("1960-06");
    const doc = planned(withPot(a.doc, a.id, 200_000).doc, planInput([stops(a.id, "2026-01-01")], { taxFree: "upfront" }));
    const r = runPlan(doc);
    expect(must(r.years[0])).toMatchObject({ taxFreeLump: p(50_000), fromPensions: p(50_000), pensions: p(150_000) });
    expect(r.years.filter((y) => y.taxFreeLump > 0)).toHaveLength(1);
    expectBalanced(r, p(200_000));
  });

  it("never goes over the lump sum allowance, counting what was taken before", () => {
    const a = onePerson("1960-06", { lumpSumUsed: p(248_275) });
    const doc = planned(withPot(a.doc, a.id, 200_000).doc, planInput([stops(a.id, "2026-01-01")], { taxFree: "upfront" }));
    // £268,275 − £248,275 = £20,000 left.
    expect(must(runPlan(doc).years[0]).taxFreeLump).toBe(p(20_000));
  });

  it("takes from whoever has the lower income first, so both allowances are used", () => {
    const a = onePerson("1960-06", { statePensionWeekly: p(240) });
    const b = withPerson(a.doc, "SYNTHETIC Ben", "1960-06");
    const held = withPot(withPot(b.doc, a.id, 300_000).doc, b.id, 300_000);
    const r = runPlan(planned(held.doc, planInput([stops(a.id, "2026-01-01"), stops(b.id, "2026-01-01")], { essentialCosts: p(24_480) })));
    // £12,000 is needed above the State Pension. All from Ben: £9,000 taxable, no tax.
    expect(inYear(r, "2027/28")).toMatchObject({ fromPensions: p(12_000), tax: 0 });
  });
});

describe("pensions that pay an income", () => {
  const retired = (over: Partial<PensionIncomeInput> = {}) => {
    const a = onePerson("1960-06");
    return addPensionIncome(a.doc, income(a.id, over), T0).doc;
  };
  const only = (doc: WorkspaceDocument, cash = p(500_000)) => runPlan(planned(doc, planInput([stops(must(doc.persons[0]).id, "2026-01-01")])), cash);

  it("starts and ends on its dates, with a lump sum once", () => {
    const r = only(retired({ lumpSum: p(10_000), until: day("2029-12-31") }));
    // Three payments of £500 before April 2028, with the lump sum.
    expect(inYear(r, "2027/28").otherPensions).toBe(p(11_500));
    expect(inYear(r, "2028/29").otherPensions).toBe(p(6_000));
    expect(inYear(r, "2029/30").otherPensions).toBe(p(4_500));
    expect(inYear(r, "2030/31").otherPensions).toBe(0);
  });

  it("is never also counted as a pot, and rises only as the owner says", () => {
    const a = onePerson("1960-06");
    const pot = withAsset(a.doc, "pension", 90_000, { ownerIds: [a.id], access: "locked" });
    const doc = planned(addPensionIncome(pot.doc, income(a.id, { assetId: pot.asset.id, priceBasis: "today", inflation: { mode: "own", rate: "10" }, from: day("2026-01-01") }), T0).doc, planInput([stops(a.id, "2026-01-01")]));
    const report = reportOf(doc, p(100_000));
    expect(must(report.plan.years[0]).pensions).toBe(0);
    expect(report.basis.leftOut).toEqual([{ name: "SYNTHETIC pension", reason: 'Counted as the income "SYNTHETIC final salary" instead.' }]);
    expect(inYear(report.plan, "2028/29").otherPensions / inYear(report.plan, "2027/28").otherPensions).toBeCloseTo(1.1, 3);
  });

  it("converts an overseas pension, and says when it can't", () => {
    const doc = retired({ currency: "GHS" as never, annualAmount: 10_000_000, from: day("2026-01-01"), taxable: false });
    const none = reportOf(planned(doc, planInput([stops(must(doc.persons[0]).id, "2026-01-01")])), p(500_000));
    expect(inYear(none.plan, "2027/28").otherPensions).toBe(0);
    expect(none.basis.warnings).toContain('"SYNTHETIC final salary" isn\'t counted: there\'s no exchange rate between GHS and GBP.');
    const rated = saveFxRate(doc, { from: "GHS", to: "GBP", rate: "0.06", date: "2026-12-01", note: "" }, T0).doc;
    expect(inYear(only(rated), "2027/28").otherPensions).toBe(p(6_000));
  });
});

describe("inflation, growth and limits", () => {
  it("raises costs with prices and shows today's money", () => {
    const a = onePerson("1960-06");
    const doc = planned(setPlanningSettings(a.doc, { ...a.doc.planning, inflationRate: "3" }, T0), planInput([stops(a.id, "2026-01-01")]));
    const r = runPlan(doc, p(1_000_000));
    expect(inYear(r, "2030/31").living / inYear(r, "2029/30").living).toBeCloseTo(1.03, 3);
    const y = inYear(r, "2035/36");
    // Nine years and two and a half months of 3%.
    expect(y.total / y.totalToday).toBeCloseTo(1.03 ** (9 + 74 / 365.25), 2);
    expect(r.assetsAtEndToday).toBeLessThan(r.assetsAtEnd);
  });

  it("grows each kind of money at its own rate", () => {
    const a = onePerson("1985-06");
    const doc = planned(withPot(withAsset(a.doc, "stocks-isa", 10_000).doc, a.id, 20_000).doc, planInput([stops(a.id, "2050-01-01")], { cashReturn: "1", investmentReturn: "5", pensionReturn: "4", livingBasis: "plan" }));
    const y = inYear(runPlan(doc, p(1_000)), "2027/28");
    // January 2027 to March 2028 is 15 months of growth.
    expect(y.cash / p(1_000)).toBeCloseTo(1.01 ** 1.25, 4);
    expect(y.investments / p(10_000)).toBeCloseTo(1.05 ** 1.25, 4);
    expect(y.pensions / p(20_000)).toBeCloseTo(1.04 ** 1.25, 4);
  });

  it("is hurt more by poor years at the start than by the same ones at the end, while money is being taken out", () => {
    const a = onePerson("1960-06");
    const doc = planned(withAsset(a.doc, "stocks-isa", 500_000).doc, planInput([stops(a.id, "2026-01-01")], { essentialCosts: p(20_000), investmentReturn: "4" }));
    const report = reportOf(doc);
    const left = (key: string) => must(report.tests.find((t) => t.key === key)).run.assetsAtEnd;
    expect(left("poor-early")).toBeLessThan(left("poor-late"));
    expect(left("poor-late")).toBeLessThan(report.plan.assetsAtEnd);
    // With nothing taken out, the order makes no difference beyond rounding to the penny.
    const untouched = reportOf(planned(doc, { ...must(doc.retirement), livingBasis: "plan" }));
    const [early, late] = ["poor-early", "poor-late"].map((k) => must(untouched.tests.find((t) => t.key === k)).run.assetsAtEnd);
    expect(Math.abs(must(early) - must(late))).toBeLessThan(p(5));
    // Nobody is working, so there's nothing to test about stopping earlier or a year without pay.
    expect(report.tests.map((t) => t.key)).toEqual(["poor-early", "poor-late", "inflation", "longer"]);
  });

  it("keeps tax limits frozen until the year chosen, then raises them with prices", () => {
    const a = onePerson("1960-06");
    const tax = (bandsGrowFrom: number) => {
      const doc = planned(withPot(setPlanningSettings(a.doc, { ...a.doc.planning, inflationRate: "3" }, T0), a.id, 2_000_000).doc, planInput([stops(a.id, "2026-01-01")], { essentialCosts: p(30_000), bandsGrowFrom }));
      return runPlan(doc);
    };
    const [early, late] = [tax(2031), tax(2040)];
    expect(inYear(early, "2030/31").tax).toBe(inYear(late, "2030/31").tax);
    expect(inYear(early, "2035/36").tax).toBeLessThan(inYear(late, "2035/36").tax);
  });
});

describe("working, then stopping", () => {
  let h: ScenarioHousehold;
  let doc: WorkspaceDocument;
  let person: PensionIncomeInput["personId"];
  let partner: PensionIncomeInput["personId"];
  beforeAll(async () => {
    h = await scenarioHousehold();
    const a = withPerson(h.doc, "SYNTHETIC Ada", "1972-05", { statePensionWeekly: p(230) });
    const b = withPerson(a.doc, "SYNTHETIC Ben", "1974-08", { statePensionWeekly: p(180), otherIncome: p(1_200) });
    person = a.id;
    partner = b.id;
    const potA = withPot(b.doc, a.id, 180_000);
    const potB = withPot(withAsset(potA.doc, "stocks-isa", 60_000).doc, b.id, 90_000, { taxFreePercent: "0" });
    let next = addJob(potB.doc, jobInput(a.id, { name: "SYNTHETIC main job", annualSalary: p(45_000), seriesId: h.salary.id, bonus: p(2_000), bonusMonth: 9, pension: pension({ employeePercent: "5", employerPercent: "8", assetId: potA.asset.id }) }), T0).doc;
    next = addJob(next, jobInput(b.id, { name: "SYNTHETIC second job", annualSalary: p(24_000), pension: pension({ method: "relief-at-source", employeePercent: "5", employerPercent: "3" }) }), T0).doc;
    next = addPensionIncome(next, income(b.id, { from: day("2040-01-01"), lumpSum: p(9_000), priceBasis: "today", inflation: { mode: "household", rate: null } }), T0).doc;
    next = setPlanningSettings(next, { ...next.planning, inflationRate: "2.5" }, T0);
    doc = planned(next, planInput([stops(a.id, "2035-06-01", { reducedFrom: day("2032-06-01"), reducedPercent: 50 }), stops(b.id, "2037-09-01")], { livingBasis: "entered", essentialCosts: p(20_000), flexibleCosts: p(6_000), cashReturn: "2", investmentReturn: "5", pensionReturn: "4.5", payGrowth: "3", cashBuffer: p(5_000) }));
  });

  it("adds up every year in the plan and in every test, with no balance below zero", () => {
    const ctx = retirementContext(doc, TODAY);
    const result = retirementReport(doc, ctx);
    if (!result.ready) throw new Error("not ready");
    const { plan, tests } = result.report;
    const held = ctx.startingCash + p(180_000 + 60_000 + 90_000);
    for (const r of [plan, ...tests.map((t) => t.run)]) expectBalanced(r, held);
    expect(tests.map((t) => t.key)).toEqual(["earlier", "later", "poor-early", "poor-late", "inflation", "longer", "no-pay", `alone-${partner}`, `alone-${person}`]);
    // Doing it again gives the same answer.
    expect(retirementReport(doc, ctx)).toEqual(result);
  });

  it("pays a full year's take-home as the pay screen does, then part-time, then nothing", () => {
    const r = runRetirement(doc, retirementContext(doc, TODAY));
    const both = personPay(doc, person, 2026).year.takeHome + personPay(doc, partner, 2026).year.takeHome;
    const full = inYear(r, "2027/28");
    // 3% more pay than this year, less a little more tax than 3%.
    expect(full.pay / both).toBeGreaterThan(1.02);
    expect(full.pay / both).toBeLessThan(1.03);
    expect(full.pensionAdded).toBeGreaterThan(p(45_000 * 1.03 * 0.13));
    expect([full.phase, inYear(r, "2033/34").phase, inYear(r, "2038/39").phase]).toEqual(["working", "part-time", "retired"]);
    expect(inYear(r, "2036/37").phase).toBe("some-stopped");
    expect(inYear(r, "2033/34").pay).toBeLessThan(inYear(r, "2031/32").pay * 0.85);
    expect(inYear(r, "2038/39").pay).toBe(0);
    expect(inYear(r, "2038/39").pensionAdded).toBe(0);
    expect(must(full.ages[0])).toEqual({ personId: person, age: 55 });
  });

  it("does each test the way it says", () => {
    const { plan, tests } = (() => {
      const r = retirementReport(doc, retirementContext(doc, TODAY));
      if (!r.ready) throw new Error("not ready");
      return r.report;
    })();
    const left = (key: string) => must(tests.find((t) => t.key === key)).run;
    const score = (r: RetirementRun) => r.assetsAtEndToday - r.shortfallToday;
    expect(score(left("earlier"))).toBeLessThan(score(plan));
    expect(score(left("later"))).toBeGreaterThan(score(plan));
    expect(score(left("poor-early"))).toBeLessThan(score(plan));
    expect(score(left("inflation"))).toBeLessThan(score(plan));
    expect(left("longer").until).toBe("2069-08-31");
    expect(inYear(left("no-pay"), "2027/28").pay).toBeLessThan(inYear(plan, "2027/28").pay / 2);
    const alone = left(`alone-${partner}`);
    expect(inYear(alone, "2040/41").ages).toHaveLength(1);
    expect(inYear(alone, "2040/41").living / inYear(plan, "2040/41").living).toBeCloseTo(0.7, 4);
    expect(inYear(alone, "2045/46").statePension).toBeLessThan(inYear(plan, "2045/46").statePension);
    // Ben has gone in this one; half his pension carries on to Ada.
    const other = left(`alone-${person}`);
    expect(inYear(other, "2045/46").otherPensions / inYear(plan, "2045/46").otherPensions).toBeCloseTo(0.5, 3);
  });

  it("keeps the plan's own spending when that's the basis, and uses everything recorded", () => {
    const own = planned(doc, { ...must(doc.retirement), livingBasis: "plan" });
    const r = runRetirement(own, retirementContext(own, TODAY));
    // The linked mortgage ends in December 2046.
    // £900 a month, then more for three months when the fixed rate ends in December 2027.
    expect(inYear(r, "2027/28").loans).toBeGreaterThan(p(900 * 12 + 3 * 160));
    expect(inYear(r, "2027/28").loans).toBeLessThan(p(900 * 12 + 3 * 175));
    expect(inYear(r, "2047/48").loans).toBe(0);
    expect(inYear(r, "2027/28").plans).toBeGreaterThan(0);
    const { warnings } = reportOf(own).basis;
    expect(warnings.some((w) => w.startsWith("Everyday spending isn't in your forecast"))).toBe(true);
    expect(warnings.some((w) => w.startsWith("Tax after 2026/27 uses that year's figures"))).toBe(true);
  });

  it("is quick enough to run as the owner types", () => {
    const ctx = retirementContext(doc, TODAY);
    const started = performance.now();
    retirementReport(doc, ctx);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it("exports every year of the plan and its tests", () => {
    const r = retirementReport(doc, retirementContext(doc, TODAY));
    if (!r.ready) throw new Error("not ready");
    const lines = retirementCsv(doc, r.report).split("\r\n");
    expect(lines[1]).toContain("not a prediction or advice");
    expect(lines.some((l) => l.startsWith("Test,Tax year,Stage,Age: SYNTHETIC Ada,Age: SYNTHETIC Ben,Pay after tax (GBP)"))).toBe(true);
    expect(lines.filter((l) => l.startsWith("Your plan,"))).toHaveLength(r.report.plan.years.length);
    expect(lines.filter((l) => l.startsWith("Higher inflation,"))).toHaveLength(r.report.plan.years.length);
    expect(lines.join("")).not.toMatch(/NaN|undefined/);
  });

  it("gives a scenario a short result, or none when there's no plan", () => {
    const ctx = retirementContext(doc, TODAY);
    const run = runRetirement(doc, ctx);
    expect(retirementOutcome(doc, ctx)).toEqual({ firstShortfall: run.firstShortfall?.year ?? null, shortfallToday: run.shortfallToday, assetsAtEndToday: run.assetsAtEndToday, bridgeShort: run.bridge?.shortToday ?? 0 });
    expect(retirementOutcome({ ...doc, retirement: null }, ctx)).toBeNull();
  });
});

describe("what it needs first, and what it warns about", () => {
  it("lists everything missing in plain words", () => {
    const a = onePerson("1970-01");
    expect(retirementNeeds(a.doc)).toEqual(["Set up your retirement plan first."]);
    const b = withPerson(a.doc, "SYNTHETIC Ben", null);
    let doc = addJob(b.doc, jobInput(a.id), T0).doc;
    doc = planned({ ...doc, planning: { ...doc.planning, inflationRate: null }, household: { ...doc.household, reportingCurrency: "GHS" as never } }, planInput([stops(b.id, "2035-01-01")]));
    expect(retirementNeeds(doc)).toEqual([
      "Set household inflation in Goals & plans → Assumptions. Costs this far ahead mean little without it.",
      "Add SYNTHETIC Ben's month of birth in Pay and tax.",
      "Add SYNTHETIC Ada to the retirement plan: they have a job.",
      "Add an exchange rate between GBP and GHS in Reconciliation → Exchange rates.",
    ]);
    expect(retirementReport(doc, contextOf(doc))).toMatchObject({ ready: false });
    expect(() => runPlan(doc)).toThrow(/Set household inflation/);
  });

  it("warns when pay isn't linked to a job, and when a State Pension is missing", async () => {
    const h = await scenarioHousehold();
    const a = withPerson(h.doc, "SYNTHETIC Ada", "1972-05");
    const settings = setPlanningSettings(a.doc, { ...a.doc.planning, inflationRate: "2" }, T0);
    const unlinked = planned(settings, planInput([stops(a.id, "2035-01-01")]));
    const first = retirementReport(unlinked, retirementContext(unlinked, TODAY));
    if (!first.ready) throw new Error("not ready");
    expect(first.report.basis.warnings.some((w) => w.includes("isn't linked to a job, so it carries on"))).toBe(true);
    expect(first.report.basis.warnings).toContain("No State Pension is counted for SYNTHETIC Ada. Add the amount from their own forecast on GOV.UK.");
    const both = addJob(unlinked, jobInput(a.id), T0).doc;
    const second = retirementReport(both, retirementContext(both, TODAY));
    if (!second.ready) throw new Error("not ready");
    expect(second.report.basis.warnings.some((w) => w.includes("link it to the job in Pay and tax"))).toBe(true);
    // Someone already drawing a State Pension that may also be in the statements.
    const drawing = saveTaxProfile(unlinked, { ...EMPTY_PROFILE(a.id), birthMonth: "1950-01", statePensionWeekly: p(200) }, T0);
    const third = retirementReport(drawing, retirementContext(drawing, TODAY));
    if (!third.ready) throw new Error("not ready");
    expect(third.report.basis.warnings.some((w) => w.includes("it's counted twice"))).toBe(true);
  });

  it("warns about a pension that opens while still working, and living costs with no rate", () => {
    const a = onePerson("1970-01");
    const pot = withPot(addJob(a.doc, jobInput(a.id, { pension: pension({ employeePercent: "5" }) }), T0).doc, a.id, 50_000);
    const doc = planned(pot.doc, planInput([stops(a.id, "2037-01-01")], { livingCurrency: "GHS" as never }));
    const { warnings } = reportOf(doc).basis;
    expect(warnings.some((w) => w.startsWith("SYNTHETIC Ada could take pension money while still working"))).toBe(true);
    expect(warnings).toContain("There's no exchange rate for GHS, so living costs aren't counted. Add one in Reconciliation → Exchange rates.");
  });

  it("works in another reporting currency, converting pay and pensions from pounds", () => {
    const a = onePerson("1960-06", { statePensionWeekly: p(240) });
    const ghs = saveFxRate({ ...a.doc, household: { ...a.doc.household, reportingCurrency: "GHS" as never } }, { from: "GBP", to: "GHS", rate: "20", date: "2026-12-01", note: "" }, T0).doc;
    const doc = planned(withPot(ghs, a.id, 100_000).doc, planInput([stops(a.id, "2026-01-01")]));
    const r = runPlan(doc);
    expect(inYear(r, "2027/28").statePension).toBe(p(12_480 * 20));
    expect(inYear(r, "2027/28").living).toBe(p(12_000 * 20));
    expectBalanced(r, p(100_000 * 20));
  });

  it("stops after 50 years, and follows someone past the chosen age for at least a year", () => {
    const young = onePerson("2000-01");
    const r = reportOf(planned(young.doc, planInput([stops(young.id, "2060-01-01")], { untilAge: 110, livingBasis: "plan" })));
    expect(r.plan.until).toBe("2076-12-31");
    expect(r.basis.warnings.some((w) => w.startsWith("The plan stops after 50 years"))).toBe(true);
    const old = onePerson("1930-01");
    expect(runPlan(planned(old.doc, planInput([stops(old.id, "2000-01-01")], { untilAge: 90 }))).until).toBe("2027-12-31");
  });

  it("keeps a pot's details when its person leaves it out of the plan", () => {
    const a = onePerson("1960-06");
    const b = withPerson(a.doc, "SYNTHETIC Ben", "1962-06");
    const held = withPot(b.doc, b.id, 10_000);
    const r = reportOf(planned(savePensionPot(held.doc, { assetId: held.asset.id, personId: b.id, accessDate: null, taxFreePercent: "25" }, T0), planInput([stops(a.id, "2026-01-01")])));
    expect(r.basis.leftOut).toEqual([{ name: "SYNTHETIC pension", reason: "Say whose pension it is in Pay & retirement → Retirement." }]);
  });
});
