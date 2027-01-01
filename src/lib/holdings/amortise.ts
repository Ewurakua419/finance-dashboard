/**
 * Mortgage and loan schedules (PRD §10.2): one engine for the estimated
 * monthly balance, the full-term schedule and every comparison.
 *
 *  - It starts from a dated balance (the lender's or the owner's), never from
 *    an invented one, and re-anchors on every later observation, keeping the
 *    difference to its own estimate with a plain explanation.
 *  - Interest each period: the lender's daily method when the owner says so
 *    (balance × rate × days ÷ 365), otherwise annual rate ÷ 12 on the opening
 *    balance (a stated approximation). Each period's interest is rounded to
 *    the nearest penny, halves away from zero.
 *  - The required payment is the owner's instalment (with dated changes), or
 *    for a repayment loan the standard annuity B·i / (1 − (1 + i)^−n) (B ÷ n
 *    at zero interest) over the months left to the end date. Interest-only
 *    loans pay the interest and keep the balance; part-and-part loans do both.
 *  - Payments seen in statements are used for elapsed months they cover; a
 *    month the statements cover with no payment seen, or one they don't
 *    cover, is an estimate "assuming the scheduled payment", never a verified
 *    receipt. Months after today are projections.
 *  - Overpayments, lump sums, payment holidays, fees paid or added to the
 *    balance, rate periods, refinancing and the final payment (capped to the
 *    balance) are all handled; a payment below the interest is flagged as
 *    negative amortisation rather than hidden.
 *  - When no rate is known for a period (for example after a fix ends), the
 *    schedule stops there and says which assumption is missing. A rate is
 *    never assumed to last for ever.
 */
import { formatUkDate, addDays, daysBetween, daysInMonth, fromParts, toParts, type LocalDate } from "../dates";
import type { Liability, RatePeriod, Valuation } from "../workspace/schema";

export interface PaymentSeen {
  readonly date: LocalDate;
  /** Positive minor units. */
  readonly amount: number;
}

export type PaymentBasis = "actual" | "assumed" | "holiday" | "projected";
export type BalanceBasis = "lender" | "owner" | "estimate" | "projection";

export interface ScheduleRow {
  readonly date: LocalDate;
  readonly opening: number;
  readonly rate: string;
  readonly interest: number;
  /** Fees added to the balance in the period. */
  readonly feesAdded: number;
  /** Fees paid separately in the period (not part of the balance). */
  readonly feesPaid: number;
  /** The payment counted (actual, assumed scheduled, or projected). */
  readonly payment: number;
  readonly scheduledPayment: number;
  /** Payment − interest: positive reduces the debt; negative means the balance grew (negative amortisation). */
  readonly requiredPrincipal: number;
  readonly overpayment: number;
  readonly closing: number;
  readonly paymentBasis: PaymentBasis;
  readonly balanceBasis: BalanceBasis;
  readonly note: string | null;
}

export interface Reanchor {
  readonly date: LocalDate;
  readonly estimate: number;
  readonly observed: number;
  readonly difference: number;
  readonly explanation: string;
}

export interface Schedule {
  readonly anchor: { readonly date: LocalDate; readonly amount: number; readonly source: Valuation["source"] } | null;
  readonly rows: readonly ScheduleRow[];
  /** Why the schedule ends before the date asked for, or null. */
  readonly stoppedReason: string | null;
  readonly payoffDate: LocalDate | null;
  readonly negativeAmortisation: boolean;
  readonly reanchors: readonly Reanchor[];
  readonly totals: { readonly interest: number; readonly feesAdded: number; readonly feesPaid: number; readonly payments: number; readonly principal: number; readonly overpayments: number };
  /** The balance left at the end of the term on an interest-only part, if any. */
  readonly balanceDueAtEnd: number | null;
  readonly method: string;
}

export interface Refinance {
  readonly from: LocalDate;
  readonly annualRate: string;
  /** New term in months from `from`, or null to keep the end date. */
  readonly termMonths: number | null;
  readonly fee: number;
  readonly feeAdded: boolean;
}

export interface ScheduleOptions {
  /** Last date to schedule to (inclusive). */
  readonly until: LocalDate;
  /** Today: payment dates after it are projections. */
  readonly today: LocalDate;
  /** Payments to this loan seen in statements. */
  readonly payments?: readonly PaymentSeen[];
  /** Statements of the paying account cover payments up to this date. */
  readonly paymentsCoverUntil?: LocalDate | null;
  /** Use the latest observation on or before this date as the starting point (default: `today`). */
  readonly anchorOnOrBefore?: LocalDate;
  /** Extra each month from this date (comparisons). */
  readonly extraMonthly?: { readonly from: LocalDate; readonly amount: number } | null;
  readonly lumpSums?: readonly { readonly date: LocalDate; readonly amount: number }[];
  readonly refinance?: Refinance | null;
  /** Replace the rate from a date (stress tests). */
  readonly rateFrom?: { readonly from: LocalDate; readonly annualRate: string } | null;
  readonly maxMonths?: number;
}

