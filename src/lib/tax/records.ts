/**
 * Jobs, tax details, pension incomes and pension pots (PRD §11.3, §11.4,
 * §11.7): what the owner enters, checked in plain words. Values and balances
 * stay in Assets & debts; statements are never changed from here.
 */
import { isLocalDate, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { isCurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import {
  MAX_JOBS,
  MAX_PENSION_INCOMES,
  MAX_UNUSED_YEARS,
  PERCENT_TEXT,
  type InflationChoice,
  type Job,
  type JobPension,
  type NiCategory,
  type PayFrequency,
  type PensionablePay,
  type PensionIncome,
  type PensionIncomeKind,
  type PensionMethod,
  type PensionPot,
  type StudentPlan,
  type TaxProfile,
  type TaxRegion,
  type WorkspaceDocument,
} from "../workspace/schema";

export const PAY_FREQUENCY_LABELS: Record<PayFrequency, string> = { monthly: "Every month", "four-weekly": "Every 4 weeks", fortnightly: "Every 2 weeks", weekly: "Every week" };
export const NI_CATEGORY_LABELS: Record<NiCategory, string> = { A: "A (most employees)", C: "C (over State Pension age)", H: "H (apprentice under 25)", J: "J (already pays enough in another job)", M: "M (under 21)" };
export const STUDENT_PLAN_LABELS: Record<StudentPlan, string> = { "1": "Plan 1", "2": "Plan 2", "4": "Plan 4 (Scotland)", "5": "Plan 5" };
export const PENSION_METHOD_LABELS: Record<PensionMethod, string> = {
  none: "No workplace pension",
  sacrifice: "Salary sacrifice",
  "net-pay": "Taken before tax (net pay)",
  "relief-at-source": "Taken after tax (relief at source)",
};
export const PENSION_METHOD_HELP: Record<PensionMethod, string> = {
  none: "",
  sacrifice: "You give up part of your salary and your employer pays it into your pension. You save income tax and National Insurance.",
  "net-pay": "Your contribution is taken before income tax, but National Insurance is still charged on it.",
  "relief-at-source": "Your contribution is taken after tax. Your provider adds basic-rate relief, and you claim any higher-rate relief yourself.",
};
export const PENSIONABLE_LABELS: Record<PensionablePay, string> = { salary: "Salary only", "salary-bonus": "Salary and bonus", qualifying: "Qualifying earnings (the band set by law)" };
export const REGION_LABELS: Record<TaxRegion, string> = { ruk: "England, Wales or Northern Ireland", scotland: "Scotland" };
export const PENSION_INCOME_LABELS: Record<PensionIncomeKind, string> = { "defined-benefit": "Final salary or career average pension", annuity: "Annuity", overseas: "Overseas pension", other: "Other pension income" };

const iso = (now: Date) => now.toISOString();
const LONG_NUMBER = /\d{6,}/;

function text(value: string, what: string, max = 80, allowEmpty = false): string {
  const t = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!allowEmpty && t === "") throw new ChangeError(`Enter ${what}.`);
  if ([...t].length > max) throw new ChangeError(`Keep ${what} to ${max} characters.`);
  if (LONG_NUMBER.test(t)) throw new ChangeError(`Don't put account, National Insurance or phone numbers in ${what}.`);
  return t;
}

function amount(value: number, what: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new ChangeError(`Enter ${what} as an amount that isn't negative.`);
  return value;
}

/** A share from 0 to 100; blank means 0. */
function sharePercent(value: string, what: string): string {
  const v = value.trim().replace(/\s*%$/, "") || "0";
  if (!PERCENT_TEXT.test(v) || Number(v) > 100) throw new ChangeError(`Enter ${what} as a percentage from 0 to 100.`);
  return v;
}

function optionalDate(value: LocalDate | null, what: string): LocalDate | null {
  if (value !== null && !isLocalDate(value)) throw new ChangeError(`Enter ${what} as a date, or leave it blank.`);
  return value;
}

const person = (doc: WorkspaceDocument, id: Id<"person">) => {
  if (!doc.persons.some((p) => p.id === id)) throw new ChangeError("Choose whose it is. Add people in Accounts first.");
  return id;
};

function pensionAsset(doc: WorkspaceDocument, id: Id<"asset"> | null): Id<"asset"> | null {
  if (id !== null && doc.assets.find((a) => a.id === id)?.type !== "pension") throw new ChangeError("That pension is no longer in Assets & debts.");
  return id;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export type JobInput = Omit<Job, "id" | "createdAt" | "updatedAt">;

function checkPension(doc: WorkspaceDocument, p: JobPension): JobPension {
  if (p.method === "none") return { method: "none", employeePercent: "0", employerPercent: "0", matchUpTo: null, bonusPercent: "0", pensionable: "salary", niSharePercent: "0", assetId: null };
  const employerPercent = sharePercent(p.employerPercent, "the employer's contribution");
  const matchUpTo = p.matchUpTo === null || p.matchUpTo.trim() === "" ? null : sharePercent(p.matchUpTo, "the most the employer pays");
  if (matchUpTo !== null && Number(matchUpTo) < Number(employerPercent)) throw new ChangeError("The most the employer pays can't be less than what it pays now.");
  return {
    method: p.method,
    employeePercent: sharePercent(p.employeePercent, "your contribution"),
    employerPercent,
    matchUpTo,
    bonusPercent: sharePercent(p.bonusPercent, "the share of your bonus"),
    pensionable: p.pensionable,
    niSharePercent: sharePercent(p.niSharePercent, "the National Insurance your employer passes on"),
    assetId: pensionAsset(doc, p.assetId),
  };
}

function checkJob(doc: WorkspaceDocument, input: JobInput, self: Id<"job"> | null): JobInput {
  const name = text(input.name, "a name for the job");
  if (doc.jobs.some((j) => j.id !== self && j.personId === input.personId && j.name.toLowerCase() === name.toLowerCase())) throw new ChangeError(`There is already a job called "${name}".`);
  const bonus = amount(input.bonus, "the bonus");
  if (bonus > 0 && (input.bonusMonth === null || !Number.isInteger(input.bonusMonth) || input.bonusMonth < 1 || input.bonusMonth > 12)) throw new ChangeError("Choose the month the bonus is paid.");
  const hours = input.weeklyHours?.trim() || null;
  if (hours !== null && (!/^\d{1,3}(\.\d{1,2})?$/.test(hours) || Number(hours) === 0 || Number(hours) > 168)) throw new ChangeError("Enter the hours you work in a week, like 37.5.");
  if (input.seriesId !== null) {
    const s = doc.recurring.find((r) => r.id === input.seriesId);
    if (!s || s.direction !== "in" || s.state !== "confirmed") throw new ChangeError("That regular income is no longer confirmed.");
    const other = doc.jobs.find((j) => j.id !== self && j.seriesId === input.seriesId);
    if (other) throw new ChangeError(`"${s.name}" is already linked to "${other.name}".`);
  }
  return {
    personId: person(doc, input.personId),
    name,
    annualSalary: amount(input.annualSalary, "the yearly salary"),
    frequency: input.frequency,
    bonus,
    bonusMonth: bonus > 0 ? input.bonusMonth : null,
    niCategory: input.niCategory,
    studentPlan: input.studentPlan,
    postgraduateLoan: input.postgraduateLoan,
    weeklyHours: hours === null ? null : String(Number(hours)),
    benefits: amount(input.benefits, "the taxable benefits"),
    deductions: amount(input.deductions, "the other deductions"),
    pension: checkPension(doc, input.pension),
    ownTakeHome: input.ownTakeHome === null ? null : amount(input.ownTakeHome, "your take-home pay"),
    seriesId: input.seriesId,
    deadline: optionalDate(input.deadline, "the employer's deadline"),
    note: text(input.note, "the note", 200, true),
  };
}

export function addJob(doc: WorkspaceDocument, input: JobInput, now: Date = new Date()): { doc: WorkspaceDocument; job: Job } {
  if (doc.jobs.length >= MAX_JOBS) throw new ChangeError(`Up to ${MAX_JOBS} jobs.`);
  const job: Job = { id: newId("job"), ...checkJob(doc, input, null), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, jobs: [...doc.jobs, job] }, "pay.saved", "A job added.", now), job };
}

