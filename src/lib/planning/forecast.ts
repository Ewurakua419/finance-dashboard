/**
 * Forward cash flow (PRD §11.1), in the reporting currency, month by month
 * from today for the owner's horizon. Two bases, the owner's choice:
 *
 *  - "normal-month": planned items + confirmed regular payments on their
 *    dates + the normal month of everyday spending (the owner's months and
 *    method), grown by the household rate. Confirmed regular payments are
 *    taken out of each month before the normal figure is worked out, so they
 *    aren't counted twice, and ending or replacing one lowers the forecast.
 *  - "entered": only what the owner has entered (planned items, goals) and
 *    confirmed regular payments, every frequency. No everyday spending.
 *
 * Both add goal saving (out) and goal payments the goal's funds can't cover
 * (out), plus milestones not linked to a goal (out, in full). Payments
 * covered by money set aside are not cash-flow items: that money is already
 * outside the starting cash, which is uncommitted cash (accessible cash less
 * money set aside, as in Assets & debts).
 *
 * The first row is the rest of the current month, with everyday spending
 * pro-rated by the days left. It also holds planned items, and confirmed payments and income, due
 * after the account's last statement, up to and including today: the starting
 * balance doesn't include them yet. They drop out once a statement covers
 * their date. Nothing here is a prediction: every figure
 * comes from the owner's entries, confirmed payments and history.
 */
import { addDays, addMonths, daysBetween, daysInMonth, endOfMonth, formatUkDate, monthKey, startOfMonth, toParts, type LocalDate } from "../dates";
import { normalOf, spendingPatterns, statementEnds, typeSpending, type PatternReport, type SeriesView, type FlowPart, type FlowRole } from "../cashflow";
import type { StatementReconciliation } from "../reconcile";
import { numberCell, textCell, writeCsv, type CsvCell } from "../csv/write";
import { effectiveValuations, positionAt, positionContext, schedule, type PositionContext, type ScheduleOptions } from "../holdings";
import { formatMoney, money, toDecimalString, type CurrencyCode } from "../money";
import type { Flexibility, Frequency, PlanFrequency, PlannedItem, PlanningSettings, WorkspaceDocument } from "../workspace/schema";
import { convertOn, planOverview, type PlanOverview } from "./goals";
import { partTimeTakeHome } from "../tax/timeline";
import { futureCost, inTodaysMoney } from "./inflation";

export type LineKind = "regular" | "mortgage" | "everyday" | "planned" | "goal-saving" | "goal-payment" | "unlinked-milestone" | "scenario";

export const LINE_KIND_LABELS: Record<LineKind, string> = {
  regular: "Confirmed regular payment",
  mortgage: "Mortgage or loan payment (from its schedule)",
  everyday: "Everyday spending (normal month)",
  planned: "Planned cost or income",
  "goal-saving": "Saving towards a goal",
  "goal-payment": "Goal payment not covered by its funds",
  "unlinked-milestone": "Milestone not linked to a goal",
  scenario: "Scenario change",
};

/** Added to a line that was due by today but isn't in the statements the starting cash comes from. */
export const DUE_LABEL = "due, not yet in your statements";

/** Statements older than this get a warning: everyday spending since then isn't in the forecast. */
const OLD_STATEMENT_DAYS = 31;

/** After a schedule stops, the next regular payment is at least this long after the last scheduled one (they can fall on slightly different days). */
const PAYMENT_GAP_DAYS = 14;

export interface ForecastLine {
  readonly date: LocalDate;
  readonly name: string;
  readonly kind: LineKind;
  /** Reporting currency; positive in, negative out. */
  readonly amount: number;
  /** Null for income and everyday spending. */
  readonly flexibility: Flexibility | null;
  readonly sourceId: string | null;
  /** Due after the account's last statement, up to and including today. */
  readonly due: boolean;
}

