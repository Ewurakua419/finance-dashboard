/**
 * The retirement plan with its tests (PRD §11.7): stopping earlier or later,
 * poor years at the start or the end, higher inflation, a longer life, one
 * person alone and a year without pay. Each changes one thing.
 */
import { flowParts, type FlowPart } from "../cashflow";
import { addMonths, type LocalDate } from "../dates";
import { positionContext } from "../holdings";
import { seriesViews } from "../holdings/context";
import { numberCell, textCell, writeCsv, type CsvCell } from "../csv";
import { money, toDecimalString } from "../money";
import { planningPatterns, startingCashOn } from "../planning";
import type { RetirementOutcome, WorkspaceDocument } from "../workspace/schema";
import { LONGER_MONTHS, prepare, retirementBasis, retirementNeeds, runRetirement, type RetirementBasis, type RetirementContext, type RetirementRun, type RetirementTest, type RetirementYear } from "./engine";

export function retirementContext(doc: WorkspaceDocument, today: LocalDate): RetirementContext {
  const position = positionContext(doc, today);
  const parts: FlowPart[] = flowParts(doc);
  const { reconciliations } = position;
  const series = seriesViews(doc, today, [...reconciliations]);
  return { today, position, parts, series, reconciliations, patterns: planningPatterns(doc, { parts, series, reconciliations }, today), startingCash: startingCashOn(doc, today, position).amount };
}

export interface TestResult {
  readonly key: string;
  readonly label: string;
  readonly help: string;
  readonly run: RetirementRun;
}

export interface RetirementReport {
  readonly plan: RetirementRun;
  readonly tests: readonly TestResult[];
  readonly basis: RetirementBasis;
}

export type RetirementResult = { readonly ready: true; readonly report: RetirementReport } | { readonly ready: false; readonly needs: readonly string[] };

export function retirementReport(doc: WorkspaceDocument, ctx: RetirementContext): RetirementResult {
  const needs = retirementNeeds(doc);
  const plan = doc.retirement;
  if (needs.length > 0 || !plan) return { ready: false, needs };
  const prepared = prepare(doc, ctx);
  const test = (key: string, label: string, help: string, t: RetirementTest): TestResult => ({ key, label, help, run: runRetirement(doc, ctx, t, prepared) });
  const name = (id: string) => doc.persons.find((p) => p.id === id)?.nickname ?? "";
  const working = plan.people.some((p) => p.workEnds > ctx.today);
  const years = `${plan.poorYears} year${plan.poorYears === 1 ? "" : "s"}`;
  const tests: TestResult[] = [];
  if (plan.people.some((p) => p.workEnds > addMonths(ctx.today, 24))) tests.push(test("earlier", "Stop 2 years earlier", "Everyone stops work 2 years sooner.", { shiftMonths: -24 }));
  if (working) tests.push(test("later", "Stop 2 years later", "Everyone works 2 years longer.", { shiftMonths: 24 }));
  const poor = `Investments and pensions change by ${plan.poorReturn.replace("-", "−")}% a year for ${years}`;
  tests.push(
    test("poor-early", "Poor returns at the start", `${poor}, straight after work first stops.`, { poorYears: "early" }),
    test("poor-late", "The same poor returns at the end", `${poor}, in the last years of the plan.`, { poorYears: "late" }),
    test("inflation", "Higher inflation", `Prices rise ${plan.extraInflation} points a year faster throughout. Returns and pay growth stay as they are.`, { extraInflation: true }),
    test("longer", "Living 5 years longer", `The plan is followed for ${LONGER_MONTHS / 12} more years.`, { extraMonths: LONGER_MONTHS }),
  );
  if (working) tests.push(test("no-pay", "A year without pay", "All pay stops for 12 months from next month, and nothing goes into pensions from it.", { noPayMonths: 12 }));
  if (plan.people.length === 2) {
    for (const [gone, left] of [[plan.people[0], plan.people[1]], [plan.people[1], plan.people[0]]] as const) {
      if (!gone || !left) continue;
      tests.push(test(`alone-${left.personId}`, `${name(left.personId)} on their own`, `${name(gone.personId)} has died by the time work stops. Living costs are ${plan.survivorCostsPercent}% of both of yours, their State Pension stops, and their pension pots pass on.`, { without: gone.personId }));
    }
  }
  return { ready: true, report: { plan: runRetirement(doc, ctx, {}, prepared), tests, basis: retirementBasis(doc, ctx, prepared) } };
}

