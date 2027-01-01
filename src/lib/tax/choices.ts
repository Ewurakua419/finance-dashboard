/**
 * Where should more money go (PRD §11.4)? The same gross pay, used five ways:
 * taken as pay and kept, given up for pension, paid into another pension,
 * paid off a mortgage or loan, or invested. Each is worked out from the
 * person's own tax, pay day by pay day, so what it costs in take-home pay is
 * the same kind of figure throughout.
 *
 * Nothing here says which is best: pensions are locked away, returns are the
 * owner's assumptions, and later tax is unknown. Tax rules stay as they are
 * in the chosen year for the whole period, which is stated on screen.
 */
import { addDays, addMonths, type LocalDate } from "../dates";
import { earlyRepaymentCharges, effectiveValuations, schedule } from "../holdings";
import type { Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { formatMoney, money } from "../money";
import { futureValue } from "../planning/projection";
import { PERCENT_TEXT, RETURN_TEXT, type Job, type ScenarioChange, type TaxProfile, type WorkspaceDocument } from "../workspace/schema";
import type { AllowanceCheck } from "./allowance";
import { share, wholeYear } from "./engine";
import { personPay, profileOf, type PersonPay } from "./pay";
import { figure, normalAccessDate } from "./years";

export type ChoiceKey = "cash" | "sacrifice" | "top-up" | "debt" | "invest";
export const CHOICE_LABELS: Record<ChoiceKey, string> = {
  cash: "Take it as pay and keep it in cash",
  sacrifice: "Give it up for your workplace pension",
  "top-up": "Take it as pay and put it in another pension",
  debt: "Take it as pay and pay more off a mortgage or loan",
  invest: "Take it as pay and invest it",
};

export interface ChoiceInput {
  readonly jobId: Id<"job">;
  /** Gross pay, in pence: part of every month's pay, part of the yearly bonus, or both. */
  readonly monthly: number;
  readonly bonus: number;
  /** Every year until the end, or for the first year only. */
  readonly everyYear: boolean;
  readonly years: number;
  readonly cashReturn: string;
  readonly investmentReturn: string;
  readonly pensionReturn: string;
  /** The tax rate expected on pension money when it's taken out. */
  readonly laterTax: string;
  readonly debtId: Id<"liability"> | null;
  /** The tax year whose rules are used. */
  readonly taxYear: number;
}

export interface Choice {
  readonly key: ChoiceKey;
  /** A year. Negative: take-home pay falls. */
  readonly takeHomeChange: number;
  /** Income tax and National Insurance a year less than taking it as pay. */
  readonly taxSaved: number;
  /** Reaching a pension each year. */
  readonly pensionAdded: number;
  /** Of which from the employer or passed-on National Insurance. */
  readonly employerAdded: number;
  /** At the end: money that can be used then, debt no longer owed, and the pension after the tax expected later. */
  readonly accessible: number;
  readonly debtCleared: number;
  readonly pension: number;
  readonly pensionAfterTax: number;
  readonly total: number;
  /** The total if every return is 2 points lower or higher. */
  readonly low: number;
  readonly high: number;
  readonly allowance: AllowanceCheck | null;
  readonly notes: readonly string[];
}

export interface ChoiceComparison {
  readonly job: Job;
  /** Gross pay used each year. */
  readonly gross: number;
  /** What it's worth as take-home pay, and the part of that in each month's pay. */
  readonly net: number;
  readonly netMonthly: number;
  readonly pay: PersonPay;
  /** When the pension can be used, or null when the month of birth isn't known. */
  readonly accessFrom: LocalDate | null;
  readonly choices: readonly Choice[];
  /** Options left out, and why. */
  readonly leftOut: readonly string[];
  readonly notes: readonly string[];
}

const SENSITIVITY = 2;
const pounds = (n: number) => formatMoney(money(n, "GBP"));

function percentOf(value: string, what: string, pattern = RETURN_TEXT): string {
  const v = value.trim().replace(/\s*%$/, "").replace("−", "-");
  if (!pattern.test(v) || Number(v) <= -100 || (pattern === PERCENT_TEXT && Number(v) > 100)) throw new ChangeError(`Enter ${what} as a percentage such as 4 or 2.5.`);
  return v;
}

/** Payments each month, and one at the start of each year, grown to the end. */
function grown(monthly: number, yearly: number, input: ChoiceInput, annualReturn: string): number {
  const end = input.years * 12;
  const paying = input.everyYear ? end : 12;
  let total = futureValue(futureValue(0, monthly, annualReturn, paying), 0, annualReturn, end - paying);
  for (let m = 0; m < paying; m += 12) total += futureValue(yearly, 0, annualReturn, end - m);
  return Math.round(total);
}

const shifted = (r: string, by: number) => String(Math.max(-99, Number((Number(r) + by).toFixed(4))));

/** When this job's pension pot can first be used. */
export function accessDateFor(doc: WorkspaceDocument, profile: TaxProfile, assetId: Id<"asset"> | null): LocalDate | null {
  const own = doc.pensionPots.find((p) => p.assetId === assetId)?.accessDate ?? null;
  return own ?? (profile.birthMonth === null ? null : normalAccessDate(profile.birthMonth));
}

export function compareChoices(doc: WorkspaceDocument, raw: ChoiceInput, today: LocalDate): ChoiceComparison {
  const job = doc.jobs.find((j) => j.id === raw.jobId);
  if (!job) throw new ChangeError("Choose the job the money comes from.");
  const input: ChoiceInput = {
    ...raw,
    cashReturn: percentOf(raw.cashReturn, "the interest on cash"),
    investmentReturn: percentOf(raw.investmentReturn, "the return on investments"),
    pensionReturn: percentOf(raw.pensionReturn, "the return on the pension"),
    laterTax: percentOf(raw.laterTax, "the tax on your pension later", PERCENT_TEXT),
  };
  if (!Number.isSafeInteger(input.monthly) || !Number.isSafeInteger(input.bonus) || input.monthly < 0 || input.bonus < 0 || input.monthly + input.bonus === 0) throw new ChangeError("Enter an amount of gross pay each month, from the bonus, or both.");
  if (!Number.isInteger(input.years) || input.years < 1 || input.years > 50) throw new ChangeError("Look ahead between 1 and 50 years.");
  if (input.bonus > job.bonus) throw new ChangeError(`"${job.name}" has a bonus of ${pounds(job.bonus)}. Enter that much or less.`);
  if (input.monthly * 12 > job.annualSalary) throw new ChangeError(`That's more than "${job.name}" pays.`);

  const profile = profileOf(doc, job.personId);
  const jobs = doc.jobs.filter((j) => j.personId === job.personId);
  const base = personPay(doc, job.personId, input.taxYear);
  const given = personPay(doc, job.personId, input.taxYear, { stages: jobs.map((j) => (j.id === job.id ? wholeYear(j, { extraSacrifice: input.monthly * 12, bonusSacrifice: input.bonus }) : wholeYear(j))) });
  const monthlyOnly = input.monthly === 0 ? base : input.bonus === 0 ? given : personPay(doc, job.personId, input.taxYear, { stages: jobs.map((j) => (j.id === job.id ? wholeYear(j, { extraSacrifice: input.monthly * 12 }) : wholeYear(j))) });
  const gross = input.monthly * 12 + input.bonus;
  const net = base.year.takeHome - given.year.takeHome;
  const netMonthly = (base.year.takeHome - monthlyOnly.year.takeHome) / 12;
  const netBonus = net - netMonthly * 12;
  const accessFrom = accessDateFor(doc, profile, job.pension.assetId);
  const end = addMonths(today, input.years * 12);
  const lockNote = accessFrom === null ? "Add your month of birth to see when the pension can be used." : accessFrom > end ? "You can't use the pension within this time." : null;
  const taxLater = Number(input.laterTax) / 100;
  const taxFree = Number(doc.pensionPots.find((p) => p.assetId === job.pension.assetId)?.taxFreePercent ?? "25") / 100;
  const afterTax = (pot: number) => Math.round(pot * (taxFree + (1 - taxFree) * (1 - taxLater)));
  const choices: Choice[] = [];
  const leftOut: string[] = [];

  const option = (key: ChoiceKey, x: { takeHomeChange?: number; taxSaved?: number; pensionMonthly?: number; pensionYearly?: number; employerAdded?: number; cashYearly?: number; ownReturn?: "cash" | "invest"; debtCleared?: number; cash?: number; allowance?: AllowanceCheck | null; notes?: string[] }): void => {
    const value = (by: number) => {
      const pension = grown(x.pensionMonthly ?? 0, x.pensionYearly ?? 0, input, shifted(input.pensionReturn, by));
      const own = x.ownReturn ? grown(netMonthly, netBonus, input, shifted(x.ownReturn === "cash" ? input.cashReturn : input.investmentReturn, by)) : 0;
      const extra = x.cashYearly ? grown(0, x.cashYearly, input, shifted(input.cashReturn, by)) : 0;
      const accessible = own + extra + (x.cash ?? 0);
      return { pension, accessible, total: accessible + (x.debtCleared ?? 0) + afterTax(pension) };
    };
    const mid = value(0);
    choices.push({
      key,
      takeHomeChange: x.takeHomeChange ?? 0,
      taxSaved: x.taxSaved ?? 0,
      pensionAdded: Math.round((x.pensionMonthly ?? 0) * 12 + (x.pensionYearly ?? 0)),
      employerAdded: x.employerAdded ?? 0,
      accessible: mid.accessible,
      debtCleared: x.debtCleared ?? 0,
      pension: mid.pension,
      pensionAfterTax: afterTax(mid.pension),
      total: mid.total,
      low: value(-SENSITIVITY).total,
      high: value(SENSITIVITY).total,
      allowance: x.allowance ?? null,
      notes: x.notes ?? [],
    });
  };

  option("cash", { ownReturn: "cash" });

  const added = given.year.pensionAdded - base.year.pensionAdded;
  const addedMonthly = (monthlyOnly.year.pensionAdded - base.year.pensionAdded) / 12;
  option("sacrifice", {
    takeHomeChange: -net,
    taxSaved: base.year.payTax + base.year.ni - given.year.payTax - given.year.ni,
    pensionMonthly: addedMonthly,
    pensionYearly: added - addedMonthly * 12,
    employerAdded: added - gross,
    allowance: given.allowance,
    notes: [...given.warnings.filter((w) => !base.warnings.includes(w)), ...(job.deadline ? [job.deadline < today ? "Your employer's date for changing contributions has passed. Ask when the next one is." : "Check your employer's deadline for changing contributions."] : []), ...(lockNote ? [lockNote] : [])],
  });

  // Another pension with relief at source: the provider adds basic-rate relief, and any higher-rate relief comes back as less tax.
  const r = base.year.rates;
  const basic = figure(r, "uk-basic-rate");
  const potGross = Math.round(net / (1 - basic / 1_000_000));
  const topUp = personPay(doc, job.personId, input.taxYear, { topUp: potGross });
  const back = base.year.payTax - topUp.year.payTax;
  const topUpAllowance = topUp.allowance;
  const earnings = base.year.jobs.reduce((n, j) => n + j.taxablePay, 0);
  option("top-up", {
    takeHomeChange: -net,
    taxSaved: share(potGross, basic) + back,
    pensionMonthly: netMonthly / (1 - basic / 1_000_000),
    pensionYearly: netBonus / (1 - basic / 1_000_000),
    cashYearly: back,
    allowance: topUpAllowance,
    notes: [
      ...(back > 0 ? [`You'd claim ${pounds(back)} a year back from HMRC. It's counted as cash.`] : []),
      ...(topUpAllowance.status === "over" ? [`This goes ${pounds(topUpAllowance.excess)} over your allowance. The tax charge could be about ${pounds(topUpAllowance.charge)}, which isn't taken off here.`] : []),
      ...(topUp.year.reliefGross > Math.max(earnings, figure(r, "relief-minimum")) ? ["This is more than your pay, so not all of it gets tax relief."] : []),
      ...(lockNote ? [lockNote] : []),
    ],
  });

  const debt = input.debtId === null ? null : doc.liabilities.find((l) => l.id === input.debtId);
  if (!debt || !debt.terms || debt.status !== "active") leftOut.push(input.debtId === null ? "Choose a mortgage or loan to compare paying it off." : "That mortgage or loan is closed, or its terms aren't entered.");
  else if (debt.currency !== "GBP") leftOut.push(`"${debt.nickname}" isn't in pounds, so it isn't compared here.`);
  else {
    const observations = effectiveValuations(doc, debt.id);
    const until = addMonths(today, 600);
    const tomorrow = addDays(today, 1);
    const paying = input.everyYear ? input.years : 1;
    const lumps = Array.from({ length: paying }, (_, y) => ({ date: addMonths(tomorrow, y * 12), amount: Math.round(netBonus) })).filter((l) => l.amount > 0);
    const monthly = Math.round(netMonthly);
    const extras = input.everyYear || monthly === 0 ? [] : Array.from({ length: 12 }, (_, m) => ({ date: addMonths(tomorrow, m), amount: monthly }));
    const plain = schedule(debt, observations, { today, until });
    const faster = schedule(debt, observations, { today, until, ...(input.everyYear && monthly > 0 ? { extraMonthly: { from: tomorrow, amount: monthly } } : {}), lumpSums: [...lumps, ...extras] });
    const stops = [plain, faster].some((s) => s.anchor === null || (s.stoppedReason !== null && (s.rows.at(-1)?.date ?? today) < end));
    if (stops) leftOut.push(`"${debt.nickname}" can't be followed for ${input.years} years: ${plain.stoppedReason ?? faster.stoppedReason ?? "it has no balance recorded."}`);
    else {
      const spent = (s: typeof plain) => s.rows.filter((x) => x.date > today && x.date <= end).reduce((n, x) => n + x.payment + x.overpayment + x.feesPaid, 0);
      const owed = (s: typeof plain) => s.rows.filter((x) => x.date <= end).at(-1)?.closing ?? s.anchor?.amount ?? 0;
      const charges = earlyRepaymentCharges(debt, faster, today).dated.filter((c) => c.date <= end).reduce((n, c) => n + c.amount, 0);
      const available = grown(netMonthly, netBonus, input, "0");
      // Payments the loan no longer needs are counted as cash, without interest.
      const left = available + spent(plain) - spent(faster) - charges;
      option("debt", { debtCleared: owed(plain) - owed(faster), cash: left, notes: [...(charges > 0 ? [`Early repayment charges of ${pounds(charges)} are taken off.`] : []), ...(faster.payoffDate !== null && faster.payoffDate < end ? ["The loan is paid off within this time. What's left is counted as cash."] : []), "Once paid in, you can't easily get this money back."] });
    }
  }
  option("invest", { ownReturn: "invest", notes: ["Tax on gains and dividends isn't taken off. In an ISA there is none."] });

  const notes = [
    "Lower pay can affect statutory maternity and sick pay, some benefits, and how much you can borrow. Ask your employer what yours is based on.",
    "The tax rules of the chosen year are used throughout. They will change.",
  ];
  return { job, gross, net, netMonthly, pay: base, accessFrom, choices, leftOut, notes };
}

/** The same choice as scenario changes, so it can be compared with the plan and saved. */
export function choiceChanges(doc: WorkspaceDocument, input: ChoiceInput, key: ChoiceKey, c: ChoiceComparison, today: LocalDate): ScenarioChange[] {
  const from = addDays(today, 1);
  const until = input.everyYear ? null : addDays(addMonths(from, 12), -1);
  const { job } = c;
  if (key === "cash") throw new ChangeError("Keeping it is what your plan already does.");
  if (key === "sacrifice" || key === "top-up") return [{ kind: "sacrifice", jobId: job.id, method: key, monthly: input.monthly, bonus: input.bonus, from, until }];
  if (doc.household.reportingCurrency !== "GBP") throw new ChangeError("Your household's figures aren't in pounds, so add this to a scenario yourself.");
  const monthly = Math.round(c.netMonthly);
  const lump = c.net - monthly * 12;
  // One bonus at a time: overpayments and investments take a single lump sum on its date.
  const bonusYear = Number(from.slice(0, 4));
  const paid = (year: number) => `${year}-${String(job.bonusMonth ?? 1).padStart(2, "0")}-28` as LocalDate;
  const lumpDate = paid(bonusYear) >= from ? paid(bonusYear) : paid(bonusYear + 1);
  if (key === "debt") {
    if (input.debtId === null) throw new ChangeError("Choose a mortgage or loan.");
    return [{ kind: "overpay", debtId: input.debtId, monthly, from, lump: input.bonus > 0 ? lump : 0, lumpDate: input.bonus > 0 ? lumpDate : null }];
  }
  const parts: ScenarioChange[] = [];
  if (monthly > 0) parts.push({ kind: "invest", monthly, lump: 0, from, annualReturn: input.investmentReturn });
  if (input.bonus > 0 && lump > 0) parts.push({ kind: "invest", monthly: 0, lump, from: lumpDate, annualReturn: input.investmentReturn });
  return parts;
}
