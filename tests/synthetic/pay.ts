/**
 * The SYNTHETIC scenario household with two adults' jobs, tax details,
 * pensions and a retirement plan added. Ada's pay is linked to the salary in
 * the statements; Ben's isn't in them.
 */
import { addPensionIncome, addJob } from "../../src/lib/tax";
import { setPlanningSettings } from "../../src/lib/planning";
import { jobInput, p, pension } from "../support/pay";
import { expectValid, T0 } from "../support/ledger";
import { day, planInput, planned, stops, withAsset, withPerson, withPot } from "../support/retirement";
import { scenarioHousehold } from "./scenarios";

export async function payHousehold() {
  const h = await scenarioHousehold();
  const a = withPerson(h.doc, "SYNTHETIC Ada", "1972-05", { statePensionWeekly: p(230) });
  const b = withPerson(a.doc, "SYNTHETIC Ben", "1974-08", { statePensionWeekly: p(180), otherIncome: p(1_200), region: "scotland", unusedAllowance: [{ year: "2024/25", amount: p(20_000) }] });
  const potA = withPot(b.doc, a.id, 180_000);
  const potB = withPot(withAsset(potA.doc, "stocks-isa", 60_000).doc, b.id, 90_000, { taxFreePercent: "0", accessDate: day("2034-09-01") });
  const main = addJob(potB.doc, jobInput(a.id, { name: "SYNTHETIC main job", annualSalary: p(45_000), seriesId: h.salary.id, bonus: p(2_000), bonusMonth: 9, pension: pension({ employeePercent: "5", employerPercent: "8", assetId: potA.asset.id }) }), T0);
  const second = addJob(main.doc, jobInput(b.id, { name: "SYNTHETIC second job", annualSalary: p(24_000), studentPlan: "4", pension: pension({ method: "relief-at-source", employeePercent: "5", employerPercent: "3" }) }), T0);
  const db = addPensionIncome(second.doc, { personId: b.id, kind: "defined-benefit", name: "SYNTHETIC final salary", currency: "GBP" as never, annualAmount: p(6_000), lumpSum: p(9_000), priceBasis: "today", priceDate: day("2026-12-01"), inflation: { mode: "household", rate: null }, from: day("2040-01-01"), until: null, taxable: true, survivorPercent: "50", assetId: null, note: "" }, T0);
  const settings = setPlanningSettings(db.doc, { ...db.doc.planning, inflationRate: "2.5" }, T0);
  const doc = expectValid(planned(settings, planInput([stops(a.id, "2035-06-01", { reducedFrom: day("2032-06-01"), reducedPercent: 50 }), stops(b.id, "2037-09-01")], { essentialCosts: p(20_000), flexibleCosts: p(6_000), cashReturn: "2", investmentReturn: "5", pensionReturn: "4.5", payGrowth: "3", cashBuffer: p(5_000) })));
  return { ...h, doc, ada: a.id, ben: b.id, job: main.job.id, second: second.job.id, potA: potA.asset.id, potB: potB.asset.id, db: db.income.id };
}
export type PayHousehold = Awaited<ReturnType<typeof payHousehold>>;
