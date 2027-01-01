/** A small SYNTHETIC household for retirement tests, built through the real record functions. */
import type { LocalDate } from "../../src/lib/dates";
import { addAsset, type AssetInput } from "../../src/lib/holdings";
import type { Id } from "../../src/lib/ids";
import { addPerson } from "../../src/lib/ledger";
import { setPlanningSettings } from "../../src/lib/planning";
import { retirementContext, retirementReport, runRetirement, saveRetirementPlan, type RetirementContext, type RetirementInput, type RetirementReport, type RetirementTest, type RetirementYear } from "../../src/lib/retirement";
import { EMPTY_PROFILE, savePensionPot, saveTaxProfile } from "../../src/lib/tax";
import type { AssetType, PensionPot, RetirementPerson, TaxProfile, WorkspaceDocument } from "../../src/lib/workspace/schema";
import { freshDoc, T0 } from "./ledger";

export const day = (s: string) => s as LocalDate;
/** The last day of a month, so the first whole month of the plan is the next one. */
export const START = day("2026-12-31");

export const assetInput = (over: Partial<AssetInput> = {}): AssetInput => ({
  nickname: "SYNTHETIC investments", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null,
  type: "stocks-isa", access: "instant", accessNote: "", allocation: [], noMortgage: false, ...over,
});

/** Every rate zero, so each figure can be worked out by hand. */
export const planInput = (people: readonly RetirementPerson[], over: Partial<RetirementInput> = {}): RetirementInput => ({
  people, untilAge: 90, livingBasis: "entered", essentialCosts: 1_200_000, flexibleCosts: 0, livingCurrency: "GBP" as never,
  cashReturn: "0", investmentReturn: "0", pensionReturn: "0", payGrowth: "0", drawOrder: ["cash", "investments", "pensions"], cashBuffer: 0, taxFree: "each",
  bandsGrowFrom: 2031, survivorCostsPercent: 70, poorReturn: "-10", poorYears: 3, extraInflation: "2", ...over,
});

export const stops = (personId: Id<"person">, workEnds: string, over: Partial<RetirementPerson> = {}): RetirementPerson => ({ personId, workEnds: day(workEnds), reducedFrom: null, reducedPercent: 100, ...over });

export function withPerson(doc: WorkspaceDocument, nickname: string, birthMonth: string | null, over: Partial<TaxProfile> = {}) {
  const added = addPerson(doc, { nickname, role: "adult" }, T0);
  return { id: added.person.id, doc: saveTaxProfile(added.doc, { ...EMPTY_PROFILE(added.person.id), birthMonth, ...over }, T0) };
}

export function withAsset(doc: WorkspaceDocument, type: AssetType, pounds: number, over: Partial<AssetInput> = {}, date = "2026-12-01") {
  return addAsset(doc, assetInput({ type, nickname: `SYNTHETIC ${type}`, ...over }), { date: day(date), amount: pounds * 100, source: "provider", note: "" }, T0);
}

export function withPot(doc: WorkspaceDocument, personId: Id<"person">, pounds: number, over: Partial<PensionPot> = {}) {
  const added = withAsset(doc, "pension", pounds, { ownerIds: [personId], access: "locked" });
  return { asset: added.asset, doc: savePensionPot(added.doc, { assetId: added.asset.id, personId, accessDate: null, taxFreePercent: "25", ...over }, T0) };
}

/** One person with no inflation. */
export function onePerson(birthMonth: string, over: Partial<TaxProfile> = {}) {
  const base = freshDoc();
  return withPerson(setPlanningSettings(base, { ...base.planning, inflationRate: "0", inflationBaseDate: START, forecastBasis: "entered" }, T0), "SYNTHETIC Ada", birthMonth, over);
}

export const planned = (doc: WorkspaceDocument, input: RetirementInput) => saveRetirementPlan(doc, input, T0);
export const contextOf = (doc: WorkspaceDocument, cash = 0, today: LocalDate = START): RetirementContext => ({ ...retirementContext(doc, today), startingCash: cash });
export const runPlan = (doc: WorkspaceDocument, cash = 0, test: RetirementTest = {}, today: LocalDate = START) => runRetirement(doc, contextOf(doc, cash, today), test);
export function reportOf(doc: WorkspaceDocument, cash = 0): RetirementReport {
  const r = retirementReport(doc, contextOf(doc, cash));
  if (!r.ready) throw new Error(r.needs.join(" "));
  return r.report;
}

/** Money in and out of everything held in a year, apart from growth: what the change in the total has to be. */
export const movement = (y: RetirementYear): number =>
  y.pay + y.statePension + y.otherPensions + y.otherIncome + y.pensionAdded - y.living - y.loans - y.plans - y.tax + y.shortfall + y.growth;
