/**
 * Household inflation (PRD §11.2): one household rate with optional later
 * changes, an item's own rate, or none. Nothing is filled in for the owner: a
 * blank household rate means "not set", which is different from 0%.
 *
 * Future cost = cost × (1 + annual inflation)^(elapsed years), compounded
 * period by period when the household rate changes. Elapsed years are
 * calendar years with day fractions, so 1 Jan → 1 Jan is exactly one year.
 * Inflation never changes actual history, balances, mortgage rates or
 * property values; it only grows planned future amounts.
 */
import { formatUkDate, toDayNumber, toParts, fromParts, isLeapYear, type LocalDate } from "../dates";
import type { InflationChoice, PlanningSettings, PriceBasis } from "../workspace/schema";

export type InflationSource = "own" | "household" | "none" | "quoted" | "missing";

export const INFLATION_SOURCE_LABELS: Record<InflationSource, string> = {
  own: "Its own rate",
  household: "Household rate",
  none: "No inflation (a fixed amount)",
  quoted: "Already in future money (not inflated)",
  missing: "Household inflation not set: shown at today's prices",
};

/** A date as a fractional calendar year (2026-07-02 ≈ 2026.5). */
function yearFraction(date: LocalDate): number {
  const { year } = toParts(date);
  const start = toDayNumber(fromParts(year, 1, 1));
  return year + (toDayNumber(date) - start) / (isLeapYear(year) ? 366 : 365);
}

/** Elapsed calendar years from a to b (negative when b is before a). */
export function yearsBetween(a: LocalDate, b: LocalDate): number {
  return yearFraction(b) - yearFraction(a);
}

/** Which rate applies to an item, and where it comes from. */
export function inflationSource(choice: InflationChoice, settings: Pick<PlanningSettings, "inflationRate">, basis: PriceBasis = "today"): InflationSource {
  if (basis === "quoted") return "quoted";
  if (choice.mode === "own") return "own";
  if (choice.mode === "none") return "none";
  return settings.inflationRate === null ? "missing" : "household";
}

/** A readable description of the rate in use, e.g. "Household rate 3% a year". */
export function describeInflation(choice: InflationChoice, settings: Pick<PlanningSettings, "inflationRate" | "inflationPeriods">, basis: PriceBasis = "today"): string {
  const source = inflationSource(choice, settings, basis);
  if (source === "own") return `Its own rate, ${choice.rate}% a year`;
  if (source === "household") return `Household rate, ${settings.inflationRate}% a year${settings.inflationPeriods.length ? ` (changing from ${formatUkDate((settings.inflationPeriods[0] as { from: LocalDate }).from)})` : ""}`;
  return INFLATION_SOURCE_LABELS[source];
}

/** Household growth from a to b, compounded through each dated change of rate. */
function householdFactor(a: LocalDate, b: LocalDate, settings: Pick<PlanningSettings, "inflationRate" | "inflationPeriods">): number {
  if (settings.inflationRate === null) return 1;
  // Breakpoints inside (a, b) where the rate changes.
  const changes = settings.inflationPeriods.filter((p) => p.from > a && p.from < b);
  const rateAt = (d: LocalDate) => [...settings.inflationPeriods].reverse().find((p) => p.from <= d)?.rate ?? (settings.inflationRate as string);
  let factor = 1;
  let from = a;
  for (const c of [...changes.map((p) => p.from), b]) {
    factor *= (1 + Number(rateAt(from)) / 100) ** yearsBetween(from, c);
    from = c;
  }
  return factor;
}

/** How much an amount priced on `from` grows by `to` under the item's inflation choice. */
export function growthFactor(from: LocalDate, to: LocalDate, choice: InflationChoice, settings: Pick<PlanningSettings, "inflationRate" | "inflationPeriods">, basis: PriceBasis = "today"): number {
  if (to <= from) return 1;
  const source = inflationSource(choice, settings, basis);
  if (source === "own") return (1 + Number(choice.rate) / 100) ** yearsBetween(from, to);
  if (source === "household") return householdFactor(from, to, settings);
  return 1;
}

/** A cost priced on `priceDate`, in money of `date`. Rounded to whole minor units. */
export function futureCost(amount: number, priceDate: LocalDate, date: LocalDate, choice: InflationChoice, settings: Pick<PlanningSettings, "inflationRate" | "inflationPeriods">, basis: PriceBasis): number {
  return Math.round(amount * growthFactor(priceDate, date, choice, settings, basis));
}

/** A future amount in today's money at the household rate, or null when the household rate isn't set. */
export function inTodaysMoney(amount: number, today: LocalDate, date: LocalDate, settings: Pick<PlanningSettings, "inflationRate" | "inflationPeriods">): number | null {
  if (settings.inflationRate === null) return null;
  return Math.round(amount / householdFactor(today, date, settings));
}

/** Real return = (1 + nominal) / (1 + inflation) − 1, as a percentage rounded to 2 decimals. */
export function realReturn(nominalPercent: string, inflationPercent: string): number {
  return Math.round(((1 + Number(nominalPercent) / 100) / (1 + Number(inflationPercent) / 100) - 1) * 10_000) / 100;
}