/** Round half away from zero to a whole number of minor units. */
const round = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x));

/** Standard annuity payment for balance B over n months at monthly rate i. */
export function annuityPayment(balance: number, annualRate: string, months: number): number {
  if (months <= 0) return balance;
  const i = Number(annualRate) / 1200;
  if (i === 0) return Math.ceil(balance / months);
  return round((balance * i) / (1 - (1 + i) ** -months));
}

function monthsBetween(from: LocalDate, to: LocalDate): number {
  const a = toParts(from);
  const b = toParts(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

/**
 * Payment dates from `p` to `end`, both included. A loan ending on the 1st with
 * payments on the 28th has no payment in its final month, so that month isn't counted.
 */
function paymentsLeft(p: LocalDate, end: LocalDate, day: number): number {
  const { year, month } = toParts(end);
  return monthsBetween(p, end) + (paymentDateIn(year, month, day) <= end ? 1 : 0);
}

function paymentDateIn(year: number, month: number, day: number): LocalDate {
  return fromParts(year, month, Math.min(day, daysInMonth(year, month)));
}

/** The payment dates after `after` up to `until`, on the loan's payment day. */
function paymentDates(after: LocalDate, until: LocalDate, day: number, max: number): LocalDate[] {
  const out: LocalDate[] = [];
  let { year, month } = toParts(after);
  for (let n = 0; n < max + 2 && out.length < max; n++) {
    const d = paymentDateIn(year, month, day);
    if (d > until) break;
    if (d > after) out.push(d);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

export function rateOn(periods: readonly RatePeriod[], date: LocalDate): RatePeriod | null {
  return periods.find((p) => p.from <= date && (p.until === null || p.until >= date)) ?? null;
}

/** The rate period after the one in force on `date`, or when the current one ends. */
export function nextRateChange(periods: readonly RatePeriod[], date: LocalDate): { date: LocalDate; known: RatePeriod | null } | null {
  const current = rateOn(periods, date);
  const later = periods.filter((p) => p.from > date).sort((a, b) => (a.from < b.from ? -1 : 1))[0];
  if (current?.until) {
    const after = addDays(current.until, 1);
    return { date: after, known: rateOn(periods, after) };
  }
  return later ? { date: later.from, known: later } : null;
}

/** Days after a due date a payment seen in a statement still counts for that month. */
export const PAYMENT_GRACE_DAYS = 7;

const SOURCE_BASIS: Record<Valuation["source"], BalanceBasis> = { lender: "lender", owner: "owner", provider: "lender", valuer: "owner", workbook: "owner" };

/**
 * The schedule of one loan from its latest observation on or before
 * `options.anchorOnOrBefore` (default today) to `options.until`.
 */
export function schedule(debt: Liability, observations: readonly Valuation[], options: ScheduleOptions): Schedule {
  const terms = debt.terms;
  const method = terms?.interestMethod === "daily" ? "Daily interest (balance × rate × days ÷ 365)" : terms?.interestMethod === "monthly" ? "Monthly interest (annual rate ÷ 12)" : "Annual rate ÷ 12 each month (an approximation: your lender may calculate daily)";
  const empty = (reason: string, anchor: Schedule["anchor"] = null): Schedule => ({
    anchor,
    rows: [],
    stoppedReason: reason,
    payoffDate: null,
    negativeAmortisation: false,
    reanchors: [],
    totals: { interest: 0, feesAdded: 0, feesPaid: 0, payments: 0, principal: 0, overpayments: 0 },
    balanceDueAtEnd: null,
    method,
  });
  const sorted = [...observations].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const anchorLimit = options.anchorOnOrBefore ?? options.today;
  const anchorObs = [...sorted].reverse().find((v) => v.date <= anchorLimit) ?? null;
  if (!anchorObs) return empty(sorted.length ? `No balance recorded on or before ${formatUkDate(anchorLimit)}; the first is on ${formatUkDate((sorted[0] as Valuation).date)}.` : "No balance recorded yet. Enter the outstanding balance and its date.");
  const anchor = { date: anchorObs.date, amount: anchorObs.amount, source: anchorObs.source };
  if (!terms) return empty("Add the loan's terms (payment, rate, end date) to calculate a schedule.", anchor);
  if (anchorObs.amount === 0) return { ...empty("Paid off.", anchor), stoppedReason: null, payoffDate: anchorObs.date };

  const day = terms.paymentDay ?? (terms.firstPaymentDate ? toParts(terms.firstPaymentDate).day : toParts(anchorObs.date).day);
  const max = options.maxMonths ?? 600;
  const dates = paymentDates(anchorObs.date, options.until, day, max);
  const laterObs = sorted.filter((v) => v.date > anchorObs.date && v.date <= options.until);
  const coverUntil = options.paymentsCoverUntil ?? null;
  const payments = options.payments ?? [];
  const rows: ScheduleRow[] = [];
  const reanchors: Reanchor[] = [];
  let balance = anchorObs.amount;
  let prev = anchorObs.date;
  let stoppedReason: string | null = null;
  let payoffDate: LocalDate | null = null;
  let negative = false;
  let balanceDueAtEnd: number | null = null;
  let refinancedPayment: number | null = null;
  // A recorded payment holds while the rate it was set for holds; after a rate change it is recalculated.
  let recalculated = null as { key: string; payment: number } | null;
  const totals = { interest: 0, feesAdded: 0, feesPaid: 0, payments: 0, principal: 0, overpayments: 0 };
  const rates = (date: LocalDate): string | null => {
    if (options.rateFrom && date >= options.rateFrom.from) return options.rateFrom.annualRate;
    if (options.refinance && date >= options.refinance.from) return options.refinance.annualRate;
    return rateOn(terms.ratePeriods, date)?.annualRate ?? null;
  };
  const maturity = options.refinance?.termMonths ? null : terms.maturityDate;
  // A new term of n months ends on the n-th payment date on or after the switch.
  const refiEnd = options.refinance?.termMonths ? lastOfTerm(options.refinance.from, day, options.refinance.termMonths) : null;
  const end = refiEnd ?? maturity;

  for (const p of dates) {
    // Re-anchor on observations dated inside this period.
    for (const o of laterObs.filter((v) => v.date > prev && v.date < p)) {
      if (o.amount !== balance) reanchors.push({ date: o.date, estimate: balance, observed: o.amount, difference: o.amount - balance, explanation: explain(o, balance) });
      balance = o.amount;
    }
    if (balance <= 0) break;
    const rate = rates(p);
    if (rate === null) {
      const current = rateOn(terms.ratePeriods, p);
      stoppedReason = current ? `The rate from ${formatUkDate(current.from)} isn't known. Enter the rate, or an assumed rate, to continue the schedule.` : `No interest rate is recorded for ${formatUkDate(p)}. Add the rate period (or an assumed rate) to continue.`;
      break;
    }
    const opening = balance;
    const r = Number(rate);
    const interest = terms.interestMethod === "daily" ? round((opening * r * daysBetween(prev, p)) / 36500) : round((opening * r) / 1200);
    const inPeriod = (date: LocalDate) => date > prev && date <= p;
    const events = terms.events.filter((e) => inPeriod(e.date));
    const holiday = events.some((e) => e.kind === "payment-holiday");
    let feesAdded = events.filter((e) => e.kind === "fee-added").reduce((n, e) => n + (e.amount ?? 0), 0);
    let feesPaid = events.filter((e) => e.kind === "fee-paid").reduce((n, e) => n + (e.amount ?? 0), 0);
    if (options.refinance && inPeriod(options.refinance.from) && options.refinance.fee > 0) {
      if (options.refinance.feeAdded) feesAdded += options.refinance.fee;
      else feesPaid += options.refinance.fee;
    }
    // The scheduled (required) payment.
    const monthsLeft = end ? paymentsLeft(p, end, day) : null;
    const changed = [...terms.events].filter((e) => e.kind === "instalment-change" && e.date <= p).at(-1);
    const fixedPayment = changed?.amount ?? (terms.repayment !== "interest-only" ? terms.instalment : null);
    const setOn = changed && changed.date > anchorObs.date ? changed.date : anchorObs.date;
    const periodNow = rateOn(terms.ratePeriods, p);
    const periodSet = rateOn(terms.ratePeriods, setOn);
    const stressedNow = options.rateFrom && p >= options.rateFrom.from;
    const rateMoved = stressedNow ? `stress:${options.rateFrom?.annualRate}` : periodNow && periodSet && periodNow.id !== periodSet.id && periodNow.annualRate !== periodSet.annualRate ? `period:${periodNow.id}` : null;
    let scheduled: number | null;
    let recalcNote: string | null = null;
    if (options.refinance && p >= options.refinance.from) {
      // The new payment repays the balance on the switch date, including a fee added to it.
      if (refinancedPayment === null) refinancedPayment = monthsLeft ? annuityPayment(opening + feesAdded, rate, monthsLeft) : null;
      scheduled = refinancedPayment;
    } else if (rateMoved && (fixedPayment !== null || (terms.repayment === "interest-only" && terms.instalment !== null)) && (terms.repayment === "interest-only" || monthsLeft)) {
      // The recorded payment was for the earlier rate: recalculate it once for the new one.
      if (recalculated?.key !== rateMoved) {
        const io = terms.repayment === "interest-only" ? opening : terms.repayment === "mixed" ? Math.min(terms.interestOnlyPart ?? 0, opening) : 0;
        const rest = opening - io;
        recalculated = { key: rateMoved, payment: round((io * r) / 1200) + (rest > 0 && monthsLeft ? annuityPayment(rest, rate, monthsLeft) : 0) };
        recalcNote = "Payment recalculated for the new rate (an estimate until your lender confirms it)";
      }
      scheduled = recalculated.payment;
    } else if (changed?.amount) scheduled = changed.amount;
    else if (terms.instalment !== null && terms.repayment !== "interest-only") scheduled = terms.instalment;
    else if (terms.repayment === "interest-only") scheduled = terms.instalment ?? interest;
    else if (terms.repayment === "mixed" && monthsLeft) {
      const io = Math.min(terms.interestOnlyPart ?? 0, opening);
      scheduled = round((io * r) / 1200) + annuityPayment(opening - io, rate, monthsLeft);
    } else if (monthsLeft) scheduled = annuityPayment(opening, rate, monthsLeft);
    else scheduled = null;
    // The last calculated payment of a repayment loan clears the pennies left by rounding.
    const computed = (options.refinance !== null && options.refinance !== undefined && p >= options.refinance.from) || recalculated !== null || (!changed?.amount && terms.instalment === null);
    if (scheduled !== null && computed && monthsLeft === 1 && terms.repayment === "repayment") scheduled = opening + interest + feesAdded;
    if (scheduled === null) {
      stoppedReason = "Enter the monthly payment or the date the loan ends, so the schedule can be calculated.";
      break;
    }
    if (monthsLeft !== null && monthsLeft <= 0 && terms.repayment !== "interest-only") {
      stoppedReason = `The recorded end date (${formatUkDate(end as LocalDate)}) has passed but a balance is still owed: check the balance or the end date.`;
      break;
    }
    // What was paid.
    // A payment can land a few days after its due date (weekends, bank holidays): each
    // period takes payments from a week after the previous due date to a week after its own.
    const seen = payments.filter((x) => x.date > addDays(prev, PAYMENT_GRACE_DAYS) && x.date <= addDays(p, PAYMENT_GRACE_DAYS)).reduce((n, x) => n + x.amount, 0);
    let payment: number;
    let paymentBasis: PaymentBasis;
    let note: string | null = null;
    if (holiday) {
      payment = 0;
      paymentBasis = "holiday";
      note = "Payment holiday: interest added to the balance";
    } else if (p <= options.today && coverUntil !== null && p <= coverUntil && seen > 0) {
      payment = seen;
      paymentBasis = "actual";
    } else if (p <= options.today) {
      payment = scheduled;
      paymentBasis = "assumed";
      note = coverUntil !== null && p <= coverUntil ? "No payment seen in your statements: assumed paid as scheduled" : "Assumed paid as scheduled (your statements don't cover this date)";
    } else {
      payment = scheduled;
      paymentBasis = "projected";
    }
    let overpayment = events.filter((e) => e.kind === "overpayment").reduce((n, e) => n + (e.amount ?? 0), 0);
    overpayment += (options.lumpSums ?? []).filter((x) => inPeriod(x.date)).reduce((n, x) => n + x.amount, 0);
    if (options.extraMonthly && p >= options.extraMonthly.from) overpayment += options.extraMonthly.amount;
    if (paymentBasis === "actual" && payment > scheduled) {
      overpayment += payment - scheduled;
      payment = scheduled;
    }
    let closing = opening + interest + feesAdded - payment - overpayment;
    if (closing <= 0) {
      // Final payment: capped to what is owed.
      const owed = opening + interest + feesAdded;
      if (overpayment >= owed) {
        overpayment = owed;
        payment = 0;
      } else {
        payment = Math.min(payment, owed - overpayment);
        overpayment = Math.min(overpayment, owed - payment);
      }
      closing = 0;
      payoffDate = p;
    }
    const requiredPrincipal = payment - interest;
    if (requiredPrincipal < 0 && !holiday) negative = true;
    // Interest-only part due at the end.
    let rowNote = [recalcNote, note].filter(Boolean).join(". ") || null;
    if (end && p >= end && closing > 0) {
      balanceDueAtEnd = closing;
      rowNote = `${terms.repayment === "repayment" ? "Still owed at the end of the term" : "Interest-only balance due at the end of the term"}`;
    }
    let balanceBasis: BalanceBasis = p > options.today ? "projection" : "estimate";
    const obsAtP = laterObs.find((v) => v.date === p);
    if (obsAtP) {
      if (obsAtP.amount !== closing) reanchors.push({ date: p, estimate: closing, observed: obsAtP.amount, difference: obsAtP.amount - closing, explanation: explain(obsAtP, closing) });
      closing = obsAtP.amount;
      balanceBasis = SOURCE_BASIS[obsAtP.source];
    }
    rows.push({ date: p, opening, rate, interest, feesAdded, feesPaid, payment, scheduledPayment: scheduled, requiredPrincipal, overpayment, closing, paymentBasis, balanceBasis, note: rowNote });
    totals.interest += interest;
    totals.feesAdded += feesAdded;
    totals.feesPaid += feesPaid;
    totals.payments += payment + overpayment;
    totals.principal += Math.max(0, requiredPrincipal);
    totals.overpayments += overpayment;
    balance = closing;
    prev = p;
    if (closing === 0 || (end && p >= end)) break;
  }
  return { anchor, rows, stoppedReason, payoffDate, negativeAmortisation: negative, reanchors, totals, balanceDueAtEnd, method };
}

function lastOfTerm(from: LocalDate, day: number, months: number): LocalDate {
  const { year, month } = toParts(from);
  const first = paymentDateIn(year, month, day) >= from ? paymentDateIn(year, month, day) : addMonthsSafe(paymentDateIn(year, month, day), 1, day);
  return addMonthsSafe(first, months - 1, day);
}

function addMonthsSafe(date: LocalDate, months: number, day: number): LocalDate {
  const { year, month } = toParts(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return paymentDateIn(y, m, day);
}

function explain(o: Valuation, estimate: number): string {
  const diff = o.amount - estimate;
  const who = o.source === "lender" || o.source === "provider" ? "Your lender's balance" : "The balance you entered";
  if (diff === 0) return `${who} matches the estimate.`;
  return `${who} is ${diff > 0 ? "higher" : "lower"} than the estimate. Likely causes: a different interest method or day count, a fee, an overpayment or a payment not linked. The schedule now starts again from it; the earlier balance is kept.`;
}

/**
 * The estimated balance on `date`: the latest observation on or before it,
 * rolled forward by the schedule. Null with a reason when it can't be
 * supported (no observation, no terms, a missing rate before the date).
 */
export function estimatedBalance(debt: Liability, observations: readonly Valuation[], date: LocalDate, options: Omit<ScheduleOptions, "until" | "anchorOnOrBefore">): { amount: number; basis: BalanceBasis; from: Valuation; schedule: Schedule } | { amount: null; reason: string; from: Valuation | null } {
  const prior = [...observations].filter((v) => v.date <= date).sort((a, b) => (a.date < b.date ? -1 : 1));
  const from = prior.at(-1) ?? null;
  if (!from) return { amount: null, reason: observations.length ? `No balance recorded on or before ${formatUkDate(date)}.` : "No balance recorded yet.", from: null };
  if (from.date === date || !debt.terms) {
    if (from.date === date) return { amount: from.amount, basis: SOURCE_BASIS[from.source], from, schedule: schedule(debt, observations, { ...options, until: date, anchorOnOrBefore: date }) };
    return { amount: null, reason: "Add the loan's terms to estimate the balance after the last recorded one.", from };
  }
  const s = schedule(debt, observations, { ...options, until: date, anchorOnOrBefore: date });
  const last = s.rows.at(-1);
  // A schedule that stops before `date` (and the loan isn't paid off) can't support an estimate on it.
  if (s.stoppedReason && s.payoffDate === null) return { amount: null, reason: s.stoppedReason, from };
  return { amount: last ? last.closing : from.amount, basis: last ? (last.balanceBasis === "projection" ? "projection" : last.balanceBasis) : SOURCE_BASIS[from.source], from, schedule: s };
}

