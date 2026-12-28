/** Plain-English money and date wording shared by reconciliation screens and reports. */
import { toParts, type LocalDate, type DateRange, isFullMonth } from "../dates";
import { formatMoney, money, type CurrencyCode } from "../money";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function amountText(minor: number, currency: CurrencyCode): string {
  return formatMoney(money(minor, currency));
}

/** "3 March 2025" */
export function longDate(date: LocalDate): string {
  const { year, month, day } = toParts(date);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * A missing or covered period in words: "1–31 March 2025", "15 March to
 * 2 April 2025", "28 December 2024 to 3 January 2025", or one day.
 */
export function rangeText(range: DateRange): string {
  const a = toParts(range.from);
  const b = toParts(range.to);
  if (range.from === range.to) return longDate(range.from);
  if (isFullMonth(range) || (a.year === b.year && a.month === b.month)) return `${a.day}–${b.day} ${MONTHS[a.month - 1]} ${a.year}`;
  if (a.year === b.year) return `${a.day} ${MONTHS[a.month - 1]} to ${b.day} ${MONTHS[b.month - 1]} ${b.year}`;
  return `${longDate(range.from)} to ${longDate(range.to)}`;
}

/** "£50.00 less read than reported" / "£25.00 more read than reported" / "matches". */
export function discrepancyText(discrepancy: number, currency: CurrencyCode): string {
  if (discrepancy === 0) return "Matches: no difference";
  return `${amountText(Math.abs(discrepancy), currency)} ${discrepancy < 0 ? "less" : "more"} read than reported`;
}
