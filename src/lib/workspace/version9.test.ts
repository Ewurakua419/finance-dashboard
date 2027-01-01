/**
 * Data version 9 (Phase 9): strict validation of scenarios and their saved
 * versions, assumption packs, decisions and kept plans, and the v8 → v9
 * upgrade. A file that breaks any rule is refused whole. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, must, T0 } from "../../../tests/support/ledger";
import { scenarioHousehold, TODAY } from "../../../tests/synthetic/scenarios";
import type { LocalDate } from "../dates";
import { newId } from "../ids";
import { addDecision, adoptScenario, saveScenario, scenarioContext } from "../scenarios";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV8ToV9, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Version = Json & { changes: Json[]; basis: Json; plan: Json & { closings: unknown[] }; outcome: Json & { closings: unknown[] }; packs: Json[] };
type Raw = Json & { scenarios: (Json & { versions: Version[] })[]; assumptionPacks: (Json & { rows: Json[] })[]; decisions: Json[]; planSnapshots: (Json & { planning: Json })[] };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
const d = (s: string) => s as LocalDate;
let v9: WorkspaceDocument;
const KINDS = ["inflation", "fx", "income", "everyday", "item", "planned", "goal", "allocation", "release", "overpay", "refinance", "loan-rate", "invest"] as const;

beforeAll(async () => {
  const h = await scenarioHousehold();
  const saved = saveScenario(h.doc, {
    id: null,
    name: "SYNTHETIC everything",
    note: "",
    packs: [{ packKey: "synthetic-pack", name: "SYNTHETIC pack", version: "1" }],
    changes: [
      { kind: "inflation", rate: "4", periods: [{ from: d("2028-01-01"), rate: "3" }] },
      { kind: "fx", currency: "GHS", percent: 12.5 },
      { kind: "income", seriesId: h.salary.id, percent: -100, from: d("2027-04-01"), until: d("2027-06-30") },
      { kind: "everyday", percent: -5, from: d("2027-01-01"), until: null },
      { kind: "item", name: "SYNTHETIC course", direction: "out", amount: 25_000, currency: "GBP", frequency: "monthly", start: d("2027-01-20"), end: d("2027-10-31"), inflated: true },
      { kind: "planned", itemId: h.car, skip: false, amount: 500_000, shiftMonths: 2 },
      { kind: "goal", goalId: h.school, costPercent: 10, shiftMonths: 6, monthlySaving: 30_000, assumedReturn: "-5", inflationRate: "6" },
      { kind: "allocation", earmarkId: h.pot, goalId: h.school, amount: 350_000 },
      { kind: "release", earmarkId: h.pot, amount: 200_000 },
      { kind: "overpay", debtId: h.mortgage, monthly: 20_000, from: d("2027-01-01"), lump: 100_000, lumpDate: d("2027-03-01") },
      { kind: "refinance", debtId: h.loan, from: d("2027-06-01"), rate: "5", termMonths: 24, fee: 10_000, feeAdded: true },
      { kind: "loan-rate", debtId: h.mortgage, from: d("2028-01-01"), rate: "7" },
      { kind: "invest", monthly: 5_000, lump: 50_000, from: d("2027-02-01"), annualReturn: "-3.5" },
    ],
  }, TODAY, T0);
  let doc = adoptScenario(saved.doc, saved.scenario.id, scenarioContext(h.doc, TODAY).series, TODAY, T0).doc;
  doc = addDecision(doc, { date: TODAY, title: "SYNTHETIC decision", options: ["A"], decision: "adopted", choice: "A", reason: "", uncertainties: "", action: "", reviewDate: null, result: "" }, T0).doc;
  const row = { rowKey: "1", scenario: "Cautious", measure: "household-inflation" as const, value: "4", unit: "% a year", currency: null, place: "UK", from: TODAY, until: null, type: "forecast" as const, valueBasis: "nominal" as const, source: "SYNTHETIC", reference: "https://example.invalid/", sourceDate: TODAY, notes: "" };
  doc = { ...doc, assumptionPacks: [{ id: newId("assumptionPack"), packKey: "synthetic-pack", name: "SYNTHETIC pack", version: "1", fileName: "p.csv", importedAt: T0.toISOString(), enabled: true, rows: [row, { ...row, rowKey: "2", measure: "other", value: "-0.5" }] }] };
  v9 = expectValid(doc);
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
const scenario = (r: Raw) => must(r.scenarios[0]);
const version = (r: Raw) => must(scenario(r).versions[0]);
const change = (r: Raw, kind: (typeof KINDS)[number]) => must(version(r).changes[KINDS.indexOf(kind)]);
const pack = (r: Raw) => must(r.assumptionPacks[0]);
const row = (r: Raw) => must(pack(r).rows[0]);
const decision = (r: Raw) => must(r.decisions[0]);

describe("version 9 workspace", () => {
  it("accepts every kind of change exactly as saved, and changes to records that have gone", () => {
    expect(validateWorkspaceDocument(clone(v9))).toEqual(clone(v9));
    expect(must(v9.scenarios[0]).versions[0]?.changes.map((c) => c.kind)).toEqual(KINDS);
    const raw = clone(v9);
    change(raw, "goal").goalId = newId("goal");
    expect(() => validateWorkspaceDocument(raw)).not.toThrow();
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["an unknown kind of change", (r) => (change(r, "fx").kind = "magic"), /changes\[1\]\.kind/],
    ["a change that isn't an object", (r) => (version(r).changes[0] = "x" as never), /changes\[0\]/],
    ["an extra field on a change", (r) => (change(r, "fx").script = "x"), /changes\[1\]/],
    ["inflation periods out of order", (r) => (change(r, "inflation").periods = [{ from: "2029-01-01", rate: "1" }, { from: "2028-01-01", rate: "1" }]), /date order/],
    ["a currency losing everything", (r) => (change(r, "fx").percent = -100), /all its value/],
    ["three decimals in a change", (r) => (change(r, "income").percent = 1.234), /2 decimals/],
    ["a change over the limit", (r) => (change(r, "income").percent = 1001), /percent/],
    ["an end before the start", (r) => (change(r, "income").until = "2027-01-01"), /until/],
    ["an item of nothing", (r) => (change(r, "item").amount = 0), /amount/],
    ["a one-off item with an end", (r) => (change(r, "item").frequency = "once"), /doesn't fit/],
    ["a move of 30 years", (r) => (change(r, "planned").shiftMonths = 360), /shiftMonths/],
    ["a goal that costs nothing", (r) => (change(r, "goal").costPercent = -100), /some cost/],
    ["a goal return in words", (r) => (change(r, "goal").assumedReturn = "good"), /annual return/],
    ["a negative allocation", (r) => (change(r, "allocation").amount = -1), /amount/],
    ["releasing nothing", (r) => (change(r, "release").amount = 0), /amount/],
    ["no extra payment", (r) => Object.assign(change(r, "overpay"), { monthly: 0, lump: 0, lumpDate: null }), /monthly amount or a lump sum/],
    ["a lump sum with no date", (r) => (change(r, "overpay").lumpDate = null), /goes with a lump sum/],
    ["a term of 0 months", (r) => (change(r, "refinance").termMonths = 0), /termMonths/],
    ["a negative loan rate", (r) => (change(r, "loan-rate").rate = "-1"), /rate/],
    ["investing nothing", (r) => Object.assign(change(r, "invest"), { monthly: 0, lump: 0 }), /monthly amount or a lump sum/],
    ["a return of −100%", (r) => (change(r, "invest").annualReturn = "-100"), /annualReturn/],
    ["a scenario with no versions", (r) => (scenario(r).versions = []), /at least one version/],
    ["versions out of order", (r) => scenario(r).versions.push(version(r)), /in order/],
    ["an unknown status", (r) => (scenario(r).status = "live"), /status/],
    ["results with no months", (r) => (version(r).outcome.closings = []), /at least one month/],
    ["a result that isn't a number", (r) => (version(r).plan.lowest = "1"), /plan\.lowest/],
    ["a month that isn't one", (r) => (version(r).outcome.lowestMonth = "2027-13"), /lowestMonth/],
    ["a horizon of 1 month", (r) => (version(r).basis.horizonMonths = 1), /horizonMonths/],
    ["an unnamed pack on a version", (r) => (must(version(r).packs[0]).name = ""), /packs\[0\]\.name/],
    ["a pack value that isn't exact", (r) => (row(r).value = "1e5"), /exact number/],
    ["an unknown measure", (r) => (row(r).measure = "luck"), /measure/],
    ["pack dates the wrong way round", (r) => (row(r).until = "2020-01-01"), /before the start/],
    ["a repeated row ID", (r) => (must(pack(r).rows[1]).rowKey = "1"), /its own ID/],
    ["a pack with no rows", (r) => (pack(r).rows = []), /at least one row/],
    ["the same pack version twice", (r) => r.assumptionPacks.push({ ...pack(r), id: newId("assumptionPack") }), /recorded twice/],
    ["control characters in a source", (r) => (row(r).source = "a\u0000b"), /control characters/],
    ["an unknown decision", (r) => (decision(r).decision = "maybe"), /decision/],
    ["a choice that wasn't compared", (r) => (decision(r).choice = "B"), /choice/],
    ["a choice on a decision put off", (r) => (decision(r).decision = "deferred"), /choice/],
    ["an account number in a reason", (r) => (decision(r).reason = "acct 99990001"), /account or phone/],
    ["a kept plan with a broken rate", (r) => (must(r.planSnapshots[0]).planning.inflationRate = "x"), /planSnapshots\[0\]\.planning/],
    ["two scenarios with one id", (r) => r.scenarios.push(scenario(r)), /duplicate|appears twice|unique/i],
  ])("refuses %s", (_name, mutate, path) => {
    const raw = clone(v9);
    mutate(raw);
    reject(raw, path);
  });
});

describe("migrating version 8 to version 9", () => {
  it("adds empty lists and keeps everything else", () => {
    expect(migrateV8ToV9({ schemaVersion: 8, goals: [1] })).toEqual({ schemaVersion: 9, goals: [1], scenarios: [], assumptionPacks: [], decisions: [], planSnapshots: [] });
    const back = clone(v9) as Json;
    back.schemaVersion = 8;
    for (const key of ["scenarios", "assumptionPacks", "decisions", "planSnapshots"]) delete back[key];
    back.audit = (back.audit as Json[]).filter((a) => !/^(scenario|pack|decision)\./.test(String(a.action)));
    const migrated = migrateToCurrent(back);
    expect(migrated).toMatchObject({ fromVersion: 8, migrated: true });
    expect(validateWorkspaceDocument(migrated.document)).toMatchObject({ schemaVersion: CURRENT_SCHEMA_VERSION, scenarios: [], goals: [{ name: "SYNTHETIC school" }] });
  });
});
