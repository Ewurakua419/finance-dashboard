/**
 * UK tax on employment and pension income (PRD §11.3, §11.4), in pence.
 * Each adult is worked out on their own; nothing here adds people together.
 *
 *  - National Insurance and student loans are worked out pay day by pay day,
 *    so a bonus is charged in the month it's paid, as payroll does.
 *  - Income tax is worked out once on the whole tax year: this is the year's
 *    estimated bill, not what each payslip will show.
 *  - Pension contributions follow the job's own method: salary sacrifice
 *    lowers pay before tax and National Insurance; net pay lowers it before
 *    tax only; relief at source comes out of take-home pay with basic-rate
 *    relief added by the provider, and widens the tax bands.
 *
 * Left out, and said so on screen: savings interest and dividends, Marriage
 * Allowance, directors' annual National Insurance, years with 53 pay days,
 * National Insurance across linked employers, the High Income Child Benefit
 * Charge, and residence or overseas tax.
 */
import { ChangeError } from "../ledger/errors";
import type { Job, NiCategory, PayFrequency, TaxKey, TaxRegion } from "../workspace/schema";
import { figure, type TaxRates } from "./years";

export const PAY_DAYS: Record<PayFrequency, number> = { monthly: 12, "four-weekly": 13, fortnightly: 26, weekly: 52 };
const WEEKS: Record<PayFrequency, number> = { monthly: 0, "four-weekly": 4, fortnightly: 2, weekly: 1 };

/** A share of an amount; the rate is in millionths (20% = 200,000). */
export const share = (amount: number, rate: number): number => Math.round((amount * rate) / 1_000_000);
export const rateOf = (percent: string): number => Math.round(Number(percent) * 10_000);
const over = (amount: number, from: number): number => Math.max(0, amount - from);

// ── Income tax ──────────────────────────────────────────────────────────────

export interface TaxBand {
  readonly name: string;
  readonly rate: number;
  /** Income taxed at this rate. */
  readonly amount: number;
  readonly tax: number;
}

export interface IncomeTax {
  readonly allowance: number;
  readonly taxable: number;
  readonly bands: readonly TaxBand[];
  /** Pensions Tax Allowance, taken off the bill. */
  readonly reduction: number;
  readonly tax: number;
}

const UK_BANDS: readonly (readonly [string, TaxKey, TaxKey | null])[] = [
  ["Basic rate", "uk-basic-rate", "uk-basic-to"],
  ["Higher rate", "uk-higher-rate", "uk-higher-to"],
  ["Additional rate", "uk-additional-rate", null],
];
const SCOT_BANDS: readonly (readonly [string, TaxKey, TaxKey | null])[] = [
  ["Starter rate", "scot-starter-rate", "scot-starter-to"],
  ["Basic rate", "scot-basic-rate", "scot-basic-to"],
  ["Intermediate rate", "scot-intermediate-rate", "scot-intermediate-to"],
  ["Higher rate", "scot-higher-rate", "scot-higher-to"],
  ["Advanced rate", "scot-advanced-rate", "scot-advanced-to"],
  ["Top rate", "scot-top-rate", null],
];

/** The Personal Allowance at an adjusted net income: £1 less for every full £2 over the limit. */
export function personalAllowance(r: TaxRates, adjustedNetIncome: number): number {
  return Math.max(0, figure(r, "personal-allowance") - Math.floor(over(adjustedNetIncome, figure(r, "allowance-taper-from")) / 200) * 100);
}

export interface IncomeTaxInput {
  readonly region: TaxRegion;
  /** Taxable income after net pay contributions, before the allowance. */
  readonly income: number;
  /** Relief at source contributions with their basic-rate relief. */
  readonly reliefGross?: number;
  readonly overStatePensionAge?: boolean;
  /** Taxed on top at the highest rates, without changing the allowance (a pension annual allowance charge). */
  readonly topSlice?: number;
}

