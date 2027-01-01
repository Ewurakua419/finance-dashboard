/**
 * Goal funding (PRD §11.6): payments from milestones or a target, money
 * allocated from amounts set aside, planned saving, assumed growth, what's
 * still needed, and the totals by child and household with shared pots
 * counted once. SYNTHETIC data only; today is 26 December 2026.
 */
import { describe, expect, it } from "vitest";
import { freshDoc, must, T0 } from "../../../tests/support/ledger";
import type { LocalDate } from "../dates";
import { addEarmark, setEarmarkStatus } from "../holdings";
import { saveFxRate } from "../reconcile";
import { DEFAULT_PLANNING_SETTINGS, type WorkspaceDocument } from "../workspace/schema";
import { addChild, addGoal, addMilestone, goalFunding, milestoneDates, planOverview, planTree, setAllocation, setGoalStatus, setPlanningSettings, unlinkedPayments, type GoalInput, type MilestoneInput } from "./index";

const d = (s: string) => s as LocalDate;
const TODAY = d("2026-12-26");
const goal = (over: Partial<GoalInput> = {}): GoalInput => ({
  name: "SYNTHETIC goal",
  childId: null,
  kind: "education",
  currency: "GBP",
  target: null,
  targetDate: null,
  priceBasis: "today",
  priceDate: TODAY,
  inflation: { mode: "household", rate: null },
  monthlySaving: null,
  savingFrom: null,
  savingUntil: null,
  assumedReturn: null,
  note: "",
  ...over,
});
const milestone = (over: Partial<MilestoneInput> = {}): MilestoneInput => ({
  goalId: null,
  name: "SYNTHETIC fees",
  currency: "GBP",
  amount: 500_000,
  frequency: "once",
  date: d("2027-09-01"),
  until: null,
  priceBasis: "today",
  priceDate: TODAY,
  inflation: { mode: "household", rate: null },
  verification: "estimate",
  note: "",
  ...over,
});
const at3 = (doc: WorkspaceDocument) => setPlanningSettings(doc, { ...DEFAULT_PLANNING_SETTINGS, inflationRate: "3" }, T0);
let pots = 0;
const pot = (doc: WorkspaceDocument, amount: number, currency = "GBP", from = "2026-12-01") => addEarmark(doc, { accountId: null, currency: currency as never, amount, purpose: `SYNTHETIC pot ${++pots}`, kind: "goal", from: d(from), until: null }, T0);

describe("milestone dates", () => {
  it("steps from the first date without drifting through short months", () => {
    expect(milestoneDates({ date: d("2027-01-31"), until: d("2027-04-30"), frequency: "monthly" })).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(milestoneDates({ date: d("2027-09-01"), until: d("2028-07-31"), frequency: "termly" })).toEqual(["2027-09-01", "2028-01-01", "2028-05-01"]);
    expect(milestoneDates({ date: d("2027-01-15"), until: d("2027-12-31"), frequency: "quarterly" })).toEqual(["2027-01-15", "2027-04-15", "2027-07-15", "2027-10-15"]);
    expect(milestoneDates({ date: d("2027-09-01"), until: d("2029-09-01"), frequency: "yearly" })).toEqual(["2027-09-01", "2028-09-01", "2029-09-01"]);
    expect(milestoneDates({ date: d("2027-09-01"), until: null, frequency: "once" })).toEqual(["2027-09-01"]);
  });

  it("stops at 1,200 payments", () => {
    expect(milestoneDates({ date: d("2027-01-01"), until: d("2199-12-31"), frequency: "monthly" })).toHaveLength(1200);
  });
});

