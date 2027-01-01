/**
 * Work out a scenario next to the plan (PRD §12): the same forecast and
 * mortgage calculations, the same date, starting cash, currency and horizon.
 * Each change's own effect is worked out by adding the changes one at a time
 * in the order listed, so the effects add up to the whole difference.
 *
 * Loans with a confirmed, linked regular payment are in the forecast from
 * their schedule, so a change flows straight through. For any other loan the
 * difference between its two schedules is added as scenario lines (its usual
 * payment is already inside the household's normal spending). Early repayment
 * charges are added on their dates.
 */
import { flowParts, regularPayments, type FlowPart, type PatternReport, type SeriesView } from "../cashflow";
import { addMonths, endOfMonth, startOfMonth, type LocalDate } from "../dates";
import { earlyRepaymentCharges, effectiveValuations, positionContext, schedule, type PositionContext, type Schedule } from "../holdings";
import { convertOn, forwardCashFlow, futureValue, planningPatterns, planOverview, startingCashOn, type Forecast, type ForecastAdjustments, type LoanChanges } from "../planning";
import type { StatementReconciliation } from "../reconcile";
import { retirementOutcome, type RetirementContext } from "../retirement";
import { ChangeError } from "../ledger/errors";
import { householdPay, planShare, shareWithChanges, takeHomeLines } from "../tax";
import { MAX_HORIZON_MONTHS, type Liability, type ScenarioBasis, type ScenarioChange, type ScenarioOutcome, type WorkspaceDocument } from "../workspace/schema";
import { applyChanges, type AppliedScenario, type ChangeIssue, type InvestChange } from "./apply";

/** Loans are followed for up to 50 years to find their payoff and interest. */
const LOAN_YEARS = 50;

/** What every scenario on one document and date starts from, worked out once. */
export interface ScenarioContext {
  readonly today: LocalDate;
  readonly position: PositionContext;
  readonly parts: readonly FlowPart[];
  readonly series: readonly SeriesView[];
  readonly reconciliations: readonly StatementReconciliation[];
  readonly patterns: readonly PatternReport[];
  readonly startingCash: number;
  readonly plan: Forecast;
  readonly planOutcome: ScenarioOutcome;
  readonly basis: ScenarioBasis;
  /** Loans whose payments are in the forecast from their schedules. */
  readonly inForecast: ReadonlySet<string>;
}

/** How much one change moves each result, after the changes before it. */
export interface ChangeEffect {
  readonly index: number;
  readonly endCash: number;
  readonly lowest: number;
  readonly goalsStillNeeded: number;
  /** Null when loan interest can't be worked out. */
  readonly loanInterest: number | null;
  readonly invested: number;
}

export interface ScenarioResult {
  readonly basis: ScenarioBasis;
  readonly plan: ScenarioOutcome;
  readonly outcome: ScenarioOutcome;
  readonly planForecast: Forecast;
  readonly forecast: Forecast;
  readonly issues: readonly ChangeIssue[];
  readonly effects: readonly ChangeEffect[];
  /** What the figures leave out or depend on. */
  readonly notes: readonly string[];
}

interface LoanRun {
  readonly debt: Liability;
  readonly schedule: Schedule;
  readonly charges: readonly { readonly date: LocalDate; readonly amount: number }[];
}

/** The difference in take-home pay, in the reporting currency. */
function payLines(doc: WorkspaceDocument, applied: AppliedScenario, today: LocalDate, end: LocalDate): { lines: ForecastAdjustments["lines"]; notes: string[] } {
  if (applied.pay.extra.length + applied.pay.salary.length === 0) return { lines: [], notes: [] };
  const home = doc.household.reportingCurrency;
  try {
    const lines = takeHomeLines(doc, applied.pay, shareWithChanges(planShare(doc), applied.adjust.income), today, end).map((l) => ({ ...l, amount: convertOn(doc, l.amount, "GBP", home, today) }));
    if (lines.some((l) => l.amount === null)) return { lines: [], notes: [`Changes to pay aren't in the cash figures: there's no exchange rate between GBP and ${home}.`] };
    return { lines: lines as ForecastAdjustments["lines"][number][], notes: [] };
  } catch (e) {
    if (e instanceof ChangeError) return { lines: [], notes: [`Changes to pay aren't in the cash figures. ${e.message}`] };
    throw e;
  }
}