export interface ForecastMonth {
  /** "YYYY-MM". */
  readonly month: string;
  readonly from: LocalDate;
  readonly to: LocalDate;
  /** The rest of the current month only. */
  readonly partial: boolean;
  readonly opening: number;
  readonly inflows: number;
  readonly outflows: number;
  readonly net: number;
  readonly closing: number;
  /** Closing in today's money at the household rate, or null when it isn't set. */
  readonly closingToday: number | null;
  readonly lines: readonly ForecastLine[];
}

export interface ForecastYear {
  /** 1 for the first 12 months, and so on. */
  readonly year: number;
  readonly from: string;
  readonly to: string;
  readonly inflows: number;
  readonly outflows: number;
  readonly net: number;
  readonly lowestClosing: number;
  /** Extra cash needed for the balance never to go below zero in that year. */
  readonly gap: number;
}

export interface AnnualBill {
  readonly name: string;
  readonly source: "regular" | "planned";
  readonly frequency: "quarterly" | "yearly";
  readonly amount: number;
  readonly nextDate: LocalDate | null;
  /** Set aside each month to meet it (a sinking fund). */
  readonly monthly: number;
}

export interface Forecast {
  readonly currency: CurrencyCode;
  readonly basis: PlanningSettings["forecastBasis"];
  readonly startingCash: number;
  readonly months: readonly ForecastMonth[];
  readonly years: readonly ForecastYear[];
  readonly firstShortfall: string | null;
  readonly lowest: { readonly month: string; readonly closing: number } | null;
  readonly endClosing: number;
  readonly annualBills: readonly AnnualBill[];
  readonly sinkingFundMonthly: number;
  /** Average monthly inflows and outflows in the forecast against normal history. */
  readonly comparison: { readonly plannedIn: number; readonly plannedOut: number; readonly normalIn: number | null; readonly normalOut: number | null };
  /** The normal month without the confirmed regular payments, which appear on their own dates. */
  readonly everydayMonthly: number | null;
  readonly warnings: readonly string[];
}

/** A percentage change between two dates (until null: for good). */
export interface PercentChange {
  readonly percent: number;
  readonly from: LocalDate;
  readonly until: LocalDate | null;
}

/** What a scenario (PRD §12) changes that isn't a plan record. Nothing here is ever saved to the plan. */
export interface ForecastAdjustments {
  /** Regular income: one payment, or all of it when seriesId is null. */
  readonly income: readonly (PercentChange & { readonly seriesId: string | null })[];
  readonly everyday: readonly PercentChange[];
  /** Extra payments, refinancing or a different rate, by debt. */
  readonly loans: ReadonlyMap<string, LoanChanges>;
  /** Planned items the scenario adds or changes: their dates up to today are left out. Added income isn't scaled by `income`. */
  readonly fromTomorrow: ReadonlySet<string>;
  readonly added: ReadonlySet<string>;
  /** Cash movements after today that have no record of their own. */
  readonly lines: readonly { readonly date: LocalDate; readonly name: string; readonly amount: number }[];
}
export type LoanChanges = Pick<ScheduleOptions, "extraMonthly" | "lumpSums" | "refinance" | "rateFrom">;

const scaled = (amount: number, date: LocalDate, changes: readonly PercentChange[]): number =>
  Math.round(changes.filter((c) => date >= c.from && (c.until === null || date <= c.until)).reduce((n, c) => (n * (100 + c.percent)) / 100, amount));

export interface ForecastInput {
  readonly today: LocalDate;
  /** Uncommitted cash today, in the reporting currency. */
  readonly startingCash: number;
  readonly series: readonly SeriesView[];
  readonly parts: readonly FlowPart[];
  readonly reconciliations: readonly StatementReconciliation[];
  /** The normal-month reports for the owner's months and method, or empty when not chosen. */
  readonly patterns: readonly PatternReport[];
  readonly settings?: PlanningSettings;
  readonly overview?: PlanOverview;
  readonly adjust?: ForecastAdjustments;
}

const DAY_STEP: Partial<Record<Frequency, number>> = { weekly: 7, fortnightly: 14, "four-weekly": 28 };
const MONTH_STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };
const SKIPPED_OUT: ReadonlySet<FlowRole> = new Set<FlowRole>(["own-accounts", "card-repayment", "unresolved-in", "unresolved-out"]);

