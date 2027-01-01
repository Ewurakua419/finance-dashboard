/**
 * Savings projection (PRD §11.5). With a nominal annual return r (net of
 * fees, an assumption and never a forecast), monthly return
 * m = (1 + r)^(1/12) − 1, starting value P, an end-of-month contribution C
 * and n months:
 *
 *   Future value = P(1 + m)^n + C((1 + m)^n − 1) / m      (m ≠ 0)
 *   Future value = P + C·n                                   (m = 0)
 *   Real value   = nominal value / (1 + inflation)^years
 *
 * Contributions are never counted as growth; nominal and real values are
 * never added together.
 */

export interface SavingsProjection {
  readonly months: number;
  readonly start: number;
  /** Total paid in over the period. */
  readonly contributions: number;
  /** Future value in money of the end date. */
  readonly nominal: number;
  /** Growth assumed (nominal − start − contributions). */
  readonly growth: number;
  /** In today's money, or null when no inflation rate is given. */
  readonly real: number | null;
}

export const monthlyRate = (annualPercent: string | null): number => (annualPercent === null ? 0 : (1 + Number(annualPercent) / 100) ** (1 / 12) - 1);

export function futureValue(start: number, monthly: number, annualPercent: string | null, months: number): number {
  if (!Number.isInteger(months) || months < 0) throw new RangeError("months must be a whole number, not negative");
  const m = monthlyRate(annualPercent);
  if (m === 0) return start + monthly * months;
  const g = (1 + m) ** months;
  return Math.round(start * g + (monthly * (g - 1)) / m);
}

export function projectSavings(input: { readonly start: number; readonly monthly: number; readonly annualReturn: string | null; readonly months: number; readonly inflation: string | null }): SavingsProjection {
  const nominal = futureValue(input.start, input.monthly, input.annualReturn, input.months);
  const contributions = input.monthly * input.months;
  const real = input.inflation === null ? null : Math.round(nominal / (1 + Number(input.inflation) / 100) ** (input.months / 12));
  return { months: input.months, start: input.start, contributions, nominal, growth: nominal - input.start - contributions, real };
}
