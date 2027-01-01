/**
 * Mortgage choices compared side by side (PRD §10.2): (a) the existing
 * path, (b) an extra monthly payment, (c) a lump sum, (d) refinancing or
 * renewing, (e) keeping the same money liquid or investing it at a return the
 * owner states. Each is compared on interest, term, fees and early repayment
 * charges, payoff date, the cash buffer left and net position at a horizon,
 * not on interest saved alone. Overpayment limits and early repayment
 * charges are respected. Stress tests change only what they say. This is a
 * calculation, not advice; arrears or a shortfall against essentials are
 * flagged with a pointer to free, independent help.
 */
import { formatUkDate, addDays, toParts, fromParts, daysInMonth, type LocalDate } from "../dates";
import { formatMoney, money } from "../money";
import type { Liability, Valuation } from "../workspace/schema";
import { nextRateChange, rateOn, schedule, type PaymentSeen, type Refinance, type Schedule } from "./amortise";

export type OptionKey = "current" | "extra" | "lump" | "refinance" | "invest";

export interface OptionsInput {
  readonly today: LocalDate;
  /** How far to compare net positions, in months (e.g. 60). */
  readonly horizonMonths: number;
  /** The same money is used in every option: £x a month and/or a lump sum. */
  readonly extraMonthly: number;
  readonly lumpSum: number;
  readonly lumpSumDate: LocalDate;
  readonly refinance: Refinance | null;
  /** Assumed annual return for investing instead (an assumption, not a forecast); null to skip (e). */
  readonly investReturn: string | null;
  /** Uncommitted accessible cash today, for the cash buffer; null when not known. */
  readonly cashAvailable: number | null;
  readonly payments?: readonly PaymentSeen[];
  readonly paymentsCoverUntil?: LocalDate | null;
}

export interface OptionResult {
  readonly key: OptionKey;
  readonly label: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly schedule: Schedule | null;
  readonly firstPayment: number | null;
  /** Interest from today to payoff (or to the end of what can be calculated). */
  readonly interest: number;
  readonly fees: number;
  readonly earlyRepaymentCharges: number;
  readonly payoffDate: LocalDate | null;
  readonly monthsToPayoff: number | null;
  readonly balanceAtHorizon: number | null;
  /** Money kept or invested at the horizon from the amounts not paid into the mortgage. */
  readonly potAtHorizon: number;
  /** Pot − balance − upfront costs at the horizon: comparable across options. */
  readonly netAtHorizon: number | null;
  /** Uncommitted cash left after the money this option takes from it (a lump sum paid in or invested, fees, charges), or null when cash isn't known. */
  readonly cashBuffer: number | null;
  readonly interestSaved: number | null;
  readonly monthsSaved: number | null;
  readonly notes: readonly string[];
}

const LABELS: Record<OptionKey, string> = {
  current: "Keep the current plan",
  extra: "Pay extra each month",
  lump: "Pay a lump sum",
  refinance: "Refinance or renew",
  invest: "Keep or invest the money instead",
};