/** The dates of a rhythm after `after` up to `end`, each computed from the anchor so months don't drift. */
export function datesFrom(anchor: LocalDate, frequency: Frequency | PlanFrequency, after: LocalDate, end: LocalDate, includeAnchor = false): LocalDate[] {
  const out: LocalDate[] = [];
  if (frequency === "once") return anchor > after && anchor <= end ? [anchor] : [];
  const step = (k: number) => (DAY_STEP[frequency as Frequency] ? addDays(anchor, k * (DAY_STEP[frequency as Frequency] as number)) : addMonths(anchor, k * (MONTH_STEP[frequency] as number)));
  for (let k = includeAnchor ? 0 : 1; k < 100_000; k += 1) {
    const d = step(k);
    if (d > end) break;
    if (d > after) out.push(d);
  }
  return out;
}

/** The role of a series, from its latest occurrence. */
function seriesRole(s: SeriesView, roles: ReadonlyMap<string, FlowRole>): FlowRole | null {
  return s.latest ? (roles.get(s.latest.id) ?? null) : null;
}

/** The latest date a current account's statements reach (or a savings account's, when no current account has statements). */
function latestCashStatement(doc: WorkspaceDocument, ends: ReadonlyMap<string, LocalDate>): LocalDate | null {
  for (const type of ["current", "savings"] as const) {
    const dates = doc.accounts.filter((a) => a.type === type).flatMap((a) => ends.get(a.id) ?? []);
    if (dates.length > 0) return dates.sort().at(-1) ?? null;
  }
  return null;
}

/** Starting cash for a forecast: uncommitted cash today (negative when more is set aside than is held). */
export function startingCashOn(doc: WorkspaceDocument, today: LocalDate, context: PositionContext = positionContext(doc, today)): { readonly amount: number; readonly missing: number; readonly short: boolean } {
  const { cash } = positionAt(doc, today, context);
  return { amount: cash.shortfall !== null ? -cash.shortfall : (cash.uncommitted ?? 0), missing: cash.missing.length, short: cash.shortfall !== null };
}