export function incomeTax(r: TaxRates, x: IncomeTaxInput): IncomeTax {
  const relief = x.reliefGross ?? 0;
  const allowance = personalAllowance(r, x.income - relief);
  const taxable = over(x.income, allowance) + (x.topSlice ?? 0);
  const bands: TaxBand[] = [];
  let done = 0;
  for (const [name, rateKey, toKey] of x.region === "scotland" ? SCOT_BANDS : UK_BANDS) {
    // Relief at source widens every band from the basic rate up.
    const limit = toKey === null ? Infinity : figure(r, toKey) + (name === "Starter rate" ? 0 : relief);
    const amount = Math.max(0, Math.min(taxable, limit) - done);
    const rate = figure(r, rateKey);
    if (amount > 0) bands.push({ name, rate, amount, tax: share(amount, rate) });
    done += amount;
  }
  const tax = bands.reduce((n, b) => n + b.tax, 0);
  const full = r.values.get("pensions-tax-allowance");
  const limit = r.values.get("pensions-tax-allowance-income");
  let reduction = 0;
  if (x.overStatePensionAge && full !== undefined && limit !== undefined) reduction = Math.min(tax, Math.max(0, Math.floor((full - over(x.income, limit) / 3) / 100) * 100));
  return { allowance, taxable, bands, reduction, tax: tax - reduction };
}

// ── One job ─────────────────────────────────────────────────────────────────

/** A run of pay days on the same terms: a whole year, or part of one. */
export interface PayStage {
  readonly job: Job;
  readonly annualSalary: number;
  /** Pay days in this stage, up to a whole year's. */
  readonly payDays: number;
  /** The bonus, if it's paid in this stage. */
  readonly bonus: number;
  /** More regular pay given up in this stage, in all. */
  readonly extraSacrifice?: number;
  /** More of the bonus given up. */
  readonly bonusSacrifice?: number;
  /** Past State Pension age: no employee National Insurance. */
  readonly overStatePensionAge?: boolean;
}

export const wholeYear = (job: Job, over: Partial<PayStage> = {}): PayStage => ({ job, annualSalary: job.annualSalary, payDays: PAY_DAYS[job.frequency], bonus: job.bonus, ...over });

export interface JobPay {
  readonly job: Job;
  /** Salary and bonus before anything is given up. */
  readonly gross: number;
  readonly sacrifice: number;
  readonly cash: number;
  readonly benefits: number;
  readonly netPayContribution: number;
  /** Relief at source: what leaves take-home pay, and what reaches the pension. */
  readonly reliefNet: number;
  readonly reliefGross: number;
  /** The employer's own contributions, with any matching. */
  readonly employer: number;
  /** National Insurance the employer saved and passed on. */
  readonly niShare: number;
  readonly ni: number;
  readonly employerNi: number;
  readonly studentLoan: number;
  readonly deductions: number;
  /** Everything reaching pensions. */
  readonly pensionAdded: number;
  /** Counted for income tax. */
  readonly taxablePay: number;
}

const thresholdFor = (r: TaxRates, frequency: PayFrequency, name: "primary" | "upper" | "secondary") =>
  frequency === "monthly" ? figure(r, `ni-${name}-month`) : figure(r, `ni-${name}-week`) * WEEKS[frequency];

export function employeeNi(r: TaxRates, category: NiCategory, frequency: PayFrequency, pay: number): number {
  if (category === "C") return 0;
  const from = thresholdFor(r, frequency, "primary");
  const to = thresholdFor(r, frequency, "upper");
  return share(over(Math.min(pay, to), from), figure(r, category === "J" ? "ni-deferment-rate" : "ni-main-rate")) + share(over(pay, to), figure(r, "ni-upper-rate"));
}

export function employerNi(r: TaxRates, category: NiCategory, frequency: PayFrequency, pay: number): number {
  return share(over(pay, thresholdFor(r, frequency, category === "H" || category === "M" ? "upper" : "secondary")), figure(r, "ni-employer-rate"));
}