export function updateJob(doc: WorkspaceDocument, id: Id<"job">, input: JobInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.jobs.some((j) => j.id === id)) throw new ChangeError("That job has been removed.");
  const clean = checkJob(doc, input, id);
  return appendAudit({ ...doc, jobs: doc.jobs.map((j) => (j.id === id ? { ...j, ...clean, updatedAt: iso(now) } : j)) }, "pay.saved", "A job changed.", now);
}

/** Saved scenarios that change this job stay, and say it has been removed. */
export function removeJob(doc: WorkspaceDocument, id: Id<"job">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.jobs.some((j) => j.id === id)) throw new ChangeError("That job has been removed.");
  return appendAudit({ ...doc, jobs: doc.jobs.filter((j) => j.id !== id) }, "pay.removed", "A job removed.", now);
}

// ── Tax details ─────────────────────────────────────────────────────────────

export function saveTaxProfile(doc: WorkspaceDocument, input: TaxProfile, now: Date = new Date()): WorkspaceDocument {
  person(doc, input.personId);
  if (input.birthMonth !== null && !/^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(input.birthMonth)) throw new ChangeError("Enter the month and year of birth, or leave it blank.");
  if (input.birthMonth !== null && input.birthMonth > iso(now).slice(0, 7)) throw new ChangeError("The month of birth is in the future.");
  if (!Number.isSafeInteger(input.taxAdjustment)) throw new ChangeError("Enter the tax correction as an amount.");
  const unused = input.unusedAllowance.filter((u) => u.amount > 0);
  if (unused.length > MAX_UNUSED_YEARS) throw new ChangeError(`Unused allowance can come from the last ${MAX_UNUSED_YEARS} tax years only.`);
  const profile: TaxProfile = {
    personId: input.personId,
    region: input.region,
    birthMonth: input.birthMonth,
    otherIncome: amount(input.otherIncome, "the other taxable income"),
    taxAdjustment: input.taxAdjustment,
    flexibleAccess: input.flexibleAccess,
    otherPensionInput: amount(input.otherPensionInput, "what goes into other pensions"),
    dbInput: amount(input.dbInput, "the pension input amount"),
    unusedAllowance: unused.map((u) => ({ year: u.year, amount: amount(u.amount, "the unused allowance") })).sort((a, b) => (a.year < b.year ? -1 : 1)),
    statePensionWeekly: input.statePensionWeekly === null ? null : amount(input.statePensionWeekly, "the State Pension"),
    statePensionFrom: optionalDate(input.statePensionFrom, "the State Pension date"),
    lumpSumUsed: amount(input.lumpSumUsed, "the tax-free lump sums already taken"),
  };
  const others = doc.taxProfiles.filter((p) => p.personId !== input.personId);
  return appendAudit({ ...doc, taxProfiles: [...others, profile] }, "pay.saved", "Tax details changed.", now);
}

