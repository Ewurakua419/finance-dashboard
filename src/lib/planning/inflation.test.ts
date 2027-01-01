/**
 * Household inflation and the savings projection (PRD §11.2, §11.5).
 * Expected values are worked out by hand or independently from the PRD
 * formulas, never read back from the code.
 */
import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import type { InflationChoice, PlanningSettings } from "../workspace/schema";
import { DEFAULT_PLANNING_SETTINGS } from "../workspace/schema";
import { describeInflation, futureCost, growthFactor, inflationSource, inTodaysMoney, realReturn, yearsBetween } from "./inflation";
import { futureValue, monthlyRate, projectSavings } from "./projection";

const d = (s: string) => s as LocalDate;
const household: InflationChoice = { mode: "household", rate: null };
const at = (rate: string | null, periods: { from: string; rate: string }[] = []): PlanningSettings => ({ ...DEFAULT_PLANNING_SETTINGS, inflationRate: rate, inflationPeriods: periods.map((p) => ({ from: d(p.from), rate: p.rate })) });

describe("elapsed years", () => {
  it("counts calendar years exactly and days as fractions of their own year", () => {
    expect(yearsBetween(d("2026-01-01"), d("2027-01-01"))).toBe(1);
    expect(yearsBetween(d("2027-03-15"), d("2030-03-15"))).toBeCloseTo(3, 10);
    expect(yearsBetween(d("2026-01-01"), d("2026-07-02"))).toBeCloseTo(182 / 365, 12);
    expect(yearsBetween(d("2028-01-01"), d("2028-07-01"))).toBeCloseTo(182 / 366, 12);
    expect(yearsBetween(d("2027-01-01"), d("2026-01-01"))).toBe(-1);
  });
});

describe("future cost", () => {
  it("compounds the household rate: £1,000 at 3% for two years is £1,060.90", () => {
    expect(futureCost(100_000, d("2026-01-01"), d("2028-01-01"), household, at("3"), "today")).toBe(106_090);
  });

  it("compounds through each dated change of the household rate", () => {
    // 3% for 2026, then 5% from 2027: 1.03 × 1.05 = 1.0815.
    const s = at("3", [{ from: "2027-01-01", rate: "5" }]);
    expect(futureCost(100_000, d("2026-01-01"), d("2028-01-01"), household, s, "today")).toBe(108_150);
    // Priced after the change: only the later rate applies.
    expect(growthFactor(d("2027-01-01"), d("2029-01-01"), household, s)).toBeCloseTo(1.05 ** 2, 12);
    // Two changes in the period: 3%, 5%, then 2.5%.
    const s2 = at("3", [{ from: "2027-01-01", rate: "5" }, { from: "2028-01-01", rate: "2.5" }]);
    expect(futureCost(1_000_000, d("2026-01-01"), d("2029-01-01"), household, s2, "today")).toBe(Math.round(1_000_000 * 1.03 * 1.05 * 1.025));
  });

  it("uses an item's own rate over the household rate", () => {
    expect(futureCost(100_000, d("2026-01-01"), d("2027-01-01"), { mode: "own", rate: "10" }, at("3"), "today")).toBe(110_000);
  });

  it("never grows a fixed amount, a quote already in future money, or anything when the household rate isn't set", () => {
    expect(futureCost(100_000, d("2026-01-01"), d("2030-01-01"), { mode: "none", rate: null }, at("3"), "today")).toBe(100_000);
    expect(futureCost(100_000, d("2026-01-01"), d("2030-01-01"), household, at("3"), "quoted")).toBe(100_000);
    expect(futureCost(100_000, d("2026-01-01"), d("2030-01-01"), { mode: "own", rate: "4" }, at("3"), "quoted")).toBe(100_000);
    expect(futureCost(100_000, d("2026-01-01"), d("2030-01-01"), household, at(null), "today")).toBe(100_000);
  });

  it("treats 0% as a rate (set), not as missing", () => {
    expect(inflationSource(household, at("0"))).toBe("household");
    expect(inflationSource(household, at(null))).toBe("missing");
    expect(futureCost(100_000, d("2026-01-01"), d("2030-01-01"), household, at("0"), "today")).toBe(100_000);
  });

  it("doesn't deflate dates before the price date", () => {
    expect(growthFactor(d("2027-01-01"), d("2026-01-01"), household, at("3"))).toBe(1);
  });
});

describe("today's money and real return", () => {
  it("discounts a future amount at the household rate, or gives nothing when it isn't set", () => {
    expect(inTodaysMoney(106_090, d("2026-01-01"), d("2028-01-01"), at("3"))).toBe(100_000);
    expect(inTodaysMoney(106_090, d("2026-01-01"), d("2028-01-01"), at(null))).toBeNull();
  });

  it("real return = (1 + nominal) / (1 + inflation) − 1", () => {
    expect(realReturn("5", "2")).toBe(2.94);
    expect(realReturn("3", "3")).toBe(0);
    expect(realReturn("2", "4")).toBe(-1.92);
  });
});

describe("describing the rate in use", () => {
  it("names the source in plain words", () => {
    expect(describeInflation(household, at("3"))).toBe("Household rate, 3% a year");
    expect(describeInflation(household, at("3", [{ from: "2027-01-01", rate: "5" }]))).toBe("Household rate, 3% a year (changing from 01/01/2027)");
    expect(describeInflation({ mode: "own", rate: "6.5" }, at("3"))).toBe("Its own rate, 6.5% a year");
    expect(describeInflation({ mode: "none", rate: null }, at("3"))).toBe("No inflation (a fixed amount)");
    expect(describeInflation(household, at("3"), "quoted")).toBe("Already in future money (not inflated)");
    expect(describeInflation(household, at(null))).toBe("Household inflation not set: shown at today's prices");
  });
});

describe("savings projection (PRD §11.5)", () => {
  it("uses the monthly equivalent of the annual rate, not the annual rate ÷ 12", () => {
    expect(monthlyRate("12")).toBeCloseTo(1.12 ** (1 / 12) - 1, 14);
    expect(monthlyRate("12")).toBeLessThan(0.01);
    expect(monthlyRate(null)).toBe(0);
  });

  it("matches the PRD formula (worked independently)", () => {
    // £10,000 start, £100 a month, 5% a year, 10 years.
    expect(futureValue(1_000_000, 10_000, "5", 120)).toBe(3_172_526);
    // £5,000 start, £200 a month, 7% a year, 5 years.
    expect(futureValue(500_000, 20_000, "7", 60)).toBe(2_125_193);
  });

  it("with no return, is the start plus contributions", () => {
    expect(futureValue(500_000, 20_000, null, 60)).toBe(1_700_000);
    expect(futureValue(500_000, 20_000, "0", 60)).toBe(1_700_000);
  });

  it("splits contributions from growth and gives the real value separately", () => {
    const p = projectSavings({ start: 500_000, monthly: 20_000, annualReturn: "7", months: 60, inflation: "2" });
    expect(p).toEqual({ months: 60, start: 500_000, contributions: 1_200_000, nominal: 2_125_193, growth: 425_193, real: 1_924_853 });
    expect(projectSavings({ start: 0, monthly: 0, annualReturn: "5", months: 12, inflation: null }).real).toBeNull();
  });

  it("refuses a negative or fractional number of months", () => {
    expect(() => futureValue(0, 0, "5", -1)).toThrow(RangeError);
    expect(() => futureValue(0, 0, "5", 1.5)).toThrow(RangeError);
  });
});