/** Student loan repayments are rounded down to whole pounds each pay day. */
function studentLoan(r: TaxRates, job: Job, pay: number): number {
  const due = (key: TaxKey, rate: TaxKey) => Math.floor((over(pay, Math.floor(figure(r, key) / PAY_DAYS[job.frequency])) * figure(r, rate)) / 1_000_000 / 100) * 100;
  return (job.studentPlan === null ? 0 : due(`student-${job.studentPlan}`, "student-rate")) + (job.postgraduateLoan ? due("student-postgraduate", "postgraduate-rate") : 0);
}

interface PayDay {
  readonly pay: number;
  readonly bonus: number;
  readonly sacrifice: number;
  readonly contribution: number;
  readonly employer: number;
}

/** A total shared over equal days, in whole pennies that add up exactly. */
const dayShare = (total: number, day: number, days: number): number => Math.round((total * (day + 1)) / days) - Math.round((total * day) / days);

/** One stage of one job, pay day by pay day. */
export function jobPay(r: TaxRates, s: PayStage): JobPay {
  const { job } = s;
  const p = job.pension;
  const n = PAY_DAYS[job.frequency];
  const days = Math.max(0, Math.min(n, s.payDays));
  const category: NiCategory = s.overStatePensionAge ? "C" : job.niCategory;
  const qualifying = p.pensionable === "qualifying" ? { from: Math.round(figure(r, "qualifying-from") / n), to: Math.round(figure(r, "qualifying-to") / n) } : null;
  // A bonus is paid with the stage's last pay day, or on its own when there are none.
  const payDays = Array.from({ length: s.bonus > 0 ? Math.max(1, days) : days }, (_, i): PayDay => {
    const pay = days === 0 ? 0 : dayShare(s.annualSalary, i, n);
    const extra = days === 0 ? 0 : dayShare(s.extraSacrifice ?? 0, i, days);
    const bonus = i === Math.max(1, days) - 1 ? s.bonus : 0;
    const pensionable = qualifying ? over(Math.min(pay + bonus, qualifying.to), qualifying.from) : p.pensionable === "salary-bonus" ? pay + bonus : pay;
    const none = p.method === "none";
    const contribution = none ? 0 : share(pensionable, rateOf(p.employeePercent)) + share(bonus, rateOf(p.bonusPercent));
    const base = none ? 0 : share(pensionable, rateOf(p.employerPercent));
    const match = p.matchUpTo === null || none ? 0 : Math.min(extra, over(share(pensionable, rateOf(p.matchUpTo)), base));
    const sacrifice = extra + (bonus > 0 ? (s.bonusSacrifice ?? 0) : 0) + (p.method === "sacrifice" ? contribution : 0);
    if (sacrifice > pay + bonus) throw new ChangeError(`That's more than "${job.name}" pays on one pay day.`);
    return { pay, bonus, sacrifice, contribution: p.method === "sacrifice" ? 0 : contribution, employer: base + match };
  });
  const total = (f: (d: PayDay) => number) => payDays.reduce((sum, d) => sum + f(d), 0);
  const sacrifice = total((d) => d.sacrifice);
  // From April 2029 only the first part of a year's pension sacrifice is free of National Insurance.
  const limit = r.values.get("sacrifice-ni-limit");
  const charged = limit === undefined || sacrifice === 0 ? 0 : over(sacrifice, limit) / sacrifice;
  const niPay = (d: PayDay) => d.pay + d.bonus - d.sacrifice + Math.round(d.sacrifice * charged);
  const employer = total((d) => employerNi(r, category === "C" ? "C" : job.niCategory, job.frequency, niPay(d)));
  const saved = total((d) => employerNi(r, job.niCategory, job.frequency, d.pay + d.bonus)) - employer;
  const contribution = total((d) => d.contribution);
  const reliefGross = p.method === "relief-at-source" ? contribution : 0;
  const reliefNet = reliefGross - share(reliefGross, figure(r, "uk-basic-rate"));
  const netPayContribution = p.method === "net-pay" ? contribution : 0;
  const gross = total((d) => d.pay + d.bonus);
  const cash = gross - sacrifice;
  const part = days / n;
  const benefits = Math.round(job.benefits * part);
  const niShare = share(saved, rateOf(p.niSharePercent));
  const employerPays = total((d) => d.employer);
  return {
    job,
    gross,
    sacrifice,
    cash,
    benefits,
    netPayContribution,
    reliefNet,
    reliefGross,
    employer: employerPays,
    niShare,
    ni: total((d) => employeeNi(r, category, job.frequency, niPay(d))),
    employerNi: employer,
    studentLoan: total((d) => studentLoan(r, job, niPay(d))),
    deductions: Math.round(job.deductions * part),
    pensionAdded: sacrifice + employerPays + niShare + netPayContribution + reliefGross,
    taxablePay: cash - netPayContribution + benefits,
  };
}

