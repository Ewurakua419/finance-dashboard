/**
 * Calendar dates without time zones.
 *
 * Transaction dates, statement periods, balance dates and valuation dates are
 * calendar days, not instants (PRD §4.3). Using JavaScript Date objects for
 * them causes off-by-one errors around midnight and daylight saving changes,
 * so this module represents a date as a validated "YYYY-MM-DD" string and
 * does all arithmetic on an integer day number.
 *
 * Display conventions (PRD §16.1):
 *   - individual dates: dd/mm/yyyy
 *   - cross-period month labels: mmm-yy (e.g. "Jan-26")
 */

declare const localDateBrand: unique symbol;
/** A validated calendar date in ISO form, e.g. "2026-12-26". */
export type LocalDate = string & { readonly [localDateBrand]: true };

/** Earliest and latest years accepted. Wider than any plausible statement. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;

const MONTH_ABBREVIATIONS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export class InvalidDateError extends Error {
  constructor(input: string, reason: string) {
    super(`"${input}" is not a valid date: ${reason}`);
    this.name = "InvalidDateError";
  }
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function pad(value: number, width: number): string {
  return value.toString().padStart(width, "0");
}

/** Build a date from year, month (1–12) and day, validating the calendar. */
export function fromParts(year: number, month: number, day: number): LocalDate {
  const text = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  if (![year, month, day].every(Number.isInteger)) throw new InvalidDateError(text, "parts must be whole numbers");
  if (year < MIN_YEAR || year > MAX_YEAR) throw new InvalidDateError(text, `year must be between ${MIN_YEAR} and ${MAX_YEAR}`);
  if (month < 1 || month > 12) throw new InvalidDateError(text, "month must be 1 to 12");
  if (day < 1 || day > daysInMonth(year, month)) throw new InvalidDateError(text, `day must be 1 to ${daysInMonth(year, month)}`);
  return text as LocalDate;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse strict ISO "YYYY-MM-DD". */
export function parseIsoDate(text: string): LocalDate {
  const match = ISO_DATE.exec(text.trim());
  if (!match) throw new InvalidDateError(text, "expected YYYY-MM-DD");
  return fromParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string") return false;
  try {
    return parseIsoDate(value) === value;
  } catch {
    return false;
  }
}

const UK_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** Parse UK "dd/mm/yyyy" (as typed by the owner or shown on templates). */
export function parseUkDate(text: string): LocalDate {
  const match = UK_DATE.exec(text.trim());
  if (!match) throw new InvalidDateError(text, "expected dd/mm/yyyy");
  return fromParts(Number(match[3]), Number(match[2]), Number(match[1]));
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

export function toParts(date: LocalDate): DateParts {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

const MS_PER_DAY = 86_400_000;

/** Days since 1970-01-01 (proleptic Gregorian, no time zone). */
export function toDayNumber(date: LocalDate): number {
  const { year, month, day } = toParts(date);
  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function fromDayNumber(dayNumber: number): LocalDate {
  if (!Number.isInteger(dayNumber)) throw new InvalidDateError(String(dayNumber), "day number must be an integer");
  const d = new Date(dayNumber * MS_PER_DAY);
  return fromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function compareDates(a: LocalDate, b: LocalDate): -1 | 0 | 1 {
  // ISO strings of fixed width sort lexicographically in date order.
  return a < b ? -1 : a > b ? 1 : 0;
}

export const isBefore = (a: LocalDate, b: LocalDate): boolean => a < b;
export const isAfter = (a: LocalDate, b: LocalDate): boolean => a > b;
export const isOnOrBefore = (a: LocalDate, b: LocalDate): boolean => a <= b;
export const isOnOrAfter = (a: LocalDate, b: LocalDate): boolean => a >= b;

export function minDate(a: LocalDate, b: LocalDate): LocalDate {
  return a <= b ? a : b;
}

export function maxDate(a: LocalDate, b: LocalDate): LocalDate {
  return a >= b ? a : b;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromDayNumber(toDayNumber(date) + days);
}

/**
 * Add calendar months, clamping to the last day of the target month
 * (31 Jan + 1 month = 28/29 Feb). Used for payment schedules.
 */
export function addMonths(date: LocalDate, months: number): LocalDate {
  if (!Number.isInteger(months)) throw new InvalidDateError(date, "months must be a whole number");
  const { year, month, day } = toParts(date);
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  return fromParts(newYear, newMonth, Math.min(day, daysInMonth(newYear, newMonth)));
}

/** Signed number of days from a to b (b − a). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

export function startOfMonth(date: LocalDate): LocalDate {
  const { year, month } = toParts(date);
  return fromParts(year, month, 1);
}

export function endOfMonth(date: LocalDate): LocalDate {
  const { year, month } = toParts(date);
  return fromParts(year, month, daysInMonth(year, month));
}

/** "26/12/2026" */
export function formatUkDate(date: LocalDate): string {
  const { year, month, day } = toParts(date);
  return `${pad(day, 2)}/${pad(month, 2)}/${pad(year, 4)}`;
}

/** Month label for cross-period views: "Dec-26". */
export function formatMonthLabel(date: LocalDate): string {
  const { year, month } = toParts(date);
  return `${MONTH_ABBREVIATIONS[month - 1]}-${pad(year % 100, 2)}`;
}

/** Sortable month key "2026-12". */
export function monthKey(date: LocalDate): string {
  return date.slice(0, 7);
}

/**
 * Default PDF report filename: FinRpt_mmmyy.pdf where mmmyy is the month and
 * two-digit year the report was GENERATED in local time — not the report
 * period (PRD §16.3, R9-F). Example: generated in December 2026 → FinRpt_Dec26.pdf.
 */
export function reportPdfFilename(generatedAt: Date): string {
  const month = MONTH_ABBREVIATIONS[generatedAt.getMonth()];
  return `FinRpt_${month}${pad(generatedAt.getFullYear() % 100, 2)}.pdf`;
}

/** The owner's local calendar date for an instant (default: now). */
export function localToday(now: Date = new Date()): LocalDate {
  return fromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