export function forwardCashFlow(doc: WorkspaceDocument, input: ForecastInput): Forecast {
  const settings = input.settings ?? doc.planning;
  const adjust = input.adjust;
  const currency = doc.household.reportingCurrency;
  const today = input.today;
  const end = endOfMonth(addMonths(today, settings.horizonMonths));
  const warnings: string[] = [];
  const lines: ForecastLine[] = [];
  const add = (line: Omit<ForecastLine, "due">) => lines.push({ ...line, due: line.date <= today });
  const missingFx = new Set<string>();
  const convert = (n: number, from: CurrencyCode): number | null => {
    const c = convertOn(doc, n, from, currency, today);
    if (c === null) missingFx.add(from);
    return c;
  };
  const roles = new Map(input.parts.map((p) => [p.transaction.id as string, p.role]));

  // Planned items that replace (or end) a regular payment, from their start.
  const replaced = new Map<string, LocalDate>();
  for (const p of doc.plannedItems) {
    if (!p.replacesSeriesId) continue;
    const prev = replaced.get(p.replacesSeriesId);
    if (!prev || p.start < prev) replaced.set(p.replacesSeriesId, p.start);
  }

  // Mortgage and loan payments from their schedules, for linked series.
  const linkedDebt = new Map(doc.liabilities.filter((l) => l.terms?.paymentSeriesId).map((l) => [l.terms?.paymentSeriesId as string, l]));

  // A loan that is paid off ends its regular payment: nothing is due after the payoff date.
  for (const [seriesId, debt] of linkedDebt) {
    const { payoffDate } = schedule(debt, effectiveValuations(doc, debt.id), { until: end, today });
    if (payoffDate === null || payoffDate > today) continue;
    const stop = addDays(payoffDate, 1);
    const prev = replaced.get(seriesId);
    if (!prev || stop < prev) replaced.set(seriesId, stop);
    const name = input.series.find((s) => s.seriesId === seriesId && s.status === "confirmed")?.name;
    if (name) warnings.push(`"${debt.nickname}" was paid off by ${formatUkDate(payoffDate)}, from its balance or schedule, so "${name}" isn't counted after that. If it isn't paid off, update its balance in Assets & debts.`);
  }

  // Pay linked to a job stops, or drops to part-time, when the retirement plan says so.
  const payStages = new Map<string, PercentChange[]>();
  for (const job of doc.jobs) {
    const stages = doc.retirement?.people.find((p) => p.personId === job.personId);
    if (!stages || job.seriesId === null || (stages.reducedFrom ?? stages.workEnds) > end) continue;
    const who = doc.persons.find((p) => p.id === job.personId)?.nickname ?? "";
    payStages.set(job.seriesId, [
      ...(stages.reducedFrom === null ? [] : [{ percent: partTimeTakeHome(doc, job, stages.reducedPercent, today) * 100 - 100, from: stages.reducedFrom, until: addDays(stages.workEnds, -1) }]),
      { percent: -100, from: stages.workEnds, until: null },
    ]);
    if (stages.workEnds <= end) warnings.push(`${who}'s pay from "${job.name}" stops on ${formatUkDate(stages.workEnds)}, as in your retirement plan. Pensions and money taken from savings after that are in Pay & retirement, not here.`);
    else warnings.push(`${who}'s pay from "${job.name}" drops to part-time on ${formatUkDate(stages.reducedFrom as LocalDate)}, as in your retirement plan.`);
  }

  // ── Confirmed regular payments ──
  const counted = input.series.filter((s) => s.status === "confirmed");
  const unconfirmed = input.series.filter((s) => s.status === "detected").length;
  if (unconfirmed > 0) warnings.push(`${unconfirmed} regular payment${unconfirmed === 1 ? " was" : "s were"} detected but not confirmed, so ${unconfirmed === 1 ? "it isn't" : "they aren't"} included. Confirm them in Cash flow → Regular payments.`);
  /** Rows of outgoing payments projected on their own dates: taken out of the normal month below. */
  const projected = new Set<string>();
  /** How far the statements behind each payment reach: dates after it aren't in the starting cash. */
  const statementEnd = new Map<string, LocalDate>();
  let oldest: LocalDate | null = null;
  let regularSaving = false;
  for (const s of counted) {
    const role = seriesRole(s, roles);
    if (s.direction === "in" && role !== "income") continue;
    if (s.direction === "out" && role !== null && SKIPPED_OUT.has(role)) continue;
    if (!s.latest || !s.frequency) {
      warnings.push(`"${s.name}" has no rhythm yet, so its future dates aren't known.`);
      continue;
    }
    if (s.flags.includes("possibly-ended")) warnings.push(`"${s.name}" may have ended: two expected dates have passed in your statements. It's still included; stop it in Cash flow → Regular payments if it has.`);
    if (s.direction === "out") for (const o of s.occurrences) projected.add(o.id);
    if (role === "saved" || role === "invested") regularSaving = true;
    const stopAt = s.seriesId ? replaced.get(s.seriesId) : undefined;
    // Due since the account's last statement: recorded by hand at its actual amount, or expected at the usual one.
    const reached = s.statementsTo !== null && s.statementsTo < today ? s.statementsTo : null;
    if (reached) {
      if (s.seriesId) statementEnd.set(s.seriesId, reached);
      if (oldest === null || reached < oldest) oldest = reached;
      const recorded = s.occurrences.filter((o) => o.date > reached && o.date <= today).map((o) => ({ date: o.date, amount: o.amount }));
      const from = s.latest.date > reached ? s.latest.date : reached;
      const expected = datesFrom(s.latest.date, s.frequency, from, today).filter((date) => !stopAt || date < stopAt).map((date) => ({ date, amount: s.typical }));
      for (const x of [...recorded, ...expected]) {
        const amount = convert(x.amount, s.currency);
        if (amount === null) break;
        add({ date: x.date, name: s.name, kind: "regular", amount: s.direction === "in" ? amount : -amount, flexibility: s.direction === "in" ? null : s.essential ? "essential" : "flexible", sourceId: s.seriesId });
      }
    }
    const debt = s.seriesId ? linkedDebt.get(s.seriesId) : undefined;
    let regularAfter = today;
    if (debt) {
      const sched = schedule(debt, effectiveValuations(doc, debt.id), { until: end, today, ...adjust?.loans.get(debt.id) });
      const rows = sched.rows.filter((r) => r.date > today && r.date <= end && (!stopAt || r.date < stopAt));
      if (rows.length > 0) {
        for (const r of rows) {
          const amount = convert(r.payment + r.overpayment + r.feesPaid, debt.currency);
          if (amount !== null && amount !== 0) add({ date: r.date, name: s.name, kind: "mortgage", amount: -amount, flexibility: "essential", sourceId: debt.id });
        }
        if (sched.balanceDueAtEnd !== null) warnings.push(`"${debt.nickname}": ${formatMoney(money(sched.balanceDueAtEnd, debt.currency))} is still owed when its term ends on ${formatUkDate((rows.at(-1) as (typeof rows)[number]).date)}. Repaying it isn't in the forecast: add it as a planned cost if you'll pay it from this cash.`);
        if (!sched.stoppedReason) continue;
        // The schedule stops part-way (e.g. no rate after a fix ends): the payments don't, so the regular payment carries on.
        const last = (rows.at(-1) as (typeof rows)[number]).date;
        regularAfter = addDays(last, PAYMENT_GAP_DAYS);
      }
      if (sched.stoppedReason) warnings.push(`"${debt.nickname}": ${sched.stoppedReason} Its regular payment is used instead${rows.length > 0 ? " from then on" : ""}.`);
    }
    for (const date of datesFrom(s.latest.date, s.frequency, regularAfter, end)) {
      if (stopAt && date >= stopAt) break;
      const incomeChanges = s.direction === "in" ? [...(adjust?.income.filter((x) => x.seriesId === null || x.seriesId === s.seriesId) ?? []), ...(s.seriesId ? (payStages.get(s.seriesId) ?? []) : [])] : [];
      const changed = scaled(s.typical, date, incomeChanges);
      const amount = convert(changed, s.currency);
      if (amount === null) break;
      if (amount === 0) continue;
      add({ date, name: s.name, kind: "regular", amount: s.direction === "in" ? amount : -amount, flexibility: s.direction === "in" ? null : s.essential ? "essential" : "flexible", sourceId: s.seriesId });
    }
  }
  if (oldest !== null && daysBetween(oldest, today) > OLD_STATEMENT_DAYS) warnings.push(`Some statements end on ${formatUkDate(oldest)}. Regular payments and income due since then are counted, but everyday spending since then isn't. Import newer statements for a closer starting figure.`);

  // ── Planned items ──
  // Like regular payments, those dated since the last statement and by today aren't in the starting cash yet.
  const cashEnd = latestCashStatement(doc, statementEnds(input.parts, input.reconciliations));
  const plannedAfter = cashEnd === null ? addDays(today, -1) : cashEnd < today ? cashEnd : today;
  for (const p of doc.plannedItems) {
    if (p.amount === 0) continue;
    // One that takes over a regular payment also takes over its dates since the last statement.
    const after = adjust?.fromTomorrow.has(p.id) ? today : ((p.replacesSeriesId ? statementEnd.get(p.replacesSeriesId) : undefined) ?? plannedAfter);
    // A change to regular income also applies to planned repeating income, e.g. a new salary that replaces the old one.
    const incomeChanges = p.direction === "in" && p.frequency !== "once" && !adjust?.added.has(p.id) ? [...(adjust?.income.filter((x) => x.seriesId === null || x.seriesId === p.replacesSeriesId) ?? []), ...(p.replacesSeriesId ? (payStages.get(p.replacesSeriesId) ?? []) : [])] : [];
    for (const date of datesFrom(p.start, p.frequency, after, p.end !== null && p.end < end ? p.end : end, true)) {
      const grown = futureCost(p.amount, p.priceDate, date, p.inflation, settings, p.priceBasis);
      const amount = convert(date > today ? scaled(grown, date, incomeChanges) : grown, p.currency);
      if (amount === null) break;
      if (amount === 0) continue;
      add({ date, name: p.name, kind: "planned", amount: p.direction === "in" ? amount : -amount, flexibility: p.direction === "in" ? null : p.flexibility, sourceId: p.id });
    }
  }

  // ── Goals ──
  const overview = input.overview ?? planOverview(doc, today, settings);
  for (const f of overview.funding.values()) {
    if (f.goal.status !== "active") continue;
    if (f.missingFx) warnings.push(`Part of "${f.goal.name}" is in a currency with no exchange rate to ${f.currency}, so it's left out. Add a rate to include it.`);
    for (const c of f.contributions) {
      if (c.date <= today || c.date > end) continue;
      const amount = convert(c.amount, f.currency);
      if (amount !== null) add({ date: c.date, name: `Saving for ${f.goal.name}`, kind: "goal-saving", amount: -amount, flexibility: "flexible", sourceId: f.goal.id });
    }
    for (const p of f.payments) {
      if (p.uncovered === 0 || p.date <= today || p.date > end) continue;
      const amount = convert(p.uncovered, f.currency);
      if (amount !== null) add({ date: p.date, name: `${f.goal.name}: ${p.name}`, kind: "goal-payment", amount: -amount, flexibility: "essential", sourceId: f.goal.id });
    }
  }
  if (regularSaving && lines.some((l) => l.kind === "goal-saving")) warnings.push("You have confirmed regular saving or investing payments and planned goal saving. If they're the same money, add a planned item that ends the regular payment so it isn't counted twice.");
  for (const u of overview.unlinked) {
    for (const p of u.payments) {
      if (p.date <= today || p.date > end) continue;
      const amount = convert(p.amount, u.milestone.currency);
      if (amount !== null) add({ date: p.date, name: p.name, kind: "unlinked-milestone", amount: -amount, flexibility: "essential", sourceId: u.milestone.id });
    }
  }

  for (const x of adjust?.lines ?? []) {
    if (x.date > today && x.date <= end && x.amount !== 0) add({ date: x.date, name: x.name, kind: "scenario", amount: x.amount, flexibility: null, sourceId: null });
  }

  // ── Everyday spending (normal month) ──
  let everydayMonthly: number | null = null;
  let normalIn: number | null = null;
  let normalOut: number | null = null;
  if (input.patterns.length > 0) {
    let spend = 0;
    let allSpend = 0;
    let income = 0;
    let debt = 0;
    let complete = true;
    let any = false;
    const inNormal = typeSpending(doc, input.parts, input.series, []).filter((x) => (x.type === "routine" || x.type === "undecided") && projected.has(x.part.transaction.id));
    for (const r of input.patterns) {
      if (r.normal.amount === null) {
        complete = false;
        continue;
      }
      const all = convert(r.normal.amount, r.currency);
      const withoutRegular = r.normal.perMonth.map((total, k) => total + inNormal.filter((x) => x.part.currency === r.currency && monthKey(x.part.date) === r.normal.months[k]).reduce((n, x) => n + x.part.amount, 0));
      const a = convert(Math.max(0, normalOf(r.normal.method, withoutRegular)), r.currency);
      const i = r.normalIncome === null ? 0 : convert(r.normalIncome, r.currency);
      const d = r.normalRequiredDebt === null ? 0 : convert(r.normalRequiredDebt, r.currency);
      if (all === null || a === null || i === null || d === null) continue;
      spend += a;
      allSpend += all;
      income += i;
      debt += d;
      any = true;
    }
    if (any) {
      everydayMonthly = spend;
      normalIn = income;
      normalOut = allSpend + debt;
    }
    if (!complete && any) warnings.push("Fewer than 3 complete months of statements in some currencies, so their everyday spending isn't included.");
  }
  if (settings.forecastBasis === "normal-month") {
    if (settings.normalMonths === null || settings.normalMethod === null) warnings.push("Choose the months and method for everyday spending in Assumptions, or switch to \"only what you enter\".");
    else if (everydayMonthly === null) warnings.push("There aren't 3 complete months of statements yet, so everyday spending isn't included.");
  } else {
    warnings.push("Only what you've entered and confirmed regular payments are included: everyday spending isn't.");
  }
  const includeEveryday = settings.forecastBasis === "normal-month" && everydayMonthly !== null && everydayMonthly > 0;
  if (includeEveryday && settings.inflationRate === null) warnings.push("Household inflation isn't set, so everyday spending stays at today's prices. Set it in Assumptions.");

  if (missingFx.size > 0) warnings.push(`No exchange rate from ${[...missingFx].sort().join(", ")} to ${currency}: those amounts are left out. Add a rate in Reconciliation → Exchange rates.`);

  // ── Months ──
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
  const months: ForecastMonth[] = [];
  let balance = input.startingCash;
  let li = 0;
  for (let i = 0; ; i += 1) {
    const first = startOfMonth(addMonths(today, i));
    if (first > end) break;
    const from = i === 0 ? addDays(today, 1) : first;
    const to = endOfMonth(first);
    const partial = i === 0;
    const monthLines: ForecastLine[] = [];
    while (li < lines.length && (lines[li] as ForecastLine).date <= to) {
      monthLines.push(lines[li] as ForecastLine);
      li += 1;
    }
    if (includeEveryday && from <= to) {
      const { year, month } = toParts(first);
      const days = daysInMonth(year, month);
      const share = partial ? (days - toParts(today).day) / days : 1;
      const mid = addDays(first, 14);
      const grown = futureCost(everydayMonthly as number, today, mid > today ? mid : today, { mode: "household", rate: null }, settings, "today");
      const amount = scaled(Math.round(grown * share), from > mid ? from : mid, adjust?.everyday ?? []);
      if (amount > 0) monthLines.push({ date: to, name: "Everyday spending", kind: "everyday", amount: -amount, flexibility: null, sourceId: null, due: false });
    }
    const inflows = monthLines.filter((l) => l.amount > 0).reduce((n, l) => n + l.amount, 0);
    const outflows = monthLines.filter((l) => l.amount < 0).reduce((n, l) => n - l.amount, 0);
    const opening = balance;
    balance = opening + inflows - outflows;
    months.push({ month: monthKey(first), from, to, partial, opening, inflows, outflows, net: inflows - outflows, closing: balance, closingToday: inTodaysMoney(balance, today, to, settings), lines: monthLines });
  }

  const firstShortfall = months.find((m) => m.closing < 0)?.month ?? null;
  const lowest = months.reduce<{ month: string; closing: number } | null>((lo, m) => (lo === null || m.closing < lo.closing ? { month: m.month, closing: m.closing } : lo), null);
  const full = months.filter((m) => !m.partial);
  const years: ForecastYear[] = [];
  for (let y = 0; y * 12 < full.length; y += 1) {
    const block = full.slice(y * 12, y * 12 + 12);
    if (y === 0 && months[0]?.partial) block.unshift(months[0]);
    const inflows = block.reduce((n, m) => n + m.inflows, 0);
    const outflows = block.reduce((n, m) => n + m.outflows, 0);
    const lowestClosing = Math.min(...block.map((m) => m.closing));
    years.push({ year: y + 1, from: (block[0] as ForecastMonth).month, to: (block.at(-1) as ForecastMonth).month, inflows, outflows, net: inflows - outflows, lowestClosing, gap: Math.max(0, -lowestClosing) });
  }

  const annualBills = annualBillsOf(doc, counted, roles, replaced, today, convert);
  const count = Math.max(1, months.reduce((n, m) => n + (m.partial ? 0 : 1), 0));
  return {
    currency,
    basis: settings.forecastBasis,
    startingCash: input.startingCash,
    months,
    years,
    firstShortfall,
    lowest,
    endClosing: balance,
    annualBills,
    sinkingFundMonthly: annualBills.reduce((n, b) => n + b.monthly, 0),
    comparison: {
      plannedIn: Math.round(full.reduce((n, m) => n + m.inflows, 0) / count),
      plannedOut: Math.round(full.reduce((n, m) => n + m.outflows, 0) / count),
      normalIn,
      normalOut,
    },
    everydayMonthly,
    warnings,
  };
}