// ── One person's tax year ───────────────────────────────────────────────────

export interface PersonYearInput {
  readonly rates: TaxRates;
  readonly region: TaxRegion;
  readonly stages: readonly PayStage[];
  /** Other taxable income, including pensions being paid. */
  readonly otherIncome: number;
  readonly taxAdjustment: number;
  readonly overStatePensionAge?: boolean;
  /** Paid from take-home pay into another pension, with the basic-rate relief added. */
  readonly topUp?: number;
}

export interface PersonYear {
  readonly rates: TaxRates;
  readonly jobs: readonly JobPay[];
  readonly otherIncome: number;
  /** Everything taxable, before relief at source and the allowance. */
  readonly income: number;
  readonly adjustedNetIncome: number;
  /** All relief at source contributions, with their relief. */
  readonly reliefGross: number;
  readonly incomeTax: IncomeTax;
  /** Income tax on pay alone; the rest is due on other income. */
  readonly payTax: number;
  readonly otherTax: number;
  readonly taxAdjustment: number;
  readonly ni: number;
  readonly studentLoan: number;
  readonly pensionAdded: number;
  /** From all jobs, after tax, National Insurance, loans, pension contributions and other deductions. */
  readonly takeHome: number;
}

const sum = <T>(items: readonly T[], f: (x: T) => number) => items.reduce((n, x) => n + f(x), 0);

export function personYear(x: PersonYearInput): PersonYear {
  const { rates, region } = x;
  const jobs = x.stages.map((s) => jobPay(rates, s));
  const fromPay = sum(jobs, (j) => j.taxablePay);
  const topUp = x.topUp ?? 0;
  const reliefGross = sum(jobs, (j) => j.reliefGross) + topUp;
  const older = x.overStatePensionAge ?? false;
  const income = fromPay + x.otherIncome;
  const all = incomeTax(rates, { region, income, reliefGross, overStatePensionAge: older });
  const payTax = x.otherIncome === 0 ? all.tax : incomeTax(rates, { region, income: fromPay, reliefGross, overStatePensionAge: older }).tax;
  const ni = sum(jobs, (j) => j.ni);
  const loan = sum(jobs, (j) => j.studentLoan);
  return {
    rates,
    jobs,
    otherIncome: x.otherIncome,
    income,
    adjustedNetIncome: income - reliefGross,
    reliefGross,
    incomeTax: all,
    payTax,
    otherTax: all.tax - payTax,
    taxAdjustment: x.taxAdjustment,
    ni,
    studentLoan: loan,
    pensionAdded: sum(jobs, (j) => j.pensionAdded) + topUp,
    takeHome: sum(jobs, (j) => j.cash - j.netPayContribution - j.reliefNet - j.deductions) - (topUp - share(topUp, figure(rates, "uk-basic-rate"))) - payTax - ni - loan,
  };
}

/** One job's part of the take-home: income tax is shared between jobs by taxable pay. A top-up isn't part of any job. */
export function jobTakeHome(y: PersonYear, index: number): number {
  const j = y.jobs[index] as JobPay;
  const all = sum(y.jobs, (k) => k.taxablePay);
  const tax = all === 0 ? 0 : Math.round((y.payTax * j.taxablePay) / all);
  return j.cash - j.netPayContribution - j.reliefNet - j.deductions - tax - j.ni - j.studentLoan;
}
