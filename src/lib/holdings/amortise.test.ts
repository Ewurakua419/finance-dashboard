/**
 * PRD §10.2: the mortgage and loan schedule engine, against figures worked
 * by hand. SYNTHETIC loans only.
 */
import { describe, expect, it } from "vitest";
import { must } from "../../../tests/support/ledger";
import type { LocalDate } from "../dates";
import type { DebtEvent, DebtTerms, Liability, RatePeriod, Valuation } from "../workspace/schema";
import { annuityPayment, estimatedBalance, nextRateChange, rateOn, schedule } from "./amortise";
import { compareOptions, HELP_SIGNPOST, stressTest } from "./options";

const d = (s: string) => s as LocalDate;
let n = 0;
const rate = (from: string, until: string | null, annualRate: string | null, source: RatePeriod["source"] = "supplied"): RatePeriod => ({ id: `rate_${++n}` as never, from: d(from), until: until ? d(until) : null, kind: "fixed", annualRate, source, note: "" });
const event = (date: string, kind: DebtEvent["kind"], amount: number | null): DebtEvent => ({ id: `dev_${++n}` as never, date: d(date), kind, amount, note: "" });
const obs = (date: string, amount: number, source: Valuation["source"] = "lender"): Valuation => ({ id: `val_${++n}` as never, holdingId: "debt_x" as never, date: d(date), amount, source, note: "", corrects: null, createdAt: "2026-01-01T00:00:00.000Z" as never });

function loan(terms: Partial<DebtTerms> = {}): Liability {
  return {
    id: "debt_x" as never,
    type: "mortgage",
    nickname: "SYNTHETIC mortgage",
    provider: null,
    currency: "GBP" as never,
    ownerIds: [],
    accountId: null,
    inHousehold: true,
    status: "active",
    openedOn: null,
    closedOn: null,
    propertyId: null,
    terms: {
      repayment: "repayment",
      interestOnlyPart: null,
      instalment: null,
      paymentDay: 1,
      firstPaymentDate: null,
      maturityDate: d("2051-01-01"),
      interestMethod: "monthly",
      ratePeriods: [rate("2020-01-01", null, "4.5")],
      overpaymentAllowance: null,
      earlyRepaymentCharge: null,
      earlyRepaymentUntil: null,
      events: [],
      paymentSeriesId: null,
      ...terms,
    },
    createdAt: "2026-01-01T00:00:00.000Z" as never,
    updatedAt: "2026-01-01T00:00:00.000Z" as never,
  };
}

const START = [obs("2026-01-01", 20_000_000)];

describe("annuity payment", () => {
  it("matches the standard formula and handles zero interest", () => {
    expect(annuityPayment(20_000_000, "4.5", 300)).toBe(111_166); // £200,000 at 4.5% over 25 years = £1,111.66
    expect(annuityPayment(1_200_000, "0", 12)).toBe(100_000);
    expect(annuityPayment(1_000_000, "0", 3)).toBe(333_334); // rounded up so the loan is repaid
    expect(annuityPayment(500, "5", 0)).toBe(500);
  });
});