// ── Pensions that pay an income ─────────────────────────────────────────────

export type PensionIncomeInput = Omit<PensionIncome, "id" | "createdAt" | "updatedAt">;

function checkPensionIncome(doc: WorkspaceDocument, input: PensionIncomeInput, self: Id<"pensionIncome"> | null): PensionIncomeInput {
  if (!isCurrencyCode(input.currency)) throw new ChangeError("Choose the currency.");
  if (!isLocalDate(input.from)) throw new ChangeError("Enter the date it starts.");
  if (!isLocalDate(input.priceDate)) throw new ChangeError("Enter the date of the figure.");
  if (input.until !== null && (!isLocalDate(input.until) || input.until < input.from)) throw new ChangeError("The end date can't be before the start.");
  const annualAmount = amount(input.annualAmount, "the yearly amount");
  const lumpSum = amount(input.lumpSum, "the lump sum");
  if (annualAmount === 0 && lumpSum === 0) throw new ChangeError("Enter what it pays each year, a lump sum, or both.");
  const assetId = pensionAsset(doc, input.assetId);
  if (assetId !== null) {
    const other = doc.pensionIncomes.find((p) => p.id !== self && p.assetId === assetId);
    if (other) throw new ChangeError(`That pension is already linked to "${other.name}".`);
  }
  let inflation: InflationChoice = { mode: input.priceBasis === "quoted" ? "none" : input.inflation.mode, rate: null };
  if (inflation.mode === "own") {
    const rate = (input.inflation.rate ?? "").trim().replace(/\s*%$/, "");
    if (!PERCENT_TEXT.test(rate)) throw new ChangeError("Enter how much it rises each year, like 2.5.");
    inflation = { mode: "own", rate };
  }
  return {
    personId: person(doc, input.personId),
    kind: input.kind,
    name: text(input.name, "a name for the pension"),
    currency: input.currency,
    annualAmount,
    lumpSum,
    priceBasis: input.priceBasis,
    priceDate: input.priceDate,
    inflation,
    from: input.from,
    until: input.until,
    taxable: input.taxable,
    survivorPercent: sharePercent(input.survivorPercent, "the share that carries on to a partner"),
    assetId,
    note: text(input.note, "the note", 200, true),
  };
}