function addMonths(date: LocalDate, months: number): LocalDate {
  const { year, month, day } = toParts(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return fromParts(y, m, Math.min(day, daysInMonth(y, m)));
}

const monthsFrom = (from: LocalDate, to: LocalDate) => {
  const a = toParts(from);
  const b = toParts(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
};

/** Early repayment charges on overpayments above the yearly allowance while the charge applies. */
export function earlyRepaymentCharges(debt: Liability, s: Schedule, today: LocalDate): { charge: number; note: string | null; dated: { date: LocalDate; amount: number }[] } {
  const dated: { date: LocalDate; amount: number }[] = [];
  const t = debt.terms;
  if (!t?.earlyRepaymentCharge || !t.earlyRepaymentUntil) return { charge: 0, note: null, dated };
  const pct = Number(t.earlyRepaymentCharge);
  const allowance = t.overpaymentAllowance === null ? 0 : Number(t.overpaymentAllowance);
  let charge = 0;
  let windowStart = today;
  let windowBalance = s.rows[0]?.opening ?? 0;
  let paidInWindow = 0;
  for (const r of s.rows) {
    if (r.date <= today || r.date > t.earlyRepaymentUntil) continue;
    if (r.date >= addMonths(windowStart, 12)) {
      windowStart = addMonths(windowStart, 12);
      windowBalance = r.opening;
      paidInWindow = 0;
    }
    const cap = Math.round((windowBalance * allowance) / 100);
    const before = Math.max(0, paidInWindow - cap);
    paidInWindow += r.overpayment;
    const after = Math.max(0, paidInWindow - cap);
    const part = Math.round(((after - before) * pct) / 100);
    if (part > 0) dated.push({ date: r.date, amount: part });
    charge += part;
  }
  return { charge, note: charge > 0 ? `Overpayments above the ${allowance}% yearly allowance before ${formatUkDate(t.earlyRepaymentUntil)} carry a ${pct}% early repayment charge.` : null, dated };
}

function grow(monthly: number, lump: number, lumpMonth: number, months: number, annualRate: string | null): number {
  const i = annualRate === null ? 0 : Number(annualRate) / 1200;
  let pot = 0;
  for (let m = 1; m <= months; m++) {
    pot = pot * (1 + i) + monthly + (m === lumpMonth ? lump : 0);
  }
  return Math.round(pot);
}

export function compareOptions(debt: Liability, observations: readonly Valuation[], input: OptionsInput): OptionResult[] {
  const horizon = addMonths(input.today, input.horizonMonths);
  const until = addMonths(input.today, 12 * 50);
  const base = { today: input.today, until, payments: input.payments ?? [], paymentsCoverUntil: input.paymentsCoverUntil ?? null };
  const lumpMonth = Math.max(1, monthsFrom(input.today, input.lumpSumDate));
  const run = (extra: Partial<Parameters<typeof schedule>[2]>) => schedule(debt, observations, { ...base, ...extra });
  const future = (s: Schedule) => s.rows.filter((r) => r.date > input.today);
  const balanceOn = (s: Schedule, d: LocalDate): number | null => {
    const before = s.rows.filter((r) => r.date <= d).at(-1);
    if (s.stoppedReason && s.rows.at(-1) && (s.rows.at(-1)?.date as string) < d && s.payoffDate === null) return null;
    return before ? before.closing : (s.anchor?.amount ?? null);
  };
  const results: OptionResult[] = [];
  const make = (key: OptionKey, s: Schedule | null, extra: { fees?: number; erc?: number; pot: number; upfront: number; spentNow?: number; monthlyExtra?: number; notes?: (string | null)[]; reason?: string | null }): OptionResult => {
    if (!s || s.rows.length === 0 && s.stoppedReason) {
      return { key, label: LABELS[key], available: false, reason: extra.reason ?? s?.stoppedReason ?? "Not enough information", schedule: s, firstPayment: null, interest: 0, fees: 0, earlyRepaymentCharges: 0, payoffDate: null, monthsToPayoff: null, balanceAtHorizon: null, potAtHorizon: 0, netAtHorizon: null, cashBuffer: null, interestSaved: null, monthsSaved: null, notes: [] };
    }
    const f = future(s);
    const interest = f.reduce((n, r) => n + r.interest, 0);
    const fees = extra.fees ?? 0;
    const erc = extra.erc ?? 0;
    const balance = balanceOn(s, horizon);
    const net = balance === null ? null : extra.pot - balance - extra.upfront - fees - erc;
    return {
      key,
      label: LABELS[key],
      available: true,
      reason: null,
      schedule: s,
      firstPayment: f[0] ? f[0].scheduledPayment + (extra.monthlyExtra ?? 0) : null,
      interest,
      fees,
      earlyRepaymentCharges: erc,
      payoffDate: s.payoffDate,
      monthsToPayoff: s.payoffDate ? monthsFrom(input.today, s.payoffDate) : null,
      balanceAtHorizon: balance,
      potAtHorizon: extra.pot,
      netAtHorizon: net,
      cashBuffer: input.cashAvailable === null ? null : input.cashAvailable - (extra.spentNow ?? 0) - extra.upfront - fees - erc,
      interestSaved: null,
      monthsSaved: null,
      notes: [s.stoppedReason ? `Calculated only to ${formatUkDate(s.rows.at(-1)?.date ?? input.today)}: ${s.stoppedReason}` : null, s.balanceDueAtEnd ? `${formatMoney(money(s.balanceDueAtEnd, debt.currency))} still owed at the end of the term.` : null, ...(extra.notes ?? [])].filter((x): x is string => Boolean(x)),
    };
  };
  const horizonMonths = input.horizonMonths;
  const keptCash = input.extraMonthly * horizonMonths + (lumpMonth <= horizonMonths ? input.lumpSum : 0);

  const current = run({});
  results.push(make("current", current, { pot: keptCash, upfront: 0, notes: ["The extra money is kept as cash with no return, so every option uses the same money."] }));
  if (input.extraMonthly > 0) {
    const s = run({ extraMonthly: { from: addDays(input.today, 1), amount: input.extraMonthly } });
    const erc = earlyRepaymentCharges(debt, s, input.today);
    results.push(make("extra", s, { pot: lumpMonth <= horizonMonths ? input.lumpSum : 0, upfront: 0, monthlyExtra: input.extraMonthly, erc: erc.charge, notes: [erc.note] }));
  }
  if (input.lumpSum > 0) {
    const s = run({ lumpSums: [{ date: input.lumpSumDate, amount: input.lumpSum }] });
    const erc = earlyRepaymentCharges(debt, s, input.today);
    results.push(make("lump", s, { pot: input.extraMonthly * horizonMonths, upfront: 0, spentNow: input.lumpSum, erc: erc.charge, notes: [erc.note, input.cashAvailable !== null && input.lumpSum > input.cashAvailable ? "The lump sum is more than your uncommitted cash." : null] }));
  }
  if (input.refinance) {
    const s = run({ refinance: input.refinance });
    const leaving = debt.terms?.earlyRepaymentUntil && input.refinance.from <= debt.terms.earlyRepaymentUntil && debt.terms.earlyRepaymentCharge;
    const ercOnSwitch = leaving ? Math.round(((balanceOn(current, input.refinance.from) ?? 0) * Number(debt.terms?.earlyRepaymentCharge)) / 100) : 0;
    results.push(
      make("refinance", s, {
        pot: keptCash,
        upfront: 0,
        fees: input.refinance.feeAdded ? 0 : input.refinance.fee,
        erc: ercOnSwitch,
        notes: [input.refinance.feeAdded ? `The ${formatMoney(money(input.refinance.fee, debt.currency))} fee is added to the loan, so it collects interest.` : null, ercOnSwitch ? "Switching before the early repayment charge ends costs the charge on the whole balance." : null],
      }),
    );
  }
  if (input.investReturn !== null && (input.extraMonthly > 0 || input.lumpSum > 0)) {
    const pot = grow(input.extraMonthly, input.lumpSum, lumpMonth, horizonMonths, input.investReturn);
    results.push(make("invest", current, { pot, upfront: 0, spentNow: input.lumpSum, notes: [`Assumes ${input.investReturn}% a year after charges, every year. Returns can be lower or negative, and the money may not be available when you need it.`] }));
  }
  const ref = results.find((r) => r.key === "current");
  return results.map((r) => {
    if (!ref?.available || !r.available || r.key === "current") return r;
    return {
      ...r,
      interestSaved: r.key === "invest" ? 0 : ref.interest - r.interest,
      monthsSaved: ref.monthsToPayoff !== null && r.monthsToPayoff !== null ? ref.monthsToPayoff - r.monthsToPayoff : null,
    };
  });
}

// ── Stress tests ────────────────────────────────────────────────────────────

export interface StressInput {
  readonly today: LocalDate;
  /** Percentage points added to the rate from the next rate change (or now, if none is recorded). */
  readonly rateRise: string;
  /** Monthly take-home income and essential spending, from the owner or cash-flow figures; null to skip the budget check. */
  readonly monthlyIncome: number | null;
  readonly monthlyEssentials: number | null;
  readonly incomeDropPercent: number;
  /** Extra monthly cost such as near-term education. */
  readonly extraMonthlyCost: number;
  readonly payments?: readonly PaymentSeen[];
  readonly paymentsCoverUntil?: LocalDate | null;
  /** The linked regular payment looks late (§10.2 "flag arrears"). */
  readonly paymentMissing?: boolean;
}

export interface StressResult {
  readonly from: LocalDate | null;
  readonly rateBefore: string | null;
  readonly rateAfter: string | null;
  readonly paymentBefore: number | null;
  readonly paymentAfter: number | null;
  readonly surplusBefore: number | null;
  readonly surplusAfter: number | null;
  readonly shortfall: boolean;
  readonly reason: string | null;
  readonly signpost: string | null;
  readonly text: string;
}

export const HELP_SIGNPOST =
  "If payments are behind or essentials can't be met, talk to your lender early and get free, independent help: MoneyHelper (the government-backed service), StepChange or Citizens Advice. This app doesn't give advice on debt solutions.";

export function stressTest(debt: Liability, observations: readonly Valuation[], input: StressInput): StressResult {
  const periods = debt.terms?.ratePeriods ?? [];
  const change = nextRateChange(periods, input.today);
  const from = change?.date ?? addDays(input.today, 1);
  const current = rateOn(periods, input.today)?.annualRate ?? null;
  const baseRate = change?.known?.annualRate ?? current;
  if (baseRate === null) {
    return { from, rateBefore: current, rateAfter: null, paymentBefore: null, paymentAfter: null, surplusBefore: null, surplusAfter: null, shortfall: false, reason: "No rate is recorded to stress. Add the current rate (and the rate after any fix ends).", signpost: input.paymentMissing ? HELP_SIGNPOST : null, text: "" };
  }
  const stressed = (Number(baseRate) + Number(input.rateRise)).toFixed(4).replace(/\.?0+$/, "");
  const opts = { today: input.today, until: addMonths(from, 13), payments: input.payments ?? [], paymentsCoverUntil: input.paymentsCoverUntil ?? null };
  const before = schedule(debt, observations, opts);
  const after = schedule(debt, observations, { ...opts, rateFrom: { from, annualRate: stressed } });
  const firstAfter = (s: Schedule) => s.rows.find((r) => r.date >= from) ?? null;
  const b = firstAfter(before);
  const a = firstAfter(after);
  const paymentBefore = b?.scheduledPayment ?? null;
  const paymentAfter = a?.scheduledPayment ?? null;
  const income = input.monthlyIncome === null ? null : Math.round((input.monthlyIncome * (100 - input.incomeDropPercent)) / 100);
  const surplusBefore = input.monthlyIncome !== null && input.monthlyEssentials !== null && paymentBefore !== null ? input.monthlyIncome - input.monthlyEssentials - paymentBefore : null;
  const surplusAfter = income !== null && input.monthlyEssentials !== null && paymentAfter !== null ? income - input.monthlyEssentials - paymentAfter - input.extraMonthlyCost : null;
  const shortfall = surplusAfter !== null && surplusAfter < 0;
  const reason = !a ? (after.stoppedReason ?? "The schedule can't reach that date.") : null;
  const pounds = (m: number) => `£${(m / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const text =
    paymentBefore !== null && paymentAfter !== null
      ? `From ${formatUkDate(from)}, at ${stressed}% instead of ${baseRate}%, the monthly payment would be ${pounds(paymentAfter)} instead of ${pounds(paymentBefore)} (${paymentAfter >= paymentBefore ? "up" : "down"} ${pounds(Math.abs(paymentAfter - paymentBefore))}).${surplusAfter !== null ? ` With income ${input.incomeDropPercent}% lower${input.extraMonthlyCost ? ` and ${pounds(input.extraMonthlyCost)} a month of extra costs` : ""}, ${surplusAfter >= 0 ? `${pounds(surplusAfter)} a month would be left after essentials and the payment.` : `essentials and the payment would be ${pounds(-surplusAfter)} a month more than income.`}` : ""}`
      : "";
  return { from, rateBefore: baseRate, rateAfter: stressed, paymentBefore, paymentAfter, surplusBefore, surplusAfter, shortfall, reason, signpost: shortfall || input.paymentMissing ? HELP_SIGNPOST : null, text };
}