describe("schedule (§10.2)", () => {
  it("works interest, principal and the closing balance month by month from the lender's balance", () => {
    const s = schedule(loan(), START, { today: d("2026-12-31"), until: d("2026-03-31") });
    expect(s.anchor).toMatchObject({ date: "2026-01-01", amount: 20_000_000, source: "lender" });
    const [feb, mar] = s.rows;
    expect(feb).toMatchObject({ date: "2026-02-01", opening: 20_000_000, interest: 75_000, scheduledPayment: 111_166, payment: 111_166, requiredPrincipal: 36_166, closing: 19_963_834, paymentBasis: "assumed", balanceBasis: "estimate" });
    expect(mar?.interest).toBe(74_864); // 19,963,834 × 0.375% = 74,864.38 → 74,864
    expect(s.rows).toHaveLength(2);
    expect(s.method).toContain("annual rate ÷ 12");
  });

  it("pays the loan off at the end of the term with a final payment capped to the balance", () => {
    const s = schedule(loan(), START, { today: d("2026-01-01"), until: d("2060-01-01") });
    expect(s.payoffDate).toBe("2051-01-01");
    expect(s.rows).toHaveLength(300);
    expect(s.rows.at(-1)?.closing).toBe(0);
    expect(s.rows.at(-1)?.payment).toBeLessThanOrEqual(111_166);
    expect(s.balanceDueAtEnd).toBeNull();
    expect(s.totals.interest).toBe(s.totals.payments - 20_000_000);
    expect(s.rows.every((r) => r.paymentBasis === "projected" && r.balanceBasis === "projection")).toBe(true);
  });

  it("uses payments seen in statements for months they cover, assumes the schedule otherwise, and counts the excess as an overpayment", () => {
    const s = schedule(loan(), START, {
      today: d("2026-06-30"),
      until: d("2026-05-31"),
      payments: [{ date: d("2026-02-01"), amount: 111_166 }, { date: d("2026-03-02"), amount: 131_166 }],
      paymentsCoverUntil: d("2026-03-31"),
    });
    expect(s.rows.map((r) => r.paymentBasis)).toEqual(["actual", "actual", "assumed", "assumed"]);
    expect(s.rows[1]).toMatchObject({ payment: 111_166, overpayment: 20_000 });
    expect(s.rows[2]?.note).toBe("Assumed paid as scheduled (your statements don't cover this date)");
  });

  it("still counts a payment that lands a few days late, but not one more than a week late", () => {
    const s = schedule(loan(), START, { today: d("2026-06-30"), until: d("2026-04-30"), payments: [{ date: d("2026-02-03"), amount: 111_166 }, { date: d("2026-04-09"), amount: 111_166 }], paymentsCoverUntil: d("2026-04-30") });
    expect(s.rows.map((r) => r.paymentBasis)).toEqual(["actual", "assumed", "assumed"]);
  });

  it("says a covered month with no payment seen is an assumption, never a verified receipt", () => {
    const s = schedule(loan(), START, { today: d("2026-06-30"), until: d("2026-02-28"), payments: [], paymentsCoverUntil: d("2026-03-31") });
    expect(s.rows[0]).toMatchObject({ paymentBasis: "assumed", note: "No payment seen in your statements: assumed paid as scheduled" });
  });

  it("re-anchors on a later lender balance and keeps the difference with an explanation", () => {
    const s = schedule(loan(), [...START, obs("2026-03-01", 19_900_000)], { today: d("2026-12-31"), until: d("2026-04-30"), anchorOnOrBefore: d("2026-01-01") });
    expect(s.reanchors).toEqual([expect.objectContaining({ date: "2026-03-01", observed: 19_900_000, difference: 19_900_000 - must(s.reanchors[0]).estimate })]);
    expect(s.reanchors[0]?.explanation).toContain("lender's balance is lower");
    expect(s.rows[1]).toMatchObject({ closing: 19_900_000, balanceBasis: "lender" });
    expect(s.rows[2]?.opening).toBe(19_900_000);
  });

  it("re-anchors on an observation inside a period", () => {
    const s = schedule(loan(), [...START, obs("2026-02-15", 19_950_000, "owner")], { today: d("2026-12-31"), until: d("2026-03-31"), anchorOnOrBefore: d("2026-01-01") });
    expect(s.rows[1]?.opening).toBe(19_950_000);
    expect(s.reanchors[0]?.explanation).toContain("The balance you entered");
  });

  it("handles interest-only, part-and-part, a payment holiday, fees, a lump sum and an instalment change", () => {
    const io = schedule(loan({ repayment: "interest-only", maturityDate: d("2026-04-01") }), START, { today: d("2026-01-01"), until: d("2030-01-01") });
    expect(io.rows.map((r) => r.closing)).toEqual([20_000_000, 20_000_000, 20_000_000]);
    expect(io.balanceDueAtEnd).toBe(20_000_000);
    expect(io.rows.at(-1)?.note).toBe("Interest-only balance due at the end of the term");

    const mixed = schedule(loan({ repayment: "mixed", interestOnlyPart: 10_000_000 }), START, { today: d("2026-01-01"), until: d("2026-02-28") });
    expect(mixed.rows[0]?.scheduledPayment).toBe(37_500 + annuityPayment(10_000_000, "4.5", 300));

    const events = [event("2026-02-01", "payment-holiday", null), event("2026-03-01", "fee-added", 99_900), event("2026-03-01", "fee-paid", 5_000), event("2026-04-01", "overpayment", 1_000_000), event("2026-05-01", "instalment-change", 120_000)];
    const s = schedule(loan({ events }), START, { today: d("2026-01-01"), until: d("2026-05-31") });
    expect(s.rows[0]).toMatchObject({ payment: 0, paymentBasis: "holiday", closing: 20_075_000, requiredPrincipal: -75_000 });
    expect(s.negativeAmortisation).toBe(false); // a holiday is not flagged as negative amortisation
    expect(s.rows[1]).toMatchObject({ feesAdded: 99_900, feesPaid: 5_000 });
    expect(s.rows[1]?.closing).toBe(must(s.rows[1]).opening + must(s.rows[1]).interest + 99_900 - must(s.rows[1]).payment);
    expect(s.rows[2]?.overpayment).toBe(1_000_000);
    expect(s.rows[3]?.scheduledPayment).toBe(120_000);
    expect(s.totals).toMatchObject({ feesAdded: 99_900, feesPaid: 5_000, overpayments: 1_000_000 });
  });

  it("flags negative amortisation when the payment is below the interest", () => {
    const s = schedule(loan({ instalment: 50_000 }), START, { today: d("2026-01-01"), until: d("2026-03-31") });
    expect(s.negativeAmortisation).toBe(true);
    expect(s.rows[0]?.closing).toBe(20_025_000);
  });

  it("calculates daily interest when the lender does", () => {
    const s = schedule(loan({ interestMethod: "daily" }), START, { today: d("2026-01-01"), until: d("2026-02-28") });
    expect(s.rows[0]?.interest).toBe(Math.round((20_000_000 * 4.5 * 31) / 36_500)); // 31 days in January
    expect(s.method).toContain("Daily");
  });

  it("stops where no rate is known, saying which assumption is missing, and never applies a fixed rate for ever", () => {
    const fixEnds = loan({ ratePeriods: [rate("2020-01-01", "2026-03-31", "4.5"), rate("2026-04-01", null, null)] });
    const s = schedule(fixEnds, START, { today: d("2026-01-01"), until: d("2027-01-01") });
    expect(s.rows).toHaveLength(2);
    expect(s.stoppedReason).toBe("The rate from 2026-04-01 isn't known. Enter the rate, or an assumed rate, to continue the schedule.");
    const none = schedule(loan({ ratePeriods: [] }), START, { today: d("2026-01-01"), until: d("2027-01-01") });
    expect(none.stoppedReason).toContain("No interest rate is recorded for 2026-02-01");
    const withAssumption = loan({ ratePeriods: [rate("2020-01-01", "2026-03-31", "4.5"), rate("2026-04-01", null, "5.25", "assumed")] });
    expect(schedule(withAssumption, START, { today: d("2026-01-01"), until: d("2026-05-31") }).rows.map((r) => r.rate)).toEqual(["4.5", "4.5", "5.25", "5.25"]);
    expect(nextRateChange(must(fixEnds.terms).ratePeriods, d("2026-02-01"))).toMatchObject({ date: "2026-04-01", known: expect.objectContaining({ annualRate: null }) });
    expect(nextRateChange([rate("2027-01-01", null, "3")], d("2026-02-01"))?.date).toBe("2027-01-01");
    expect(nextRateChange([], d("2026-02-01"))).toBeNull();
    expect(rateOn([], d("2026-02-01"))).toBeNull();
  });

  it("needs a balance, terms and either the payment or the end date", () => {
    expect(schedule(loan(), [], { today: d("2026-01-01"), until: d("2027-01-01") }).stoppedReason).toContain("No balance recorded yet");
    expect(schedule(loan(), [obs("2027-01-01", 1)], { today: d("2026-01-01"), until: d("2027-01-01") }).stoppedReason).toContain("the first is on 2027-01-01");
    expect(schedule({ ...loan(), terms: null }, START, { today: d("2026-01-01"), until: d("2027-01-01") }).stoppedReason).toContain("Add the loan's terms");
    expect(schedule(loan({ maturityDate: null }), START, { today: d("2026-01-01"), until: d("2027-01-01") }).stoppedReason).toContain("monthly payment or the date the loan ends");
    expect(schedule(loan(), [obs("2026-01-01", 0)], { today: d("2026-01-01"), until: d("2027-01-01") })).toMatchObject({ payoffDate: "2026-01-01", stoppedReason: null });
  });

  it("refinances from a date with a new rate, term and fee", () => {
    const s = schedule(loan(), START, { today: d("2026-01-01"), until: d("2026-04-30"), refinance: { from: d("2026-03-01"), annualRate: "3.5", termMonths: 120, fee: 99_900, feeAdded: true } });
    expect(s.rows[1]).toMatchObject({ rate: "3.5", feesAdded: 99_900 });
    expect(s.rows[1]?.scheduledPayment).toBe(annuityPayment(must(s.rows[1]).opening + 99_900, "3.5", 120));
    expect(s.rows[2]?.scheduledPayment).toBe(s.rows[1]?.scheduledPayment);
    const toEnd = schedule(loan(), START, { today: d("2026-01-01"), until: d("2040-01-01"), refinance: { from: d("2026-03-01"), annualRate: "3.5", termMonths: 120, fee: 0, feeAdded: false } });
    expect(toEnd.payoffDate).toBe("2036-02-01"); // 120 payments from 1 March 2026
    expect(toEnd.rows.filter((r) => r.date >= "2026-03-01")).toHaveLength(120);
  });

  it("estimates the balance on a date, or says why it can't", () => {
    const est = estimatedBalance(loan(), START, d("2026-03-15"), { today: d("2026-12-31") });
    expect(est).toMatchObject({ amount: 19_963_834 - (111_166 - 74_864), basis: "estimate" });
    expect(estimatedBalance(loan(), START, d("2026-01-01"), { today: d("2026-12-31") })).toMatchObject({ amount: 20_000_000, basis: "lender" });
    expect(estimatedBalance(loan(), START, d("2025-12-31"), { today: d("2026-12-31") })).toMatchObject({ amount: null, reason: "No balance recorded on or before 2025-12-31." });
    expect(estimatedBalance(loan(), [], d("2025-12-31"), { today: d("2026-12-31") })).toMatchObject({ amount: null, reason: "No balance recorded yet." });
    expect(estimatedBalance({ ...loan(), terms: null }, START, d("2026-03-15"), { today: d("2026-12-31") })).toMatchObject({ amount: null });
    expect(estimatedBalance(loan({ ratePeriods: [] }), START, d("2026-03-15"), { today: d("2026-12-31") })).toMatchObject({ amount: null, reason: expect.stringContaining("No interest rate") });
  });
});

