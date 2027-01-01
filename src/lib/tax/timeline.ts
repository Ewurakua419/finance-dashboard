/**
 * A person's pay month by month through a tax year, when it changes part-way:
 * a new salary, part-time work, stopping, or more going into a pension. The
 * months with the same terms are worked out together, then the year's income
 * tax is taken on everything at once. Scenarios and retirement both use this,
 * so the same change always gives the same figures.
 *
 * Months run April to March. A change takes effect in a month when it starts
 * by the 15th.
 */
import { addMonths, fromParts, type LocalDate } from "../dates";
import type { Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import type { ExtraPensionMethod, Job, PayOutcome, WorkspaceDocument } from "../workspace/schema";
import { jobTakeHome, PAY_DAYS, personYear, wholeYear, type PayStage, type PersonYear } from "./engine";
import { profileOf, statePensionStart } from "./pay";
import { figure, MissingFigureError, ratesFor, taxYearLabel, taxYearStart, type TaxRates } from "./years";

export interface ExtraPension {
  readonly jobId: Id<"job">;
  readonly method: ExtraPensionMethod;
  readonly monthly: number;
  readonly bonus: number;
  readonly from: LocalDate;
  readonly until: LocalDate | null;
}

export interface PayChanges {
  readonly extra: readonly ExtraPension[];
  readonly salary: readonly { readonly jobId: Id<"job">; readonly annualSalary: number; readonly from: LocalDate }[];
}
export const NO_PAY_CHANGES: PayChanges = { extra: [], salary: [] };

/** The share of full pay a job pays in a month (by its 15th): 1, a part-time share, or 0 when not working. */
export type WorkShare = (job: Job, middle: LocalDate) => number;

export interface WorkingMonth {
  /** The 15th of the month. */
  readonly middle: LocalDate;
  readonly takeHome: number;
  readonly pensionAdded: number;
}

export interface WorkingYear {
  readonly year: PersonYear;
  /** April to March. */
  readonly months: readonly WorkingMonth[];
  /** What each job adds to pensions in each month. */
  readonly pensionByJob: readonly { readonly job: Job; readonly months: readonly number[] }[];
  readonly topUpMonths: readonly number[];
  /** Tax and National Insurance on pay. */
  readonly payTaxes: number;
}

const active = (x: { from: LocalDate; until: LocalDate | null }, d: LocalDate) => x.from <= d && (x.until === null || x.until >= d);
const MIDDLES = (start: number) => Array.from({ length: 12 }, (_, i) => addMonths(fromParts(start, 4, 15), i));

interface MonthTerms {
  readonly salary: number;
  readonly sacrifice: number;
  readonly bonus: number;
  readonly bonusSacrifice: number;
  /** Gross pay put into another pension. */
  readonly topUp: number;
}

function termsOf(job: Job, middle: LocalDate, changes: PayChanges, growth: number, share: number): MonthTerms {
  const salary = [...changes.salary].filter((s) => s.jobId === job.id && s.from <= middle).sort((a, b) => (a.from < b.from ? -1 : 1)).at(-1)?.annualSalary ?? job.annualSalary;
  const paysBonus = job.bonusMonth !== null && Number(middle.slice(5, 7)) === job.bonusMonth;
  const bonus = paysBonus ? Math.round(job.bonus * growth * share) : 0;
  const extras = share === 0 ? [] : changes.extra.filter((e) => e.jobId === job.id && active(e, middle));
  const of = (method: ExtraPensionMethod) => extras.filter((e) => e.method === method);
  const annual = Math.round(salary * growth * share);
  const sum = (list: readonly ExtraPension[], f: (e: ExtraPension) => number) => list.reduce((n, e) => n + f(e), 0);
  return {
    salary: annual,
    // Nobody can give up more than they're paid.
    sacrifice: Math.min(sum(of("sacrifice"), (e) => e.monthly), Math.floor(annual / 12)),
    bonus,
    bonusSacrifice: Math.min(sum(of("sacrifice"), (e) => e.bonus), bonus),
    topUp: sum(of("top-up"), (e) => e.monthly + (bonus > 0 ? Math.min(e.bonus, bonus) : 0)),
  };
}

/** Months with the same terms become one stage each; pay days are shared out so they add up to the year's. */
function stagesOf(job: Job, months: readonly MonthTerms[], older: readonly boolean[]): { stage: PayStage; months: number[] }[] {
  const n = PAY_DAYS[job.frequency];
  const groups = new Map<string, number[]>();
  months.forEach((m, i) => {
    if (m.salary === 0 && m.bonus === 0) return;
    const key = `${m.salary}|${m.sacrifice}|${older[i] ?? false}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  let counted = 0;
  let given = 0;
  return [...groups.values()].map((indexes) => {
    const first = months[indexes[0] as number] as MonthTerms;
    counted += indexes.length;
    const payDays = Math.round((n * counted) / 12) - given;
    given += payDays;
    const paid = indexes.map((i) => months[i] as MonthTerms);
    return {
      months: indexes,
      stage: {
        job,
        annualSalary: first.salary,
        payDays,
        bonus: paid.reduce((s, m) => s + m.bonus, 0),
        extraSacrifice: first.sacrifice * indexes.length,
        bonusSacrifice: paid.reduce((s, m) => s + m.bonusSacrifice, 0),
        overStatePensionAge: older[indexes[0] as number] ?? false,
      },
    };
  });
}

export interface WorkingYearInput {
  readonly rates: TaxRates;
  readonly changes?: PayChanges;
  readonly share?: WorkShare;
  /** Pay growth since the recorded salary. */
  readonly growth?: number;
  /** Other taxable income besides the profile's, e.g. pensions being paid. */
  readonly otherIncome?: number;
}

/** One person's working year. `year` covers all twelve months, whatever `today` is. */
export function workingYear(doc: WorkspaceDocument, personId: Id<"person">, x: WorkingYearInput): WorkingYear {
  const { rates } = x;
  const profile = profileOf(doc, personId);
  const changes = x.changes ?? NO_PAY_CHANGES;
  const middles = MIDDLES(rates.start);
  const pensionFrom = statePensionStart(profile);
  const older = middles.map((m) => pensionFrom !== null && pensionFrom <= m);
  const jobs = doc.jobs
    .filter((j) => j.personId === personId)
    .map((job) => {
      const months = middles.map((m) => termsOf(job, m, changes, x.growth ?? 1, x.share?.(job, m) ?? 1));
      return { job, months, stages: stagesOf(job, months, older) };
    });
  const base = { rates, region: profile.region, otherIncome: profile.otherIncome + (x.otherIncome ?? 0), taxAdjustment: profile.taxAdjustment, overStatePensionAge: older[0] ?? false };
  const flat = jobs.flatMap((j) => j.stages.map((s) => ({ ...s, entry: j })));
  const run = (bonuses: boolean, topUp: number) => personYear({ ...base, topUp, stages: flat.map((f) => (bonuses ? f.stage : { ...f.stage, bonus: 0, bonusSacrifice: 0 })) });
  const withBonus = run(true, 0);
  const plain = flat.some((f) => f.stage.bonus > 0) ? run(false, 0) : withBonus;

  // A top-up costs what the same gross pay would have been worth as take-home pay.
  const wanted = middles.map((_, i) => jobs.reduce((n, j) => n + (j.months[i] as MonthTerms).topUp, 0));
  let topUp = 0;
  if (wanted.some((v) => v > 0)) {
    const asSacrifice = personYear({ ...base, stages: flat.map((f) => ({ ...f.stage, extraSacrifice: (f.stage.extraSacrifice ?? 0) + f.months.reduce((n, i) => n + (f.entry.months[i] as MonthTerms).topUp, 0) })) });
    topUp = Math.round((withBonus.takeHome - asSacrifice.takeHome) / (1 - figure(rates, "uk-basic-rate") / 1_000_000));
  }
  const year = topUp === 0 ? withBonus : run(true, topUp);

  const takeHome = new Array<number>(12).fill(0);
  const pension = jobs.map((j) => ({ job: j.job, months: new Array<number>(12).fill(0) }));
  const spread = (into: number[], indexes: readonly number[], total: number, weight: (i: number) => number = () => 1) => {
    const all = indexes.reduce((n, i) => n + weight(i), 0);
    let left = total;
    indexes.forEach((i, k) => {
      const part = k === indexes.length - 1 ? left : Math.round((total * weight(i)) / all);
      into[i] = (into[i] ?? 0) + part;
      left -= part;
    });
  };

  // Each month is paid as if its terms lasted all year; what that misses of the real year's tax is shared over the working months.
  const paidMonths = middles.flatMap((_, i) => (flat.some((f) => f.months.includes(i)) ? [i] : []));
  const typical = new Map<string, number>();
  for (const i of paidMonths) {
    const now = flat.filter((f) => f.months.includes(i));
    const key = now.map((f) => flat.indexOf(f)).join("|");
    if (!typical.has(key)) {
      const annual = personYear({ ...base, stages: now.map(({ stage, months }) => ({ ...stage, payDays: PAY_DAYS[stage.job.frequency], bonus: 0, bonusSacrifice: 0, extraSacrifice: ((stage.extraSacrifice ?? 0) / months.length) * 12 })) });
      typical.set(key, Math.round(annual.takeHome / 12));
    }
    takeHome[i] = typical.get(key) as number;
  }
  if (paidMonths.length > 0) spread(takeHome, paidMonths, plain.takeHome - takeHome.reduce((n, v) => n + v, 0));

  const bonusOf = (i: number) => jobs.reduce((n, j) => n + (j.months[i] as MonthTerms).bonus, 0);
  const bonusMonths = middles.flatMap((_, i) => (bonusOf(i) > 0 ? [i] : []));
  if (bonusMonths.length > 0) spread(takeHome, bonusMonths, withBonus.takeHome - plain.takeHome, bonusOf);

  flat.forEach((f, k) => {
    const own = f.entry.job.ownTakeHome;
    if (own !== null && f.entry.job.annualSalary > 0) {
      // The owner's figure replaces the estimate on recorded terms; changes still move it by the worked-out difference.
      const estimate = jobTakeHome(personYear({ ...base, stages: [wholeYear(f.entry.job, { bonus: 0 })] }), 0);
      const correction = ((own * PAY_DAYS[f.entry.job.frequency] - estimate) * f.stage.annualSalary) / f.entry.job.annualSalary / 12;
      spread(takeHome, f.months, Math.round(correction * f.months.length));
    }
    const target = (pension.find((p) => p.job === f.entry.job) as (typeof pension)[number]).months;
    const regular = (plain.jobs[k] as PersonYear["jobs"][number]).pensionAdded;
    spread(target, f.months, regular);
    const paid = f.months.filter((i) => (f.entry.months[i] as MonthTerms).bonus > 0);
    if (paid.length > 0) spread(target, paid, (withBonus.jobs[k] as PersonYear["jobs"][number]).pensionAdded - regular, (i) => (f.entry.months[i] as MonthTerms).bonus);
  });
  const topUpMonths = new Array<number>(12).fill(0);
  const months = wanted.flatMap((v, i) => (v > 0 ? [i] : []));
  if (topUp > 0) {
    spread(topUpMonths, months, topUp, (i) => wanted[i] as number);
    spread(takeHome, months, year.takeHome - withBonus.takeHome, (i) => wanted[i] as number);
  }
  return {
    year,
    months: middles.map((middle, i) => ({ middle, takeHome: takeHome[i] as number, pensionAdded: pension.reduce((n, p) => n + (p.months[i] as number), 0) + (topUpMonths[i] as number) })),
    pensionByJob: pension,
    topUpMonths,
    payTaxes: year.payTax + year.ni,
  };
}

/** Everyone with a job, added up after their own tax. Null when there are no jobs, or the year's figures are missing something. */
export function householdPay(doc: WorkspaceDocument, today: LocalDate, changes: PayChanges = NO_PAY_CHANGES): PayOutcome | null {
  const start = taxYearStart(today);
  const people = [...new Set(doc.jobs.map((j) => j.personId))];
  // Changes show their effect in a whole year, not just what's left of this one.
  const first = fromParts(start, 4, 1);
  const whole: PayChanges = { extra: changes.extra.map((e) => ({ ...e, from: first, until: null })), salary: changes.salary.map((s) => ({ ...s, from: first })) };
  return people.length === 0
    ? null
    : orNull(() => {
        const rates = requireRates(doc, start);
        const all = people.map((p) => workingYear(doc, p, { rates, changes: whole }));
        const sum = (f: (y: WorkingYear) => number) => all.reduce((n, y) => n + f(y), 0);
        return { year: taxYearLabel(start), takeHome: sum((y) => y.year.takeHome), taxAndNi: sum((y) => y.payTaxes), pensionAdded: sum((y) => y.year.pensionAdded) };
      });
}

export function requireRates(doc: WorkspaceDocument, start: number): TaxRates {
  const rates = ratesFor(doc, start);
  if (!rates) throw new MissingFigureError(taxYearLabel(start), ["personal-allowance"]);
  return rates;
}

function orNull<T>(f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    if (e instanceof ChangeError) return null;
    throw e;
  }
}

/** How changes to pay move take-home pay, month by month after today: one cash line for each month that differs. */
export function takeHomeLines(doc: WorkspaceDocument, changes: PayChanges, share: WorkShare, today: LocalDate, end: LocalDate): { readonly date: LocalDate; readonly name: string; readonly amount: number }[] {
  const ids = new Set<string>([...changes.extra, ...changes.salary].map((c) => c.jobId));
  const people = [...new Set(doc.jobs.filter((j) => ids.has(j.id)).map((j) => j.personId))];
  const lines: { date: LocalDate; name: string; amount: number }[] = [];
  for (const person of people) {
    const name = doc.persons.find((p) => p.id === person)?.nickname ?? "";
    for (let start = taxYearStart(today); fromParts(start, 4, 1) <= end; start += 1) {
      const rates = requireRates(doc, start);
      const before = workingYear(doc, person, { rates, share });
      const after = workingYear(doc, person, { rates, share, changes });
      after.months.forEach((m, i) => {
        const amount = m.takeHome - (before.months[i] as WorkingMonth).takeHome;
        if (m.middle > today && m.middle <= end && amount !== 0) lines.push({ date: m.middle, name: `${name}: change in take-home pay`, amount });
      });
    }
  }
  return lines;
}

/** Someone's stage of work in a month, from the retirement plan: full pay, part-time or stopped. */
export function planShare(doc: Pick<WorkspaceDocument, "retirement">): WorkShare {
  const people = new Map(doc.retirement?.people.map((p) => [p.personId as string, p]));
  return (job, middle) => {
    const p = people.get(job.personId);
    if (!p) return 1;
    return middle >= p.workEnds ? 0 : p.reducedFrom !== null && middle >= p.reducedFrom ? p.reducedPercent / 100 : 1;
  };
}

/** The same stages with changes to regular income laid over them, e.g. a year without pay. */
export function shareWithChanges(share: WorkShare, changes: readonly { readonly seriesId: string | null; readonly percent: number; readonly from: LocalDate; readonly until: LocalDate | null }[]): WorkShare {
  if (changes.length === 0) return share;
  return (job, middle) => changes.filter((c) => (c.seriesId === null || c.seriesId === job.seriesId) && middle >= c.from && (c.until === null || middle <= c.until)).reduce((n, c) => (n * (100 + c.percent)) / 100, share(job, middle));
}

/** What a job's take-home becomes when its pay is cut to a share, allowing for lower tax; the share itself when it can't be worked out. */
export function partTimeTakeHome(doc: WorkspaceDocument, job: Job, percent: number, today: LocalDate): number {
  const worked = orNull(() => {
    const rates = requireRates(doc, taxYearStart(today));
    const { region } = profileOf(doc, job.personId);
    const at = (share: number) => personYear({ rates, region, otherIncome: 0, taxAdjustment: 0, stages: [wholeYear(job, { annualSalary: Math.round(job.annualSalary * share), bonus: 0 })] }).takeHome;
    const full = at(1);
    return full > 0 ? at(percent / 100) / full : null;
  });
  return worked ?? percent / 100;
}