describe("a goal's funding", () => {
  it("a target in today's prices grows with inflation; money allocated counts; the rest is still needed", () => {
    let doc = at3(freshDoc());
    const e = pot(doc, 400_000);
    const g = addGoal(e.doc, goal({ target: 1_200_000, targetDate: d("2027-12-26") }), T0);
    doc = setAllocation(g.doc, e.earmark.id, g.goal.id, 400_000, T0);
    const f = goalFunding(doc, must(doc.goals[0]), TODAY);
    expect(f.costFrom).toBe("target");
    expect(f.totalCost).toBe(1_236_000);
    expect(f.totalCostToday).toBe(1_200_000);
    expect(f.saved).toBe(400_000);
    expect(f.stillNeeded).toBe(836_000);
    expect(f.stillNeededToday).toBe(Math.round((836_000 * 1_200_000) / 1_236_000));
    expect(f.unfundedToday).toBe(800_000);
    expect(f.payments).toEqual([expect.objectContaining({ date: "2027-12-26", fundsBefore: 400_000, covered: 400_000, uncovered: 836_000 })]);
    expect(f.firstUncovered).toBe("2027-12-26");
    expect(f.fullyFunded).toBe(false);
  });

  it("planned saving goes in at each month end from next month, stopping before the last payment", () => {
    const g = addGoal(freshDoc(), goal({ target: 240_000, targetDate: d("2027-12-15"), priceBasis: "quoted", monthlySaving: 20_000 }), T0);
    const f = goalFunding(g.doc, g.goal, TODAY);
    expect(f.contributions.map((c) => c.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31", "2027-08-31", "2027-09-30", "2027-10-31", "2027-11-30"]);
    expect(f.planned).toEqual({ monthly: 20_000, from: "2027-01-01", until: "2027-12-15", total: 220_000 });
    expect(f.stillNeeded).toBe(20_000);
    // Saving through the whole of December (the owner's end date) covers it... too late: the payment is on the 15th.
    const through = goalFunding(g.doc, { ...g.goal, savingUntil: d("2027-12-01") }, TODAY);
    expect(through.planned.total).toBe(240_000);
    expect(through.stillNeeded).toBe(20_000);
    // Starting earlier than the default (this month) covers it.
    const early = goalFunding(g.doc, { ...g.goal, savingFrom: d("2026-12-01") }, TODAY);
    expect(early.contributions[0]?.date).toBe("2026-12-31");
    expect(early.stillNeeded).toBe(0);
    expect(early.fullyFunded).toBe(true);
  });

  it("grows the funds at the assumed monthly return (no growth in the current month)", () => {
    const e = pot(freshDoc(), 1_000_000);
    const g = addGoal(e.doc, goal({ target: 1_200_000, targetDate: d("2027-12-26"), priceBasis: "quoted", assumedReturn: "12" }), T0);
    const doc = setAllocation(g.doc, e.earmark.id, g.goal.id, 1_000_000, T0);
    const f = goalFunding(doc, must(doc.goals[0]), TODAY);
    // Twelve monthly steps at (1.12)^(1/12) = 12% over the year.
    expect(f.payments[0]?.fundsBefore).toBe(1_120_000);
    expect(f.growth).toBe(120_000);
    expect(f.stillNeeded).toBe(80_000);
  });

  it("milestones give the payments (future ones only), inflated from their price date", () => {
    const doc = at3(freshDoc());
    const g = addGoal(doc, goal({ target: 999, targetDate: d("2030-01-01") }), T0);
    let next = addMilestone(g.doc, milestone({ goalId: g.goal.id, frequency: "termly", date: d("2027-09-01"), until: d("2028-07-31") }), T0).doc;
    next = addMilestone(next, milestone({ goalId: g.goal.id, name: "SYNTHETIC uniform", frequency: "monthly", amount: 10_000, date: d("2026-11-01"), until: d("2027-02-01"), inflation: { mode: "none", rate: null } }), T0).doc;
    const f = goalFunding(next, g.goal, TODAY);
    expect(f.costFrom).toBe("milestones");
    expect(f.payments.map((p) => [p.date, p.name])).toEqual([
      ["2027-01-01", "SYNTHETIC uniform"],
      ["2027-02-01", "SYNTHETIC uniform"],
      ["2027-09-01", "SYNTHETIC fees"],
      ["2028-01-01", "SYNTHETIC fees"],
      ["2028-05-01", "SYNTHETIC fees"],
    ]);
    // 26 Dec 2026 → 1 Sep 2027 is 249/365 of a year.
    expect(f.payments[2]?.amount).toBe(Math.round(500_000 * 1.03 ** (249 / 365)));
    expect(f.payments[0]?.amount).toBe(10_000);
    expect(f.notes).toContain("This goal has milestones, so they're used and the overall target is ignored.");
    expect(f.stillNeeded).toBe(f.totalCost);
  });

  it("converts milestones in another currency at the owner's rate, and says when there is none", () => {
    const g = addGoal(freshDoc(), goal(), T0);
    const withMs = addMilestone(g.doc, milestone({ goalId: g.goal.id, currency: "GHS", amount: 1_600_000, priceBasis: "quoted" }), T0).doc;
    const missing = goalFunding(withMs, g.goal, TODAY);
    expect(missing.payments).toHaveLength(0);
    expect(missing).toMatchObject({ missingFx: true, fullyFunded: false });
    expect(missing.notes[0]).toBe("Some milestones are in another currency with no exchange rate to GBP; add a rate to include them.");
    const withRate = saveFxRate(withMs, { from: "GHS", to: "GBP", rate: "0.0625", date: "", note: "" }, T0).doc;
    expect(goalFunding(withRate, g.goal, TODAY).payments[0]?.amount).toBe(100_000);
  });

  it("counts only money still set aside, from its date, converted to the goal's currency", () => {
    let doc = freshDoc();
    const kept = pot(doc, 300_000);
    const released = pot(kept.doc, 200_000);
    const later = pot(released.doc, 100_000, "GBP", "2027-03-01");
    const cedi = pot(later.doc, 1_600_000, "GHS");
    const g = addGoal(cedi.doc, goal({ target: 2_000_000, targetDate: d("2028-01-01"), priceBasis: "quoted" }), T0);
    doc = setAllocation(g.doc, kept.earmark.id, g.goal.id, 300_000, T0);
    doc = setAllocation(doc, released.earmark.id, g.goal.id, 200_000, T0);
    doc = setAllocation(doc, later.earmark.id, g.goal.id, 100_000, T0);
    doc = setAllocation(doc, cedi.earmark.id, g.goal.id, 1_600_000, T0);
    doc = setEarmarkStatus(doc, released.earmark.id, "released", d("2026-12-20"), T0);
    const noRate = goalFunding(doc, g.goal, TODAY);
    expect(noRate.saved).toBe(300_000);
    expect(noRate.notes).toContain("Some money allocated to this goal is in another currency with no exchange rate to GBP.");
    doc = saveFxRate(doc, { from: "GHS", to: "GBP", rate: "0.0625", date: "", note: "" }, T0).doc;
    expect(goalFunding(doc, g.goal, TODAY).saved).toBe(400_000);
  });

  it("explains a goal with nothing to pay for yet, or a target without a date", () => {
    const none = addGoal(freshDoc(), goal(), T0);
    const f = goalFunding(none.doc, none.goal, TODAY);
    expect(f).toMatchObject({ costFrom: "none", totalCost: 0, stillNeeded: 0, fullyFunded: false, notes: ["Add milestones or a target to see what this goal needs."] });
    const undated = addGoal(freshDoc(), goal({ target: 100_000 }), T0);
    expect(goalFunding(undated.doc, undated.goal, TODAY).notes).toEqual(["Add a target date so the target can be planned for."]);
    const past = addGoal(freshDoc(), goal({ target: 100_000, targetDate: d("2026-01-01") }), T0);
    expect(goalFunding(past.doc, past.goal, TODAY).payments).toHaveLength(0);
  });

  it("doesn't mention household inflation when nothing uses it", () => {
    const g = addGoal(freshDoc(), goal(), T0);
    const doc = addMilestone(g.doc, milestone({ goalId: g.goal.id, inflation: { mode: "own", rate: "5" } }), T0).doc;
    expect(goalFunding(doc, g.goal, TODAY).notes).toEqual([]);
    const quoted = addGoal(freshDoc(), goal({ target: 100_000, targetDate: d("2028-01-01"), priceBasis: "quoted" }), T0);
    expect(goalFunding(quoted.doc, quoted.goal, TODAY).notes).toEqual([]);
  });

  it("says when household inflation isn't set", () => {
    const g = addGoal(freshDoc(), goal({ target: 100_000, targetDate: d("2028-01-01") }), T0);
    const f = goalFunding(g.doc, g.goal, TODAY);
    expect(f.notes).toContain("Household inflation isn't set, so amounts at today's prices aren't grown. Set it in Assumptions.");
    expect(f.totalCost).toBe(100_000);
    expect(f.totalCostToday).toBe(100_000);
  });
});

describe("totals by child and household", () => {
  it("adds up each child's goals and the household's, counting a shared pot once", () => {
    let doc = freshDoc();
    const ama = addChild(doc, { nickname: "SYNTHETIC Ama", birthYear: 2018, beneficiaryId: null, note: "" }, T0);
    const kojo = addChild(ama.doc, { nickname: "SYNTHETIC Kojo", birthYear: 2021, beneficiaryId: null, note: "" }, T0);
    const shared = pot(kojo.doc, 1_000_000);
    const a = addGoal(shared.doc, goal({ name: "SYNTHETIC Ama school", childId: ama.child.id, target: 800_000, targetDate: d("2028-01-01"), priceBasis: "quoted" }), T0);
    const k = addGoal(a.doc, goal({ name: "SYNTHETIC Kojo school", childId: kojo.child.id, target: 600_000, targetDate: d("2029-01-01"), priceBasis: "quoted" }), T0);
    const h = addGoal(k.doc, goal({ name: "SYNTHETIC deposit", kind: "home", target: 5_000_000, targetDate: d("2030-01-01"), priceBasis: "quoted" }), T0);
    const old = addGoal(h.doc, goal({ name: "SYNTHETIC old", kind: "travel", target: 100_000, targetDate: d("2028-01-01"), priceBasis: "quoted" }), T0);
    const usd = addGoal(old.doc, goal({ name: "SYNTHETIC US trip", kind: "travel", currency: "USD", target: 100_000, targetDate: d("2028-01-01"), priceBasis: "quoted" }), T0);
    doc = setAllocation(usd.doc, shared.earmark.id, a.goal.id, 600_000, T0);
    doc = setAllocation(doc, shared.earmark.id, k.goal.id, 400_000, T0);
    doc = setGoalStatus(doc, old.goal.id, "archived", T0);
    doc = addMilestone(doc, milestone({ name: "SYNTHETIC wedding gift", amount: 50_000, date: d("2027-06-01") }), T0).doc;

    const o = planOverview(doc, TODAY);
    expect(o.currency).toBe("GBP");
    expect(o.byChild.map((c) => [c.child.nickname, c.totals.totalCost, c.totals.saved, c.totals.stillNeeded])).toEqual([
      ["SYNTHETIC Ama", 800_000, 600_000, 200_000],
      ["SYNTHETIC Kojo", 600_000, 400_000, 200_000],
    ]);
    // The pot of £10,000 appears once across both children.
    expect(o.total.saved).toBe(1_000_000);
    expect(o.household.goals).toHaveLength(3);
    expect(o.household.totals).toMatchObject({ totalCost: 5_000_000, goals: 1, missingFx: 1 });
    expect(o.total).toMatchObject({ totalCost: 6_400_000, stillNeeded: 5_400_000, goals: 3, missingFx: 1 });
    expect(o.education).toMatchObject({ totalCost: 1_400_000, saved: 1_000_000, stillNeeded: 400_000 });
    expect(o.unlinked).toHaveLength(1);
    expect(o.unlinked[0]?.payments[0]).toMatchObject({ amount: 50_000, uncovered: 50_000, covered: 0 });
    expect(o.funding.size).toBe(5);

    const tree = planTree(doc);
    expect(tree.children.map((c) => [c.child.nickname, c.goals.map((g) => g.goal.name)])).toEqual([
      ["SYNTHETIC Ama", ["SYNTHETIC Ama school"]],
      ["SYNTHETIC Kojo", ["SYNTHETIC Kojo school"]],
    ]);
    expect(tree.household.map((g) => g.goal.name)).toEqual(["SYNTHETIC deposit", "SYNTHETIC old", "SYNTHETIC US trip"]);
    expect(tree.unlinked.map((m) => m.name)).toEqual(["SYNTHETIC wedding gift"]);
  });

  it("unlinked milestones skip past payments and other currencies without a rate", () => {
    let doc = addMilestone(freshDoc(), milestone({ frequency: "monthly", date: d("2026-11-01"), until: d("2027-01-01"), amount: 1000 }), T0).doc;
    doc = addMilestone(doc, milestone({ currency: "USD" }), T0).doc;
    const u = unlinkedPayments(doc, TODAY);
    expect(u[0]?.payments.map((p) => p.date)).toEqual(["2027-01-01"]);
    expect(u[1]?.payments).toHaveLength(1);
  });
});