function annualBillsOf(doc: WorkspaceDocument, series: readonly SeriesView[], roles: ReadonlyMap<string, FlowRole>, replaced: ReadonlyMap<string, LocalDate>, today: LocalDate, convert: (n: number, c: CurrencyCode) => number | null): AnnualBill[] {
  const bills: AnnualBill[] = [];
  for (const s of series) {
    if (s.direction !== "out" || (s.frequency !== "quarterly" && s.frequency !== "yearly") || !s.latest) continue;
    const role = seriesRole(s, roles);
    if (role !== null && SKIPPED_OUT.has(role)) continue;
    const amount = convert(s.typical, s.currency);
    if (amount === null) continue;
    const perYear = s.frequency === "yearly" ? 1 : 4;
    const nextDate = datesFrom(s.latest.date, s.frequency, today, addMonths(today, 13))[0] ?? null;
    const stopAt = s.seriesId ? replaced.get(s.seriesId) : undefined;
    // Ended or replaced before it's next due: no longer a bill to save for.
    if (stopAt && (nextDate === null || nextDate >= stopAt)) continue;
    bills.push({ name: s.name, source: "regular", frequency: s.frequency, amount, nextDate, monthly: Math.round((amount * perYear) / 12) });
  }
  for (const p of doc.plannedItems as readonly PlannedItem[]) {
    if (p.direction !== "out" || (p.frequency !== "quarterly" && p.frequency !== "yearly") || p.amount === 0) continue;
    if (p.end !== null && p.end <= today) continue;
    const amount = convert(p.amount, p.currency);
    if (amount === null) continue;
    const perYear = p.frequency === "yearly" ? 1 : 4;
    bills.push({ name: p.name, source: "planned", frequency: p.frequency, amount, nextDate: datesFrom(p.start, p.frequency, today, addMonths(today, 13), true)[0] ?? null, monthly: Math.round((amount * perYear) / 12) });
  }
  return bills.sort((a, b) => b.monthly - a.monthly || a.name.localeCompare(b.name));
}