describe("PRD R9-D fixture: £250,000 at 4%, £1,500 at the end of each month, £450,000 property", () => {
  it("matches the PRD's interest, balances and equity for the first three months", () => {
    const fixture = loan({ instalment: 150_000, paymentDay: 31, maturityDate: d("2056-01-31"), ratePeriods: [rate("2026-01-01", null, "4")] });
    const s = schedule(fixture, [obs("2026-01-31", 25_000_000)], { today: d("2026-01-31"), until: d("2026-04-30") });
    expect(s.rows.map((r) => [r.date, r.interest, r.payment - r.interest, r.closing])).toEqual([
      ["2026-02-28", 83_333, 66_667, 24_933_333],
      ["2026-03-31", 83_111, 66_889, 24_866_444],
      ["2026-04-30", 82_888, 67_112, 24_799_332],
    ]);
    // Equity with the property value unchanged at £450,000.
    expect(s.rows.map((r) => 45_000_000 - r.closing)).toEqual([20_066_667, 20_133_556, 20_200_668]);
    expect(s.rows.every((r) => r.paymentBasis === "projected")).toBe(true); // projected, never actual
    expect(s.method).toBe("Monthly interest (annual rate ÷ 12)");
  });
});

describe("comparing choices and stress tests (§10.2)", () => {
  const today = d("2026-01-01");
  const base = { today, horizonMonths: 60, extraMonthly: 20_000, lumpSum: 1_000_000, lumpSumDate: d("2026-02-15"), refinance: null, investReturn: "5", cashAvailable: 2_000_000 };

  it("compares the existing path, extra monthly, a lump sum, refinancing and investing on the same money", () => {
    const results = compareOptions(loan(), START, { ...base, refinance: { from: d("2026-06-01"), annualRate: "3.9", termMonths: null, fee: 99_900, feeAdded: false } });
    expect(results.map((r) => r.key)).toEqual(["current", "extra", "lump", "refinance", "invest"]);
    const [current, extra, lump, refi, invest] = results;
    expect(current).toMatchObject({ available: true, firstPayment: 111_166, payoffDate: "2051-01-01", monthsToPayoff: 300, potAtHorizon: 20_000 * 60 + 1_000_000 });
    expect(extra?.interestSaved).toBeGreaterThan(0);
    expect(extra?.monthsSaved).toBeGreaterThan(0);
    // The first payment of "pay extra" includes the extra; the lump sum (paid in, or invested) leaves uncommitted cash.
    expect(extra?.firstPayment).toBe(111_166 + 20_000);
    expect(current?.cashBuffer).toBe(2_000_000);
    expect(extra?.cashBuffer).toBe(2_000_000);
    expect(lump?.cashBuffer).toBe(1_000_000);
    expect(invest?.cashBuffer).toBe(1_000_000);
    expect(lump?.interestSaved).toBeGreaterThan(0);
    expect(refi).toMatchObject({ fees: 99_900 });
    expect(refi?.interestSaved).toBeGreaterThan(0);
    expect(invest?.potAtHorizon).toBeGreaterThan(20_000 * 60 + 1_000_000);
    expect(invest?.notes.join(" ")).toContain("Returns can be lower or negative");
    // Net at the horizon is pot − balance − costs for every option.
    for (const r of results) expect(r.netAtHorizon).toBe(r.potAtHorizon - (r.balanceAtHorizon ?? 0) - r.fees - r.earlyRepaymentCharges);
  });

  it("charges early repayment above the yearly allowance, and on switching inside the charge period", () => {
    const tied = loan({ overpaymentAllowance: "10", earlyRepaymentCharge: "3", earlyRepaymentUntil: d("2027-12-31") });
    const lump = compareOptions(tied, START, { ...base, extraMonthly: 0, lumpSum: 3_000_000, investReturn: null }).find((r) => r.key === "lump");
    // Allowance 10% of the £200,000 balance at the start of the year = £20,000; £30,000 lump → £10,000 over × 3% = £300.
    expect(lump?.earlyRepaymentCharges).toBe(30_000);
    const within = compareOptions(tied, START, { ...base, extraMonthly: 0, lumpSum: 2_000_000, investReturn: null }).find((r) => r.key === "lump");
    expect(within?.earlyRepaymentCharges).toBe(0);
    expect(lump?.notes.join(" ")).toContain("early repayment charge");
    const refi = compareOptions(tied, START, { ...base, extraMonthly: 0, lumpSum: 0, investReturn: null, refinance: { from: d("2026-06-01"), annualRate: "3.9", termMonths: 200, fee: 0, feeAdded: true } }).find((r) => r.key === "refinance");
    expect(refi?.earlyRepaymentCharges).toBeGreaterThan(0);
    expect(refi?.notes.join(" ")).toContain("Switching before the early repayment charge ends");
  });

  it("says when an option can't be calculated", () => {
    const [current] = compareOptions(loan({ ratePeriods: [] }), START, base);
    expect(current).toMatchObject({ available: false, reason: expect.stringContaining("No interest rate") });
  });

  it("stresses a rate rise at the next rate change, lower income and extra costs, and signposts help on a shortfall", () => {
    const fixed = loan({ ratePeriods: [rate("2020-01-01", "2026-06-30", "4.5"), rate("2026-07-01", null, "5", "assumed")] });
    const ok = stressTest(fixed, START, { today, rateRise: "2", monthlyIncome: 400_000, monthlyEssentials: 150_000, incomeDropPercent: 0, extraMonthlyCost: 0 });
    expect(ok).toMatchObject({ from: "2026-07-01", rateBefore: "5", rateAfter: "7", shortfall: false, signpost: null });
    expect(ok.paymentAfter).toBeGreaterThan(ok.paymentBefore as number);
    expect(ok.text).toContain("at 7% instead of 5%");
    const tight = stressTest(fixed, START, { today, rateRise: "2", monthlyIncome: 300_000, monthlyEssentials: 150_000, incomeDropPercent: 20, extraMonthlyCost: 30_000 });
    expect(tight).toMatchObject({ shortfall: true, signpost: HELP_SIGNPOST });
    expect(tight.text).toContain("more than income");
    expect(stressTest(loan({ ratePeriods: [] }), START, { today, rateRise: "1", monthlyIncome: null, monthlyEssentials: null, incomeDropPercent: 0, extraMonthlyCost: 0, paymentMissing: true })).toMatchObject({ reason: expect.stringContaining("No rate"), signpost: HELP_SIGNPOST });
  });
});