/** One loan followed to its payoff, with any early repayment charges. */
function loanRun(doc: WorkspaceDocument, debt: Liability, today: LocalDate, change: LoanChanges | undefined): LoanRun {
  const observations = effectiveValuations(doc, debt.id);
  const until = addMonths(today, LOAN_YEARS * 12);
  const s = schedule(debt, observations, { today, until, ...change });
  const refinance = change?.refinance ?? null;
  // A new deal ends the old one's charges, after the charge for leaving it early.
  const charges = earlyRepaymentCharges(debt, s, today).dated.filter((c) => !refinance || c.date < refinance.from);
  const t = debt.terms;
  if (refinance && t?.earlyRepaymentCharge && t.earlyRepaymentUntil && refinance.from <= t.earlyRepaymentUntil) {
    const balance = s.rows.filter((r) => r.date < refinance.from).at(-1)?.closing ?? s.anchor?.amount ?? 0;
    const amount = Math.round((balance * Number(t.earlyRepaymentCharge)) / 100);
    if (amount > 0) charges.push({ date: refinance.from, amount });
  }
  return { debt, schedule: s, charges };
}

const activeLoans = (doc: WorkspaceDocument) => doc.liabilities.filter((l) => l.status === "active" && l.terms !== null);

function loanOutcome(doc: WorkspaceDocument, runs: readonly LoanRun[], today: LocalDate, end: LocalDate): Pick<ScenarioOutcome, "loanInterest" | "loanCharges" | "loanBalanceAtEnd" | "loanPayoff"> {
  const home = doc.household.reportingCurrency;
  if (runs.length === 0) return { loanInterest: null, loanCharges: 0, loanBalanceAtEnd: null, loanPayoff: null };
  let interest: number | null = 0;
  let charges = 0;
  let balance: number | null = 0;
  let payoff: LocalDate | null = null;
  let allPaidOff = true;
  const plus = (total: number | null, n: number | null) => (total === null || n === null ? null : total + n);
  for (const { debt, schedule: s, charges: dated } of runs) {
    const c = (n: number) => convertOn(doc, n, debt.currency, home, today);
    const future = s.rows.filter((r) => r.date > today);
    const complete = s.anchor !== null && s.stoppedReason === null;
    interest = plus(interest, complete ? c(future.reduce((n, r) => n + r.interest, 0)) : null);
    charges += c(future.reduce((n, r) => n + r.feesAdded + r.feesPaid, 0) + dated.reduce((n, x) => n + x.amount, 0)) ?? 0;
    const reached = s.rows.filter((r) => r.date <= end).at(-1);
    // Known up to the end when no payment falls between the last one worked out and the end.
    const known = complete || addMonths(s.rows.at(-1)?.date ?? today, 1) > end;
    balance = plus(balance, known ? c(reached?.closing ?? s.anchor?.amount ?? 0) : null);
    if (s.payoffDate === null) allPaidOff = false;
    else if (payoff === null || s.payoffDate > payoff) payoff = s.payoffDate;
  }
  return { loanInterest: interest, loanCharges: charges, loanBalanceAtEnd: balance, loanPayoff: allPaidOff ? payoff : null };
}

/** Cash moved into the scenario's own investments, and what they'd be worth at the end. */
function investments(invest: readonly InvestChange[], end: LocalDate): { lines: ForecastAdjustments["lines"]; invested: number } {
  const lines: ForecastAdjustments["lines"][number][] = [];
  let invested = 0;
  for (const x of invest) {
    if (x.from > end) continue;
    if (x.lump > 0) lines.push({ date: x.from, name: "Lump sum invested", amount: -x.lump });
    let count = 0;
    for (let m = startOfMonth(x.from); m <= end; m = addMonths(m, 1)) {
      if (x.monthly > 0) lines.push({ date: endOfMonth(m), name: "Money invested", amount: -x.monthly });
      count += 1;
    }
    // The first month's money starts growing the month after.
    invested += futureValue(x.lump + x.monthly, x.monthly, x.annualReturn, count - 1);
  }
  return { lines, invested };
}

