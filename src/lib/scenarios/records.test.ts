/**
 * Saving, adopting and comparing scenarios, and decision records (PRD §12).
 * SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, later, must, T0 } from "../../../tests/support/ledger";
import { scenarioHousehold, TODAY, type ScenarioHousehold } from "../../../tests/synthetic/scenarios";
import { addDays, type LocalDate } from "../dates";
import { readXlsx } from "../export/xlsx-read";
import { newId } from "../ids";
import { addPlannedItem, setPlanningSettings } from "../planning";
import { DECISION_OUTCOMES, MAX_PLAN_SNAPSHOTS, MAX_SCENARIO_VERSIONS, MAX_SCENARIOS, SCENARIO_CHANGE_KINDS, type ScenarioChange, type WorkspaceDocument } from "../workspace/schema";
import {
  addDecision,
  adoptScenario,
  CHANGE_LABELS,
  checkChange,
  compareScenarios,
  compareText,
  comparisonCsv,
  comparisonWorkbook,
  currentVersion,
  DECISION_LABELS,
  describeChange,
  duplicateScenarios,
  evaluateScenario,
  recalculateScenarios,
  removeDecision,
  removePlanSnapshot,
  removeScenarios,
  reviewAdoption,
  saveScenario,
  scenarioContext,
  setScenarioStatus,
  updateDecision,
  type DecisionInput,
  type ScenarioInput,
} from "./index";

const d = (s: string) => s as LocalDate;
let h: ScenarioHousehold;
const all = (): ScenarioChange[] => [
  { kind: "inflation", rate: "4", periods: [{ from: d("2028-01-01"), rate: "3" }] },
  { kind: "fx", currency: "GHS", percent: 12.5 },
  { kind: "income", seriesId: h.salary.id, percent: 10, from: d("2027-04-01"), until: null },
  { kind: "everyday", percent: -5, from: d("2027-01-01"), until: d("2027-06-30") },
  { kind: "item", name: "SYNTHETIC course", direction: "out", amount: 25_000, currency: "GBP", frequency: "monthly", start: d("2026-11-20"), end: d("2027-10-31"), inflated: true },
  { kind: "planned", itemId: h.car, skip: false, amount: 500_000, shiftMonths: 2 },
  { kind: "planned", itemId: h.nursery, skip: false, amount: 40_000, shiftMonths: 0 },
  { kind: "goal", goalId: h.school, costPercent: 10, shiftMonths: 6, monthlySaving: 30_000, assumedReturn: "5", inflationRate: "6" },
  { kind: "allocation", earmarkId: h.pot, goalId: h.school, amount: 350_000 },
  { kind: "release", earmarkId: h.pot, amount: 200_000 },
  { kind: "overpay", debtId: h.mortgage, monthly: 20_000, from: d("2027-01-01"), lump: 100_000, lumpDate: d("2027-03-01") },
  { kind: "refinance", debtId: h.loan, from: d("2027-06-01"), rate: "5", termMonths: 24, fee: 10_000, feeAdded: true },
  { kind: "loan-rate", debtId: h.mortgage, from: d("2028-01-01"), rate: "7" },
  { kind: "invest", monthly: 5_000, lump: 50_000, from: d("2027-02-01"), annualReturn: "-3.5" },
];
const input = (over: Partial<ScenarioInput> = {}): ScenarioInput => ({ id: null, name: "SYNTHETIC overpay", note: "", changes: [{ kind: "overpay", debtId: h.mortgage, monthly: 20_000, from: d("2027-01-01"), lump: 0, lumpDate: null }], packs: [], ...over });
const save = (doc: WorkspaceDocument, over: Partial<ScenarioInput> = {}, today = TODAY) => {
  const r = saveScenario(doc, input(over), today, T0);
  expectValid(r.doc);
  return r;
};

beforeAll(async () => {
  h = await scenarioHousehold();
});

describe("changes", () => {
  it("describes every kind in plain words, and still does when its record is gone", () => {
    expect(all().map((c) => describeChange(h.doc, c))).toEqual([
      "Household inflation 4% a year, then 3% from 01/01/2028",
      "1 GHS is worth 12.5% more in GBP",
      `"${h.salary.name}" +10% from 01/04/2027`,
      "Everyday spending −5% from 01/01/2027 to 30/06/2027",
      "New cost: SYNTHETIC course, £250.00 every month from 20/11/2026 to 31/10/2027, growing with inflation",
      '"SYNTHETIC car": £5,000.00, 2 months later',
      '"SYNTHETIC nursery": £400.00',
      'Goal "SYNTHETIC school": costs +10%, payments 6 months later, saving £300.00 a month, assumed return 5% a year, its own inflation 6% a year',
      '"SYNTHETIC family pot": £3,500.00 for goal "SYNTHETIC school"',
      'Free up £2,000.00 of "SYNTHETIC family pot"',
      '"SYNTHETIC mortgage": pay £200.00 more a month from 01/01/2027 and a lump sum of £1,000.00 on 01/03/2027',
      '"SYNTHETIC loan": new deal at 5% from 01/06/2027, over 2 years, £100.00 fee added to the loan',
      '"SYNTHETIC mortgage": rate 7% from 01/01/2028',
      "Invest £50.00 a month and a lump sum of £500.00 from 01/02/2027, assuming −3.5% a year",
    ]);
    // The four kinds for pay and retirement are in pay-changes.test.ts.
    expect(new Set([...all().map((c) => c.kind), "sacrifice", "pay", "retire", "later-life"])).toEqual(new Set(SCENARIO_CHANGE_KINDS));
    expect(Object.keys(CHANGE_LABELS).sort()).toEqual([...SCENARIO_CHANGE_KINDS].sort());
    const empty: WorkspaceDocument = { ...h.doc, recurring: [], plannedItems: [], goals: [], earmarks: [], liabilities: [] };
    for (const c of all()) expect(describeChange(empty, c)).not.toContain("undefined");
    expect(describeChange(empty, { kind: "planned", itemId: h.car, skip: true, amount: null, shiftMonths: 0 })).toBe('"a removed planned item" left out');
    expect(describeChange(h.doc, { kind: "income", seriesId: null, percent: -100, from: d("2027-01-01"), until: null })).toBe("All regular income stops from 01/01/2027");
    expect(describeChange(h.doc, { kind: "goal", goalId: h.school, costPercent: 0, shiftMonths: -1, monthlySaving: 0, assumedReturn: null, inflationRate: null })).toBe('Goal "SYNTHETIC school": payments 1 month earlier, no monthly saving');
    expect(describeChange(h.doc, { kind: "refinance", debtId: h.loan, from: d("2027-06-01"), rate: "5", termMonths: null, fee: 100, feeAdded: false })).toContain("keeping its end date, £1.00 fee paid up front");
    expect(describeChange(h.doc, { kind: "refinance", debtId: h.loan, from: d("2027-06-01"), rate: "5", termMonths: 30, fee: 0, feeAdded: false })).toContain("over 30 months");
  });

  it.each<[string, () => ScenarioChange, RegExp]>([
    ["an inflation rate in words", () => ({ kind: "inflation", rate: "high", periods: [] }), /inflation rate as a percentage/],
    ["two rates on one date", () => ({ kind: "inflation", rate: "3", periods: [{ from: d("2028-01-01"), rate: "1" }, { from: d("2028-01-01"), rate: "2" }] }), /same date/],
    ["the household's own currency", () => ({ kind: "fx", currency: "GBP" as never, percent: 5 }), /Choose the other currency/],
    ["a currency losing everything", () => ({ kind: "fx", currency: "GHS" as never, percent: -100 }), /above −100/],
    ["no income change", () => ({ kind: "income", seriesId: null, percent: 0, from: TODAY, until: null }), /other than 0%/],
    ["an end before the start", () => ({ kind: "everyday", percent: 5, from: TODAY, until: d("2026-01-01") }), /before the start/],
    ["an unnamed item", () => ({ kind: "item", name: "  ", direction: "out", amount: 1, currency: "GBP" as never, frequency: "once", start: TODAY, end: null, inflated: false }), /Enter what it is/],
    ["an item with an account number", () => ({ kind: "item", name: "To 99990001", direction: "out", amount: 1, currency: "GBP" as never, frequency: "once", start: TODAY, end: null, inflated: false }), /account or phone/],
    ["an item of nothing", () => ({ kind: "item", name: "X", direction: "out", amount: 0, currency: "GBP" as never, frequency: "once", start: TODAY, end: null, inflated: false }), /positive amount/],
    ["an unchanged planned item", () => ({ kind: "planned", itemId: h.car, skip: false, amount: null, shiftMonths: 0 }), /Leave it out, or change/],
    ["a move of half a month", () => ({ kind: "planned", itemId: h.car, skip: false, amount: null, shiftMonths: 0.5 }), /whole number of months/],
    ["an unchanged goal", () => ({ kind: "goal", goalId: h.school, costPercent: 0, shiftMonths: 0, monthlySaving: null, assumedReturn: null, inflationRate: null }), /at least one thing/],
    ["no extra payment", () => ({ kind: "overpay", debtId: h.mortgage, monthly: 0, from: TODAY, lump: 0, lumpDate: null }), /a lump sum, or both/],
    ["a lump sum with no date", () => ({ kind: "overpay", debtId: h.mortgage, monthly: 0, from: TODAY, lump: 5, lumpDate: null }), /date of the lump sum/],
    ["a 60-year term", () => ({ kind: "refinance", debtId: h.mortgage, from: TODAY, rate: "4", termMonths: 720, fee: 0, feeAdded: false }), /up to 50/],
    ["nothing invested", () => ({ kind: "invest", monthly: 0, lump: 0, from: TODAY, annualReturn: "5" }), /a lump sum, or both/],
    ["losing more than everything", () => ({ kind: "invest", monthly: 1, lump: 0, from: TODAY, annualReturn: "-100" }), /assumed return/],
  ])("refuses %s", (_what, change, message) => {
    expect(() => checkChange(h.doc, change())).toThrow(message);
  });

  it("tidies what was typed", () => {
    expect(checkChange(h.doc, { kind: "inflation", rate: " 3.5% ", periods: [{ from: d("2029-01-01"), rate: "2" }, { from: d("2028-01-01"), rate: "1%" }] })).toEqual({ kind: "inflation", rate: "3.5", periods: [{ from: "2028-01-01", rate: "1" }, { from: "2029-01-01", rate: "2" }] });
    for (const c of all()) expect(checkChange(h.doc, c)).toEqual(c);
  });
});

describe("saving", () => {
  it("keeps every version with the results it gave then", () => {
    const first = save(h.doc, { note: "first try" });
    const v1 = currentVersion(first.scenario);
    const r = evaluateScenario(h.doc, v1.changes, scenarioContext(h.doc, TODAY));
    expect(v1).toMatchObject({ version: 1, note: "first try", basis: r.basis, plan: r.plan, outcome: r.outcome });
    const second = save(first.doc, { id: first.scenario.id, name: "SYNTHETIC overpay more", changes: [{ kind: "overpay", debtId: h.mortgage, monthly: 40_000, from: d("2027-01-01"), lump: 0, lumpDate: null }] });
    expect(second.scenario.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(second.scenario.versions[0]).toEqual(v1);
    expect(second.scenario.name).toBe("SYNTHETIC overpay more");
    expect(second.doc.audit.at(-1)).toMatchObject({ action: "scenario.saved" });
    // The plan itself is untouched.
    expect({ ...second.doc, scenarios: [], audit: [] }).toEqual({ ...h.doc, audit: [] });
  });

  it("saves a scenario with every kind of change", () => {
    expect(currentVersion(save(h.doc, { changes: all() }).scenario).changes).toHaveLength(14);
  });

  it("refuses an empty one, a name in use, no real change, a broken change or a removed scenario", () => {
    const { doc, scenario } = save(h.doc);
    expect(() => save(doc, { name: "A", changes: [] })).toThrow("Add at least one change");
    expect(() => save(doc, { name: "synthetic OVERPAY" })).toThrow("already a scenario called");
    expect(() => save(doc, { id: scenario.id })).toThrow("Nothing has changed since version 1");
    expect(() => save(doc, { name: "B", changes: [...input().changes, { kind: "fx", currency: "GBP" as never, percent: 1 }] })).toThrow("Change 2: Choose the other currency");
    expect(() => save(doc, { id: newId("scenario"), name: "C" })).toThrow("has been removed");
    expect(() => save(doc, { name: "Acct 99990001" })).toThrow("account or phone numbers");
    const many = { ...doc, scenarios: doc.scenarios.map((s) => ({ ...s, versions: Array.from({ length: MAX_SCENARIO_VERSIONS }, (_, i) => ({ ...currentVersion(s), version: i + 1 })) })) };
    expect(() => saveScenario(many, input({ id: scenario.id, name: "D" }), TODAY, T0)).toThrow("Save it as a new scenario");
    const full = { ...doc, scenarios: Array.from({ length: MAX_SCENARIOS }, (_, i) => ({ ...scenario, id: newId("scenario"), name: `S${i}` })) };
    expect(() => saveScenario(full, input(), TODAY, T0)).toThrow(`Up to ${MAX_SCENARIOS} scenarios`);
    expect(() => duplicateScenarios(full, [must(full.scenarios[0]).id], T0)).toThrow(`Up to ${MAX_SCENARIOS} scenarios`);
  });

  it("recalculates only when asked, and only what has moved on", () => {
    const { doc, scenario } = save(h.doc);
    expect(recalculateScenarios(doc, [scenario.id], TODAY, T0).updated).toBe(0);
    const tomorrow = addDays(TODAY, 1);
    const r = recalculateScenarios(doc, [scenario.id], tomorrow, later(1440));
    expect(r.updated).toBe(1);
    const [v1, v2] = must(expectValid(r.doc).scenarios[0]).versions;
    expect([v1?.basis.date, v2?.basis.date]).toEqual([TODAY, tomorrow]);
    expect(v2?.changes).toEqual(v1?.changes);
  });

  it("duplicates, archives and removes several at once", () => {
    const a = save(h.doc);
    const b = save(a.doc, { name: "SYNTHETIC B" });
    const ids = b.doc.scenarios.map((s) => s.id);
    const copied = duplicateScenarios(b.doc, ids, T0);
    expect(expectValid(copied.doc).scenarios.map((s) => s.name)).toEqual(["SYNTHETIC overpay", "SYNTHETIC B", "SYNTHETIC overpay (copy)", "SYNTHETIC B (copy)"]);
    expect(duplicateScenarios(copied.doc, [must(ids[0])], T0).copies[0]?.name).toBe("SYNTHETIC overpay (copy 2)");
    expect(setScenarioStatus(b.doc, ids, "archived", T0).scenarios.map((s) => s.status)).toEqual(["archived", "archived"]);
    expect(expectValid(removeScenarios(copied.doc, ids, T0)).scenarios).toHaveLength(2);
    expect(() => removeScenarios(b.doc, [], T0)).toThrow("Choose at least one");
    expect(() => removeScenarios(b.doc, [must(ids[0]), newId("scenario")], T0)).toThrow("has been removed");
  });
});

describe("adopting", () => {
  const series = () => scenarioContext(h.doc, TODAY).series;

  it("reviews every change, with what it does to the plan or why it can't", () => {
    const { rows } = reviewAdoption(h.doc, all(), series(), TODAY, T0);
    expect(rows.map((r) => [all()[r.index]?.kind, r.applies])).toEqual([
      ["inflation", true], ["fx", false], ["income", true], ["everyday", false], ["item", true], ["planned", true], ["planned", true], ["goal", true], ["allocation", true], ["release", true], ["overpay", true], ["refinance", false], ["loan-rate", false], ["invest", true],
    ]);
    expect(rows[0]?.detail).toBe("Household inflation is not set now. It becomes 4%, then 3% from 01/01/2028.");
    expect(rows[2]?.detail).toBe(`A planned income of £3,300.00 replaces "${h.salary.name}" (£3,000.00) from 25/04/2027.`);
    expect(rows[5]?.detail).toBe('"SYNTHETIC car" becomes £5,000.00 from 15/08/2027 (was £6,000.00 from 15/06/2027).');
    expect(rows[6]?.detail).toBe('"SYNTHETIC nursery" ends today as it is, and carries on at £400.00 from 15/12/2026.');
    expect(rows[9]?.detail).toContain("Goals lose £500.00 of it.");
  });

  it("updates the plan in one step, keeps the old plan, and leaves actual records alone", () => {
    const saved = save(h.doc, { changes: all() });
    const r = adoptScenario(saved.doc, saved.scenario.id, series(), TODAY, T0);
    const doc = expectValid(r.doc);
    expect(doc.planSnapshots).toHaveLength(1);
    expect(doc.planSnapshots[0]).toMatchObject({ reason: 'Before adopting "SYNTHETIC overpay"', planning: h.doc.planning, goals: h.doc.goals, plannedItems: h.doc.plannedItems, earmarks: h.doc.earmarks });
    for (const key of ["transactions", "statements", "accounts", "liabilities", "valuations", "recurring", "fxRates"] as const) expect(doc[key]).toEqual(h.doc[key]);
    expect(doc.planning).toMatchObject({ inflationRate: "4", inflationBaseDate: TODAY });
    expect(doc.goals[0]).toMatchObject({ target: 2_200_000, targetDate: "2029-03-01", monthlySaving: 30_000, assumedReturn: "5", inflation: { mode: "own", rate: "6" } });
    expect(doc.plannedItems.map((p) => [p.name, p.amount, p.start, p.end])).toEqual([
      ["SYNTHETIC car", 500_000, "2027-08-15", null],
      ["SYNTHETIC nursery", 50_000, "2026-10-15", TODAY],
      [`${h.salary.name} (new amount)`, 330_000, "2027-04-25", null],
      ["SYNTHETIC course", 25_000, "2026-12-20", "2027-10-31"],
      ["SYNTHETIC nursery", 40_000, "2026-12-15", "2028-12-31"],
      ["Extra payment: SYNTHETIC mortgage", 20_000, "2027-01-01", expect.any(String)],
      ["Lump sum: SYNTHETIC mortgage", 100_000, "2027-03-01", null],
      ["Investing", 5_000, "2027-02-01", null],
      ["Lump sum to invest", 50_000, "2027-02-01", null],
    ]);
    expect(doc.scenarios[0]?.adoptedAt).toBe(T0.toISOString());
    expect(doc.audit.at(-1)).toMatchObject({ action: "scenario.adopted", detail: expect.stringContaining("10 of 14 changes") });
    expect(expectValid(removePlanSnapshot(doc, must(doc.planSnapshots[0]).id, T0)).planSnapshots).toEqual([]);
    expect(() => removePlanSnapshot(doc, newId("planSnapshot"), T0)).toThrow("no longer exists");
  });

  it("gives the plan the scenario's forecast for changes that map exactly", () => {
    const changes: ScenarioChange[] = [all()[2], all()[5], all()[6], all()[9]].map((c) => must(c));
    const ctx = scenarioContext(h.doc, TODAY);
    const expected = evaluateScenario(h.doc, changes, ctx).outcome;
    const adopted = scenarioContext(expectValid(reviewAdoption(h.doc, changes, ctx.series, TODAY, T0).doc), TODAY).planOutcome;
    expect(adopted.closings).toEqual(expected.closings);
  });

  it("skips the changes the owner unticks, and refuses when none apply", () => {
    const saved = save(h.doc, { changes: [{ kind: "fx", currency: "GHS" as never, percent: 5 }, { kind: "planned", itemId: h.car, skip: true, amount: null, shiftMonths: 0 }, { kind: "planned", itemId: h.nursery, skip: true, amount: null, shiftMonths: 0 }] });
    const r = adoptScenario(saved.doc, saved.scenario.id, series(), TODAY, T0, new Set([1]));
    expect(r.review.rows.map((x) => x.applies)).toEqual([false, false, true]);
    expect(r.doc.plannedItems.map((p) => p.end)).toEqual([null, TODAY]);
    expect(() => adoptScenario(saved.doc, saved.scenario.id, series(), TODAY, T0, new Set([1, 2]))).toThrow("None of these changes");
    expect(() => adoptScenario(saved.doc, newId("scenario"), series(), TODAY, T0)).toThrow("has been removed");
    const full = { ...saved.doc, planSnapshots: Array.from({ length: MAX_PLAN_SNAPSHOTS }, () => ({ ...r.snapshot, id: newId("planSnapshot") })) };
    expect(() => adoptScenario(full, saved.scenario.id, series(), TODAY, T0)).toThrow("earlier plans are kept");
  });

  it("explains incomes that can't be planned", () => {
    const why = (change: ScenarioChange, doc = h.doc, s = series()) => must(reviewAdoption(doc, [change], s, TODAY, T0).rows[0]);
    const income = { kind: "income" as const, seriesId: h.salary.id, percent: -100, from: d("2027-02-01"), until: null };
    expect(why(income)).toMatchObject({ applies: true, detail: `A planned item ends "${h.salary.name}" from 25/02/2027.` });
    expect(why({ ...income, seriesId: null }).detail).toContain("all your income at once");
    expect(why({ ...income, until: d("2027-03-01") }).detail).toContain("temporary change");
    expect(why(income, h.doc, []).detail).toContain("no longer confirmed");
    expect(why(income, h.doc, series().map((s) => ({ ...s, frequency: "four-weekly" as const }))).detail).toContain("isn't paid monthly");
    const replaced = reviewAdoption(h.doc, [income], series(), TODAY, T0).doc;
    expect(why(income, replaced).detail).toContain("already replaces");
  });

  it("can't put an assumed loss into a goal's plan", () => {
    const row = reviewAdoption(h.doc, [{ kind: "goal", goalId: h.school, costPercent: 0, shiftMonths: 0, monthlySaving: null, assumedReturn: "-5", inflationRate: null }], series(), TODAY, T0).rows[0];
    expect(row).toMatchObject({ applies: false, detail: expect.stringContaining("assumed return") });
  });
});

describe("comparing", () => {
  const two = () => {
    const a = save(h.doc);
    const b = save(a.doc, { name: "=SYNTHETIC invest", changes: [{ kind: "invest", monthly: 20_000, lump: 0, from: d("2027-01-01"), annualReturn: "5" }] });
    return b.doc;
  };

  it("puts the plan and each scenario side by side on one basis", () => {
    const doc = two();
    const c = must(compareScenarios(doc, doc.scenarios));
    expect(c.columns.map((x) => x.name)).toEqual(["Your plan", "SYNTHETIC overpay", "=SYNTHETIC invest"]);
    expect(c.warnings).toEqual([]);
    const row = (key: string) => must(c.rows.find((r) => r.key === key)).values.map((v) => compareText(v, c.currency));
    expect(new Set(row("start"))).toEqual(new Set(["£3,834.06"]));
    expect(row("invested")[1]).toBe("£0.00");
    // The same £200 a month leaves the same cash; the net figure shows what it did instead.
    expect(row("end")[1]).toBe(row("end")[2]);
    expect(row("net")[1]).not.toBe(row("net")[2]);
    expect(row("end-today")).toEqual(["Not known", "Not known", "Not known"]);
    expect(compareScenarios(doc, [])).toBeNull();
  });

  it("warns when days, horizons, starting cash, plans or packs differ", () => {
    const doc = two();
    const [a, b] = doc.scenarios;
    const second = must(b);
    const withVersion = (over: object) => must(compareScenarios(doc, [must(a), { ...second, versions: [{ ...currentVersion(second), ...over }] }])).warnings.join(" ");
    const { basis, plan } = currentVersion(second);
    expect(withVersion({ basis: { ...basis, date: d("2026-12-11") } })).toContain("different days (10/12/2026, 11/12/2026)");
    expect(withVersion({ basis: { ...basis, horizonMonths: 24 } })).toContain("different lengths of time");
    expect(withVersion({ basis: { ...basis, startingCash: 1 } })).toContain("different amounts of cash");
    expect(withVersion({ basis: { ...basis, currency: "EUR" } })).toContain("different currencies");
    expect(withVersion({ plan: { ...plan, lowest: 1 } })).toContain("Your plan changed");
    expect(withVersion({ packs: [{ packKey: "p", name: "P", version: "1" }] })).toContain("different assumption packs");
  });

  it("exports to CSV and Excel with the basis, changes and months, and no formulas from names", async () => {
    const doc = two();
    const [a, b] = doc.scenarios;
    // One starts a day later and a month later: months line up by calendar.
    const c = must(compareScenarios(doc, [must(a), { ...must(b), versions: [{ ...currentVersion(must(b)), packs: [{ packKey: "p", name: "SYNTHETIC pack", version: "1" }], basis: { ...currentVersion(must(b)).basis, date: d("2027-01-05") } }] }]));
    const csv = comparisonCsv(c);
    expect(csv).toContain("'=SYNTHETIC invest (version 1)");
    expect(csv).toContain("Worked out on,2026-12-10,2026-12-10,2027-01-05");
    expect(csv).toContain("SYNTHETIC pack, version 1");
    expect(csv).toMatch(/\r\n2026-12,[\d.]+,[\d.]+,\r\n/);
    const sheets = await readXlsx(comparisonWorkbook(c, T0));
    expect(sheets.map((s) => s.name)).toEqual(["Comparison", "What changes", "Month by month"]);
    expect(sheets.flatMap((s) => [...s.rows.values()].flatMap((r) => [...r.values()])).some((x) => x.kind === "formula")).toBe(false);
  });

  it("leaves loan and investment rows out when there are none", () => {
    const doc = { ...h.doc, liabilities: [] };
    const r = saveScenario(doc, input({ changes: [{ kind: "income", seriesId: null, percent: -100, from: d("2027-01-01"), until: null }] }), TODAY, T0);
    const c = must(compareScenarios(r.doc, r.doc.scenarios));
    expect(c.rows.map((x) => x.key)).toEqual(["start", "end", "end-today", "lowest", "lowest-month", "shortfall", "monthly", "goals"]);
    expect(must(c.rows.find((x) => x.key === "shortfall")).values[1]).toMatchObject({ kind: "text", text: expect.stringMatching(/27$/) });
  });
});

describe("decision records", () => {
  const decision: DecisionInput = { date: TODAY, title: "SYNTHETIC mortgage", options: ["Overpay", "Invest"], decision: "chosen", choice: "Overpay", reason: "Certain saving", uncertainties: "Rates", action: "Set up a standing order", reviewDate: d("2027-12-01"), result: "" };

  it("keeps what was decided and why, and what happened later", () => {
    const added = addDecision(h.doc, decision, T0);
    expect(expectValid(added.doc).decisions[0]).toMatchObject(decision);
    const changed = updateDecision(added.doc, added.decision.id, { ...decision, result: "  Saved   £40 a month " }, later(5));
    expect(expectValid(changed).decisions[0]?.result).toBe("Saved £40 a month");
    expect(removeDecision(changed, added.decision.id, T0).decisions).toEqual([]);
    expect(() => removeDecision(h.doc, added.decision.id, T0)).toThrow("no longer exists");
    expect(() => updateDecision(h.doc, added.decision.id, decision, T0)).toThrow("no longer exists");
    expect(Object.keys(DECISION_LABELS).sort()).toEqual([...DECISION_OUTCOMES].sort());
  });

  it("refuses missing titles, back-dated reviews, account numbers and very long text", () => {
    expect(() => addDecision(h.doc, { ...decision, title: " " }, T0)).toThrow("what the decision is about");
    expect(addDecision(h.doc, decision, T0).decision.choice).toBe("Overpay");
    expect(() => addDecision(h.doc, { ...decision, choice: null }, T0)).toThrow("which option you picked");
    expect(() => addDecision(h.doc, { ...decision, choice: "Neither" }, T0)).toThrow("which option you picked");
    expect(addDecision(h.doc, { ...decision, options: ["Overpay"], choice: null }, T0).decision.choice).toBe("Overpay");
    expect(addDecision(h.doc, { ...decision, decision: "deferred" }, T0).decision.choice).toBeNull();
    expect(addDecision(h.doc, { ...decision, options: [], choice: null }, T0).decision.choice).toBeNull();
    expect(() => addDecision(h.doc, { ...decision, reviewDate: d("2026-01-01") }, T0)).toThrow("review date");
    expect(() => addDecision(h.doc, { ...decision, reason: "acct 99990001" }, T0)).toThrow("account or phone");
    expect(() => addDecision(h.doc, { ...decision, action: "x".repeat(501) }, T0)).toThrow("500 characters");
    expect(() => addDecision(h.doc, { ...decision, date: "soon" as LocalDate }, T0)).toThrow("Enter the date");
  });
});

it("keeps the household's other plans out of a scenario's own items", () => {
  const added = addPlannedItem(setPlanningSettings(h.doc, { ...h.doc.planning, horizonMonths: 24 }, T0), { name: "SYNTHETIC later", direction: "out", amount: 1, currency: "GBP", frequency: "once", start: d("2028-01-01"), end: null, priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "none", rate: null }, flexibility: "flexible", personId: null, replacesSeriesId: null, note: "" }, T0).doc;
  expect(currentVersion(save(added).scenario).basis.horizonMonths).toBe(24);
});
