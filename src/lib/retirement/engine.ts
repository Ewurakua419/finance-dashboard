/**
 * Retirement, month by month to the age the owner chose (PRD §11.7). It uses
 * the same forward cash flow as Goals & plans for bills, mortgages, goals and
 * planned costs, and the same tax engine as Pay, so nothing is worked out two
 * ways. On top of those it follows three kinds of money: cash, investments
 * and each pension pot.
 *
 *  - Pay comes from each job: full, then part-time, then nothing, rising by
 *    the owner's pay growth, with its own tax and pension contributions.
 *  - State Pensions and other pension incomes start on their own dates. A
 *    pension that pays an income is never also a pot.
 *  - When a month's costs are more than its income, money is taken in the
 *    owner's order. A pension can't be touched before its date. Tax on what's
 *    taken is worked out on that person's whole tax year and taken first.
 *  - No balance goes below zero: costs nothing can pay for are a shortfall,
 *    with the year and the reason.
 *
 * Everything is a straight calculation from the owner's own assumptions, the
 * same every time. It isn't a prediction, and it gives no odds.
 *
 * Left out, and said on screen: investment income and gains tax, inheritance
 * tax, pension scheme charges, and property, vehicles and businesses, which
 * the plan can only use if the owner enters their sale as planned income.
 */
