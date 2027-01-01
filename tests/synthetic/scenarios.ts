/**
 * A SYNTHETIC household to try scenarios on, as at 10 December 2026: six
 * reconciled months of statements, confirmed income and payments, a fixed
 * mortgage linked to its payment, a loan that isn't linked, a school goal
 * with money allocated to it, two planned items and an exchange rate.
 */
import { decideSeries, draftOf, flowParts, regularPayments } from "../../src/lib/cashflow";
import { payeeKey } from "../../src/lib/classify/normalise";
import type { LocalDate } from "../../src/lib/dates";
import { addDebt, addEarmark, setRates, type DebtInput } from "../../src/lib/holdings";
import { addGoal, addPlannedItem, setAllocation, setPlanningSettings } from "../../src/lib/planning";
import { reconcileStatements, saveFxRate } from "../../src/lib/reconcile";
import type { WorkspaceDocument } from "../../src/lib/workspace";
import { counted, expectValid, freshDoc, importFiles, must, setKey, T0 } from "../support/ledger";
import { monthlyStatements, ordinaryMonth } from "./cashflow";
import { lloyds, templateStatement } from "./household";

const d = (s: string) => s as LocalDate;
export const TODAY = d("2026-12-10");
const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

export async function scenarioHousehold() {
  let doc = (await importFiles(freshDoc(), monthlyStatements(lloyds, MONTHS.map((m) => ordinaryMonth(m)), "500.00").map((s, i) => ({ name: `m${i}.csv`, text: templateStatement(s) })))).doc;
  const ids = (description: string) => counted(doc).filter((t) => t.description === description).map((t) => t.id);
  doc = setKey(doc, ids("SYNTHETIC EMPLOYER LTD SALARY"), "salary");
  doc = setKey(doc, ids("SYNTHETIC MORTGAGE CO"), "mortgage-payment");
  const series = regularPayments(doc, flowParts(doc), { asOf: TODAY, changeThresholdPercent: 10, reconciliations: reconcileStatements(doc), categoryName: () => null });
  for (const name of ["SYNTHETIC EMPLOYER LTD SALARY", "SYNTHETIC MORTGAGE CO"]) doc = decideSeries(doc, draftOf(must(series.find((s) => s.payeeKey === payeeKey(name)), name)), "confirmed", T0).doc;
  const salary = must(doc.recurring.find((r) => r.direction === "in"));
  const payment = must(doc.recurring.find((r) => r.direction === "out"));
  doc = setPlanningSettings(doc, { ...doc.planning, forecastBasis: "entered", horizonMonths: 12 }, T0);

  const debt = (type: "mortgage" | "personal-loan", nickname: string, terms: DebtInput["terms"]): DebtInput => ({ type, nickname, provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms });
  const mortgage = addDebt(doc, debt("mortgage", "SYNTHETIC mortgage", { repayment: "repayment", interestOnlyPart: null, instalment: 90_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2046-12-01"), interestMethod: "monthly", overpaymentAllowance: "10", earlyRepaymentCharge: "3", earlyRepaymentUntil: d("2027-12-31"), paymentSeriesId: payment.id }), { date: d("2026-11-30"), amount: 15_000_000, source: "lender", note: "" }, T0);
  doc = setRates(mortgage.doc, mortgage.liability.id, [{ from: d("2024-01-01"), until: d("2027-12-31"), kind: "fixed", annualRate: "4", source: "supplied", note: "" }, { from: d("2028-01-01"), until: null, kind: "variable", annualRate: "6", source: "assumed", note: "" }], T0);
  const loan = addDebt(doc, debt("personal-loan", "SYNTHETIC loan", { repayment: "repayment", interestOnlyPart: null, instalment: 19_000, paymentDay: 20, firstPaymentDate: null, maturityDate: d("2029-12-20"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null }), { date: d("2026-12-01"), amount: 600_000, source: "lender", note: "" }, T0);
  doc = setRates(loan.doc, loan.liability.id, [{ from: d("2024-01-01"), until: null, kind: "fixed", annualRate: "6", source: "supplied", note: "" }], T0);

  const pot = addEarmark(doc, { accountId: null, currency: "GBP", amount: 500_000, purpose: "SYNTHETIC family pot", kind: "goal", from: d("2026-12-01"), until: null }, T0);
  const school = addGoal(pot.doc, { name: "SYNTHETIC school", childId: null, kind: "education", currency: "GBP", target: 2_000_000, targetDate: d("2028-09-01"), priceBasis: "quoted", priceDate: TODAY, inflation: { mode: "none", rate: null }, monthlySaving: 20_000, savingFrom: null, savingUntil: null, assumedReturn: "4", note: "" }, T0);
  doc = setAllocation(school.doc, pot.earmark.id, school.goal.id, 300_000, T0);
  const item = { direction: "out" as const, currency: "GBP", priceBasis: "quoted" as const, priceDate: TODAY, inflation: { mode: "none" as const, rate: null }, flexibility: "flexible" as const, personId: null, replacesSeriesId: null, note: "" };
  const car = addPlannedItem(doc, { ...item, name: "SYNTHETIC car", amount: 600_000, frequency: "once", start: d("2027-06-15"), end: null }, T0);
  const nursery = addPlannedItem(car.doc, { ...item, name: "SYNTHETIC nursery", amount: 50_000, frequency: "monthly", start: d("2026-10-15"), end: d("2028-12-31") }, T0);
  doc = saveFxRate(nursery.doc, { from: "GHS", to: "GBP", rate: "0.06", date: "2026-12-01", note: "SYNTHETIC rate" }, T0).doc;
  return { doc: expectValid(doc) as WorkspaceDocument, salary, mortgage: mortgage.liability.id, loan: loan.liability.id, pot: pot.earmark.id, school: school.goal.id, car: car.item.id, nursery: nursery.item.id };
}
export type ScenarioHousehold = Awaited<ReturnType<typeof scenarioHousehold>>;