/** A linked pension stops being a pot: the same money is never counted as both. */
const withoutPot = (doc: WorkspaceDocument, assetId: Id<"asset"> | null) => doc.pensionPots.filter((p) => p.assetId !== assetId);

export function addPensionIncome(doc: WorkspaceDocument, input: PensionIncomeInput, now: Date = new Date()): { doc: WorkspaceDocument; income: PensionIncome } {
  if (doc.pensionIncomes.length >= MAX_PENSION_INCOMES) throw new ChangeError(`Up to ${MAX_PENSION_INCOMES} pension incomes.`);
  const income: PensionIncome = { id: newId("pensionIncome"), ...checkPensionIncome(doc, input, null), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, pensionIncomes: [...doc.pensionIncomes, income], pensionPots: withoutPot(doc, income.assetId) }, "pay.saved", "A pension income added.", now), income };
}

export function updatePensionIncome(doc: WorkspaceDocument, id: Id<"pensionIncome">, input: PensionIncomeInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.pensionIncomes.some((p) => p.id === id)) throw new ChangeError("That pension income has been removed.");
  const clean = checkPensionIncome(doc, input, id);
  return appendAudit({ ...doc, pensionIncomes: doc.pensionIncomes.map((p) => (p.id === id ? { ...p, ...clean, updatedAt: iso(now) } : p)), pensionPots: withoutPot(doc, clean.assetId) }, "pay.saved", "A pension income changed.", now);
}

export function removePensionIncome(doc: WorkspaceDocument, id: Id<"pensionIncome">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.pensionIncomes.some((p) => p.id === id)) throw new ChangeError("That pension income has been removed.");
  return appendAudit({ ...doc, pensionIncomes: doc.pensionIncomes.filter((p) => p.id !== id) }, "pay.removed", "A pension income removed.", now);
}

// ── Pension pots ────────────────────────────────────────────────────────────

export function savePensionPot(doc: WorkspaceDocument, input: PensionPot, now: Date = new Date()): WorkspaceDocument {
  const asset = doc.assets.find((a) => a.id === input.assetId && a.type === "pension");
  if (!asset) throw new ChangeError("That pension is no longer in Assets & debts.");
  const paid = doc.pensionIncomes.find((p) => p.assetId === input.assetId);
  if (paid) throw new ChangeError(`"${asset.nickname}" is counted as the income "${paid.name}". Unlink it there first, so it isn't counted twice.`);
  const pot: PensionPot = { assetId: input.assetId, personId: person(doc, input.personId), accessDate: optionalDate(input.accessDate, "the first date you can use it"), taxFreePercent: sharePercent(input.taxFreePercent, "the tax-free share") };
  return appendAudit({ ...doc, pensionPots: [...doc.pensionPots.filter((p) => p.assetId !== pot.assetId), pot] }, "pay.saved", "A pension pot's details changed.", now);
}