/** The normal month for the owner's saved months and method (none until both are chosen). */
export function planningPatterns(doc: WorkspaceDocument, flow: { readonly parts: readonly FlowPart[]; readonly series: readonly SeriesView[]; readonly reconciliations: readonly StatementReconciliation[] }, today: LocalDate, settings: PlanningSettings = doc.planning): PatternReport[] {
  if (settings.normalMonths === null || settings.normalMethod === null || flow.parts.length === 0) return [];
  return spendingPatterns(doc, flow.parts, flow.series, { range: { from: startOfMonth(addMonths(today, -12)), to: today }, method: settings.normalMethod, windowMonths: settings.normalMonths, reconciliations: flow.reconciliations });
}

/** The forecast as CSV (one row per line item, then the monthly totals), in the reporting currency. Text is neutralised against formula injection; amounts are plain numbers. */
export function forecastCsv(f: Forecast): string {
  const cell = (n: number) => numberCell(toDecimalString(money(n, f.currency)));
  const rows: CsvCell[][] = [["Month", "Date", "Item", "Kind", "Essential or flexible", `Amount (${f.currency})`].map(textCell)];
  for (const m of f.months) for (const l of m.lines) rows.push([textCell(m.month), textCell(l.date), textCell(l.name), textCell(l.due ? `${LINE_KIND_LABELS[l.kind]} (${DUE_LABEL})` : LINE_KIND_LABELS[l.kind]), textCell(l.flexibility ?? ""), cell(l.amount)]);
  rows.push([]);
  rows.push(["Month", "Opening", "In", "Out", "Closing", "Closing in today's money"].map(textCell));
  for (const m of f.months) rows.push([textCell(m.month), cell(m.opening), cell(m.inflows), cell(m.outflows), cell(m.closing), m.closingToday === null ? null : cell(m.closingToday)]);
  return writeCsv(rows);
}