/** The short result kept with a scenario. Null when the plan can't be worked out. */
export function retirementOutcome(doc: WorkspaceDocument, ctx: RetirementContext): RetirementOutcome | null {
  if (!doc.retirement || retirementNeeds(doc).length > 0) return null;
  const run = runRetirement(doc, ctx);
  return { firstShortfall: run.firstShortfall?.year ?? null, shortfallToday: run.shortfallToday, assetsAtEndToday: run.assetsAtEndToday, bridgeShort: run.bridge?.shortToday ?? 0 };
}

export const PHASE_LABELS: Record<RetirementYear["phase"], string> = { working: "Working", "part-time": "Part-time", "some-stopped": "One still working", gap: "Stopped, before pensions", retired: "Retired" };

/** Every year of the plan as CSV, in the reporting currency. */
export function retirementCsv(doc: WorkspaceDocument, report: RetirementReport): string {
  const c = doc.household.reportingCurrency;
  const cell = (n: number): CsvCell => numberCell(toDecimalString(money(n, c)));
  const columns: [string, (y: RetirementYear) => number][] = [
    ["Pay after tax", (y) => y.pay],
    ["State Pension", (y) => y.statePension],
    ["Other pensions", (y) => y.otherPensions],
    ["Other income", (y) => y.otherIncome],
    ["Living costs", (y) => y.living],
    ["Mortgages and loans", (y) => y.loans],
    ["Goals and planned costs", (y) => y.plans],
    ["Tax on pensions and other income", (y) => y.tax],
    ["Put into investments", (y) => y.invested],
    ["Taken from cash", (y) => y.fromCash],
    ["Taken from investments", (y) => y.fromInvestments],
    ["Taken from pensions", (y) => y.fromPensions],
    ["Paid into pensions", (y) => y.pensionAdded],
    ["Growth", (y) => y.growth],
    ["Not covered", (y) => y.shortfall],
    ["Cash at the end", (y) => y.cash],
    ["Investments at the end", (y) => y.investments],
    ["Pensions at the end", (y) => y.pensions],
    ["Can't be used yet, at the end", (y) => y.locked],
    ["Total at the end", (y) => y.total],
    ["Total at the end, in today's money", (y) => y.totalToday],
  ];
  const people = doc.retirement?.people.map((p) => p.personId) ?? [];
  const name = (id: string) => doc.persons.find((p) => p.id === id)?.nickname ?? "";
  const rows: CsvCell[][] = [
    [textCell("Retirement plan")],
    [textCell("Worked out from your own entries and assumptions. An estimate, not a prediction or advice.")],
    ...report.basis.warnings.map((w) => [textCell(`Note: ${w}`)]),
    [],
    ["Test", "Tax year", "Stage", ...people.map((id) => `Age: ${name(id)}`), ...columns.map(([h]) => `${h} (${c})`)].map(textCell),
  ];
  for (const { label, run } of [{ label: "Your plan", run: report.plan }, ...report.tests]) {
    for (const y of run.years) {
      rows.push([textCell(label), textCell(y.year), textCell(PHASE_LABELS[y.phase]), ...people.map((id): CsvCell => {
        const age = y.ages.find((a) => a.personId === id)?.age;
        return age === undefined ? null : numberCell(String(age));
      }), ...columns.map(([, f]) => cell(f(y)))]);
    }
  }
  return writeCsv(rows);
}
