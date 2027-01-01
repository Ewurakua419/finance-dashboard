/**
 * Data version 10 (Phase 10): strict validation of jobs, tax details,
 * pensions, the retirement plan, the owner's own tax figures and the pay and
 * retirement parts of scenarios, the v9 → v10 upgrade, and links that can't
 * be broken from another screen. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, must, T0 } from "../../../tests/support/ledger";
import { p } from "../../../tests/support/pay";
import { payHousehold, type PayHousehold } from "../../../tests/synthetic/pay";
import { TODAY } from "../../../tests/synthetic/scenarios";
import { bytes } from "../../../tests/synthetic/csv-statements";
import { forgetSeries } from "../cashflow";
import type { LocalDate } from "../dates";
import { removeHolding, updateAsset } from "../holdings";
import { newId } from "../ids";
import { removePerson } from "../ledger";
import { adoptScenario, saveScenario, scenarioContext } from "../scenarios";
import { addPensionIncome, exportTaxYearCsv, importTaxYear, readTaxYear, removePensionIncome } from "../tax";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV9ToV10, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Version = Json & { changes: Json[]; plan: Json & { pay: Json; retirement: Json }; outcome: Json & { pay: Json; retirement: Json } };
type Raw = Json & { jobs: (Json & { pension: Json })[]; taxProfiles: (Json & { unusedAllowance: Json[] })[]; pensionIncomes: Json[]; pensionPots: Json[]; retirement: Json & { people: Json[]; drawOrder: string[] }; taxYears: (Json & { values: Json[] })[]; scenarios: (Json & { versions: Version[] })[]; planSnapshots: Json[] };
const d = (s: string) => s as LocalDate;
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
let h: PayHousehold;
let v10: WorkspaceDocument;

beforeAll(async () => {
  h = await payHousehold();
  const own = importTaxYear(h.doc, await readTaxYear(h.doc, bytes(exportTaxYearCsv(h.doc, "2026/27").replaceAll("2026/27", "2027/28")), "SYNTHETIC.csv", TODAY), T0).doc;
  const saved = saveScenario(own, { id: null, name: "SYNTHETIC pay", note: "", packs: [], changes: [
    { kind: "sacrifice", jobId: h.job, method: "sacrifice", monthly: p(100), bonus: p(50), from: d("2027-01-01"), until: d("2030-01-01") },
    { kind: "pay", jobId: h.job, annualSalary: p(50_000), from: d("2027-04-01") },
    { kind: "retire", personId: h.ada, workEnds: d("2034-01-01"), reducedFrom: d("2033-01-01"), reducedPercent: 50 },
    { kind: "later-life", livingCosts: p(30_000), investmentReturn: "-1", pensionReturn: "3", untilAge: 95 },
  ] }, TODAY, T0);
  v10 = expectValid(adoptScenario(saved.doc, saved.scenario.id, scenarioContext(own, TODAY).series, TODAY, T0).doc);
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
const job = (r: Raw) => must(r.jobs[0]);
const tax = (r: Raw) => must(r.taxProfiles.find((t) => t.unusedAllowance.length > 0));
const db = (r: Raw) => must(r.pensionIncomes[0]);
const pot = (r: Raw) => must(r.pensionPots[0]);
const year = (r: Raw) => must(r.taxYears[0]);
const version = (r: Raw) => must(must(r.scenarios[0]).versions[0]);
const change = (r: Raw, i: number) => must(version(r).changes[i]);

describe("version 10 workspace", () => {
  it("accepts everything exactly as saved", () => {
    expect(validateWorkspaceDocument(clone(v10))).toEqual(clone(v10));
    expect(v10.planSnapshots[0]?.retirement).not.toBeNull();
    // A scenario can outlive the job or person it was about.
    const raw = clone(v10);
    change(raw, 0).jobId = newId("job");
    change(raw, 2).personId = newId("person");
    expect(() => validateWorkspaceDocument(raw)).not.toThrow();
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["a job for nobody", (r) => (job(r).personId = newId("person")), /jobs\[0\]\.personId/],
    ["a job linked to a payment out", (r) => (job(r).seriesId = must((r.recurring as Json[]).find((x) => x.direction === "out")).id), /jobs\[0\]\.seriesId.*income/],
    ["two jobs linked to the same pay", (r) => (must(r.jobs[1]).seriesId = job(r).seriesId), /jobs\[1\]\.seriesId.*another job/],
    ["a job paying into something that isn't a pension", (r) => (job(r).pension.assetId = must((r.assets as Json[]).find((x) => x.type !== "pension")).id), /jobs\[0\]\.pension\.assetId/],
    ["a bonus with no month", (r) => (job(r).bonusMonth = null), /bonusMonth/],
    ["a month with no bonus", (r) => (must(r.jobs[1]).bonusMonth = 3), /bonusMonth/],
    ["no hours in a week", (r) => (job(r).weeklyHours = "0"), /weeklyHours/],
    ["too many hours in a week", (r) => (job(r).weeklyHours = "169"), /weeklyHours/],
    ["hours that aren't text", (r) => (job(r).weeklyHours = 37), /weeklyHours/],
    ["a negative salary", (r) => (job(r).annualSalary = -1), /annualSalary/],
    ["a share of pay over 100%", (r) => (job(r).pension.employeePercent = "100.5"), /employeePercent.*100%/],
    ["an unknown pension method", (r) => (job(r).pension.method = "magic"), /pension\.method/],
    ["an unknown student loan plan", (r) => (job(r).studentPlan = "3"), /studentPlan/],
    ["an extra field", (r) => (job(r).nationalInsuranceNumber = "QQ123456C"), /jobs\[0\]/],
    ["tax details twice", (r) => r.taxProfiles.push(must(r.taxProfiles[0])), /taxProfiles.*twice/],
    ["tax details for nobody", (r) => (tax(r).personId = newId("person")), /taxProfiles\[\d\]\.personId/],
    ["an impossible month of birth", (r) => (tax(r).birthMonth = "1980-13"), /birthMonth/],
    ["a tax year that isn't one", (r) => (must(tax(r).unusedAllowance[0]).year = "2024/26"), /unusedAllowance\[0\]\.year/],
    ["unused years out of order", (r) => tax(r).unusedAllowance.push({ year: "2023/24", amount: 1 }), /unusedAllowance.*in order/],
    ["a pension income for nobody", (r) => (db(r).personId = newId("person")), /pensionIncomes\[0\]\.personId/],
    ["a pension income ending before it starts", (r) => (db(r).until = "2030-01-01"), /pensionIncomes\[0\]/],
    ["a pension counted as an income and a pot", (r) => (db(r).assetId = pot(r).assetId), /also counted as a pot/],
    ["one pension paying two incomes", (r) => {
      db(r).assetId = pot(r).assetId;
      r.pensionPots = [];
      r.pensionIncomes.push({ ...db(r), id: newId("pensionIncome") });
    }, /already linked to another pension income/],
    ["a pot listed twice", (r) => r.pensionPots.push(pot(r) as never), /pensionPots.*twice/],
    ["a pot with no pension", (r) => (pot(r).assetId = newId("asset")), /pensionPots\[0\]\.assetId/],
    ["a retirement plan for nobody", (r) => (r.retirement.people = []), /retirement\.people/],
    ["someone in it twice", (r) => r.retirement.people.push(must(r.retirement.people[0])), /retirement\.people.*twice/],
    ["someone unknown in it", (r) => (must(r.retirement.people[0]).personId = newId("person")), /retirement\.people\[0\]\.personId/],
    ["part-time work after stopping", (r) => (must(r.retirement.people[0]).reducedFrom = "2050-01-01"), /reducedFrom/],
    ["its own figures with no amount", (r) => (r.retirement.essentialCosts = null), /essentialCosts/],
    ["a source of money missing", (r) => (r.retirement.drawOrder = ["cash", "cash", "pensions"]), /drawOrder/],
    ["a return of losing everything", (r) => (r.retirement.pensionReturn = "-100"), /pensionReturn/],
    ["an age too high", (r) => (r.retirement.untilAge = 121), /untilAge/],
    ["the same tax year twice", (r) => r.taxYears.push({ ...year(r), id: newId("taxYear") }), /taxYears.*twice/],
    ["a tax figure in words", (r) => (must(year(r).values[0]).value = "lots"), /values\[0\]\.value/],
    ["a tax figure twice", (r) => year(r).values.push(must(year(r).values[0])), /values.*twice|values/],
    ["an unknown tax figure", (r) => (must(year(r).values[0]).key = "wealth-tax"), /values\[0\]\.key/],
    ["a pension change of nothing", (r) => Object.assign(change(r, 0), { monthly: 0, bonus: 0 }), /changes\[0\]/],
    ["an unknown way to pay in", (r) => (change(r, 0).method = "gift"), /changes\[0\]\.method/],
    ["a negative new salary", (r) => (change(r, 1).annualSalary = -5), /changes\[1\]\.annualSalary/],
    ["part-time after stopping in a scenario", (r) => (change(r, 2).reducedFrom = "2040-01-01"), /changes\[2\]/],
    ["an age out of range in a scenario", (r) => (change(r, 3).untilAge = 20), /changes\[3\]\.untilAge/],
    ["saved pay figures with no year", (r) => (version(r).outcome.pay.year = "soon"), /outcome\.pay\.year/],
    ["a negative shortfall", (r) => (version(r).plan.retirement.shortfallToday = -1), /retirement\.shortfallToday/],
    ["a kept plan with a broken retirement plan", (r) => (must(r.planSnapshots[0]).retirement = { people: [] }), /planSnapshots\[0\]\.retirement/],
  ])("refuses %s", (_, change, path) => {
    const raw = clone(v10);
    change(raw);
    reject(raw, path);
  });
});

describe("migrating version 9 to version 10", () => {
  it("starts pay and retirement empty, and says old results have none", () => {
    expect(migrateV9ToV10({ schemaVersion: 9, goals: [1], scenarios: [], planSnapshots: [] })).toEqual({ schemaVersion: 10, goals: [1], scenarios: [], planSnapshots: [], jobs: [], taxProfiles: [], pensionIncomes: [], pensionPots: [], retirement: null, taxYears: [] });
    const back = clone(v10) as Json;
    back.schemaVersion = 9;
    for (const key of ["jobs", "taxProfiles", "pensionIncomes", "pensionPots", "retirement", "taxYears"]) delete back[key];
    back.audit = (back.audit as Json[]).filter((a) => !/^(pay|retirement|tax-year)\./.test(String(a.action)));
    for (const s of back.scenarios as Raw["scenarios"]) {
      for (const v of s.versions) {
        v.changes = [{ kind: "everyday", percent: 5, from: "2027-01-01", until: null }];
        for (const o of [v.plan, v.outcome] as Json[]) for (const k of ["pay", "retirement"]) delete o[k];
      }
    }
    for (const s of back.planSnapshots as Json[]) delete s.retirement;
    const migrated = migrateToCurrent(back);
    expect(migrated).toMatchObject({ fromVersion: 9, migrated: true });
    const doc = validateWorkspaceDocument(migrated.document);
    expect(doc).toMatchObject({ schemaVersion: CURRENT_SCHEMA_VERSION, jobs: [], retirement: null });
    expect(doc.scenarios[0]?.versions[0]?.outcome).toMatchObject({ pay: null, retirement: null });
    expect(doc.planSnapshots[0]?.retirement).toBeNull();
  });

  it("leaves damaged saved scenarios for the validator to refuse", () => {
    expect(() => validateWorkspaceDocument(migrateV9ToV10({ schemaVersion: 9, scenarios: [null, { versions: [null] }], planSnapshots: [3] }))).toThrow(InvalidWorkspaceContentError);
  });
});

describe("links to other screens", () => {
  it("won't remove a person, pay or pension that's still used, and says where to go", () => {
    expect(() => removePerson(h.doc, h.ada)).toThrow("has pay and pension details in Pay & retirement");
    expect(() => forgetSeries(h.doc, h.salary.id, T0)).toThrow(/SYNTHETIC main job/);
    const asset = must(h.doc.assets.find((a) => a.id === h.potA));
    expect(() => updateAsset(h.doc, h.potA, { ...asset, provider: "", accessNote: "", type: "cash-isa" }, T0)).toThrow("must stay a pension");
  });

  it("removes a person's tax details with them, once nothing else is theirs", () => {
    const bare = removePensionIncome({ ...h.doc, jobs: [], pensionPots: [], retirement: null, assets: h.doc.assets.filter((a) => a.type !== "pension"), valuations: h.doc.valuations.filter((v) => h.doc.assets.some((a) => a.type !== "pension" && a.id === (v as { holdingId?: string }).holdingId)) }, h.db, T0);
    const gone = removePerson(bare, h.ben, T0);
    expect(gone.taxProfiles.map((t) => t.personId)).toEqual([h.ada]);
  });

  it("drops a removed pension from its job, pot and income", () => {
    const linked = addPensionIncome(h.doc, { ...must(h.doc.pensionIncomes[0]), name: "SYNTHETIC linked", assetId: h.potB }, T0).doc;
    expect(linked.pensionPots.map((x) => x.assetId)).toEqual([h.potA]);
    const doc = expectValid(removeHolding(removeHolding(linked, h.potA, T0), h.potB, T0));
    expect(doc.pensionPots).toEqual([]);
    expect(doc.jobs[0]?.pension.assetId).toBeNull();
    expect(doc.pensionIncomes.every((x) => x.assetId === null)).toBe(true);
  });
});
