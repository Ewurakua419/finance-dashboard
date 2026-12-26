import { describe, expect, it } from "vitest";
import {
  InvalidDateError,
  addDays,
  addMonths,
  closingCutoff,
  compareDates,
  dateRange,
  daysBetween,
  daysInMonth,
  endOfMonth,
  formatMonthLabel,
  formatRange,
  formatUkDate,
  fromDayNumber,
  fromParts,
  fullMonthCount,
  isAfter,
  isBefore,
  isFullMonth,
  isLeapYear,
  isLocalDate,
  isOnOrAfter,
  isOnOrBefore,
  localToday,
  maxDate,
  mergeRanges,
  minDate,
  monthKey,
  monthRange,
  openingCutoff,
  parseIsoDate,
  parseUkDate,
  rangeContains,
  rangeIntersection,
  rangeLengthInDays,
  rangesOverlap,
  reportPdfFilename,
  splitIntoMonths,
  startOfMonth,
  toDayNumber,
  toParts,
  uncoveredRanges,
  type LocalDate,
} from "./index";

const d = (text: string): LocalDate => parseIsoDate(text);
const r = (from: string, to: string) => dateRange(d(from), d(to));

describe("parsing and validation", () => {
  it("accepts real calendar dates", () => {
    expect(d("2026-12-26")).toBe("2026-12-26");
    expect(d("2024-02-29")).toBe("2024-02-29");
    expect(d(" 2000-02-29 ")).toBe("2000-02-29");
  });

  it("rejects impossible or malformed dates", () => {
    for (const bad of ["2025-02-29", "1900-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-1-1", "26-01-01", "", "2026/01/01"]) {
      expect(() => d(bad), bad).toThrow(InvalidDateError);
    }
  });

  it("rejects years outside the supported window", () => {
    expect(() => fromParts(1899, 12, 31)).toThrow(InvalidDateError);
    expect(() => fromParts(2201, 1, 1)).toThrow(InvalidDateError);
    expect(() => fromParts(2026, 1.5, 1)).toThrow(InvalidDateError);
  });

  it("parses UK dd/mm/yyyy without US month/day confusion", () => {
    expect(parseUkDate("03/04/2026")).toBe("2026-04-03");
    expect(parseUkDate("3/4/2026")).toBe("2026-04-03");
    expect(() => parseUkDate("31/02/2026")).toThrow(InvalidDateError);
    expect(() => parseUkDate("2026-04-03")).toThrow(InvalidDateError);
  });

  it("type-guards unknown values", () => {
    expect(isLocalDate("2026-01-31")).toBe(true);
    expect(isLocalDate("2026-02-31")).toBe(false);
    expect(isLocalDate(20260131)).toBe(false);
    expect(isLocalDate(" 2026-01-31")).toBe(false);
  });

  it("knows leap years and month lengths", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 9)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe("arithmetic", () => {
  it("adds days across month, year and leap boundaries", () => {
    expect(addDays(d("2026-12-31"), 1)).toBe("2027-01-01");
    expect(addDays(d("2028-02-28"), 1)).toBe("2028-02-29");
    expect(addDays(d("2026-03-01"), -1)).toBe("2026-02-28");
    expect(addDays(d("2026-03-29"), 1)).toBe("2026-03-30"); // UK clocks change; no effect
  });

  it("adds months with end-of-month clamping", () => {
    expect(addMonths(d("2026-01-31"), 1)).toBe("2026-02-28");
    expect(addMonths(d("2028-01-31"), 1)).toBe("2028-02-29");
    expect(addMonths(d("2026-11-15"), 2)).toBe("2027-01-15");
    expect(addMonths(d("2026-01-15"), -1)).toBe("2025-12-15");
    expect(addMonths(d("2026-03-31"), -1)).toBe("2026-02-28");
    expect(() => addMonths(d("2026-01-01"), 0.5)).toThrow(InvalidDateError);
  });

  it("round-trips day numbers and counts days", () => {
    expect(toDayNumber(d("1970-01-01"))).toBe(0);
    expect(fromDayNumber(toDayNumber(d("2026-12-26")))).toBe("2026-12-26");
    expect(daysBetween(d("2026-01-01"), d("2026-12-31"))).toBe(364);
    expect(daysBetween(d("2026-01-10"), d("2026-01-01"))).toBe(-9);
    expect(() => fromDayNumber(1.5)).toThrow(InvalidDateError);
  });

  it("compares and orders", () => {
    expect(compareDates(d("2026-01-01"), d("2026-01-02"))).toBe(-1);
    expect(compareDates(d("2026-01-02"), d("2026-01-02"))).toBe(0);
    expect(compareDates(d("2027-01-01"), d("2026-12-31"))).toBe(1);
    expect(isBefore(d("2026-01-01"), d("2026-01-02"))).toBe(true);
    expect(isAfter(d("2026-01-01"), d("2026-01-02"))).toBe(false);
    expect(isOnOrBefore(d("2026-01-02"), d("2026-01-02"))).toBe(true);
    expect(isOnOrAfter(d("2026-01-02"), d("2026-01-02"))).toBe(true);
    expect(minDate(d("2026-05-01"), d("2026-04-01"))).toBe("2026-04-01");
    expect(maxDate(d("2026-05-01"), d("2026-04-01"))).toBe("2026-05-01");
  });

  it("finds month boundaries", () => {
    expect(startOfMonth(d("2026-02-17"))).toBe("2026-02-01");
    expect(endOfMonth(d("2026-02-17"))).toBe("2026-02-28");
    expect(toParts(d("2026-07-04"))).toEqual({ year: 2026, month: 7, day: 4 });
  });
});

describe("display formats (PRD §16.1, §16.3)", () => {
  it("formats individual dates as dd/mm/yyyy", () => {
    expect(formatUkDate(d("2026-03-05"))).toBe("05/03/2026");
  });

  it("formats month labels as mmm-yy and keys as sortable yyyy-mm", () => {
    expect(formatMonthLabel(d("2026-01-15"))).toBe("Jan-26");
    expect(formatMonthLabel(d("2005-12-01"))).toBe("Dec-05");
    expect(formatMonthLabel(d("2000-06-01"))).toBe("Jun-00");
    expect(monthKey(d("2026-01-15"))).toBe("2026-01");
  });

  it("names PDFs by GENERATION month, not report period (R9-F)", () => {
    // A report about Nov 2025 generated in Dec 2026 → FinRpt_Dec26.pdf
    expect(reportPdfFilename(new Date(2026, 11, 26, 9, 30))).toBe("FinRpt_Dec26.pdf");
    expect(reportPdfFilename(new Date(2027, 0, 1, 0, 0))).toBe("FinRpt_Jan27.pdf");
    expect(reportPdfFilename(new Date(2030, 4, 31, 23, 59))).toBe("FinRpt_May30.pdf");
  });

  it("derives the local calendar date from local time, not UTC", () => {
    expect(localToday(new Date(2026, 11, 31, 23, 59, 59))).toBe("2026-12-31");
    expect(localToday(new Date(2027, 0, 1, 0, 0, 1))).toBe("2027-01-01");
  });

  it("formats ranges", () => {
    expect(formatRange(r("2026-01-01", "2026-01-31"))).toBe("01/01/2026 to 31/01/2026");
    expect(formatRange(r("2026-01-05", "2026-01-05"))).toBe("05/01/2026");
  });
});

describe("date ranges", () => {
  it("validates order and allows same-day ranges", () => {
    expect(rangeLengthInDays(r("2026-01-05", "2026-01-05"))).toBe(1);
    expect(() => r("2026-02-01", "2026-01-31")).toThrow(InvalidDateError);
  });

  it("is inclusive at both ends", () => {
    const range = r("2026-01-01", "2026-01-31");
    expect(rangeLengthInDays(range)).toBe(31);
    expect(rangeContains(range, d("2026-01-01"))).toBe(true);
    expect(rangeContains(range, d("2026-01-31"))).toBe(true);
    expect(rangeContains(range, d("2026-02-01"))).toBe(false);
  });

  it("takes opening position the day before and closing on the last day (§16.1)", () => {
    const range = r("2026-03-01", "2026-03-31");
    expect(openingCutoff(range)).toBe("2026-02-28");
    expect(closingCutoff(range)).toBe("2026-03-31");
  });

  it("detects overlap and intersection", () => {
    expect(rangesOverlap(r("2026-01-01", "2026-01-15"), r("2026-01-15", "2026-02-01"))).toBe(true);
    expect(rangesOverlap(r("2026-01-01", "2026-01-14"), r("2026-01-15", "2026-02-01"))).toBe(false);
    expect(rangeIntersection(r("2026-01-01", "2026-01-20"), r("2026-01-10", "2026-02-01"))).toEqual(r("2026-01-10", "2026-01-20"));
    expect(rangeIntersection(r("2026-01-01", "2026-01-05"), r("2026-01-10", "2026-02-01"))).toBeNull();
  });

  it("splits a mid-month statement period into partial calendar months (§4.3 example)", () => {
    // A 15 Nov – 14 Dec statement contains both November and December activity.
    const segments = splitIntoMonths(r("2025-11-15", "2025-12-14"));
    expect(segments.map((s) => [s.key, s.label, s.partial])).toEqual([
      ["2025-11", "Nov-25", true],
      ["2025-12", "Dec-25", true],
    ]);
    expect(segments[0]?.range).toEqual(r("2025-11-15", "2025-11-30"));
    expect(segments[1]?.range).toEqual(r("2025-12-01", "2025-12-14"));
  });

  it("splits across a year end in chronological order with full months flagged", () => {
    const segments = splitIntoMonths(r("2025-11-01", "2026-02-10"));
    expect(segments.map((s) => s.label)).toEqual(["Nov-25", "Dec-25", "Jan-26", "Feb-26"]);
    expect(segments.map((s) => s.partial)).toEqual([false, false, false, true]);
    expect(fullMonthCount(r("2025-11-01", "2026-02-10"))).toBe(3);
  });

  it("recognises whole calendar months", () => {
    expect(isFullMonth(monthRange(d("2026-02-10")))).toBe(true);
    expect(isFullMonth(r("2026-02-01", "2026-02-27"))).toBe(false);
    expect(isFullMonth(r("2026-01-01", "2026-02-28"))).toBe(false);
    expect(isFullMonth(r("2026-02-02", "2026-02-28"))).toBe(false);
  });

  it("merges overlapping and touching ranges", () => {
    expect(
      mergeRanges([r("2026-03-01", "2026-03-31"), r("2026-01-01", "2026-01-31"), r("2026-02-01", "2026-02-10"), r("2026-01-15", "2026-01-20")]),
    ).toEqual([r("2026-01-01", "2026-02-10"), r("2026-03-01", "2026-03-31")]);
    expect(mergeRanges([])).toEqual([]);
  });

  it("finds coverage gaps — missing evidence, not zero activity", () => {
    const year = r("2026-01-01", "2026-12-31");
    const covered = [r("2026-01-01", "2026-02-28"), r("2026-04-01", "2026-06-15"), r("2026-06-10", "2026-11-30")];
    expect(uncoveredRanges(year, covered)).toEqual([r("2026-03-01", "2026-03-31"), r("2026-12-01", "2026-12-31")]);
    expect(uncoveredRanges(year, [])).toEqual([year]);
    expect(uncoveredRanges(year, [r("2025-06-01", "2027-06-01")])).toEqual([]);
    expect(uncoveredRanges(r("2026-03-01", "2026-03-31"), [r("2026-01-01", "2026-01-31"), r("2026-05-01", "2026-05-31")])).toEqual([
      r("2026-03-01", "2026-03-31"),
    ]);
    expect(uncoveredRanges(r("2026-03-01", "2026-03-31"), [r("2026-03-05", "2026-03-10")])).toEqual([
      r("2026-03-01", "2026-03-04"),
      r("2026-03-11", "2026-03-31"),
    ]);
  });
});
