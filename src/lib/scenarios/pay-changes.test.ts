/**
 * Pay, pension and retirement changes in scenarios (PRD §11.3, §11.7, §12):
 * what each does to cash, take-home pay and retirement, against figures
 * worked out by hand. SYNTHETIC household.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, must, T0 } from "../../../tests/support/ledger";
import { jobInput, p } from "../../../tests/support/pay";
import { payHousehold, type PayHousehold } from "../../../tests/synthetic/pay";
import { scenarioHousehold, TODAY } from "../../../tests/synthetic/scenarios";
import type { LocalDate } from "../dates";
import { newId } from "../ids";
import { addJob, compareChoices, choiceChanges, type ChoiceInput } from "../tax";
import type { ScenarioChange, WorkspaceDocument } from "../workspace/schema";
import { adoptScenario, checkChange, outcomeRows, describeChange, evaluateScenario, reviewAdoption, saveScenario, scenarioContext, type ScenarioContext } from "./index";

const d = (s: string) => s as LocalDate;
let h: PayHousehold;
let ctx: ScenarioContext;
beforeAll(async () => {
  h = await payHousehold();
  ctx = scenarioContext(h.doc, TODAY);
});
const sacrifice = (over: Partial<Extract<ScenarioChange, { kind: "sacrifice" }>> = {}): ScenarioChange => ({ kind: "sacrifice", jobId: h.job, method: "sacrifice", monthly: p(200), bonus: 0, from: d("2027-01-01"), until: null, ...over });
const pay = (over: Partial<Extract<ScenarioChange, { kind: "pay" }>> = {}): ScenarioChange => ({ kind: "pay", jobId: h.job, annualSalary: p(48_000), from: d("2027-01-01"), ...over });
const retire = (over: Partial<Extract<ScenarioChange, { kind: "retire" }>> = {}): ScenarioChange => ({ kind: "retire", personId: h.ada, workEnds: d("2027-06-01"), reducedFrom: null, reducedPercent: 100, ...over });
const laterLife = (over: Partial<Extract<ScenarioChange, { kind: "later-life" }>> = {}): ScenarioChange => ({ kind: "later-life", livingCosts: null, investmentReturn: null, pensionReturn: null, untilAge: null, ...over });
const run = (...changes: ScenarioChange[]) => evaluateScenario(h.doc, changes, ctx);
const gain = (...changes: ScenarioChange[]) => {
  const r = run(...changes);
  expect(r.issues).toEqual([]);
  return must(r.outcome.closings.at(-1)) - must(r.plan.closings.at(-1));
};

describe("pay and pensions in a scenario", () => {
  it("takes the cost after tax and National Insurance from cash, not the whole amount", () => {
    // £200 a month saves 20% tax and 8% NI: £144 less. September's bonus month saves only 2% NI: £156 less.
    expect(gain(sacrifice())).toBe(-p(11 * 144 + 156));
    // For three months only.
    expect(gain(sacrifice({ until: d("2027-03-31") }))).toBe(-p(3 * 144));
    const r = run(sacrifice());
    // A whole year at this year's rates, with the employer's 8% unchanged: £2,400 more in the pension.
    expect(must(r.outcome.pay).pensionAdded - must(r.plan.pay).pensionAdded).toBe(p(2_400));
    expect(must(r.outcome.pay).takeHome - must(r.plan.pay).takeHome).toBe(-p(11 * 144 + 156));
    expect(r.notes.some((n) => n.startsWith("Changes to pay are worked out from the jobs"))).toBe(true);
  });

  it("puts less into the pension when the same pay is taken first and paid in from take-home pay", () => {
    // The same £1,740 of take-home pay, with 20% tax relief added back: £2,175, not £2,400.
    const topUp = sacrifice({ method: "top-up" });
    expect(gain(topUp)).toBe(gain(sacrifice()));
    expect(must(run(topUp).outcome.pay).pensionAdded - must(ctx.planOutcome.pay).pensionAdded).toBe(p(2_175));
  });

  it("gives up part of a bonus once, in its month", () => {
    // September's pay is over the upper NI limit, so £500 of bonus saves 20% and 2%.
    expect(gain(sacrifice({ monthly: 0, bonus: p(500) }))).toBe(-p(390));
    expect(gain(sacrifice({ monthly: 0, bonus: p(500), from: d("2027-10-01") }))).toBe(0);
  });

  it("changes a salary after tax, NI and the pension that goes with it", () => {
    // £3,000 more, 5% of it sacrificed: £2,850, taxed at 20% and 8%, except in September (2%).
    expect(Math.abs(gain(pay()) - p((2_850 / 12) * (11 * 0.72 + 0.78)))).toBeLessThanOrEqual(12);
    expect(gain(pay({ annualSalary: 0 }))).toBeLessThan(-p(30_000));
  });

  it("doesn't count a change to pay that a job loss has already stopped", () => {
    const stop: ScenarioChange = { kind: "income", seriesId: h.salary.id, percent: -100, from: d("2027-04-01"), until: null };
    expect(gain(stop, sacrifice()) - gain(stop)).toBe(-p(3 * 144));
  });

  it("says why when it can't be worked out", () => {
    const missing = run(sacrifice({ jobId: newId("job") }));
    expect(missing.issues).toHaveLength(1);
    const ghs = { ...h.doc, household: { ...h.doc.household, reportingCurrency: "GHS" as never }, fxRates: [] } as WorkspaceDocument;
    const r = evaluateScenario(ghs, [sacrifice()], scenarioContext(ghs, TODAY));
    expect(r.notes).toContain("Changes to pay aren't in the cash figures: there's no exchange rate between GBP and GHS.");
    expect(r.outcome.retirement).toBeNull();
  });
});

describe("retirement in a scenario", () => {
  it("stops linked pay in the forecast and moves the whole plan", () => {
    // Seven pay days of £3,000, from June to December.
    expect(gain(retire())).toBe(-p(21_000));
    const r = run(retire());
    expect(must(r.outcome.retirement).assetsAtEndToday - must(r.outcome.retirement).shortfallToday).toBeLessThan(must(r.plan.retirement).assetsAtEndToday - must(r.plan.retirement).shortfallToday);
    expect(r.notes.some((n) => n.startsWith("Cash here doesn't include money taken from investments"))).toBe(true);
  });

  it("drops linked pay to part-time, by less than the cut because less tax is due", () => {
    const g = gain(retire({ workEnds: d("2035-06-01"), reducedFrom: d("2027-07-01"), reducedPercent: 50 }));
    expect(g).toBeLessThan(-p(6 * 1_500 * 0.85));
    expect(g).toBeGreaterThan(-p(6 * 1_500));
  });

  it("changes only the retirement figures it names", () => {
    const r = run(laterLife({ livingCosts: p(40_000), investmentReturn: "1", pensionReturn: "1", untilAge: 95 }));
    expect(r.outcome.closings).toEqual(r.plan.closings);
    expect(must(r.outcome.retirement).shortfallToday).toBeGreaterThan(must(r.plan.retirement).shortfallToday);
  });

  it("counts extra investing until work stops", () => {
    const r = run({ kind: "invest", monthly: p(300), lump: p(1_000), from: d("2027-01-01"), annualReturn: "3" });
    expect(must(r.outcome.retirement)).not.toEqual(r.plan.retirement);
    expect(r.issues).toEqual([]);
  });

  it("says when someone isn't in the plan", () => {
    const none = { ...h.doc, retirement: null };
    const r = evaluateScenario(none, [retire(), laterLife({ untilAge: 95 })], scenarioContext(none, TODAY));
    expect(r.issues.length).toBe(2);
  });
});

describe("checking, describing and comparing them", () => {
  it("describes each in plain words, even when its record has gone", () => {
    const all = [sacrifice({ bonus: p(500) }), sacrifice({ method: "top-up", until: d("2027-06-30") }), pay(), retire({ reducedFrom: d("2027-02-01"), reducedPercent: 60 }), laterLife({ livingCosts: p(30_000), investmentReturn: "-2", pensionReturn: "3", untilAge: 95 })];
    expect(all.map((c) => describeChange(h.doc, c))).toEqual([
      '"SYNTHETIC main job": £200.00 a month and £500.00 of each bonus of pay before tax goes into the workplace pension by salary sacrifice, from 01/01/2027',
      '"SYNTHETIC main job": £200.00 a month of pay before tax goes into another pension, paid from take-home pay, from 01/01/2027 to 30/06/2027',
      '"SYNTHETIC main job": salary £48,000.00 a year before tax, from 01/01/2027',
      "SYNTHETIC Ada stops work on 01/06/2027, after working part-time at 60% of full pay from 01/02/2027",
      "Retirement: living costs £30,000.00 a year in today's money, investments return −2% a year, pensions return 3% a year, followed to age 95",
    ]);
    const empty = { ...h.doc, jobs: [], persons: [], retirement: null };
    for (const c of all) expect(describeChange(empty, c)).not.toContain("undefined");
    expect(all.map((c) => checkChange(h.doc, c))).toEqual(all);
  });

  it.each<[string, () => ScenarioChange, RegExp]>([
    ["no amount", () => sacrifice({ monthly: 0 }), /each month, part of a bonus, or both/],
    ["no job", () => sacrifice({ jobId: "" as never }), /Choose the job/],
    ["an end before its start", () => sacrifice({ until: d("2026-01-01") }), /before the start/],
    ["no job for a new salary", () => pay({ jobId: "" as never }), /Choose the job/],
    ["a salary with no date", () => pay({ from: "" as never }), /date/],
    ["nobody to retire", () => retire({ personId: "" as never }), /Choose the person/],
    ["part-time after stopping", () => retire({ reducedFrom: d("2028-01-01"), reducedPercent: 50 }), /before they stop/],
    ["no retirement change", () => laterLife(), /at least one thing/],
    ["a return in words", () => laterLife({ pensionReturn: "good" }), /return on pensions/],
    ["an age out of range", () => laterLife({ untilAge: 130 }), /60 to 120/],
  ])("refuses %s", (_, change, message) => {
    expect(() => checkChange(h.doc, change())).toThrow(message);
  });

  it("adds rows for pay and retirement to a comparison only when there are figures", async () => {
    const plain = await scenarioHousehold();
    const none = scenarioContext(plain.doc, TODAY).planOutcome;
    expect([none.pay, none.retirement]).toEqual([null, null]);
    const r = run(sacrifice());
    const rows = outcomeRows([r.plan, r.outcome]);
    const keys = rows.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(["take-home", "pay-tax", "pension-added", "retirement-shortfall", "retirement-unpaid", "retirement-bridge", "retirement-left"]));
    expect(outcomeRows([none]).some((x) => x.key.startsWith("retirement") || x.key === "take-home")).toBe(false);
  });
});

describe("using them in the plan", () => {
  it("updates the retirement plan, and says why recorded pay isn't changed", () => {
    const changes = [sacrifice(), sacrifice({ method: "top-up" }), pay(), retire({ workEnds: d("2034-01-01") }), laterLife({ livingCosts: p(30_000), untilAge: 95 })];
    const saved = saveScenario(h.doc, { id: null, name: "SYNTHETIC sooner", note: "", changes, packs: [] }, TODAY, T0);
    expectValid(saved.doc);
    const { rows } = reviewAdoption(h.doc, changes, ctx.series, TODAY, T0);
    expect(rows.map((r) => r.applies)).toEqual([false, false, false, true, true]);
    expect(rows[0]?.detail).toContain("Agree it with your employer");
    expect(rows[3]?.detail).toBe("Your retirement plan changes: work ends on 01/01/2034 (was 01/06/2035).");
    const doc = expectValid(adoptScenario(saved.doc, saved.scenario.id, ctx.series, TODAY, T0).doc);
    expect(doc.retirement).toMatchObject({ essentialCosts: p(30_000), flexibleCosts: 0, untilAge: 95 });
    expect(doc.retirement?.people.find((x) => x.personId === h.ada)?.workEnds).toBe("2034-01-01");
    expect(doc.planSnapshots.at(-1)?.retirement).toEqual(h.doc.retirement);
    expect(doc.jobs).toEqual(h.doc.jobs);
    const none = { ...h.doc, retirement: null };
    expect(reviewAdoption(none, [retire(), laterLife({ untilAge: 95 })], ctx.series, TODAY, T0).rows.map((r) => r.applies)).toEqual([false, false]);
  });

  it("turns a pension choice into a scenario that costs what the comparison said", () => {
    const input: ChoiceInput = { jobId: h.job, monthly: p(200), bonus: 0, everyYear: true, years: 10, cashReturn: "2", investmentReturn: "4", pensionReturn: "4", laterTax: "20", debtId: null, taxYear: 2026 };
    const c = compareChoices(h.doc, input, TODAY);
    const changes = choiceChanges(h.doc, input, "sacrifice", c, TODAY);
    expect(changes).toMatchObject([{ kind: "sacrifice", method: "sacrifice", jobId: h.job, monthly: p(200) }]);
    const r = run(...changes);
    expect(must(r.outcome.pay).takeHome - must(r.plan.pay).takeHome).toBe(must(c.choices.find((x) => x.key === "sacrifice")).takeHomeChange);
  });

  it("leaves someone with no linked pay out of the forecast's stages", () => {
    const more = addJob(h.doc, jobInput(h.ben, { name: "SYNTHETIC third" }), T0).doc;
    expect(scenarioContext(more, TODAY).plan.warnings.some((w) => w.includes("SYNTHETIC third"))).toBe(false);
  });
});
