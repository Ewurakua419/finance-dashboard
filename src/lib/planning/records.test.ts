/**
 * Children, goals, milestones, allocations, planned items and planning
 * settings (PRD §11.1, §11.2, §11.6): checks, safe deletes, and the links
 * into earlier phases (people, beneficiaries, money set aside, regular
 * payments). SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, must, T0 } from "../../../tests/support/ledger";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { decideSeries, forgetSeries } from "../cashflow";
import { addBeneficiary, removeBeneficiary } from "../categories";
import type { LocalDate } from "../dates";
import { addDebt, addEarmark, removeEarmark, setEarmarkStatus, updateEarmark } from "../holdings";
import { addPerson, removePerson } from "../ledger";
import { DEFAULT_PLANNING_SETTINGS, MAX_ALLOCATIONS, MAX_CHILDREN, MAX_GOALS, MAX_INFLATION_PERIODS, MAX_MILESTONES, MAX_PLANNED_ITEMS, type WorkspaceDocument } from "../workspace/schema";
import {
  addChild,
  addGoal,
  addMilestone,
  addPlannedItem,
  childDependents,
  createGuidedPlan,
  goalDependents,
  removeChild,
  removeGoal,
  removeMilestone,
  removePlannedItem,
  setAllocation,
  setGoalStatus,
  setPlanningSettings,
  unallocated,
  updateChild,
  updateGoal,
  updateMilestone,
  updatePlannedItem,
  type ChildInput,
  type GoalInput,
  type MilestoneInput,
  type PlannedItemInput,
} from "./index";

const d = (s: string) => s as LocalDate;
const child = (over: Partial<ChildInput> = {}): ChildInput => ({ nickname: "SYNTHETIC Ama", birthYear: 2018, beneficiaryId: null, note: "", ...over });
const goal = (over: Partial<GoalInput> = {}): GoalInput => ({
  name: "SYNTHETIC school",
  childId: null,
  kind: "education",
  currency: "GBP",
  target: null,
  targetDate: null,
  priceBasis: "today",
  priceDate: d("2026-12-26"),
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
  name: "SYNTHETIC term fees",
  currency: "GBP",
  amount: 500_000,
  frequency: "termly",
  date: d("2027-09-01"),
  until: d("2030-07-31"),
  priceBasis: "today",
  priceDate: d("2026-12-26"),
  inflation: { mode: "household", rate: null },
  verification: "estimate",
  note: "",
  ...over,
});
const planned = (over: Partial<PlannedItemInput> = {}): PlannedItemInput => ({
  name: "SYNTHETIC nursery",
  direction: "out",
  amount: 80_000,
  currency: "GBP",
  frequency: "monthly",
  start: d("2027-02-01"),
  end: d("2028-08-31"),
  priceBasis: "today",
  priceDate: d("2026-12-26"),
  inflation: { mode: "household", rate: null },
  flexibility: "essential",
  personId: null,
  replacesSeriesId: null,
  note: "",
  ...over,
});
const earmark = (doc: WorkspaceDocument, amount = 1_000_000, purpose = "SYNTHETIC school pot") => addEarmark(doc, { accountId: null, currency: "GBP", amount, purpose, kind: "goal", from: d("2026-12-01"), until: null }, T0);

describe("planning assumptions", () => {
  it("saves the household rate with later changes in date order, and accepts a trailing %", () => {
    const doc = expectValid(setPlanningSettings(freshDoc(), { ...DEFAULT_PLANNING_SETTINGS, inflationRate: "3%", inflationBaseDate: d("2026-12-01"), inflationPeriods: [{ from: d("2029-01-01"), rate: "2.5" }, { from: d("2027-01-01"), rate: "4" }], normalMonths: 6, normalMethod: "median", horizonMonths: 36 }, T0));
    expect(doc.planning.inflationRate).toBe("3");
    expect(doc.planning.inflationPeriods.map((p) => p.from)).toEqual(["2027-01-01", "2029-01-01"]);
    expect(doc.audit.at(-1)?.action).toBe("plan.saved");
  });

  it("keeps a blank rate as not set (never filled in), and 0 as a rate", () => {
    expect(setPlanningSettings(freshDoc(), { ...DEFAULT_PLANNING_SETTINGS, inflationRate: " " }, T0).planning.inflationRate).toBeNull();
    expect(setPlanningSettings(freshDoc(), { ...DEFAULT_PLANNING_SETTINGS, inflationRate: "0" }, T0).planning.inflationRate).toBe("0");
  });

  it("refuses later rates without a household rate, duplicates, bad rates, odd horizons and half-chosen methods", () => {
    const s = DEFAULT_PLANNING_SETTINGS;
    expect(() => setPlanningSettings(freshDoc(), { ...s, inflationPeriods: [{ from: d("2027-01-01"), rate: "4" }] }, T0)).toThrow("Set the household rate before adding later changes");
    expect(() => setPlanningSettings(freshDoc(), { ...s, inflationRate: "3", inflationPeriods: [{ from: d("2027-01-01"), rate: "4" }, { from: d("2027-01-01"), rate: "5" }] }, T0)).toThrow("same date");
    expect(() => setPlanningSettings(freshDoc(), { ...s, inflationRate: "3", inflationPeriods: [{ from: d("2027-01-01"), rate: "" }] }, T0)).toThrow("Enter each later rate");
    expect(() => setPlanningSettings(freshDoc(), { ...s, inflationRate: "three" }, T0)).toThrow("percentage");
    expect(() => setPlanningSettings(freshDoc(), { ...s, horizonMonths: 6 }, T0)).toThrow("between 1 and 50 years");
    expect(() => setPlanningSettings(freshDoc(), { ...s, horizonMonths: 601 }, T0)).toThrow("between 1 and 50 years");
    expect(() => setPlanningSettings(freshDoc(), { ...s, normalMonths: 6 }, T0)).toThrow("both the months and the method");
    expect(() => setPlanningSettings(freshDoc(), { ...s, inflationBaseDate: "2026-13-01" as LocalDate }, T0)).toThrow("quoted from");
  });
});

describe("children", () => {
  it("adds, changes and links a child to the same person in Giving & support", () => {
    const ben = addBeneficiary(freshDoc(), { nickname: "SYNTHETIC Ama", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
    const a = addChild(ben.doc, child({ beneficiaryId: ben.beneficiary.id }), T0);
    expectValid(a.doc);
    const renamed = expectValid(updateChild(a.doc, a.child.id, child({ nickname: "SYNTHETIC Ama K", beneficiaryId: ben.beneficiary.id }), T0));
    expect(renamed.children[0]?.nickname).toBe("SYNTHETIC Ama K");
    // Removing the beneficiary keeps the child, unlinked.
    const removed = expectValid(removeBeneficiary(renamed, ben.beneficiary.id, T0));
    expect(removed.children[0]?.beneficiaryId).toBeNull();
  });

  it("refuses duplicates, account-like numbers, bad years, missing links and a person linked twice", () => {
    const ben = addBeneficiary(freshDoc(), { nickname: "SYNTHETIC Kwame", kind: "family", country: null, recurrence: "recurring", commitment: "committed", note: "" }, T0);
    const a = addChild(ben.doc, child({ beneficiaryId: ben.beneficiary.id }), T0).doc;
    expect(() => addChild(a, child({ nickname: "synthetic ama" }), T0)).toThrow('already a child called "synthetic ama"');
    expect(() => addChild(a, child({ nickname: "SYNTHETIC 99991234" }), T0)).toThrow("account or phone numbers");
    expect(() => addChild(a, child({ nickname: "  " }), T0)).toThrow("Enter a name or nickname");
    expect(() => addChild(a, child({ nickname: "SYNTHETIC B", birthYear: 18 }), T0)).toThrow("four digits");
    expect(() => addChild(a, child({ nickname: "SYNTHETIC B", beneficiaryId: "ben_gone" as never }), T0)).toThrow("no longer exists");
    expect(() => addChild(a, child({ nickname: "SYNTHETIC B", beneficiaryId: ben.beneficiary.id }), T0)).toThrow("already linked to SYNTHETIC Ama");
    expect(() => addChild(a, child({ nickname: "SYNTHETIC B", note: "x".repeat(201) }), T0)).toThrow("200 characters");
    expect(() => updateChild(a, "child_gone" as never, child(), T0)).toThrow("no longer in this workspace");
    expect(() => removeChild(a, "child_gone" as never, T0)).toThrow("no longer in this workspace");
  });

  it("removing a child keeps their goals, as household goals, and says so", () => {
    const c = addChild(freshDoc(), child(), T0);
    const g = addGoal(c.doc, goal({ childId: c.child.id }), T0);
    expect(childDependents(g.doc, c.child.id)).toHaveLength(1);
    const after = expectValid(removeChild(g.doc, c.child.id, T0));
    expect(after.children).toHaveLength(0);
    expect(after.goals[0]?.childId).toBeNull();
    expect(after.audit.at(-1)).toMatchObject({ action: "plan.removed", detail: "A child removed; 1 goal kept as household goals." });
  });
});

describe("goals and milestones", () => {
  it("adds a goal with saving and a milestone schedule, and marks it achieved", () => {
    const g = addGoal(freshDoc(), goal({ monthlySaving: 20_000, savingFrom: d("2027-01-01"), assumedReturn: "4", inflation: { mode: "own", rate: "5%" } }), T0);
    expect(g.goal).toMatchObject({ status: "active", inflation: { mode: "own", rate: "5" }, assumedReturn: "4" });
    const m = addMilestone(g.doc, milestone({ goalId: g.goal.id }), T0);
    expectValid(m.doc);
    const changed = expectValid(updateMilestone(m.doc, m.milestone.id, milestone({ goalId: g.goal.id, amount: 550_000, verification: "confirmed" }), T0));
    expect(changed.milestones[0]).toMatchObject({ amount: 550_000, verification: "confirmed" });
    expect(expectValid(setGoalStatus(changed, g.goal.id, "achieved", T0)).goals[0]?.status).toBe("achieved");
    expect(expectValid(updateGoal(changed, g.goal.id, goal({ name: "SYNTHETIC secondary school" }), T0)).goals[0]?.name).toBe("SYNTHETIC secondary school");
    expect(expectValid(removeMilestone(changed, m.milestone.id, T0)).milestones).toHaveLength(0);
  });

  it("a one-off milestone has no last date; a repeating one needs one, after the first", () => {
    const g = addGoal(freshDoc(), goal(), T0);
    expect(addMilestone(g.doc, milestone({ frequency: "once", until: d("2030-01-01") }), T0).milestone.until).toBeNull();
    expect(() => addMilestone(g.doc, milestone({ until: null }), T0)).toThrow("date of the last payment");
    expect(() => addMilestone(g.doc, milestone({ until: d("2027-01-01") }), T0)).toThrow("can't be before the first");
    expect(() => addMilestone(g.doc, milestone({ amount: 0 }), T0)).toThrow("positive amount");
    expect(() => addMilestone(g.doc, milestone({ currency: "XXX1" }), T0)).toThrow("currency");
    expect(() => addMilestone(g.doc, milestone({ goalId: "goal_gone" as never }), T0)).toThrow("no longer exists");
    expect(() => addMilestone(g.doc, milestone({ inflation: { mode: "own", rate: null } }), T0)).toThrow("its own inflation rate");
  });

  it("refuses saving dates without an amount, saving that stops before it starts, and unknown children", () => {
    expect(() => addGoal(freshDoc(), goal({ savingFrom: d("2027-01-01") }), T0)).toThrow("monthly saving");
    expect(() => addGoal(freshDoc(), goal({ monthlySaving: 100, savingFrom: d("2027-06-01"), savingUntil: d("2027-01-01") }), T0)).toThrow("stop before it starts");
    expect(() => addGoal(freshDoc(), goal({ childId: "child_gone" as never }), T0)).toThrow("no longer in this workspace");
    expect(() => addGoal(freshDoc(), goal({ target: -5 }), T0)).toThrow("positive amount");
    expect(() => addGoal(freshDoc(), goal({ assumedReturn: "lots" }), T0)).toThrow("percentage");
    expect(() => updateGoal(freshDoc(), "goal_gone" as never, goal(), T0)).toThrow("no longer exists");
    expect(() => setGoalStatus(freshDoc(), "goal_gone" as never, "archived", T0)).toThrow("no longer exists");
    expect(() => removeGoal(freshDoc(), "goal_gone" as never, T0)).toThrow("no longer exists");
    expect(() => updateMilestone(freshDoc(), "ms_gone" as never, milestone(), T0)).toThrow("no longer exists");
    expect(() => removeMilestone(freshDoc(), "ms_gone" as never, T0)).toThrow("no longer exists");
  });

  it("removing a goal keeps its milestones (unlinked) and the money set aside, ending only its allocations", () => {
    const e = earmark(freshDoc());
    const g = addGoal(e.doc, goal(), T0);
    const m = addMilestone(g.doc, milestone({ goalId: g.goal.id }), T0);
    const allocated = setAllocation(m.doc, e.earmark.id, g.goal.id, 400_000, T0);
    expect(goalDependents(allocated, g.goal.id)).toMatchObject({ milestones: [{ id: m.milestone.id }], allocations: [{ amount: 400_000 }] });
    const after = expectValid(removeGoal(allocated, g.goal.id, T0));
    expect(after.milestones[0]?.goalId).toBeNull();
    expect(after.allocations).toHaveLength(0);
    expect(after.earmarks).toHaveLength(1);
    expect(after.audit.at(-1)?.detail).toBe("A goal removed; 1 milestone kept, not linked; 1 allocation ended (the money stays set aside).");
  });
});

describe("the guided flow", () => {
  it("creates a child, their goal and its milestones in one change", () => {
    const r = createGuidedPlan(freshDoc(), { child: { create: child() }, goal: goal(), milestones: [milestone({ name: "SYNTHETIC enrolment", frequency: "once", amount: 100_000, date: d("2027-06-01") }), milestone()] }, T0);
    expectValid(r.doc);
    expect(r.child?.nickname).toBe("SYNTHETIC Ama");
    expect(r.goal.childId).toBe(r.child?.id);
    expect(r.milestones.map((m) => m.goalId)).toEqual([r.goal.id, r.goal.id]);
  });

  it("uses an existing child, or none for a household goal", () => {
    const c = addChild(freshDoc(), child(), T0);
    expect(createGuidedPlan(c.doc, { child: { existing: c.child.id }, goal: goal(), milestones: [] }, T0).goal.childId).toBe(c.child.id);
    expect(createGuidedPlan(c.doc, { child: null, goal: goal({ kind: "home" }), milestones: [] }, T0).goal.childId).toBeNull();
    expect(() => createGuidedPlan(c.doc, { child: { existing: "child_gone" as never }, goal: goal(), milestones: [] }, T0)).toThrow("no longer in this workspace");
  });

  it("names the milestone that's wrong and changes nothing", () => {
    const before = freshDoc();
    expect(() => createGuidedPlan(before, { child: { create: child() }, goal: goal(), milestones: [milestone(), milestone({ until: null })] }, T0)).toThrow("Milestone 2: Enter the date of the last payment.");
    expect(before.children).toHaveLength(0);
  });
});

describe("allocating money set aside to goals (shared pots)", () => {
  it("splits one pot between goals, never beyond its size", () => {
    const e = earmark(freshDoc(), 1_000_000);
    const a = addGoal(e.doc, goal({ name: "SYNTHETIC A" }), T0);
    const b = addGoal(a.doc, goal({ name: "SYNTHETIC B" }), T0);
    let doc = setAllocation(b.doc, e.earmark.id, a.goal.id, 600_000, T0);
    expect(unallocated(doc, e.earmark.id)).toBe(400_000);
    expect(() => setAllocation(doc, e.earmark.id, b.goal.id, 400_001, T0)).toThrow('Only £4,000.00 of "SYNTHETIC school pot" isn\'t allocated');
    doc = expectValid(setAllocation(doc, e.earmark.id, b.goal.id, 400_000, T0));
    expect(unallocated(doc, e.earmark.id)).toBe(0);
    // Changing an allocation replaces it (its own amount is available again).
    doc = expectValid(setAllocation(doc, e.earmark.id, a.goal.id, 500_000, T0));
    expect(doc.allocations.filter((x) => x.goalId === a.goal.id)).toHaveLength(1);
    expect(unallocated(doc, e.earmark.id)).toBe(100_000);
    // 0 removes it.
    doc = expectValid(setAllocation(doc, e.earmark.id, a.goal.id, 0, T0));
    expect(doc.allocations).toHaveLength(1);
    expect(unallocated(doc, "ear_gone" as never)).toBe(0);
  });

  it("writes amounts in the currency's own decimal places", () => {
    const e = addEarmark(freshDoc(), { accountId: null, currency: "XOF" as never, amount: 1500, purpose: "SYNTHETIC CFA pot", kind: "goal", from: d("2026-12-01"), until: null }, T0);
    const g = addGoal(e.doc, goal(), T0);
    expect(() => setAllocation(g.doc, e.earmark.id, g.goal.id, 1501, T0)).toThrow(/1,500 of/);
  });

  it("refuses released money, unknown records and fractions", () => {
    const e = earmark(freshDoc());
    const g = addGoal(e.doc, goal(), T0);
    const released = setEarmarkStatus(g.doc, e.earmark.id, "released", d("2026-12-20"), T0);
    expect(() => setAllocation(released, e.earmark.id, g.goal.id, 100, T0)).toThrow("released or used");
    expect(() => setAllocation(g.doc, "ear_gone" as never, g.goal.id, 100, T0)).toThrow("no longer exists");
    expect(() => setAllocation(g.doc, e.earmark.id, "goal_gone" as never, 100, T0)).toThrow("no longer exists");
    expect(() => setAllocation(g.doc, e.earmark.id, g.goal.id, 1.5, T0)).toThrow("positive amount");
  });

  it("an amount set aside can't be lowered below its allocations; removing it ends them", () => {
    const e = earmark(freshDoc());
    const g = addGoal(e.doc, goal(), T0);
    const doc = setAllocation(g.doc, e.earmark.id, g.goal.id, 700_000, T0);
    const input = { accountId: null, currency: "GBP" as never, amount: 600_000, purpose: "SYNTHETIC school pot", kind: "goal" as const, from: d("2026-12-01"), until: null };
    expect(() => updateEarmark(doc, e.earmark.id, input, T0)).toThrow("£7,000.00 of it is allocated to goals");
    expect(expectValid(updateEarmark(doc, e.earmark.id, { ...input, amount: 700_000 }, T0)).earmarks[0]?.amount).toBe(700_000);
    const removed = expectValid(removeEarmark(doc, e.earmark.id, T0));
    expect(removed.allocations).toHaveLength(0);
    expect(removed.audit.at(-1)?.detail).toBe("Money set aside removed; 1 goal allocation ended.");
  });
});

describe("planned costs and income", () => {
  it("adds, changes and removes a planned item; a one-off has no end", () => {
    const p = addPlannedItem(freshDoc(), planned(), T0);
    expectValid(p.doc);
    expect(addPlannedItem(freshDoc(), planned({ frequency: "once", end: d("2030-01-01") }), T0).item.end).toBeNull();
    const changed = expectValid(updatePlannedItem(p.doc, p.item.id, planned({ amount: 90_000, flexibility: "flexible" }), T0));
    expect(changed.plannedItems[0]).toMatchObject({ amount: 90_000, flexibility: "flexible" });
    expect(expectValid(removePlannedItem(changed, p.item.id, T0)).plannedItems).toHaveLength(0);
    expect(() => updatePlannedItem(p.doc, "cmt_gone" as never, planned(), T0)).toThrow("no longer exists");
    expect(() => removePlannedItem(p.doc, "cmt_gone" as never, T0)).toThrow("no longer exists");
  });

  it("refuses an end before the start, a zero amount that ends nothing, and unknown people", () => {
    expect(() => addPlannedItem(freshDoc(), planned({ end: d("2027-01-01") }), T0)).toThrow("can't be before the start");
    expect(() => addPlannedItem(freshDoc(), planned({ amount: 0 }), T0)).toThrow("positive amount");
    expect(() => addPlannedItem(freshDoc(), planned({ personId: "person_gone" as never }), T0)).toThrow("no longer in this workspace");
    expect(() => addPlannedItem(freshDoc(), planned({ replacesSeriesId: "rec_gone" as never }), T0)).toThrow("no longer confirmed");
  });

  it("removing a person keeps their planned items, with no one named", () => {
    const person = addPerson(freshDoc(), { nickname: "SYNTHETIC Kofi", role: "adult" }, T0);
    const p = addPlannedItem(person.doc, planned({ personId: person.person.id }), T0);
    const after = expectValid(removePerson(p.doc, person.person.id, T0));
    expect(after.plannedItems[0]?.personId).toBeNull();
  });

  it("ends a regular payment (amount 0) or replaces it; the payment can't then be forgotten", async () => {
    let doc = (await importFiles(freshDoc(), [{ name: "lloyds.csv", text: templateStatement(lloyds([{ date: "2026-11-01", description: "SYNTHETIC NURSERY", out: "700.00", type: "DD" }])) }])).doc;
    const current = must(doc.accounts.find((a) => a.type === "current"));
    const s = decideSeries(doc, { payeeKey: "SYNTHETIC NURSERY", mergedKeys: [], direction: "out", currency: "GBP", accountId: current.id, amountMin: null, amountMax: null, name: "Nursery", frequency: "monthly", essential: true }, "confirmed", T0);
    doc = s.doc;
    const ends = addPlannedItem(doc, planned({ name: "SYNTHETIC nursery ends", amount: 0, replacesSeriesId: s.series.id, start: d("2027-09-01") }), T0);
    expectValid(ends.doc);
    expect(() => addPlannedItem(ends.doc, planned({ name: "SYNTHETIC other", amount: 0, replacesSeriesId: s.series.id, start: d("2027-09-01") }), T0)).toThrow("already replaces that regular payment");
    expect(() => forgetSeries(ends.doc, s.series.id, T0)).toThrow('"SYNTHETIC nursery ends" in Goals & plans replaces it');
    // Once the plan is gone, the decision can be forgotten.
    const cleared = removePlannedItem(ends.doc, ends.item.id, T0);
    expect(expectValid(forgetSeries(cleared, s.series.id, T0)).recurring).toHaveLength(0);
  });

  it("a regular payment linked to a loan can't be forgotten (the saved file would be invalid)", async () => {
    let doc = (await importFiles(freshDoc(), [{ name: "lloyds.csv", text: templateStatement(lloyds([{ date: "2026-11-01", description: "SYNTHETIC LOAN CO", out: "200.00", type: "DD" }])) }])).doc;
    const current = must(doc.accounts.find((a) => a.type === "current"));
    const s = decideSeries(doc, { payeeKey: "SYNTHETIC LOAN CO", mergedKeys: [], direction: "out", currency: "GBP", accountId: current.id, amountMin: null, amountMax: null, name: "Loan", frequency: "monthly", essential: true }, "confirmed", T0);
    doc = addDebt(s.doc, { type: "personal-loan", nickname: "SYNTHETIC loan", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "repayment", interestOnlyPart: null, instalment: 20_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2029-01-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: s.series.id } }, null, T0).doc;
    expect(() => forgetSeries(doc, s.series.id, T0)).toThrow('It is the payment for "SYNTHETIC loan"');
  });
});

describe("limits", () => {
  it("refuses more records than a workspace can hold", () => {
    const full = <T,>(n: number, item: T): T[] => Array.from({ length: n }, () => item);
    const doc = freshDoc();
    expect(() => addChild({ ...doc, children: full(MAX_CHILDREN, {} as never) }, child(), T0)).toThrow(`Up to ${MAX_CHILDREN} children`);
    expect(() => addGoal({ ...doc, goals: full(MAX_GOALS, {} as never) }, goal(), T0)).toThrow(`Up to ${MAX_GOALS} goals`);
    expect(() => addMilestone({ ...doc, milestones: full(MAX_MILESTONES, {} as never) }, milestone(), T0)).toThrow(`Up to ${MAX_MILESTONES} milestones`);
    expect(() => addPlannedItem({ ...doc, plannedItems: full(MAX_PLANNED_ITEMS, {} as never) }, planned(), T0)).toThrow(`Up to ${MAX_PLANNED_ITEMS} planned items`);
    const periods = Array.from({ length: MAX_INFLATION_PERIODS + 1 }, (_, i) => ({ from: d(`${2030 + i}-01-01`), rate: "2" }));
    expect(() => setPlanningSettings(doc, { ...DEFAULT_PLANNING_SETTINGS, inflationRate: "3", inflationPeriods: periods }, T0)).toThrow(`Up to ${MAX_INFLATION_PERIODS} later rates`);
    const e = earmark(doc);
    const g = addGoal(e.doc, goal(), T0);
    const stuffed = { ...g.doc, allocations: full(MAX_ALLOCATIONS, { id: "alc_x", earmarkId: "ear_other", goalId: "goal_other", amount: 0, createdAt: "" } as never) };
    expect(() => setAllocation(stuffed, e.earmark.id, g.goal.id, 100, T0)).toThrow(`Up to ${MAX_ALLOCATIONS} allocations`);
  });

  it("refuses names that are too long, and keeps text tidy", () => {
    expect(() => addGoal(freshDoc(), goal({ name: "x".repeat(81) }), T0)).toThrow("80 characters");
    expect(addGoal(freshDoc(), goal({ name: "  SYNTHETIC   school  " }), T0).goal.name).toBe("SYNTHETIC school");
    expect(addGoal(freshDoc(), goal({ assumedReturn: "  " }), T0).goal.assumedReturn).toBeNull();
    expect(() => addGoal(freshDoc(), goal({ priceDate: "2026-02-30" as LocalDate }), T0)).toThrow("priced at");
  });
});
