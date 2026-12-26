/**
 * Inclusive date ranges (PRD §1.3 "Financial activity between dates",
 * §4.3 coverage, §16.1 reporting periods).
 *
 * A range always includes both its first and last day. A same-day range is
 * valid. Opening positions are taken at the end of the day before `from`,
 * closing positions at the end of `to`.
 */
import {
  type LocalDate,
  InvalidDateError,
  addDays,
  compareDates,
  daysInMonth,
  endOfMonth,
  formatMonthLabel,
  formatUkDate,
  maxDate,
  minDate,
  monthKey,
  startOfMonth,
  toDayNumber,
  toParts,
} from "./local-date";

export interface DateRange {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

export function dateRange(from: LocalDate, to: LocalDate): DateRange {
  if (compareDates(from, to) > 0) {
    throw new InvalidDateError(`${from} to ${to}`, "the start date must be on or before the end date");
  }
  return Object.freeze({ from, to });
}

/** Number of calendar days in the range, counting both ends. */
export function rangeLengthInDays(range: DateRange): number {
  return toDayNumber(range.to) - toDayNumber(range.from) + 1;
}

export function rangeContains(range: DateRange, date: LocalDate): boolean {
  return date >= range.from && date <= range.to;
}

export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  return a.from <= b.to && b.from <= a.to;
}

export function rangeIntersection(a: DateRange, b: DateRange): DateRange | null {
  if (!rangesOverlap(a, b)) return null;
  return dateRange(maxDate(a.from, b.from), minDate(a.to, b.to));
}

/** The cut-off for the opening position: end of the day before the range. */
export function openingCutoff(range: DateRange): LocalDate {
  return addDays(range.from, -1);
}

/** The cut-off for the closing position: end of the last day of the range. */
export function closingCutoff(range: DateRange): LocalDate {
  return range.to;
}

export function formatRange(range: DateRange): string {
  return range.from === range.to
    ? formatUkDate(range.from)
    : `${formatUkDate(range.from)} to ${formatUkDate(range.to)}`;
}

export interface MonthSegment {
  /** "2026-01" — sort on this, never on the label. */
  readonly key: string;
  /** "Jan-26" */
  readonly label: string;
  /** The part of the month that falls inside the range. */
  readonly range: DateRange;
  /** True when the segment does not cover the whole calendar month. */
  readonly partial: boolean;
}

/**
 * Split a range into calendar-month segments in chronological order,
 * marking partial first/last months so they are never presented as full
 * months (PRD §16.1, CF-06).
 */
export function splitIntoMonths(range: DateRange): MonthSegment[] {
  const segments: MonthSegment[] = [];
  let cursor = range.from;
  while (cursor <= range.to) {
    const monthStart = startOfMonth(cursor);
    const monthEnd = endOfMonth(cursor);
    const segment = dateRange(cursor, minDate(monthEnd, range.to));
    segments.push({
      key: monthKey(cursor),
      label: formatMonthLabel(cursor),
      range: segment,
      partial: segment.from !== monthStart || segment.to !== monthEnd,
    });
    cursor = addDays(monthEnd, 1);
  }
  return segments;
}

/** Number of whole calendar months covered by the range (partials excluded). */
export function fullMonthCount(range: DateRange): number {
  return splitIntoMonths(range).filter((s) => !s.partial).length;
}

/**
 * Merge overlapping or touching ranges into a sorted, non-overlapping list.
 * Ranges that end the day before another starts are treated as continuous.
 */
export function mergeRanges(ranges: readonly DateRange[]): DateRange[] {
  const sorted = [...ranges].sort((a, b) => compareDates(a.from, b.from));
  const merged: DateRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && toDayNumber(range.from) <= toDayNumber(last.to) + 1) {
      merged[merged.length - 1] = dateRange(last.from, maxDate(last.to, range.to));
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/**
 * The parts of `target` not covered by any of `covered`. This is the basis
 * of statement coverage: a gap is "no evidence", never "zero activity"
 * (PRD §1.3 Coverage, §4.3).
 */
export function uncoveredRanges(target: DateRange, covered: readonly DateRange[]): DateRange[] {
  const gaps: DateRange[] = [];
  let cursor: LocalDate | null = target.from;
  for (const range of mergeRanges(covered)) {
    if (cursor === null) break;
    if (range.to < cursor) continue;
    if (range.from > target.to) break;
    if (range.from > cursor) gaps.push(dateRange(cursor, addDays(range.from, -1)));
    cursor = range.to >= target.to ? null : addDays(range.to, 1);
  }
  if (cursor !== null && cursor <= target.to) gaps.push(dateRange(cursor, target.to));
  return gaps;
}

/** Calendar-month range containing the date. */
export function monthRange(date: LocalDate): DateRange {
  return dateRange(startOfMonth(date), endOfMonth(date));
}

/** True when the range is exactly one full calendar month. */
export function isFullMonth(range: DateRange): boolean {
  const { year, month, day } = toParts(range.from);
  const end = toParts(range.to);
  return day === 1 && end.year === year && end.month === month && end.day === daysInMonth(year, month);
}