function loanLines(doc: WorkspaceDocument, adjust: AppliedScenario["adjust"], runs: readonly LoanRun[], inForecast: ReadonlySet<string>, today: LocalDate): ForecastAdjustments["lines"][number][] {
  const home = doc.household.reportingCurrency;
  const lines: ForecastAdjustments["lines"][number][] = [];
  for (const run of runs) {
    if (!adjust.loans.has(run.debt.id)) continue;
    const add = (date: LocalDate, name: string, minor: number) => {
      const amount = convertOn(doc, minor, run.debt.currency, home, today);
      if (amount !== null && amount !== 0 && date > today) lines.push({ date, name, amount });
    };
    const before = loanRun(doc, run.debt, today, undefined);
    // The plan leaves out early repayment charges, so only those the scenario adds are new.
    const already = new Map(before.charges.map((c) => [c.date, c.amount]));
    for (const c of run.charges) add(c.date, `${run.debt.nickname}: early repayment charge`, (already.get(c.date) ?? 0) - c.amount);
    if (inForecast.has(run.debt.id)) continue;
    const paid = (s: Schedule) => new Map(s.rows.map((r) => [r.date, r.payment + r.overpayment + r.feesPaid]));
    const a = paid(before.schedule);
    const b = paid(run.schedule);
    // Past the last month both schedules reach, the difference isn't known.
    const stops = [before.schedule, run.schedule].filter((s) => s.stoppedReason !== null).map((s) => s.rows.at(-1)?.date ?? today).sort()[0];
    for (const date of [...new Set([...a.keys(), ...b.keys()])].sort()) {
      if (stops === undefined || date <= stops) add(date, `${run.debt.nickname}: change in payment`, (a.get(date) ?? 0) - (b.get(date) ?? 0));
    }
  }
  return lines;
}

interface Run {
  readonly forecast: Forecast;
  readonly outcome: ScenarioOutcome;
  readonly applied: AppliedScenario;
  readonly loans: readonly LoanRun[];
  readonly retirement: RetirementContext;
  readonly notes: readonly string[];
}

type Base = Omit<ScenarioContext, "plan" | "planOutcome" | "basis" | "inForecast">;

function runChanges(plan: WorkspaceDocument, changes: readonly ScenarioChange[], ctx: Base, inForecast: ReadonlySet<string>): Run {
  const { today } = ctx;
  const applied = applyChanges(plan, changes, today);
  const { doc, adjust } = applied;
  const end = endOfMonth(addMonths(today, doc.planning.horizonMonths));
  const loans = activeLoans(doc).map((d) => loanRun(doc, d, today, adjust.loans.get(d.id)));
  const pot = investments(applied.invest, end);
  const freed = applied.cashDoc === plan ? 0 : startingCashOn(applied.cashDoc, today, ctx.position).amount - ctx.startingCash;
  const overview = planOverview(doc, today);
  const pay = payLines(doc, applied, today, end);
  const borrowed = loanLines(doc, adjust, loans, inForecast, today);
  const startingCash = ctx.startingCash + freed;
  const forecast = forwardCashFlow(doc, {
    today,
    startingCash,
    series: ctx.series,
    parts: ctx.parts,
    reconciliations: ctx.reconciliations,
    patterns: ctx.patterns,
    overview,
    adjust: { ...adjust, lines: [...borrowed, ...pot.lines, ...pay.lines] },
  });
  const last = forecast.months.at(-1);
  const outcome: ScenarioOutcome = {
    closings: forecast.months.map((m) => m.closing),
    totalIn: forecast.months.reduce((n, m) => n + m.inflows, 0),
    totalOut: forecast.months.reduce((n, m) => n + m.outflows, 0),
    lowest: forecast.lowest?.closing ?? 0,
    lowestMonth: forecast.lowest?.month ?? "",
    firstShortfall: forecast.firstShortfall,
    endToday: last?.closingToday ?? null,
    goalsStillNeeded: overview.total.stillNeeded,
    ...loanOutcome(doc, loans, today, end),
    invested: pot.invested,
    pay: null,
    retirement: null,
  };
  // Retirement works pay out for itself over the whole plan, so the take-home lines aren't passed on.
  const retirement: RetirementContext = { today, series: ctx.series, parts: ctx.parts, reconciliations: ctx.reconciliations, patterns: ctx.patterns, position: ctx.position, startingCash, adjust: { ...adjust, lines: borrowed }, pay: applied.pay, investing: investing(applied.invest, today, doc) };
  return { forecast, outcome, applied, loans, retirement, notes: pay.notes };
}

/** The scenario's own investing, for as long as the retirement plan runs. */
function investing(invest: readonly InvestChange[], today: LocalDate, doc: WorkspaceDocument): ForecastAdjustments["lines"] {
  return invest.length === 0 || !doc.retirement ? [] : investments(invest, endOfMonth(addMonths(today, MAX_HORIZON_MONTHS))).lines;
}

