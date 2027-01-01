/**
 * Data version 8 (Phase 8): strict validation of planning assumptions,
 * children, goals, milestones, allocations of money set aside and planned
 * items, and the v7 → v8 upgrade. A file that breaks any rule is refused
 * whole. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, must, T0 } from "../../../tests/support/ledger";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { decideSeries } from "../cashflow";
import { addBeneficiary } from "../categories";
import type { LocalDate } from "../dates";
import { addEarmark } from "../holdings";
import { newId } from "../ids";
import { addPerson } from "../ledger/people";
import { addPlannedItem, createGuidedPlan, addGoal, addMilestone, setAllocation, setPlanningSettings } from "../planning";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, MAX_CHILDREN, migrateToCurrent, migrateV7ToV8, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Raw = Json & { planning: Json & { inflationPeriods: Json[] }; children: Json[]; goals: (Json & { inflation: Json })[]; milestones: (Json & { inflation: Json })[]; allocations: Json[]; plannedItems: Json[]; earmarks: Json[] };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
const d = (s: string) => s as LocalDate;

let v8: WorkspaceDocument;

beforeAll(async () => {
  let doc = (await importFiles(freshDoc(), [{ name: "lloyds.csv", text: templateStatement(lloyds([{ date: "2026-11-01", description: "SYNTHETIC NURSERY", out: "700.00", type: "DD" }])) }])).doc;
  const person = addPerson(doc, { nickname: "SYNTHETIC Kofi", role: "adult" }, T0);
  doc = person.doc;
  const current = must(doc.accounts.find((a) => a.type === "current"));
  const series = decideSeries(doc, { payeeKey: "SYNTHETIC NURSERY", mergedKeys: [], direction: "out", currency: "GBP", accountId: current.id, amountMin: null, amountMax: null, name: "Nursery", frequency: "monthly", essential: true }, "confirmed", T0);
  doc = series.doc;
  const ben = addBeneficiary(doc, { nickname: "SYNTHETIC Ama", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
  doc = setPlanningSettings(ben.doc, { inflationRate: "3", inflationBaseDate: d("2026-12-01"), inflationPeriods: [{ from: d("2028-01-01"), rate: "2.5" }], forecastBasis: "entered", normalMonths: 12, normalMethod: "mean", horizonMonths: 60 }, T0);
  const goalBase = { kind: "education" as const, currency: "GBP", target: null, targetDate: null, priceBasis: "today" as const, priceDate: d("2026-12-26"), inflation: { mode: "household" as const, rate: null }, monthlySaving: 20_000, savingFrom: d("2027-01-01"), savingUntil: d("2030-06-30"), assumedReturn: "4", note: "" };
  const plan = createGuidedPlan(doc, { child: { create: { nickname: "SYNTHETIC Ama", birthYear: 2018, beneficiaryId: ben.beneficiary.id, note: "" } }, goal: { ...goalBase, name: "SYNTHETIC school" }, milestones: [{ name: "SYNTHETIC terms", currency: "GBP", amount: 400_000, frequency: "termly", date: d("2027-09-01"), until: d("2030-07-31"), priceBasis: "today", priceDate: d("2026-12-26"), inflation: { mode: "own", rate: "5" }, verification: "confirmed", note: "" }] }, T0);
  const home = addGoal(plan.doc, { ...goalBase, name: "SYNTHETIC deposit", childId: null, kind: "home", target: 2_000_000, targetDate: d("2030-01-01"), priceBasis: "quoted", monthlySaving: null, savingFrom: null, savingUntil: null, assumedReturn: null }, T0);
  doc = addMilestone(home.doc, { goalId: null, name: "SYNTHETIC gift", currency: "GBP", amount: 10_000, frequency: "once", date: d("2027-05-01"), until: null, priceBasis: "quoted", priceDate: d("2026-12-26"), inflation: { mode: "none", rate: null }, verification: "estimate", note: "" }, T0).doc;
  const pot = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 500_000, purpose: "SYNTHETIC pot", kind: "goal", from: d("2026-12-01"), until: null }, T0);
  doc = setAllocation(pot.doc, pot.earmark.id, plan.goal.id, 300_000, T0);
  doc = setAllocation(doc, pot.earmark.id, home.goal.id, 200_000, T0);
  const itemBase = { currency: "GBP", priceBasis: "today" as const, priceDate: d("2026-12-26"), inflation: { mode: "household" as const, rate: null }, note: "" };
  doc = addPlannedItem(doc, { ...itemBase, name: "SYNTHETIC nursery ends", direction: "out", amount: 0, frequency: "once", start: d("2027-09-01"), end: null, flexibility: "essential", personId: null, replacesSeriesId: series.series.id }, T0).doc;
  doc = addPlannedItem(doc, { ...itemBase, name: "SYNTHETIC pay rise", direction: "in", amount: 20_000, frequency: "monthly", start: d("2027-04-01"), end: d("2029-03-31"), flexibility: "flexible", personId: person.person.id, replacesSeriesId: null }, T0).doc;
  v8 = expectValid(doc);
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

const school = (r: Raw) => must(r.goals.find((g) => g.name === "SYNTHETIC school"));
const terms = (r: Raw) => must(r.milestones.find((m) => m.frequency === "termly"));
const gift = (r: Raw) => must(r.milestones.find((m) => m.frequency === "once"));
const rise = (r: Raw) => must(r.plannedItems.find((p) => p.direction === "in"));
const ends = (r: Raw) => must(r.plannedItems.find((p) => p.amount === 0));

describe("version 8 workspace", () => {
  it("has assumptions, a child, goals, milestones, allocations and planned items, and is accepted exactly as saved", () => {
    expect(v8.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBe(8);
    expect(validateWorkspaceDocument(clone(v8))).toEqual(clone(v8));
    expect([v8.children.length, v8.goals.length, v8.milestones.length, v8.allocations.length, v8.plannedItems.length]).toEqual([1, 2, 2, 2, 2]);
    expect(v8.audit.some((a) => a.action === "plan.saved")).toBe(true);
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["an inflation rate that isn't a percentage", (r) => (r.planning.inflationRate = "3.0.1"), /planning\.inflationRate/],
    ["later rates out of order", (r) => r.planning.inflationPeriods.push({ from: "2027-01-01", rate: "4" }), /date order/],
    ["later rates without a household rate", (r) => (r.planning.inflationRate = null), /later rates need a household rate/],
    ["an unknown forecast basis", (r) => (r.planning.forecastBasis = "guess"), /forecastBasis/],
    ["normal months of 4", (r) => (r.planning.normalMonths = 4), /expected 3, 6 or 12/],
    ["months without a method", (r) => (r.planning.normalMethod = null), /chosen together/],
    ["a horizon of 6 months", (r) => (r.planning.horizonMonths = 6), /horizonMonths/],
    ["a horizon past 50 years", (r) => (r.planning.horizonMonths = 601), /horizonMonths/],
    ["an unknown planning field", (r) => (r.planning.extra = 1), /planning/],
    ["a child with a phone number", (r) => (must(r.children[0]).nickname = "SYNTHETIC 07700900123"), /account or phone numbers/],
    ["a child born in 1800", (r) => (must(r.children[0]).birthYear = 1800), /birthYear/],
    ["a child linked to a missing beneficiary", (r) => (must(r.children[0]).beneficiaryId = newId("beneficiary")), /beneficiary who does not exist/],
    ["a beneficiary linked to two children", (r) => r.children.push({ ...must(r.children[0]), id: newId("child"), nickname: "SYNTHETIC B" }), /already linked to another child/],
    ["a goal for a missing child", (r) => (school(r).childId = newId("child")), /child who does not exist/],
    ["an unknown goal kind", (r) => (school(r).kind = "yacht"), /goals\[\d\]\.kind/],
    ["an unknown goal status", (r) => (school(r).status = "paused"), /goals\[\d\]\.status/],
    ["saving that stops before it starts", (r) => (school(r).savingUntil = "2026-01-01"), /before the saving starts/],
    ["saving dates without an amount", (r) => (school(r).monthlySaving = null), /saving dates need a monthly amount/],
    ["a negative target", (r) => (must(r.goals.find((g) => g.kind === "home")).target = -1), /target/],
    ["the household rate carrying a rate", (r) => (school(r).inflation.rate = "3"), /only for the owner's own rate/],
    ["an own rate without a rate", (r) => (terms(r).inflation.rate = null), /only for the owner's own rate/],
    ["a milestone of a missing goal", (r) => (terms(r).goalId = newId("goal")), /goal that does not exist/],
    ["a one-off milestone with an end", (r) => (gift(r).until = "2028-01-01"), /a one-off has no end date/],
    ["a repeating milestone without its last date", (r) => (terms(r).until = null), /needs its last date/],
    ["a milestone ending before it starts", (r) => (terms(r).until = "2027-01-01"), /before the first payment/],
    ["a milestone of nothing", (r) => (gift(r).amount = 0), /milestones\[\d\]\.amount/],
    ["an unknown verification", (r) => (gift(r).verification = "maybe"), /verification/],
    ["an allocation of missing money", (r) => (must(r.allocations[0]).earmarkId = newId("earmark")), /money set aside that does not exist/],
    ["an allocation to a missing goal", (r) => (must(r.allocations[0]).goalId = newId("goal")), /goal that does not exist/],
    ["allocations beyond the pot", (r) => (must(r.allocations[0]).amount = 300_001), /add up to more than the amount set aside/],
    ["the same pot allocated to a goal twice", (r) => (must(r.allocations[1]).goalId = must(r.allocations[0]).goalId), /allocated to the same goal twice/],
    ["a planned item for a missing person", (r) => (rise(r).personId = newId("person")), /person who does not exist/],
    ["a planned item replacing a missing payment", (r) => (ends(r).replacesSeriesId = newId("recurring")), /regular payment that does not exist/],
    ["a zero planned item that ends nothing", (r) => (ends(r).replacesSeriesId = null), /zero only when it ends a regular payment/],
    ["a one-off planned item with an end", (r) => (ends(r).end = "2028-01-01"), /a one-off has no end date/],
    ["a planned item ending before it starts", (r) => (rise(r).end = "2027-01-01"), /before the start/],
    ["an unknown direction", (r) => (rise(r).direction = "sideways"), /direction/],
    ["an unknown flexibility", (r) => (rise(r).flexibility = "optional"), /flexibility/],
    ["a planned item note with an account number", (r) => (rise(r).note = "acct 99990001"), /account or phone numbers/],
    ["two children with the same id", (r) => r.children.push({ ...must(r.children[0]), beneficiaryId: null, nickname: "SYNTHETIC C" }), /duplicate|appears twice|unique/i],
  ])("refuses %s", (_name, mutate, path) => {
    const raw = clone(v8);
    mutate(raw);
    reject(raw, path);
  });

  it("refuses more children than the limit", () => {
    const raw = clone(v8);
    raw.children = Array.from({ length: MAX_CHILDREN + 1 }, (_, i) => ({ ...must(raw.children[0]), id: newId("child"), nickname: `SYNTHETIC ${i}`, beneficiaryId: null }));
    reject(raw, /children/);
  });
});

describe("migrating version 7 to version 8", () => {
  it("adds empty planning records and the default assumptions (no inflation rate filled in)", () => {
    const out = migrateV7ToV8({ schemaVersion: 7, earmarks: [] });
    expect(out).toEqual({
      schemaVersion: 8,
      earmarks: [],
      planning: { inflationRate: null, inflationBaseDate: null, inflationPeriods: [], forecastBasis: "normal-month", normalMonths: null, normalMethod: null, horizonMonths: 24 },
      children: [],
      goals: [],
      milestones: [],
      allocations: [],
      plannedItems: [],
    });
  });

  it("opens a version 7 document through the upgrade", () => {
    const back = clone(v8) as Json;
    back.schemaVersion = 7;
    for (const key of ["planning", "children", "goals", "milestones", "allocations", "plannedItems"]) delete back[key];
    back.audit = (back.audit as Json[]).filter((a) => a.action !== "plan.saved" && a.action !== "plan.removed");
    const migrated = migrateToCurrent(back);
    expect(migrated).toMatchObject({ fromVersion: 7, migrated: true });
    expect(validateWorkspaceDocument(migrated.document)).toMatchObject({ schemaVersion: 8, children: [], goals: [], planning: { inflationRate: null } });
  });
});
