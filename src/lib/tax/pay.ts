/**
 * One person's pay for a full tax year on their recorded terms (PRD §11.3):
 * the estimate, the pension allowance check, a comparison with what reaches
 * the bank, and what the estimate doesn't know.
 */
import type { LocalDate } from "../dates";
import type { SeriesView } from "../cashflow";
import { formatMoney, money } from "../money";
import type { Id } from "../ids";
import type { Job, TaxProfile, WorkspaceDocument } from "../workspace/schema";
import { allowanceCheck, type AllowanceCheck } from "./allowance";
import { jobTakeHome, PAY_DAYS, personYear, wholeYear, type JobPay, type PayStage, type PersonYear } from "./engine";
import { figure, MissingFigureError, ratesFor, ratesNote, statePensionDate, taxYearDates, taxYearLabel, type TaxRates } from "./years";

export const EMPTY_PROFILE = (personId: Id<"person">): TaxProfile => ({
  personId,
  region: "ruk",
  birthMonth: null,
  otherIncome: 0,
  taxAdjustment: 0,
  flexibleAccess: false,
  otherPensionInput: 0,
  dbInput: 0,
  unusedAllowance: [],
  statePensionWeekly: null,
  statePensionFrom: null,
  lumpSumUsed: 0,
});

export const profileOf = (doc: Pick<WorkspaceDocument, "taxProfiles">, personId: Id<"person">): TaxProfile => doc.taxProfiles.find((p) => p.personId === personId) ?? EMPTY_PROFILE(personId);

/** When someone's State Pension starts: their own date, or the official timetable. Null without a birth month. */
export const statePensionStart = (p: TaxProfile): LocalDate | null => p.statePensionFrom ?? (p.birthMonth === null ? null : statePensionDate(p.birthMonth));

export interface JobEstimate {
  readonly pay: JobPay;
  /** For the year, with any bonus. */
  readonly takeHome: number;
  /** On an ordinary pay day, without the bonus. */
  readonly payDay: number;
  /** The extra that reaches the bank on the bonus pay day, or null without one. */
  readonly bonusExtra: number | null;
  /** The owner's figure for a pay day, or the amount usually seen in statements. */
  readonly actual: { readonly amount: number; readonly source: "yours" | "statements" } | null;
}

export interface PersonPay {
  readonly personId: Id<"person">;
  readonly year: PersonYear;
  readonly jobs: readonly JobEstimate[];
  readonly allowance: AllowanceCheck;
  readonly warnings: readonly string[];
}

const pounds = (n: number) => formatMoney(money(n, "GBP"));
/** Differences up to this share of the pay day aren't worth a question. */
const CLOSE = 0.03;

function jobWarnings(r: TaxRates, job: Job, pay: JobPay): string[] {
  const out: string[] = [];
  if (pay.sacrifice > 0 || job.pension.method === "sacrifice") {
    if (job.weeklyHours === null) out.push(`"${job.name}": add the weekly hours to check that salary sacrifice doesn't take pay below the minimum wage.`);
    else {
      const hours = Number(job.weeklyHours) * 52;
      const hourly = Math.floor((pay.cash - job.bonus) / hours);
      const floor = figure(r, "minimum-wage");
      if (hourly < floor) out.push(`"${job.name}": after salary sacrifice, pay is about ${pounds(hourly)} an hour. That's below the minimum wage of ${pounds(floor)}, which employers can't allow.`);
    }
  }
  const own = pay.reliefGross + pay.netPayContribution;
  if (own > Math.max(figure(r, "relief-minimum"), pay.taxablePay + pay.netPayContribution)) out.push(`"${job.name}": your own contributions are more than your pay, so not all of them get tax relief. The estimate assumes they do.`);
  return out;
}

export interface PayOptions {
  /** The stages to work out instead of each job's recorded terms for a whole year. */
  readonly stages?: readonly PayStage[];
  readonly topUp?: number;
  readonly series?: readonly SeriesView[];
}

/** Everything about one person's pay in a tax year, or a ChangeError naming what's missing. */
export function personPay(doc: WorkspaceDocument, personId: Id<"person">, start: number, options: PayOptions = {}): PersonPay {
  const rates = ratesFor(doc, start);
  if (!rates) throw new MissingFigureError(taxYearLabel(start), ["personal-allowance"]);
  const profile = profileOf(doc, personId);
  const jobs = doc.jobs.filter((j) => j.personId === personId);
  const stages = options.stages ?? jobs.map((j) => wholeYear(j));
  const pensionFrom = statePensionStart(profile);
  const older = pensionFrom !== null && pensionFrom <= taxYearDates(start).from;
  const aged = older ? stages.map((s) => ({ ...s, overStatePensionAge: true })) : stages;
  const base = { rates, region: profile.region, otherIncome: profile.otherIncome, taxAdjustment: profile.taxAdjustment, overStatePensionAge: older, topUp: options.topUp ?? 0 };
  const year = personYear({ ...base, stages: aged });
  const plain = year.jobs.some((j) => j.job.bonus > 0) ? personYear({ ...base, stages: aged.map((s) => ({ ...s, bonus: 0, bonusSacrifice: 0 })) }) : year;
  const estimates = year.jobs.map((pay, i): JobEstimate => {
    const s = options.series?.find((x) => x.seriesId !== null && x.seriesId === pay.job.seriesId && x.status === "confirmed");
    const takeHome = jobTakeHome(year, i);
    const ordinary = jobTakeHome(plain, i);
    return {
      pay,
      takeHome,
      payDay: Math.round(ordinary / PAY_DAYS[pay.job.frequency]),
      bonusExtra: pay.job.bonus > 0 ? takeHome - ordinary : null,
      actual: pay.job.ownTakeHome !== null ? { amount: pay.job.ownTakeHome, source: "yours" } : s && s.currency === "GBP" ? { amount: s.typical, source: "statements" } : null,
    };
  });
  const allowance = allowanceCheck(rates, profile.region, profile, year);
  const warnings: string[] = [];
  const note = ratesNote(rates);
  if (note) warnings.push(note);
  for (const j of year.jobs) warnings.push(...jobWarnings(rates, j.job, j));
  for (const e of estimates) {
    if (e.actual?.source === "statements" && Math.abs(e.actual.amount - e.payDay) > Math.max(500, e.payDay * CLOSE)) {
      warnings.push(`"${e.pay.job.name}": the estimate is ${pounds(e.payDay)} on a pay day, but ${pounds(e.actual.amount)} usually arrives. Check the salary, pension and tax code against a payslip, or enter your own take-home figure.`);
    }
  }
  if (jobs.length > 1) warnings.push("Income tax is worked out on all the jobs together. Each payslip depends on its own tax code, so they won't match job by job.");
  if (allowance.status === "over") warnings.push(`Pension savings are ${pounds(allowance.excess)} over the allowance. The tax charge could be about ${pounds(allowance.charge)}. Check with the scheme or an adviser before paying this much in.`);
  if (allowance.adjustedIncome > figure(rates, "taper-threshold-income") && (profile.otherPensionInput === 0 && profile.dbInput === 0)) warnings.push("Income is high enough that other pension savings matter. Add any others, including a final salary pension's input amount.");
  return { personId, year, jobs: estimates, allowance, warnings };
}