/** A run's results with pay and retirement added: only worked out for the plan and the finished scenario. */
function complete(run: Run, today: LocalDate): ScenarioOutcome {
  return { ...run.outcome, pay: householdPay(run.applied.doc, today, run.applied.pay), retirement: retirementOutcome(run.applied.doc, run.retirement) };
}

export function scenarioContext(doc: WorkspaceDocument, today: LocalDate): ScenarioContext {
  const position = positionContext(doc, today);
  const parts = flowParts(doc);
  const { reconciliations } = position;
  const names = new Map(doc.categories.map((c) => [c.id as string, c.name]));
  const series = regularPayments(doc, parts, { asOf: today, changeThresholdPercent: doc.cashflow.changeThresholdPercent, reconciliations, categoryName: (id) => names.get(id) ?? null });
  const patterns = planningPatterns(doc, { parts, series, reconciliations }, today);
  const startingCash = startingCashOn(doc, today, position).amount;
  const base: Base = { today, position, parts, series, reconciliations, patterns, startingCash };
  const plan = runChanges(doc, [], base, new Set());
  return {
    ...base,
    plan: plan.forecast,
    planOutcome: complete(plan, today),
    basis: { date: today, startingCash, currency: doc.household.reportingCurrency, horizonMonths: doc.planning.horizonMonths },
    inForecast: new Set(plan.forecast.months.flatMap((m) => m.lines.filter((l) => l.kind === "mortgage" && l.sourceId !== null).map((l) => l.sourceId as string))),
  };
}

/** Evaluate a list of changes against the plan. `ctx` must come from the same document. */
export function evaluateScenario(doc: WorkspaceDocument, changes: readonly ScenarioChange[], ctx: ScenarioContext): ScenarioResult {
  const effects: ChangeEffect[] = [];
  let previous = ctx.planOutcome;
  let run: Run | null = null;
  for (let i = 0; i < changes.length; i += 1) {
    run = runChanges(doc, changes.slice(0, i + 1), ctx, ctx.inForecast);
    const o = run.outcome;
    effects.push({
      index: i,
      endCash: (o.closings.at(-1) ?? 0) - (previous.closings.at(-1) ?? 0),
      lowest: o.lowest - previous.lowest,
      goalsStillNeeded: o.goalsStillNeeded - previous.goalsStillNeeded,
      loanInterest: o.loanInterest === null || previous.loanInterest === null ? null : o.loanInterest - previous.loanInterest,
      invested: o.invested - previous.invested,
    });
    previous = o;
  }
  const forecast = run?.forecast ?? ctx.plan;
  const outcome = run ? complete(run, ctx.today) : ctx.planOutcome;
  const notes: string[] = [...forecast.warnings, ...(run?.notes ?? [])];
  if (changes.some((c) => c.kind === "sacrifice" || c.kind === "pay")) notes.push("Changes to pay are worked out from the jobs in Pay & retirement, on the tax rules in force. Check them with your employer.");
  if (changes.some((c) => c.kind === "retire" || c.kind === "later-life")) notes.push("Cash here doesn't include money taken from investments or pensions. Look at the retirement rows, and Pay & retirement, for those.");
  for (const l of run?.loans ?? []) {
    if (l.schedule.stoppedReason && run?.applied.adjust.loans.has(l.debt.id)) notes.push(`"${l.debt.nickname}": ${l.schedule.stoppedReason} Its interest and payoff can't be worked out beyond that, so they aren't compared.`);
  }
  if (changes.some((c) => c.kind === "everyday") && !forecast.months.some((m) => m.lines.some((l) => l.kind === "everyday"))) notes.push("Everyday spending isn't in your forecast, so changing it has no effect. Turn it on in Goals & plans → Forward cash flow.");
  if (changes.some((c) => c.kind === "fx")) notes.push("An exchange rate change applies to future amounts. The foreign currency you hold today isn't revalued, so both start from the same cash.");
  if (changes.some((c) => c.kind === "invest")) notes.push("Investment growth is your assumption, not a forecast. Investments can fall, and the money may not be available when you need it.");
  return { basis: ctx.basis, plan: ctx.planOutcome, outcome, planForecast: ctx.plan, forecast, issues: run?.applied.issues ?? [], effects, notes: [...new Set(notes)] };
}