import type { FlowPart, PatternReport, SeriesView } from "../cashflow";
import { addDays, addMonths, endOfMonth, formatUkDate, fromParts, startOfMonth, type LocalDate } from "../dates";
import { positionAt, positionContext, type HoldingValue, type PositionContext } from "../holdings";
import type { Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { convertOn, forwardCashFlow, growthFactor, monthlyRate, type Forecast, type ForecastAdjustments, type ForecastLine } from "../planning";
import type { StatementReconciliation } from "../reconcile";
import { ageOn, endOfAge, figure, incomeTax, normalAccessDate, NO_PAY_CHANGES, planShare, profileOf, raiseThresholds, reaches, requireRates, shareWithChanges, startOfLabel, statePensionStart, taxYearLabel, taxYearStart, workingYear, type PayChanges, type TaxRates, type WorkingYear, type WorkShare } from "../tax";
import { MAX_HORIZON_MONTHS, type DrawSource, type Job, type PlanningSettings, type RetirementPlan, type TaxProfile, type WorkspaceDocument } from "../workspace/schema";

// ── What goes in ────────────────────────────────────────────────────────────

/** What the forward cash flow needs, worked out once for the document. */
export interface RetirementContext {
  readonly today: LocalDate;
  readonly series: readonly SeriesView[];
  readonly parts: readonly FlowPart[];
  readonly reconciliations: readonly StatementReconciliation[];
  readonly patterns: readonly PatternReport[];
  /** Uncommitted cash today. */
  readonly startingCash: number;
  readonly position?: PositionContext;
  readonly adjust?: ForecastAdjustments;
  readonly pay?: PayChanges;
  /** Cash a scenario moves into investments: negative amounts. */
  readonly investing?: ForecastAdjustments["lines"];
}

export interface RetirementYear {
  readonly start: number;
  /** e.g. "2040/41". */
  readonly year: string;
  readonly ages: readonly { readonly personId: Id<"person">; readonly age: number }[];
  readonly phase: "working" | "part-time" | "some-stopped" | "gap" | "retired";
  // Money in, after the tax on pay.
  readonly pay: number;
  readonly statePension: number;
  readonly otherPensions: number;
  readonly otherIncome: number;
  // Money out.
  readonly living: number;
  readonly loans: number;
  readonly plans: number;
  /** Tax on pensions and other income. */
  readonly tax: number;
  /** Moved from cash into investments by regular payments. */
  readonly invested: number;
  // Taken from savings.
  readonly fromCash: number;
  readonly fromInvestments: number;
  /** Before tax, with any lump sum. */
  readonly fromPensions: number;
  /** Of which a tax-free lump sum moved into cash, when that was chosen. */
  readonly taxFreeLump: number;
  /** Paid into pension pots, by everyone. */
  readonly pensionAdded: number;
  readonly shortfall: number;
  // At the end of the year.
  readonly cash: number;
  readonly investments: number;
  readonly pensions: number;
  /** Money that can't be used yet and isn't a pension, e.g. a Lifetime ISA. */
  readonly locked: number;
  readonly total: number;
  readonly totalToday: number;
  readonly shortfallToday: number;
  readonly growth: number;
}

export interface Bridge {
  readonly from: LocalDate;
  /** When the first pension can be used or starts paying. */
  readonly until: LocalDate;
  /** What costs more than income in that time. */
  readonly needed: number;
  /** Cash and investments at the start of it. */
  readonly available: number;
  /** Costs nothing could pay for, in today's money. */
  readonly shortToday: number;
}

export interface RetirementRun {
  readonly years: readonly RetirementYear[];
  readonly firstShortfall: { readonly year: string; readonly month: LocalDate; readonly reason: string } | null;
  readonly shortfallToday: number;
  readonly bridge: Bridge | null;
  readonly assetsAtEnd: number;
  readonly assetsAtEndToday: number;
  readonly until: LocalDate;
}

export interface RetirementBasis {
  /** What's counted, with today's values. */
  readonly counted: readonly { readonly name: string; readonly amount: number; readonly as: "cash" | "investments" | "pension" | "locked"; readonly from: LocalDate | null }[];
  readonly leftOut: readonly { readonly name: string; readonly reason: string }[];
  readonly warnings: readonly string[];
}

/** A test laid over the plan. Everything else stays the same. */
export interface RetirementTest {
  /** Everyone stops this many months later (or earlier, when negative). */
  readonly shiftMonths?: number;
  /** The poor years come straight after stopping work, or at the very end. The same years, in a different order. */
  readonly poorYears?: "early" | "late";
  readonly extraInflation?: boolean;
  readonly extraMonths?: number;
  /** This person has died by the time work has stopped. */
  readonly without?: Id<"person">;
  /** No pay at all for this many months from next month. */
  readonly noPayMonths?: number;
}

export class RetirementNotReady extends ChangeError {
  constructor(readonly missing: readonly string[]) {
    super(missing.join(" "));
    this.name = "RetirementNotReady";
  }
}

// ── Checks before anything is worked out ────────────────────────────────────

/** What still has to be entered before the plan can be worked out. */
export function retirementNeeds(doc: WorkspaceDocument): string[] {
  const plan = doc.retirement;
  if (!plan) return ["Set up your retirement plan first."];
  const name = (id: string) => doc.persons.find((p) => p.id === id)?.nickname ?? "Someone";
  const needs: string[] = [];
  if (doc.planning.inflationRate === null) needs.push("Set household inflation in Goals & plans → Assumptions. Costs this far ahead mean little without it.");
  for (const p of plan.people) if (profileOf(doc, p.personId).birthMonth === null) needs.push(`Add ${name(p.personId)}'s month of birth in Pay and tax.`);
  for (const id of new Set(doc.jobs.map((j) => j.personId))) if (!plan.people.some((p) => p.personId === id)) needs.push(`Add ${name(id)} to the retirement plan: they have a job.`);
  if (doc.household.reportingCurrency !== "GBP" && !doc.fxRates.some((r) => r.from === "GBP" || r.to === "GBP")) needs.push(`Add an exchange rate between GBP and ${doc.household.reportingCurrency} in Reconciliation → Exchange rates.`);
  return needs;
}

// ── Money held ──────────────────────────────────────────────────────────────

interface Pot {
  readonly name: string;
  personId: Id<"person">;
  readonly assetId: string | null;
  accessFrom: LocalDate;
  taxFree: number;
  balance: number;
}
interface Locked {
  readonly name: string;
  readonly from: LocalDate;
  readonly into: "cash" | "investments";
  readonly amount: number;
}
interface Holdings {
  readonly cash: number;
  readonly investments: number;
  readonly locked: readonly Locked[];
  readonly pots: readonly Pot[];
  readonly basis: Pick<RetirementBasis, "counted" | "leftOut">;
}

const NOTICE_MONTHS = 6;

function holdingsOf(doc: WorkspaceDocument, ctx: RetirementContext): Holdings {
  const { today } = ctx;
  const counted: RetirementBasis["counted"][number][] = [{ name: "Cash you can use, after money set aside", amount: ctx.startingCash, as: "cash", from: null }];
  const leftOut: RetirementBasis["leftOut"][number][] = [];
  const locked: Locked[] = [];
  const pots: Pot[] = [];
  let investments = 0;
  const people = new Set<string>(doc.retirement?.people.map((p) => p.personId));
  const birth = (id: string) => doc.taxProfiles.find((p) => p.personId === id)?.birthMonth ?? null;
  const owner = (h: HoldingValue): Id<"person"> | null => {
    const owners = (h.asset?.ownerIds ?? h.account?.ownerIds ?? []).filter((id) => people.has(id));
    return owners.length === 1 ? (owners[0] as Id<"person">) : people.size === 1 && owners.length === 0 ? ([...people][0] as Id<"person">) : null;
  };
  for (const h of positionAt(doc, today, ctx.position ?? positionContext(doc, today)).items) {
    if (h.side !== "asset" || h.accessible) continue;
    const skip = (reason: string) => void leftOut.push({ name: h.name, reason });
    if (h.converted === null) {
      skip(h.amount === null ? "It has no value recorded." : `There's no exchange rate for ${h.currency}.`);
      continue;
    }
    if (h.converted <= 0) continue;
    const access = h.asset?.access ?? "unknown";
    if (h.group === "pensions") {
      const income = doc.pensionIncomes.find((p) => p.assetId !== null && p.assetId === h.asset?.id);
      if (income) {
        skip(`Counted as the income "${income.name}" instead.`);
        continue;
      }
      const set = doc.pensionPots.find((p) => p.assetId === h.asset?.id);
      const personId = set?.personId ?? owner(h);
      if (personId === null || !people.has(personId)) {
        skip("Say whose pension it is in Pay & retirement → Retirement.");
        continue;
      }
      const born = birth(personId);
      const accessFrom = set?.accessDate ?? (born === null ? null : normalAccessDate(born));
      if (accessFrom === null) continue;
      pots.push({ name: h.name, personId, assetId: h.asset?.id ?? null, accessFrom, taxFree: Number(set?.taxFreePercent ?? "25") / 100, balance: h.converted });
      counted.push({ name: h.name, amount: h.converted, as: "pension", from: accessFrom });
    } else if (h.group === "investments") {
      if (access === "locked" || access === "fixed-term") skip("It's marked as locked. Change its access in Assets & debts when it can be used.");
      else {
        investments += h.converted;
        counted.push({ name: h.name, amount: h.converted, as: "investments", from: null });
      }
    } else if (h.group === "savings-restricted") {
      if (h.asset?.type === "lifetime-isa") {
        const person = owner(h);
        const born = person === null ? null : birth(person);
        if (born === null) skip("A Lifetime ISA can be used from 60. Say whose it is in Assets & debts, and add their month of birth.");
        else locked.push({ name: h.name, from: reaches(born, 60), into: "investments", amount: h.converted });
      } else if (access === "notice" || h.asset?.type === "notice") locked.push({ name: h.name, from: addMonths(today, NOTICE_MONTHS), into: "cash", amount: h.converted });
      else skip("It's locked or for a fixed term. Change its access in Assets & debts when it can be used.");
      const last = locked.at(-1);
      if (last?.name === h.name && last.amount === h.converted) counted.push({ name: h.name, amount: h.converted, as: "locked", from: last.from });
    } else skip("Property and other belongings aren't spent here. To use one, add its sale as a planned income.");
  }
  // Money already set aside for a retirement goal is part of this plan, not a separate cost.
  const goals = new Map(doc.goals.filter((g) => g.kind === "retirement" && g.status === "active").map((g) => [g.id as string, g]));
  for (const a of doc.allocations) {
    const goal = goals.get(a.goalId);
    const earmark = doc.earmarks.find((e) => e.id === a.earmarkId);
    if (!goal || !earmark || earmark.status !== "active") continue;
    const amount = convertOn(doc, a.amount, earmark.currency, doc.household.reportingCurrency, today);
    if (amount === null) continue;
    investments += amount;
    counted.push({ name: `Set aside for "${goal.name}"`, amount, as: "investments", from: null });
  }
  return { cash: ctx.startingCash, investments, locked, pots, basis: { counted, leftOut } };
}

// ── Cash movements that don't depend on retirement ──────────────────────────

interface MonthFlow {
  otherIncome: number;
  /** Everyday spending and regular bills: replaced by an entered figure once everyone has stopped. */
  living: number;
  loans: number;
  plans: number;
  invested: number;
  /** Pay already due this month, before worked-out pay takes over. */
  pay: number;
}

interface Flows {
  readonly months: readonly MonthFlow[];
  readonly forecast: Forecast;
}

function flowsOf(doc: WorkspaceDocument, ctx: RetirementContext, settings: PlanningSettings): Flows {
  const { today } = ctx;
  // The forecast would stop pay at the retirement dates itself; here each job is followed on its own.
  const forecast = forwardCashFlow({ ...doc, retirement: null, planning: settings }, { today, startingCash: 0, series: ctx.series, parts: ctx.parts, reconciliations: ctx.reconciliations, patterns: ctx.patterns, settings, ...(ctx.adjust ? { adjust: ctx.adjust } : {}) });
  const jobSeries = new Set(doc.jobs.flatMap((j) => (j.seriesId === null ? [] : [j.seriesId as string])));
  const replacesPay = new Set(doc.plannedItems.filter((p) => p.replacesSeriesId !== null && jobSeries.has(p.replacesSeriesId)).map((p) => p.id as string));
  const roles = new Map(ctx.parts.map((p) => [p.transaction.id as string, p.role]));
  const roleOf = new Map(ctx.series.filter((s) => s.seriesId !== null && s.latest).map((s) => [s.seriesId as string, roles.get(s.latest?.id ?? "") ?? null]));
  const retirementGoals = new Set<string>(doc.goals.filter((g) => g.kind === "retirement").map((g) => g.id));
  const household = { mode: "household", rate: null } as const;
  const months = forecast.months.map((m, i): MonthFlow => {
    const f: MonthFlow = { otherIncome: 0, living: 0, loans: 0, plans: 0, invested: 0, pay: 0 };
    for (const l of m.lines as readonly ForecastLine[]) {
      const isPay = l.sourceId !== null && (jobSeries.has(l.sourceId) || replacesPay.has(l.sourceId)) && l.amount > 0;
      if (isPay) {
        if (i === 0) f.pay += l.amount;
      } else if (l.amount > 0) f.otherIncome += l.amount;
      else if (l.kind === "everyday") f.living -= l.amount;
      else if (l.kind === "mortgage") f.loans -= l.amount;
      else if (l.kind === "regular") {
        const role = l.sourceId === null ? null : roleOf.get(l.sourceId);
        // Saving into the household's own cash doesn't leave it.
        if (role === "saved") continue;
        if (role === "invested") f.invested -= l.amount;
        // The forecast keeps regular bills at today's amounts; over decades they rise with prices.
        else f.living -= Math.round(l.amount * growthFactor(today, l.date, household, settings));
      } else if (l.sourceId !== null && retirementGoals.has(l.sourceId)) {
        if (l.kind === "goal-saving") f.invested -= l.amount;
      } else f.plans -= l.amount;
    }
    for (const x of ctx.investing ?? []) if (x.date.slice(0, 7) === m.month) f.invested -= x.amount;
    return f;
  });
  return { months, forecast };
}

// ── The run ─────────────────────────────────────────────────────────────────

interface PersonTax {
  readonly rates: TaxRates;
  readonly region: TaxProfile["region"];
  readonly working: WorkingYear;
  readonly older: boolean;
  /** Taxable income before anything is taken from pensions. */
  readonly base: number;
  readonly baseTax: number;
  /** Taken from pensions so far this tax year, and the tax on it. */
  drawn: number;
  drawnTax: number;
}

const sum = <T>(items: readonly T[], f: (x: T) => number) => items.reduce((n, x) => n + f(x), 0);

/** One retirement calculation: the plan as it is, or with one test laid over it. */
export function runRetirement(source: WorkspaceDocument, ctx: RetirementContext, test: RetirementTest = {}, prepared?: Prepared): RetirementRun {
  const needs = retirementNeeds(source);
  if (needs.length > 0) throw new RetirementNotReady(needs);
  const plan = source.retirement as RetirementPlan;
  const { today } = ctx;
  const home = source.household.reportingCurrency;
  const p = prepared && !test.extraInflation ? prepared : prepare(source, ctx, test.extraInflation ? plan.extraInflation : null);
  const { settings, flows, holdings } = p;
  const doc: WorkspaceDocument = {
    ...source,
    planning: settings,
    retirement: { ...plan, people: plan.people.map((x) => (test.shiftMonths ? { ...x, workEnds: later(addMonths(x.workEnds, test.shiftMonths), today), reducedFrom: x.reducedFrom === null ? null : addMonths(x.reducedFrom, test.shiftMonths) } : x)) },
  };
  const people = (doc.retirement as RetirementPlan).people;
  const until = endOfPlan(doc, test.extraMonths ?? 0, today);
  const count = Math.min(flows.months.length, monthsBetween(today, until) + 1);
  const stopped = people.map((x) => x.workEnds).sort().at(-1) as LocalDate;
  const firstStop = people.map((x) => x.workEnds).sort()[0] as LocalDate;
  const gone = test.without ?? null;
  const middleOf = (i: number) => addDays(startOfMonth(addMonths(today, i)), 14);
  const toHome = (pence: number) => (home === "GBP" ? pence : (convertOn(doc, pence, "GBP", home, today) as number));
  const toPence = (minor: number) => (home === "GBP" ? minor : (convertOn(doc, minor, home, "GBP", today) as number));
  const household = { mode: "household", rate: null } as const;
  const prices = (d: LocalDate) => growthFactor(today, d, household, settings);
  const noPayUntil = test.noPayMonths ? endOfMonth(addMonths(today, test.noPayMonths)) : null;

  // ── Pay, month by month for each tax year ──
  const planned = shareWithChanges(planShare(doc), ctx.adjust?.income ?? []);
  const share: WorkShare = (job: Job, middle) => {
    if (gone === job.personId && middle >= stopped) return 0;
    if (noPayUntil !== null && middle > endOfMonth(today) && middle <= noPayUntil) return 0;
    return planned(job, middle);
  };
  const startYear = taxYearStart(today);
  const ratesCache = new Map<number, TaxRates>();
  const ratesIn = (start: number): TaxRates => {
    const known = ratesCache.get(start);
    if (known) return known;
    const r = requireRates(doc, start);
    // Limits are frozen by law until the owner's chosen year, then rise with prices from the last published figures.
    const from = Math.max(plan.bandsGrowFrom - 1, startOfLabel(r.basedOn));
    const raised = start > from ? raiseThresholds(r, growthFactor(fromParts(from, 4, 6), fromParts(start, 4, 6), household, settings)) : r;
    ratesCache.set(start, raised);
    return raised;
  };
  const growth = (start: number) => (1 + Number(plan.payGrowth) / 100) ** Math.max(0, start - startYear);

  // ── Pensions that pay an income, in pence ──
  const statePensionIn = (personId: Id<"person">, middle: LocalDate): number => {
    if (gone === personId && middle >= stopped) return 0;
    const profile = profileOf(doc, personId);
    const from = statePensionStart(profile);
    return profile.statePensionWeekly === null || from === null || middle < from ? 0 : Math.round(((profile.statePensionWeekly * 52) / 12) * prices(middle));
  };
  const others = doc.pensionIncomes.filter((x) => people.some((q) => q.personId === x.personId));
  interface Paid {
    readonly personId: Id<"person">;
    readonly amount: number;
    readonly taxable: boolean;
    readonly lump: number;
  }
  const incomesIn = (middle: LocalDate, first: boolean): Paid[] =>
    others.flatMap((x): Paid[] => {
      if (middle < x.from || (x.until !== null && middle > x.until)) return [];
      const dead = gone === x.personId && middle >= stopped;
      const heir = dead ? people.find((q) => q.personId !== gone)?.personId : undefined;
      if (dead && heir === undefined) return [];
      const grown = (x.annualAmount / 12) * growthFactor(x.priceDate, middle, x.inflation, settings, x.priceBasis) * (dead ? Number(x.survivorPercent) / 100 : 1);
      const amount = convertOn(doc, Math.round(grown), x.currency, "GBP", today);
      const starts = !first && addMonths(middle, -1) < x.from && !dead;
      const lump = starts ? (convertOn(doc, x.lumpSum, x.currency, "GBP", today) ?? 0) : 0;
      return amount === null ? [] : [{ personId: heir ?? x.personId, amount, taxable: x.taxable, lump }];
    });

  const taxFor = new Map<string, PersonTax>();
  const personTax = (personId: Id<"person">, start: number): PersonTax => {
    const key = `${personId}|${start}`;
    const known = taxFor.get(key);
    if (known) return known;
    const rates = ratesIn(start);
    let pensions = 0;
    for (let k = 0; k < 12; k += 1) {
      const middle = addMonths(fromParts(start, 4, 15), k);
      pensions += statePensionIn(personId, middle) + sum(incomesIn(middle, false).filter((x) => x.personId === personId && x.taxable), (x) => x.amount);
    }
    const working = workingYear(doc, personId, { rates, share, growth: growth(start), changes: ctx.pay ?? NO_PAY_CHANGES, otherIncome: pensions });
    const { region } = profileOf(doc, personId);
    const pensionFrom = statePensionStart(profileOf(doc, personId));
    const older = pensionFrom !== null && pensionFrom <= fromParts(start, 4, 6);
    const base = working.year.income;
    const t: PersonTax = { rates, region, working, older, base, baseTax: incomeTax(rates, { region, income: base, reliefGross: working.year.reliefGross, overStatePensionAge: older }).tax, drawn: 0, drawnTax: 0 };
    taxFor.set(key, t);
    return t;
  };
  const taxOnDrawn = (t: PersonTax, drawn: number) => incomeTax(t.rates, { region: t.region, income: t.base + drawn, reliefGross: t.working.year.reliefGross, overStatePensionAge: t.older }).tax - t.baseTax;

  // ── Money held ──
  let cash = holdings.cash;
  let investments = holdings.investments;
  const waiting = holdings.locked.map((l) => ({ ...l, amount: l.amount }));
  const pots: Pot[] = holdings.pots.map((x) => ({ ...x }));
  const lumpUsed = new Map(people.map((x) => [x.personId as string, profileOf(doc, x.personId).lumpSumUsed]));
  const takenUpfront = new Set<Pot>();
  /** Into the linked pension, or one of the person's own that starts empty. */
  const payIn = (row: MutableYear, personId: Id<"person">, assetId: string | null, amount: number) => {
    if (amount <= 0) return;
    let pot = pots.find((x) => x.assetId !== null && x.assetId === assetId) ?? pots.find((x) => x.personId === personId && x.name === NEW_POT);
    if (!pot) {
      pot = { name: NEW_POT, personId, assetId: null, accessFrom: normalAccessDate(profileOf(doc, personId).birthMonth as string), taxFree: 0.25, balance: 0 };
      pots.push(pot);
    }
    pot.balance += amount;
    row.pensionAdded += amount;
  };

  const poor = new Set<number>();
  if (test.poorYears) {
    const from = Math.max(0, monthsBetween(today, firstStop > today ? firstStop : today));
    const span = plan.poorYears * 12;
    const begin = test.poorYears === "early" ? Math.max(1, from) : Math.max(1, count - span);
    for (let i = begin; i < begin + span; i += 1) poor.add(i);
  }
  const rateIn = (source: DrawSource, i: number) => monthlyRate(source === "cash" ? plan.cashReturn : poor.has(i) ? plan.poorReturn : source === "investments" ? plan.investmentReturn : plan.pensionReturn);

  const years: MutableYear[] = [];
  let firstShortfall: RetirementRun["firstShortfall"] = null;
  let bridge: { from: LocalDate; until: LocalDate | null; needed: number; available: number; shortToday: number } | null = null;

  let everOpen = false;
  const daysInMonth = Number(endOfMonth(today).slice(8));
  const restOfMonth = (daysInMonth - Number(today.slice(8))) / daysInMonth;

  for (let i = 0; i < count; i += 1) {
    const middle = middleOf(i);
    const start = taxYearStart(middle);
    const flow = flows.months[i] as MonthFlow;
    const live = people.filter((x) => !(x.personId === gone && middle >= stopped));
    let row = years.at(-1);
    if (!row || row.start !== start) {
      row = blankYear(start);
      years.push(row);
    }

    // Growth on what was there at the start of the month. The rest of this month is ignored.
    if (i > 0) {
      const grow = (balance: number, source: DrawSource) => (balance > 0 ? Math.round(balance * rateIn(source, i)) : 0);
      const g = { cash: grow(cash, "cash"), investments: grow(investments, "investments") };
      cash += g.cash;
      investments += g.investments;
      row.growth += g.cash + g.investments;
      for (const pot of pots) {
        const more = grow(pot.balance, "pensions");
        pot.balance += more;
        row.growth += more;
      }
      for (const l of waiting) {
        const more = grow(l.amount, l.into);
        l.amount += more;
        row.growth += more;
      }
    }
    for (let k = waiting.length - 1; k >= 0; k -= 1) {
      const l = waiting[k] as (typeof waiting)[number];
      if (l.from > middle) continue;
      if (l.into === "cash") cash += l.amount;
      else investments += l.amount;
      waiting.splice(k, 1);
    }
    if (gone !== null && middle >= stopped) {
      // The pot passes to the partner, who can use it straight away and pays tax on what they take.
      const heir = live[0]?.personId;
      for (const pot of pots) if (pot.personId === gone && heir) Object.assign(pot, { personId: heir, accessFrom: today, taxFree: 0 });
    }

    // ── Money in ──
    let pay = flow.pay;
    let statePension = 0;
    let otherPensions = 0;
    let tax = 0;
    const incomes = incomesIn(middle, i === 0);
    for (const x of live) {
      const t = personTax(x.personId, start);
      const k = monthIndex(middle);
      if (i > 0) pay += toHome((t.working.months[k] as { takeHome: number }).takeHome);
      if (middle > today) {
        for (const j of t.working.pensionByJob) payIn(row, x.personId, j.job.pension.assetId, toHome(j.months[k] as number));
        payIn(row, x.personId, null, toHome(t.working.topUpMonths[k] as number));
      }
      statePension += toHome(statePensionIn(x.personId, middle));
      const mine = incomes.filter((y) => y.personId === x.personId);
      otherPensions += toHome(sum(mine, (y) => y.amount + y.lump));
      tax += toHome(Math.round((t.working.year.otherTax + t.working.year.taxAdjustment) / 12));
    }
    if (i === 0) {
      // Only the rest of this month is still to come.
      statePension = Math.round(statePension * restOfMonth);
      otherPensions = Math.round(otherPensions * restOfMonth);
      tax = Math.round(tax * restOfMonth);
    }

    // ── Money out ──
    const allStopped = middle >= stopped;
    const costs = plan.livingBasis === "entered" && allStopped ? (convertOn(doc, (plan.essentialCosts ?? 0) + (plan.flexibleCosts ?? 0), plan.livingCurrency, home, today) ?? 0) / 12 * prices(middle) * (i === 0 ? restOfMonth : 1) : flow.living;
    const living = Math.round(costs * (gone !== null && allStopped ? plan.survivorCostsPercent / 100 : 1));
    const invested = allStopped ? 0 : flow.invested;
    investments += invested;

    // ── A tax-free lump sum at the start, if chosen ──
    if (plan.taxFree === "upfront") {
      for (const pot of pots) {
        const ends = people.find((x) => x.personId === pot.personId)?.workEnds ?? stopped;
        if (takenUpfront.has(pot) || pot.balance <= 0 || pot.accessFrom > middle || ends > middle) continue;
        takenUpfront.add(pot);
        const room = Math.max(0, toHome(figure(ratesIn(start), "lump-sum-allowance") - (lumpUsed.get(pot.personId) ?? 0)));
        const lump = Math.min(Math.round(pot.balance * pot.taxFree), room);
        pot.balance -= lump;
        pot.taxFree = 0;
        cash += lump;
        lumpUsed.set(pot.personId, (lumpUsed.get(pot.personId) ?? 0) + toPence(lump));
        row.fromPensions += lump;
        row.taxFreeLump += lump;
      }
    }

    // ── What's left, or what has to be found ──
    const net = pay + statePension + otherPensions + flow.otherIncome - living - flow.loans - flow.plans - tax - invested;
    let need = 0;
    if (net >= 0 && cash >= 0) cash += net;
    else {
      need = Math.max(0, -net);
      if (net > 0) cash += net;
      if (cash < 0) {
        need += -cash;
        cash = 0;
      }
    }
    const gap = need;

    const canUse = pots.filter((x) => x.accessFrom <= middle);
    const taxedSoFar = (pot: Pot) => {
      const t = personTax(pot.personId, start);
      return t.base + t.drawn;
    };
    const pensionsOpen = canUse.some((x) => x.balance > 0) || statePension > 0 || otherPensions > 0;
    everOpen ||= pensionsOpen;
    if (allStopped && !everOpen && bridge === null) bridge = { from: middle, until: null, needed: 0, available: Math.max(0, cash) + investments, shortToday: 0 };
    if (bridge !== null && bridge.until === null && pensionsOpen) bridge.until = middle;

    const buffer = Math.round(plan.cashBuffer * prices(middle));
    const takeCash = (limit: number) => {
      const n = Math.min(need, Math.max(0, limit));
      cash -= n;
      need -= n;
      row.fromCash += n;
    };
    for (const source of plan.drawOrder) {
      if (need <= 0) break;
      if (source === "cash") takeCash(cash - buffer);
      else if (source === "investments") {
        const n = Math.min(need, investments);
        investments -= n;
        need -= n;
        row.fromInvestments += n;
      } else {
        // From whoever has had least taxable income this year, so allowances and lower bands are used first.
        for (const pot of [...canUse].filter((x) => x.balance > 0).sort((a, b) => taxedSoFar(a) - taxedSoFar(b) || b.balance - a.balance)) {
          if (need <= 0) break;
          const t = personTax(pot.personId, start);
          const roomPence = Math.max(0, figure(t.rates, "lump-sum-allowance") - (lumpUsed.get(pot.personId) ?? 0));
          const split = (gross: number) => {
            const free = Math.min(Math.round(gross * pot.taxFree), toHome(roomPence));
            const taxable = toPence(gross - free);
            const due = toHome(taxOnDrawn(t, t.drawn + taxable) - t.drawnTax);
            return { free, taxable, due, net: gross - due };
          };
          let gross = pot.balance;
          if (split(gross).net > need) {
            let low = 0;
            let high = gross;
            // Whole pennies: the smallest amount whose net is enough.
            while (high - low > 1) {
              const mid = Math.floor((low + high) / 2);
              if (split(mid).net >= need) high = mid;
              else low = mid;
            }
            gross = high;
          }
          const s = split(gross);
          pot.balance -= gross;
          t.drawn += s.taxable;
          t.drawnTax += toPence(s.due);
          lumpUsed.set(pot.personId, (lumpUsed.get(pot.personId) ?? 0) + toPence(s.free));
          row.fromPensions += gross;
          row.tax += s.due;
          // A penny too many stays as cash.
          cash += Math.max(0, s.net - need);
          need = Math.max(0, need - s.net);
        }
      }
    }
    if (need > 0) takeCash(cash);

    if (need > 0) {
      const shut = pots.filter((x) => x.balance > 0 && x.accessFrom > middle).sort((a, b) => (a.accessFrom < b.accessFrom ? -1 : 1))[0];
      if (firstShortfall === null) firstShortfall = { year: taxYearLabel(start), month: middle, reason: shut ? `Cash and investments have run out, and pensions can't be used until ${formatUkDate(shut.accessFrom)}.` : "Cash, investments and pensions have all been used." };
      row.shortfall += need;
      row.shortfallToday += Math.round(need / prices(middle));
    }
    if (bridge !== null && bridge.until === null) {
      bridge.needed += gap;
      bridge.shortToday += Math.round(need / prices(middle));
    }

    row.pay += pay;
    row.statePension += statePension;
    row.otherPensions += otherPensions;
    row.otherIncome += flow.otherIncome;
    row.living += living;
    row.loans += flow.loans;
    row.plans += flow.plans;
    row.tax += tax;
    row.invested += invested;
    const end = middle;
    const held = Math.max(0, cash) + investments + sum(pots, (x) => x.balance) + sum(waiting, (x) => x.amount);
    Object.assign(row, {
      ages: live.map((x) => ({ personId: x.personId, age: ageOn(profileOf(doc, x.personId).birthMonth as string, end) })),
      phase: allStopped
        ? pensionsOpen ? "retired" : "gap"
        : live.some((x) => x.reducedFrom !== null && middle >= x.reducedFrom && middle < x.workEnds)
          ? "part-time"
          : live.some((x) => middle >= x.workEnds) ? "some-stopped" : "working",
      cash,
      investments,
      pensions: sum(pots, (x) => x.balance),
      locked: sum(waiting, (x) => x.amount),
      total: held,
      totalToday: Math.round(held / prices(end)),
    });
  }

  const last = years.at(-1);
  const b = bridge as { from: LocalDate; until: LocalDate | null; needed: number; available: number; shortToday: number } | null;
  return {
    years,
    firstShortfall,
    shortfallToday: sum(years, (y) => y.shortfallToday),
    bridge: b && b.needed > 0 ? { ...b, until: b.until ?? until } : null,
    assetsAtEnd: last?.total ?? 0,
    assetsAtEndToday: last?.totalToday ?? 0,
    until,
  };
}

const NEW_POT = "New pension saving";
type MutableYear = { -readonly [K in keyof RetirementYear]: RetirementYear[K] };
const blankYear = (start: number): MutableYear => ({ start, taxFreeLump: 0, year: taxYearLabel(start), ages: [], phase: "working", pay: 0, statePension: 0, otherPensions: 0, otherIncome: 0, living: 0, loans: 0, plans: 0, tax: 0, invested: 0, fromCash: 0, fromInvestments: 0, fromPensions: 0, pensionAdded: 0, shortfall: 0, cash: 0, investments: 0, pensions: 0, locked: 0, total: 0, totalToday: 0, shortfallToday: 0, growth: 0 });
const later = (d: LocalDate, today: LocalDate): LocalDate => (d > today ? d : addDays(today, 1));
const monthsBetween = (a: LocalDate, b: LocalDate) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
/** April is 0. */
const monthIndex = (d: LocalDate) => (Number(d.slice(5, 7)) + 8) % 12;

/** The last month followed: when the youngest person reaches the chosen age. */
function endOfPlan(doc: WorkspaceDocument, extraMonths: number, today: LocalDate): LocalDate {
  const plan = doc.retirement as RetirementPlan;
  const ends = plan.people.map((x) => endOfAge(profileOf(doc, x.personId).birthMonth as string, plan.untilAge)).sort().at(-1) as LocalDate;
  const end = addMonths(ends, extraMonths);
  const limit = endOfMonth(addMonths(today, MAX_HORIZON_MONTHS));
  return end > limit ? limit : end < endOfMonth(addMonths(today, 12)) ? endOfMonth(addMonths(today, 12)) : end;
}

// ── Shared between tests, so each isn't started from nothing ────────────────

export const LONGER_MONTHS = 60;
export interface Prepared {
  readonly settings: PlanningSettings;
  readonly flows: Flows;
  readonly holdings: Holdings;
}

export function prepare(doc: WorkspaceDocument, ctx: RetirementContext, extraInflation: string | null = null): Prepared {
  const add = (rate: string) => String(Number((Number(rate) + Number(extraInflation)).toFixed(4)));
  const until = endOfPlan(doc, LONGER_MONTHS, ctx.today);
  const planning = doc.planning;
  const settings: PlanningSettings = {
    ...planning,
    horizonMonths: Math.min(MAX_HORIZON_MONTHS, monthsBetween(ctx.today, until)),
    ...(extraInflation === null ? {} : { inflationRate: add(planning.inflationRate as string), inflationPeriods: planning.inflationPeriods.map((x) => ({ ...x, rate: add(x.rate) })) }),
  };
  return { settings, flows: flowsOf(doc, ctx, settings), holdings: holdingsOf(doc, ctx) };
}

/** What the result rests on: what's counted, what isn't, and what to check. */
export function retirementBasis(doc: WorkspaceDocument, ctx: RetirementContext, prepared: Prepared): RetirementBasis {
  const { today } = ctx;
  const plan = doc.retirement as RetirementPlan;
  const warnings: string[] = [];
  const name = (id: string) => doc.persons.find((p) => p.id === id)?.nickname ?? "Someone";
  const jobSeries = new Set<string>(doc.jobs.flatMap((j) => (j.seriesId === null ? [] : [j.seriesId])));
  const loose = ctx.series.filter((s) => s.status === "confirmed" && s.direction === "in" && !(s.seriesId !== null && jobSeries.has(s.seriesId)) && prepared.flows.forecast.months.some((m) => m.lines.some((l) => l.sourceId === s.seriesId && l.amount > 0)));
  const unlinked = doc.jobs.filter((j) => j.seriesId === null);
  if (unlinked.length > 0 && loose.length > 0) warnings.push(`${list(loose.map((s) => `"${s.name}"`))} ${loose.length === 1 ? "is" : "are"} counted for the whole plan, as well as pay from ${list(unlinked.map((j) => `"${j.name}"`))}. If ${loose.length === 1 ? "it's" : "one is"} the same pay, link it to the job in Pay and tax.`);
  else if (loose.length > 0) warnings.push(`${list(loose.map((s) => `"${s.name}"`))} ${loose.length === 1 ? "isn't" : "aren't"} linked to a job, so ${loose.length === 1 ? "it carries" : "they carry"} on for the whole plan at today's amount.`);
  for (const p of plan.people) {
    const profile = profileOf(doc, p.personId);
    if (profile.statePensionWeekly === null) warnings.push(`No State Pension is counted for ${name(p.personId)}. Add the amount from their own forecast on GOV.UK.`);
    const started = statePensionStart(profile);
    if (loose.length > 0 && ((started !== null && started <= today && profile.statePensionWeekly !== null) || doc.pensionIncomes.some((x) => x.personId === p.personId && x.from <= today))) warnings.push(`${name(p.personId)} already gets a pension. If it's also in your confirmed regular income, it's counted twice: stop monitoring it in Cash flow.`);
    if (profile.flexibleAccess || doc.jobs.some((j) => j.personId === p.personId && p.workEnds > today && j.pension.method !== "none")) {
      const pot = prepared.holdings.pots.find((x) => x.personId === p.personId);
      if (pot && pot.accessFrom < p.workEnds) warnings.push(`${name(p.personId)} could take pension money while still working. Doing that lowers what can be paid in each year. This plan only takes it when it's needed.`);
    }
  }
  if (plan.livingBasis === "plan" && prepared.flows.forecast.everydayMonthly === null) warnings.push("Everyday spending isn't in your forecast, so living costs here are too low. Turn it on in Goals & plans → Forward cash flow, or enter your own figure.");
  if (plan.livingBasis === "entered" && convertOn(doc, 1_000_000, plan.livingCurrency, doc.household.reportingCurrency, today) === null) warnings.push(`There's no exchange rate for ${plan.livingCurrency}, so living costs aren't counted. Add one in Reconciliation → Exchange rates.`);
  for (const x of doc.pensionIncomes) if (convertOn(doc, 1_000_000, x.currency, "GBP", today) === null) warnings.push(`"${x.name}" isn't counted: there's no exchange rate between ${x.currency} and GBP.`);
  const paysIn = ctx.series.filter((s) => s.status === "confirmed" && s.direction === "out" && ctx.parts.some((q) => q.role === "pension" && q.transaction.id === s.latest?.id));
  if (paysIn.length > 0) warnings.push(`${list(paysIn.map((s) => `"${s.name}"`))} goes into a pension from your bank. It's counted as a cost, but not added to a pot here.`);
  if (prepared.flows.months.length < monthsBetween(today, endOfAge(youngest(doc), plan.untilAge)) + 1) warnings.push(`The plan stops after ${MAX_HORIZON_MONTHS / 12} years, which is as far as the app looks ahead.`);
  for (const w of prepared.flows.forecast.warnings) if (/^No exchange rate|is still owed when its term ends|Part of "/.test(w)) warnings.push(w);
  const first = taxYearStart(today);
  const rates = requireRates(doc, first + 1);
  if (rates.basedOn !== rates.year) warnings.push(`Tax after ${rates.basedOn} uses that year's figures, with limits rising with household inflation from April ${plan.bandsGrowFrom}. Real future rates will differ.`);
  return { ...prepared.holdings.basis, warnings };
}

const youngest = (doc: WorkspaceDocument) => (doc.retirement as RetirementPlan).people.map((x) => profileOf(doc, x.personId).birthMonth as string).sort().at(-1) as string;
const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
